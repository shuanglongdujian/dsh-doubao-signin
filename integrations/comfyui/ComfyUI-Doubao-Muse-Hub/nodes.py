"""
ComfyUI Custom Nodes — Doubao (Seedream / Seedance) & Muse Free Media Hub.

Zero extra pip dependencies: uses only Python stdlib + ComfyUI built-in
torch / numpy / Pillow / folder_paths.

Connects to the local Free Media Hub gateway (default http://127.0.0.1:8793)
started via DeepSeek Harness plugin or `npm run gateway`.
"""

from __future__ import annotations

import base64
import io
import json
import os
import time
import urllib.error
import urllib.parse
import urllib.request
from typing import Any, Dict, List, Optional, Tuple

import numpy as np
import torch
from PIL import Image

try:
    import folder_paths  # type: ignore
except ImportError:  # pragma: no cover - outside ComfyUI runtime
    folder_paths = None


DEFAULT_BASE_URL = "http://127.0.0.1:8793"
CATEGORY = "Doubao & Muse Hub (Free)"


def _normalize_hub_config(hub_config: Optional[Dict[str, Any]]) -> Tuple[str, str, int]:
    cfg = hub_config or {}
    base_url = str(cfg.get("base_url") or DEFAULT_BASE_URL).strip().rstrip("/")
    if base_url.endswith("/v1"):
        base_url = base_url[:-3]
    api_key = str(cfg.get("api_key") or "").strip()
    timeout_sec = max(10, int(cfg.get("timeout_sec") or 240))
    return base_url, api_key, timeout_sec


def _http_json(
    url: str,
    method: str = "GET",
    payload: Optional[Dict[str, Any]] = None,
    api_key: str = "",
    timeout_sec: int = 180,
) -> Tuple[int, Dict[str, Any]]:
    headers = {"Accept": "application/json"}
    data = None
    if payload is not None:
        headers["Content-Type"] = "application/json"
        data = json.dumps(payload, ensure_ascii=False).encode("utf-8")
    if api_key:
        headers["Authorization"] = f"Bearer {api_key}"

    req = urllib.request.Request(url, data=data, headers=headers, method=method)
    try:
        with urllib.request.urlopen(req, timeout=timeout_sec) as resp:
            status = getattr(resp, "status", 200)
            raw = resp.read().decode("utf-8", errors="replace")
            return status, json.loads(raw) if raw else {}
    except urllib.error.HTTPError as exc:
        body = exc.read().decode("utf-8", errors="replace")
        try:
            err_json = json.loads(body)
            msg = err_json.get("error", {}).get("message") or body[:300]
        except Exception:
            msg = body[:300]
        raise RuntimeError(f"Doubao/Muse Hub HTTP {exc.code}: {msg}") from exc
    except urllib.error.URLError as exc:
        raise RuntimeError(
            f"无法连接 Doubao/Muse Hub（{url}）：{exc.reason}。"
            "请确认已开启 DSH 插件网关或运行 `npm run gateway`。"
        ) from exc


def _http_bytes(url: str, api_key: str = "", timeout_sec: int = 180, base_url: str = "") -> bytes:
    headers = {}
    # 仅在目标 URL 与 Hub base_url 同源（scheme + netloc 完全一致）时附带 Bearer，防止重定向/外链泄露 API Key
    if api_key and base_url:
        src = urllib.parse.urlsplit(base_url)
        dst = urllib.parse.urlsplit(url)
        if (src.scheme.lower(), src.netloc.lower()) == (dst.scheme.lower(), dst.netloc.lower()):
            headers["Authorization"] = f"Bearer {api_key}"
    req = urllib.request.Request(url, headers=headers, method="GET")
    with urllib.request.urlopen(req, timeout=timeout_sec) as resp:
        return resp.read()


def _tensor_to_data_uri(image_tensor: torch.Tensor) -> str:
    """Convert first frame of ComfyUI IMAGE tensor [B, H, W, C] into data:image/png;base64,..."""
    arr = image_tensor[0].detach().cpu().numpy()
    arr = np.clip(arr * 255.0, 0, 255).astype(np.uint8)
    pil_img = Image.fromarray(arr)
    buf = io.BytesIO()
    pil_img.save(buf, format="PNG")
    b64 = base64.b64encode(buf.getvalue()).decode("ascii")
    return f"data:image/png;base64,{b64}"


