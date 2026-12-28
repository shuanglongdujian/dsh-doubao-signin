# 生态接入指南：把豆包 + Muse 免费算力中台接入 ComfyUI / Claude Code / Cursor / Toonflow

本网关默认监听 `http://127.0.0.1:8793`（随 DeepSeek Harness 自动启动，或执行 `npm run gateway` 独立运行），内置独立 Web 控制台 **`http://127.0.0.1:8793/ui`**（免 DSH 直接扫码登录、一键隐身签到、领取里程碑奖励与在线生图/生视频），并将 **豆包（Seedream 生图 / Seedance 生视频 / 15 对话与工作模型）** 与 **Muse（`muse-image` / `muse-video` / `muse-spark`）** 统一封装为标准 **OpenAI API + Anthropic API + HTTP/stdio MCP**。

---

## 1. 接入 ComfyUI（推荐：零显存、零 API Key 跑 Seedream & Seedance & Muse）

1. 一键安装节点与 3 套预设工作流：`npm run install:comfyui -- --comfyui "你的ComfyUI目录"`（或手动复制 `integrations/comfyui/ComfyUI-Doubao-Muse-Hub` 到 `ComfyUI/custom_nodes/`）。
2. 无需额外安装任何 pip 包（仅依赖 Python 标准库与 ComfyUI 自带的 `torch`/`numpy`/`Pillow`）。
3. 启动算力中台：`npm run gateway` 并打开 `http://127.0.0.1:8793/ui` 扫码登录（或开启 DSH 设置页中的反代网关）。
4. 重启 ComfyUI，可直接把 `workflows/` 下 3 个 JSON 拖入画布开跑，或右键画布 → **`Doubao & Muse Hub (Free)`**：
   - `Doubao / Muse Image Gen (Seedream)`：支持接 `LoadImage` 节点的 `IMAGE` 作为参考图（自动 Base64 传输）。
   - `Doubao / Muse Video Gen (Seedance)`：支持接 `IMAGE` 作为首帧图生视频，自动异步轮询并下载 MP4 到 `ComfyUI/output/doubao_muse_hub/`。
   - `Doubao / Muse Prompt Director`：免费大模型自动润色中/英文分镜提示词。

> **如果 ComfyUI 跑在 Docker 或局域网另一台机器上**：
> ```powershell
> node scripts/gateway.mjs --host 0.0.0.0 --port 8793 --key sk-your-lan-secret
> ```
> 然后在 ComfyUI 的 `Doubao & Muse Hub Config` 节点里填入宿主机 IP（例如 `http://192.168.1.10:8793`）和相同的 `api_key`（非回环绑定强制要求密钥鉴权）。

---

## 2. 接入 Claude Code / Cursor / Windsurf / Cline（标准 MCP）

### 方式 A：`stdio` MCP（最省心，未启动网关时会自动在进程内拉起）

在客户端的 `mcpServers` 配置中添加：

```json
{
  "mcpServers": {
    "doubao-muse-hub": {
      "command": "node",
      "args": ["<你的仓库绝对路径>/scripts/mcp-stdio.mjs"]
    }
  }
}
```

暴露工具清单：
- `doubao_vision`：零成本「豆包之眼」免费识图（OCR / UI 审查 / 报错诊断 / 多图对比 / 反推提示词，带 SHA-256 缓存）
- `doubao_image`：Seedream / `muse-image` / `gpt-image` 文生图、参考图改图、批量与多引擎对比、自动无水印落盘
- `doubao_video`：Seedance / `muse-video` 文生视频、首帧/首尾帧图生视频、无水印直链落盘、按 `jobId` 续查/取消
- `doubao_media_jobs`：查看任务队列与今日生图/生视频统计
- `doubao_hub_status`：检查中台就绪状态与可用创作模型

### 方式 B：HTTP MCP（当网关已在 `127.0.0.1:8793` 运行）

- Endpoint：`http://127.0.0.1:8793/mcp`（POST JSON-RPC 2.0）
- 状态自检：`GET http://127.0.0.1:8793/v1/hub/status`
- 一键体检：`GET http://127.0.0.1:8793/v1/hub/doctor`（或终端执行 `npm run doctor`）

---

## 3. 接入 Toonflow / ArcReel / dsh-video-director / Cherry Studio（OpenAI 协议）

凡是支持自定义 OpenAI 兼容端点的工作台或软件，按如下填写即可直接白嫖豆包与 Muse 免费算力：

- **Base URL**：`http://127.0.0.1:8793/v1`
- **API Key**：填写设置页「反代网关」面板复制出来的本地网关密钥（`~/.dsh/doubao-signin/gateway-local-token`），或自己配置的 `--key` / `DOUBAO_GATEWAY_KEY`；不再接受任意非空值
- **生图模型**：`doubao-image`（豆包 Seedream）、`muse-image`（Muse 生图）
- **生视频模型**：`doubao-video`（豆包 Seedance）、`muse-video`（Muse 生视频）
- **对话/编剧模型**：`doubao`、`doubao-expert`、`deepseek-v4.1-flash`、`muse-spark` 等全部可用模型

---

## 4. 直接用 API 传 Base64 参考图与异步生视频

```bash
# 1) 查看中台健康与模型能力
curl -s http://127.0.0.1:8793/v1/hub/status

# 2) 生图（支持本地路径、HTTP URL 或 data:image/png;base64,... 参考图，并可返回 b64_json）
curl -s http://127.0.0.1:8793/v1/images/generations \
  -H "Content-Type: application/json" \
  -d '{
    "model": "doubao-image",
    "prompt": "赛博朋克雨夜东京街角，电影广角镜头",
    "aspect_ratio": "16:9",
    "response_format": "b64_json",
    "images": ["data:image/png;base64,<你的参考图Base64>"]
  }'

# 3) 创建异步视频任务并轮询
curl -s http://127.0.0.1:8793/v1/videos \
  -H "Content-Type: application/json" \
  -d '{
    "model": "muse-video",
    "prompt": "镜头缓缓推进，风吹起霓虹灯下的雨丝",
    "aspect_ratio": "16:9",
    "duration": 5,
    "wait": "none"
  }'

curl -s http://127.0.0.1:8793/v1/videos/<jobId>
```
