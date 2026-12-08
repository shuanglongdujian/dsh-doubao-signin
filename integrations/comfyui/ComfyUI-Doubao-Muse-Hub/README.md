# ComfyUI-Doubao-Muse-Hub

零 API Key、零额外 Python 依赖的 **ComfyUI 云端节点包**，直接连接本机 `dsh-doubao-signin` 免费多模态算力中台（`http://127.0.0.1:8793`），在正版 ComfyUI 里白嫖 **豆包 Seedream 生图 / Seedance 生视频** 与 **Muse 生图 / 生视频 / Spark**。

## 安装（30 秒）

1. 一键安装：在插件仓库运行 `npm run install:comfyui -- --comfyui "你的ComfyUI路径"`（或直接把本文件夹 `ComfyUI-Doubao-Muse-Hub` 复制到 `ComfyUI/custom_nodes/`）。
2. 无需安装任何额外 pip 依赖（仅使用 Python 标准库与 ComfyUI 自带的 `torch`/`numpy`/`Pillow`）。
3. 启动算力中台：在 DeepSeek Harness 设置页开启「反代网关」，或独立运行 `npm run gateway` 并打开 **`http://127.0.0.1:8793/ui`** 完成扫码登录与免客户端签到（完全无需装 DSH）。
4. 重启 ComfyUI，直接把 `workflows/` 目录里的 3 套现成工作流拖进画布即可开跑：
   - `workflows/01-prompt-enhance-and-image.json`（豆包提示词润色 → Seedream/Muse 文生图）
   - `workflows/02-reference-image-to-image.json`（LoadImage 参考图垫图/风格迁移 → Seedream/Muse）
   - `workflows/03-first-frame-to-video.json`（LoadImage 首帧 + 运镜提示词润色 → Seedance/Muse 图生视频）
   也可右键画布 → **`Doubao & Muse Hub (Free)`** 手动添加 4 个节点：
   - **Doubao & Muse Hub Config**：配置网关地址（默认 `http://127.0.0.1:8793`）与可选 API Key（Docker / 局域网部署时填写）。
   - **Doubao / Muse Prompt Director**：用免费豆包 / Muse 大模型把一句话润色成电影级提示词。
   - **Doubao / Muse Image Gen (Seedream)**：文生图 & 多参考图改图（直接连接 ComfyUI `LoadImage` 节点的 `IMAGE` 输出，自动 Base64 传输）。
   - **Doubao / Muse Video Gen (Seedance)**：文生视频 & 首帧图生视频（支持接 `IMAGE` 首帧，异步轮询不卡死，自动下载 MP4 到 `ComfyUI/output/doubao_muse_hub/`）。