def _bytes_to_tensor(raw_bytes: bytes) -> torch.Tensor:
    pil_img = Image.open(io.BytesIO(raw_bytes)).convert("RGB")
    arr = np.asarray(pil_img, dtype=np.float32) / 255.0
    return torch.from_numpy(arr).unsqueeze(0)


def _comfy_output_dir() -> str:
    if folder_paths is not None and hasattr(folder_paths, "get_output_directory"):
        base = folder_paths.get_output_directory()
    else:
        base = os.path.join(os.getcwd(), "output")
    out_dir = os.path.join(base, "doubao_muse_hub")
    os.makedirs(out_dir, exist_ok=True)
    return out_dir


class DoubaoMuseHubConfig:
    """Configure gateway URL and optional API key for Doubao & Muse Free Media Hub."""

    @classmethod
    def INPUT_TYPES(cls) -> Dict[str, Any]:
        return {
            "required": {
                "base_url": ("STRING", {"default": DEFAULT_BASE_URL, "multiline": False}),
                "api_key": ("STRING", {"default": "", "multiline": False}),
                "timeout_sec": ("INT", {"default": 240, "min": 15, "max": 900, "step": 15}),
            }
        }

    RETURN_TYPES = ("HUB_CONFIG",)
    RETURN_NAMES = ("hub_config",)
    FUNCTION = "make_config"
    CATEGORY = CATEGORY

    def make_config(self, base_url: str, api_key: str, timeout_sec: int) -> Tuple[Dict[str, Any]]:
        return ({"base_url": base_url, "api_key": api_key, "timeout_sec": timeout_sec},)


class DoubaoMuseImageGen:
    """Generate or edit images via Doubao Seedream or Muse (zero API key required)."""

    @classmethod
    def INPUT_TYPES(cls) -> Dict[str, Any]:
        return {
            "required": {
                "prompt": ("STRING", {"default": "", "multiline": True}),
                "model": (["doubao-image", "muse-image", "gpt-image", "compare"], {"default": "doubao-image"}),
                "aspect_ratio": (["1:1", "16:9", "9:16", "4:3", "3:4"], {"default": "16:9"}),
            },
            "optional": {
                "style": ("STRING", {"default": "", "multiline": False}),
                "ref_image_1": ("IMAGE",),
                "ref_image_2": ("IMAGE",),
                "hub_config": ("HUB_CONFIG",),
            },
        }

    RETURN_TYPES = ("IMAGE", "STRING", "STRING")
    RETURN_NAMES = ("image", "local_path", "image_url")
    FUNCTION = "generate"
    CATEGORY = CATEGORY

    def generate(
        self,
        prompt: str,
        model: str,
        aspect_ratio: str,
        style: str = "",
        ref_image_1: Optional[torch.Tensor] = None,
        ref_image_2: Optional[torch.Tensor] = None,
        hub_config: Optional[Dict[str, Any]] = None,
    ) -> Tuple[torch.Tensor, str, str]:
        base_url, api_key, timeout_sec = _normalize_hub_config(hub_config)
        refs: List[str] = []
        if ref_image_1 is not None:
            refs.append(_tensor_to_data_uri(ref_image_1))
        if ref_image_2 is not None:
            refs.append(_tensor_to_data_uri(ref_image_2))

        body: Dict[str, Any] = {
            "model": model,
            "prompt": prompt,
            "aspect_ratio": aspect_ratio,
            "response_format": "b64_json",
        }
        if style.strip():
            body["style"] = style.strip()
        if refs:
            body["images"] = refs

        _, data = _http_json(
            f"{base_url}/v1/images/generations",
            method="POST",
            payload=body,
            api_key=api_key,
            timeout_sec=timeout_sec,
        )
        items = data.get("data") or []
        if not items:
            raise RuntimeError("Doubao/Muse Hub 未返回任何生成图片。")

        tensors: List[torch.Tensor] = []
        first_local = ""
        first_url = ""
        for item in items:
            b64 = item.get("b64_json")
            url = str(item.get("url") or "")
            local_path = str(item.get("local_path") or "")
            if not first_local and local_path:
                first_local = local_path
            if not first_url and url:
                first_url = url
            if b64:
                tensors.append(_bytes_to_tensor(base64.b64decode(b64)))
            elif url.startswith("http://") or url.startswith("https://"):
                tensors.append(_bytes_to_tensor(_http_bytes(url, api_key=api_key, timeout_sec=timeout_sec, base_url=base_url)))

        if not tensors:
            raise RuntimeError("无法从网关响应解析图片字节数据。")
        batch = torch.cat(tensors, dim=0) if len(tensors) > 1 else tensors[0]
        return (batch, first_local, first_url)


class DoubaoMuseVideoGen:
    """Generate videos (T2V / I2V) via Doubao Seedance or Muse with async polling."""

    @classmethod
    def INPUT_TYPES(cls) -> Dict[str, Any]:
        return {
            "required": {
                "prompt": ("STRING", {"default": "", "multiline": True}),
                "model": (["doubao-video", "muse-video"], {"default": "doubao-video"}),
                "aspect_ratio": (["16:9", "9:16", "1:1", "4:3", "3:4"], {"default": "16:9"}),
                "duration": ("INT", {"default": 5, "min": 3, "max": 12, "step": 1}),
                "poll_interval_sec": ("INT", {"default": 5, "min": 2, "max": 30, "step": 1}),
                "max_wait_sec": ("INT", {"default": 360, "min": 30, "max": 1200, "step": 30}),
            },
            "optional": {
                "first_frame": ("IMAGE",),
                "end_frame": ("IMAGE",),
                "hub_config": ("HUB_CONFIG",),
            },
        }

    RETURN_TYPES = ("STRING", "STRING", "STRING")
    RETURN_NAMES = ("video_path", "job_id", "video_url")
    FUNCTION = "generate_video"
    CATEGORY = CATEGORY

    def generate_video(
        self,
        prompt: str,
        model: str,
        aspect_ratio: str,
        duration: int,
        poll_interval_sec: int,
        max_wait_sec: int,
        first_frame: Optional[torch.Tensor] = None,
        end_frame: Optional[torch.Tensor] = None,
        hub_config: Optional[Dict[str, Any]] = None,
    ) -> Tuple[str, str, str]:
        base_url, api_key, timeout_sec = _normalize_hub_config(hub_config)
        body: Dict[str, Any] = {
            "model": model,
            "prompt": prompt,
            "aspect_ratio": aspect_ratio,
            "duration": int(duration),
            "wait": "none",
        }
        if first_frame is not None:
            body["image"] = _tensor_to_data_uri(first_frame)
        if end_frame is not None:
            body["end_image"] = _tensor_to_data_uri(end_frame)

        _, job = _http_json(
            f"{base_url}/v1/videos",
            method="POST",
            payload=body,
            api_key=api_key,
            timeout_sec=timeout_sec,
        )
        job_id = str(job.get("id") or "")
        status = str(job.get("status") or "")
        deadline = time.time() + max_wait_sec

        while status in ("queued", "in_progress") and job_id and time.time() < deadline:
            time.sleep(poll_interval_sec)
            _, job = _http_json(
                f"{base_url}/v1/videos/{job_id}",
                method="GET",
                api_key=api_key,
                timeout_sec=min(timeout_sec, 60),
            )
            status = str(job.get("status") or "")

        if status not in ("completed", "succeeded"):
            err = job.get("error") or f"status={status or 'unknown'}"
            raise RuntimeError(f"视频生成未完成（job_id={job_id}）：{err}")

        video_url = str(job.get("url") or "")
        local_path = str(job.get("local_path") or "")
        if video_url.startswith("http://") or video_url.startswith("https://"):
            out_dir = _comfy_output_dir()
            out_file = os.path.join(out_dir, f"{model}_{job_id or int(time.time())}.mp4")
            raw = _http_bytes(video_url, api_key=api_key, timeout_sec=timeout_sec, base_url=base_url)
            with open(out_file, "wb") as fp:
                fp.write(raw)
            local_path = out_file

        return (local_path, job_id, video_url)


class DoubaoMusePromptEnhance:
    """Expand rough ideas into cinematic Seedream / Seedance prompts via free Doubao/Muse LLM."""

    @classmethod
    def INPUT_TYPES(cls) -> Dict[str, Any]:
        return {
            "required": {
                "rough_prompt": ("STRING", {"default": "", "multiline": True}),
                "target_mode": (["image", "video"], {"default": "image"}),
                "model": (["doubao", "doubao-expert", "deepseek-v4.1-flash", "muse-spark"], {"default": "doubao"}),
            },
            "optional": {
                "hub_config": ("HUB_CONFIG",),
            },
        }

    RETURN_TYPES = ("STRING",)
    RETURN_NAMES = ("enhanced_prompt",)
    FUNCTION = "enhance"
    CATEGORY = CATEGORY

    def enhance(
        self,
        rough_prompt: str,
        target_mode: str,
        model: str,
        hub_config: Optional[Dict[str, Any]] = None,
    ) -> Tuple[str]:
        base_url, api_key, timeout_sec = _normalize_hub_config(hub_config)
        sys_prompt = (
            "你是专业电影级 AI 提示词导演。请把用户的简短想法改写为一段直接可用于"
            + ("图生视频/文生视频（含主体动作、运镜轨迹、光影氛围、节奏）" if target_mode == "video" else "高质量生图（含构图、主体细节、光线材质、镜头景别）")
            + "的中文提示词。只输出最终提示词正文，不要解释。"
        )
        _, resp = _http_json(
            f"{base_url}/v1/chat/completions",
            method="POST",
            payload={
                "model": model,
                "stream": False,
                "messages": [
                    {"role": "system", "content": sys_prompt},
                    {"role": "user", "content": rough_prompt},
                ],
            },
            api_key=api_key,
            timeout_sec=timeout_sec,
        )
        choices = resp.get("choices") or []
        text = ((choices[0].get("message") or {}).get("content") or "").strip() if choices else ""
        return (text or rough_prompt,)


class DoubaoMuseVisionAnalyze:
    """Zero-cost image understanding / OCR / reverse-prompt via Doubao Vision or Muse."""

    @classmethod
    def INPUT_TYPES(cls) -> Dict[str, Any]:
        return {
            "required": {
                "image": ("IMAGE",),
                "mode": (["general", "ocr", "ui", "debug", "diff"], {"default": "general"}),
                "prompt": ("STRING", {"default": "请详细描述这张图片的主体、构图、光线与风格，并给出一句可直接用于复刻生图的中文提示词。", "multiline": True}),
                "model": (["doubao", "doubao-2.1-pro", "muse-spark"], {"default": "doubao"}),
            },
            "optional": {
                "image_2": ("IMAGE",),
                "hub_config": ("HUB_CONFIG",),
            },
        }

    RETURN_TYPES = ("STRING",)
    RETURN_NAMES = ("analysis_text",)
    FUNCTION = "analyze"
    CATEGORY = CATEGORY

    def analyze(
        self,
        image: torch.Tensor,
        mode: str,
        prompt: str,
        model: str,
        image_2: Optional[torch.Tensor] = None,
        hub_config: Optional[Dict[str, Any]] = None,
    ) -> Tuple[str]:
        base_url, api_key, timeout_sec = _normalize_hub_config(hub_config)
        imgs = [_tensor_to_data_uri(image)]
        if image_2 is not None:
            imgs.append(_tensor_to_data_uri(image_2))
        _, resp = _http_json(
            f"{base_url}/v1/vision/analyze",
            method="POST",
            payload={
                "images": imgs,
                "mode": mode,
                "prompt": prompt,
                "model": model,
            },
            api_key=api_key,
            timeout_sec=timeout_sec,
        )
        text = str(resp.get("text") or resp.get("summary") or "").strip()
        return (text,)


NODE_CLASS_MAPPINGS = {
    "DoubaoMuseHubConfig": DoubaoMuseHubConfig,
    "DoubaoMuseImageGen": DoubaoMuseImageGen,
    "DoubaoMuseVideoGen": DoubaoMuseVideoGen,
    "DoubaoMusePromptEnhance": DoubaoMusePromptEnhance,
    "DoubaoMuseVisionAnalyze": DoubaoMuseVisionAnalyze,
}

NODE_DISPLAY_NAME_MAPPINGS = {
    "DoubaoMuseHubConfig": "Doubao & Muse Hub Config",
    "DoubaoMuseImageGen": "Doubao / Muse Image Gen (Seedream)",
    "DoubaoMuseVideoGen": "Doubao / Muse Video Gen (Seedance)",
    "DoubaoMusePromptEnhance": "Doubao / Muse Prompt Director",
    "DoubaoMuseVisionAnalyze": "Doubao / Muse Vision & Reverse Prompt",
}
