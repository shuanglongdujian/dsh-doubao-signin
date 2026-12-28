<div align="center">

<img src="icon.png" alt="dsh-doubao-signin" width="84" height="84" />

# dsh-doubao-signin

**在 DeepSeek Harness 里用豆包对话、识图和创作，也可以单独启动本机控制台。**

[快速开始](#快速开始) · [界面预览](#-界面预览) · [接入其他客户端](docs/integrations.md) · [版本下载](https://github.com/shuanglongdujian/dsh-doubao-signin/releases) · [English](README.en.md)

[![CI](https://github.com/shuanglongdujian/dsh-doubao-signin/actions/workflows/ci.yml/badge.svg)](https://github.com/shuanglongdujian/dsh-doubao-signin/actions/workflows/ci.yml)
[![License: MIT](https://img.shields.io/badge/license-MIT-yellow.svg)](LICENSE)

</div>

在 DSH 的模型选择器里选 `doubao-smart` 就可以发起对话。也可以打开本机控制台，用「豆包之眼」提取截图里的文字，或生成图片和视频。设置页里的额度看板能查看账号余量，遇到问题可以先跑「体检」。

> 豆包功能使用你自己的账号。模型可用性和额度取决于账号与上游服务。插件在本机保存登录凭据，模型请求会发送给上游。详见 [数据与安全说明](SECURITY.md)。

## 快速开始

| 你已经在用什么 | 从哪里开始 |
| --- | --- |
| DeepSeek Harness 桌面端 | [安装桌面插件](#安装桌面插件)，在新对话里试一条消息 |
| 浏览器或 ComfyUI | [启动本机控制台](#启动本机控制台)，先试一次截图识字 |

### 安装桌面插件

先启动过一次 [DeepSeek Harness 桌面端](https://github.com/deepseek-ai/deepseek-harness)。扫码登录需要本机的 Chrome 或 Edge 和手机抖音 App。

1. 打开 DSH 的**插件市场**，添加以下自定义索引，搜索 `dsh-doubao-signin` 并安装。
   ```text
   https://raw.githubusercontent.com/shuanglongdujian/dsh-doubao-signin/main/market-index.json
   ```
2. 完全退出并重启 DSH。打开**设置 → 豆包 → 登录 → 扫码登录**，按照弹出的浏览器提示完成登录。
3. 新建对话，在模型选择器里选择 `doubao-smart`，发送「请用一句话介绍你能帮我做什么」。收到正文回复就说明对话已接通。

**使用多个账号**时，在「登录」页继续扫码即可，备注可以留空。用同一账号扫码会刷新原有登录状态。旧版单独保存的登录会显示为「默认账号」。如果已有其他账号，首次显示的默认账号处于停用状态，点「启用并设为优先」即可切换。

**收到 710022004 时**，豆包拒绝了插件请求。点击「查看豆包验证」检查原窗口。有验证提示时请按页面指引操作。若网页能聊天却没有滑块，无需重复发消息。冷却结束后可在 Harness 里测试一次，若仍被拒绝，请暂停尝试并向豆包反馈错误码和时间。「仅清除本地计时」不会改变服务端限制。验证窗口的检测只统计消息框数量，不读取正文，也不代发消息。

**本地工具模式（`:local`）** 由豆包云端生成回复，DSH 在本机执行工具。插件内的豆包模型共用冷却，切换模型不会解除限制。

**清理缓存**可在「设置 → 豆包 → 体检」查看用量并手动执行。清理只针对插件浏览器的可重建缓存，保留登录数据。占用中或包含链接的目录可能跳过。

<details>
<summary>插件市场打不开时，从本地目录安装</summary>

从 [GitHub Releases](https://github.com/shuanglongdujian/dsh-doubao-signin/releases) 下载所需版本的 **Source code (zip)** 并解压，或用 Git 克隆仓库。在解压或克隆后的项目根目录打开终端。

每个版本的 Release 还附带离线包 `dsh-doubao-signin-<版本>.tgz`：可以直接在 DSH 设置页的**官方插件管理器**里从本地文件安装；也可以用脚本 `node scripts/install-dsh.mjs --source <tgz 的完整路径>`（脚本会自动使用 DSH 内置 pnpm 或随 Node 自带的 npm，失败时自动回滚 profile 配置）。

**Windows PowerShell**

```powershell
$dshNode = "$env:USERPROFILE\.dsh\dsh-runtimes\dsh-primary-runtime\dependencies\node\bin\node.exe"
if (-not (Test-Path $dshNode)) { $dshNode = "node" }
& $dshNode scripts/install-dsh.mjs
```

**macOS / Linux**

```bash
DSH_NODE="$HOME/.dsh/dsh-runtimes/dsh-primary-runtime/dependencies/node/bin/node"
[ -x "$DSH_NODE" ] || DSH_NODE="node"
"$DSH_NODE" scripts/install-dsh.mjs
```

找不到 DSH 内置 Node 时，命令会使用系统的 Node.js，需要 22.19.0 或更新版本；从源码目录运行时脚本会自动向上查找 DSH 桌面安装目录旁的 `resources/runtime/primary-runtime/dependencies/pnpm/bin/pnpm.cjs`，找不到时请设置环境变量 `DSH_PNPM_CJS` 指向该文件。不带 `--source` 直接运行脚本默认以 `link:` 方式指向当前解压目录（适合开发调试，移动或删除该目录后插件会失效；日常使用建议 `--source` 传 `.tgz` 或走官方插件管理器）。看到安装完成提示后，完全退出并重启 DSH。卸载时在安装命令末尾加上 `--uninstall`。

</details>

### 启动本机控制台

准备 Node.js 22.19.0 或更新版本，以及 Chrome 或 Edge。从 [GitHub Releases](https://github.com/shuanglongdujian/dsh-doubao-signin/releases) 下载源码 ZIP 并解压，在项目根目录运行：

```bash
npm run gateway
```

保持终端打开，访问 [本机控制台](http://127.0.0.1:8793/ui)。点击**扫码登录豆包**。准备一张只写着「今天天气很好」的测试图片，在「豆包之眼」选择 OCR 模式并上传。页面显示读出的文字就说明识图已接通。接下来可按 [接入说明](docs/integrations.md) 配置 ComfyUI 或其他客户端。

**卡在哪一步？** DSH 用户可以打开**设置 → 豆包 → 体检**，控制台用户可以点击**一键体检**。提交问题时请附上插件版本、使用入口和脱敏体检结果。 [提交反馈](https://github.com/shuanglongdujian/dsh-doubao-signin/issues/new/choose)

如果这个项目帮到了你，欢迎点个 Star，让更多有同样需求的人找到它。 [GitHub 仓库](https://github.com/shuanglongdujian/dsh-doubao-signin)


## 🖼 界面预览

| 创作统计与近期作品 | 账号额度看板与快捷入口 |
| :---: | :---: |
| ![创作统计与画廊](docs/screenshots/01-studio-gallery.png) | ![账号额度看板](docs/screenshots/02-credits-overview.png) |

| 本机网关（OpenAI / Anthropic / MCP）与防护设置 | 智能省流 + 生图/生视频 + 15 云端模型 |
| :---: | :---: |
| ![反代网关与运行设置](docs/screenshots/03-gateway-and-settings.png) | ![模型清单](docs/screenshots/04-models-catalog.png) |

---

## 🧩 能力分层（主力核心 vs 可选扩展）

为保持 DSH 清爽克制，插件严格区分**开箱即用的主力核心**与**按需解锁的可选扩展**——未配置的扩展模型不会刷屏污染模型选择器，也不强插侧边栏重型画布。

### 主力核心（装完即用）

| 模块 | 你能直接用到什么 |
|---|---|
| **`doubao-smart` 智能省流 + 15 云端模型 + 稳定性防护** | 按提问意图、上下文长度（>40K 自动切 300K 长窗）与剩余积分水位自动权衡 `0x` 免费 / `0.01x` 超省流 / `0.46x` 深度代码推理；内置**重复思考循环保护**（静音复读思考不取消正文）、**续聊 `710020202` 自动新建恢复**、**取消生成 3 秒止损停流**与默认**无痕对话** |
| **「豆包之眼」免费视觉理解（8 种模式）** | 让纯文本 DeepSeek 模型零成本看图：支持 `general`（通用）、`ocr`（文字表格）、`ui`（界面审查）、`debug`（报错诊断）、`diff`（多图对比）、`reverse_prompt`（反推提示词）、`translate`（保留排版翻译）、`extract_json`（发票/表格提 JSON），内置 24h **SHA-256 本地缓存** |
| **Seedream 生图 & Seedance 无水印生视频** | 文生图 / 参考图改图 / 批量 `1~4` 张，按 `/rc_gen_image/<hash>` 自动去重并**优先无水印原图（`cgen_wm0`）** + 8 套内置视觉风格预设（电影级 CG / 写实摄影 / 赛博朋克 / 国风水墨 / 动漫等）；文生视频 / 双消息图生视频（I2V）/ **首尾帧过渡视频**，自动换无水印 MP4 直链 |
| **隐身每日签到、全号批量签到与多账号池** | 免豆包桌面客户端，通过隐身无头浏览器官方 `bdms.js` 真签名自动完成每日签到、工作领域任务与累计里程碑（`500 / 2000 / 5000`）一键领完；支持**一键全部账号签到**、**7 天内即将到期额度提醒**与多账号池可视化管理（标签扫码入池 / 优先主力 / 启停 / 清错 / 删除 / 失效自动切号） |
| **三端「一键体检（Doctor）」+ 活动日志 + 胶囊** | 覆盖终端（`npm run doctor`）、DSH「体检」标签（异常项一键修复 + **本机脱敏活动日志**按北京时间归日/仅看异常/一键清空）、`/ui` 与 `doubao_status`；支持**配色切换（跟随宿主 / 深色 / 浅色）**与聊天输入框旁常驻轻量额度/快过期/补签胶囊 |

### 可选扩展（按需配置，默认静默隐藏）

| 扩展 | 怎么开启 |
|---|---|
| **Muse 多模态通道**（`muse-image` / `muse-video` / `muse-spark`） | 在 DSH「设置 → 豆包 → Muse 引擎」登录或导入 Cookie 后自动解锁，支持与 Seedream 同屏 A/B 对比及卡死页自动恢复 |
| **第三生图引擎 `gpt-image`** | 在 DSH「反代网关」或 `/ui` 填写 OpenAI 兼容 `/images/generations` 地址（或切换本机已登录浏览器模式），共用同一份 `~/.dsh/doubao-signin/gpt-image.json`，就绪后自动解锁并加入三引擎 A/B/C 对比 |
| **OpenAI / Anthropic / Vision / MCP 网关** | 在设置页开启 `openaiGatewayEnabled`（保存后约 1.5 秒内自动启停生效）或用 `npx -y --package dsh-doubao-signin doubao-gateway` 独立运行；未手动设 Key 时自动生成/复用 `~/.dsh/doubao-signin/gateway-local-token` 强制鉴权 |
| **ComfyUI 零依赖节点包** | 执行 `npm run install:comfyui -- --comfyui "你的ComfyUI目录"`，零额外 pip 依赖直接接入 5 个云端节点与 3 套拖入即跑工作流 |

---

## 🔌 外部客户端与 API / MCP 接入

完整对接文档（含 Docker / 局域网 / ComfyUI 节点说明）见 **[docs/integrations.md](docs/integrations.md)**。

- **Cherry Studio / Cursor / Cline / Toonflow（OpenAI 协议）**：Base URL `http://127.0.0.1:8793/v1`，Key 填设置页「反代网关」面板复制出来的本地网关密钥（`~/.dsh/doubao-signin/gateway-local-token`；不再接受任意值），模型可用 `doubao-smart`、`doubao-image`、`doubao-video` 及全部豆包模型。
- **Claude Code（Anthropic 协议）**：`ANTHROPIC_BASE_URL=http://127.0.0.1:8793`、`ANTHROPIC_AUTH_TOKEN=` 填同一个本地网关密钥。
- **Claude Code / Cursor（标准 `stdio` MCP，未开网关自动内嵌拉起）**：
  ```json
  {
    "mcpServers": {
      "doubao-muse-hub": {
        "command": "node",
        "args": ["<仓库绝对路径>/scripts/mcp-stdio.mjs"]
      }
    }
  }
  ```

<details>
<summary>展开查看常用 curl 接口示例（生图 / 生视频 / 豆包之眼 / AI 扩写 / 一键体检 / MCP）</summary>

```bash
# 1) 豆包之眼免费识图（8 种模式：general/ocr/ui/debug/diff/reverse_prompt/translate/extract_json）
curl -s http://127.0.0.1:8793/v1/vision/analyze \
  -H "Content-Type: application/json" \
  -d '{"imagePath":"/path/to/screenshot.png","mode":"debug","prompt":"找出图里的报错根因"}'

# 2) 零成本电影级提示词 AI 扩写
curl -s http://127.0.0.1:8793/v1/prompt/enhance \
  -H "Content-Type: application/json" \
  -d '{"prompt":"雨夜赛博朋克橘猫","kind":"image","aspect_ratio":"16:9"}'

# 3) OpenAI 兼容生图 & 异步生视频
curl -s http://127.0.0.1:8793/v1/images/generations \
  -H "Content-Type: application/json" \
  -d '{"model":"doubao-image","prompt":"雨后霓虹街道，电影广角镜头","size":"16:9"}'

curl -s http://127.0.0.1:8793/v1/videos \
  -H "Content-Type: application/json" \
  -d '{"model":"doubao-video","prompt":"海风轻拂的金色麦田，镜头缓慢推进","seconds":5}'

# 4) 只读健康体检 & MCP 工具清单
curl -s http://127.0.0.1:8793/v1/hub/doctor
curl -s http://127.0.0.1:8793/mcp -H "Content-Type: application/json" -d '{"jsonrpc":"2.0","id":1,"method":"tools/list"}'
```
</details>

---

## 🛡 开源透明与安全设计

因为本插件会处理你的个人账号会话，我们把安全边界做成**可验证的硬约束**（详见 [SECURITY.md](SECURITY.md) 与 [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md)）：

1. **全链路明文可审计**：零混淆、零加密黑盒、零外部 npm 依赖，CI 在 Ubuntu / Windows / macOS 三平台自动跑完整单测与前端构建同步校验。
2. **双层本机路由防护**：全部插件 HTTP 路由强制接入 DSH 宿主 `connection.requestRejection` 校验，并拒绝非回环 `Host`、跨站 `Sec-Fetch-Site: cross-site / same-site`、`Origin: null` 与跨站 `Referer`（防 DNS rebinding 与 CSRF）。
3. **凭据本机保存，诊断报告脱敏**。豆包登录凭据保存在 `~/.dsh/doubao-signin/`，Windows 使用 DPAPI 保护。请求豆包时，上游会收到所需的账号会话信息。状态文件损坏时自动备份到 `.broken-<timestamp>`。本机活动日志使用白名单字段并脱敏，最多保留 200 条或 1 MiB。
4. **上传魔数与体积硬上限**：参考图与识图输入强制校验文件头魔数（PNG/JPEG/WebP/GIF/BMP）与 `20 MiB` 上限，杜绝伪装扩展名读取敏感文件。
5. **四重消费防护 + 取消止损**：支持 `dryRun` 预检、`allowSpend` / `allowVideoSpend` 开关、`minCreditsToKeep` 余额保护底线，以及用户中断生成时自动发送 3 秒限时 `break_stream_msg` 停止上游计费。

---

## 🛠 参考手册（工具 · 模型 · 配置 · 模块）

<details>
<summary>1. DSH Agent 工具清单（11 个）</summary>

| 工具名称 | 功能说明 |
|---|---|
| `doubao_vision` | 零成本「豆包之眼」免费视觉理解（8 种模式 + SHA-256 缓存） |
| `doubao_image` | Seedream / Muse / GPT 生图与改图，支持 `count`（1~4）与多引擎 A/B/C 对比 |
| `doubao_video` | Seedance / Muse 文生视频、双消息图生视频与首尾帧过渡，自动换无水印直链与异步续查 |
| `doubao_show_media` | 在聊天窗内联展示或播放本机已有图片、视频、音频（零消耗） |
| `doubao_chat` | 统一引擎对话（支持 `doubao-smart` 与全部模型、默认无痕、工具调用适配） |
| `doubao_login` | 独立浏览器扫码登录，`label` 为可选备注，同一账号再次扫码会刷新凭据 |
| `doubao_checkin` | 免桌面端隐身每日签到（支持 `dryRun: true` 只读检查） |
| `doubao_task` | 查询并领取活动任务、工作领域奖励与 `500 / 2000 / 5000` 里程碑，支持 `all` 一键领完 |
| `doubao_status` | 只读环境自检与 7 维一键体检（Doctor）摘要 |
| `doubao_quota` | 只读额度概览与重置倒计时 |
| `doubao_accounts` | 多账号池管理（查看状态与余额、启用/停用调度） |

</details>

<details>
<summary>2. 支持模型清单（默认 18 个核心模型，扩展按需解锁）</summary>

- **智能路由（默认展示）**：`doubao-smart`（按意图/上下文/余量自动切 0x / 0.01x / 0.46x / 300K）
- **创作直达（默认展示）**：`doubao-image`（Seedream）、`doubao-video`（Seedance）
- **对话模式（2 个，原生无痕优先）**：`doubao`、`doubao-expert`
- **工作模式（13 个，完结自动清理）**：`doubao-auto`、`doubao-2.1-lite`、`doubao-2.1-pro`、`deepseek-v4.1-flash`、`qwen4-max`、`kimi-k3.1-pro`、`kimi-k3.1-pro-highspeed`、`kimi-k3`、`glm-5.3`、`glm-5.3-flash`、`deepseek-v4-pro`、`qwen3.8-max`、`qwen3.8-flash`
- **可选扩展（配置后自动解锁）**：`muse-image`、`muse-video`、`muse-spark`、`gpt-image`

</details>

<details>
<summary>3. 完整配置项与环境变量</summary>

可在 **DSH 设置 → 豆包 → 反代网关** 可视化修改并保存，或编辑 `cordis.patch.yml`：

| 配置项 / 环境变量 | 默认值 | 说明 |
|---|---|---|
| `ephemeral` / `DOUBAO_EPHEMERAL` | `true` (`1`) | 优先使用原生无痕。工作模型完成后尝试用原账号清理本次会话，清理失败时上游可能保留记录。 |
| `autoCheckin` | `true` | 是否在插件启动后自动执行每日签到；设置页开关热生效，无需重启 |
| `hiddenModels` | `[]` | 只影响 DSH 模型选择器里的显示（不隐藏任何模型为默认，不限制网关调用）；可在设置页「模型」里逐个开关 |
| `openaiGatewayEnabled` | `false`（patch 同样为 `false`） | 是否随 DSH 启动本机 OpenAI / Anthropic / Vision / MCP 网关（修改后热生效） |
| `openaiGatewayPort` / `DOUBAO_GATEWAY_PORT` | `8793` | 网关监听端口（默认仅绑定 `127.0.0.1`） |
| `openaiGatewayKey` / `DOUBAO_GATEWAY_KEY` | `""`（自动生成） | 网关访问密钥；留空时自动读写 `~/.dsh/doubao-signin/gateway-local-token` 并强制 Bearer/x-api-key 鉴权，设置页网关面板可复制 |
| `allowSpend` / `allowVideoSpend` | `true` / `true` | 生图 / 生视频消费总开关（关闭后仅放行 `dryRun`） |
| `minCreditsToKeep` | `0` | 余额保护底线（剩余额度 `<=` 此值自动停用创作并触发 `doubao-smart` 省流） |
| `notifyDesktop` / `notifyWebhookUrl` | `true` / `""` | 长任务完结桌面通知与飞书/钉钉/企微/Telegram 汇总推送 |
| `fallbackImageBaseUrl` / `fallbackImageModel` | `""` | 豆包未出图时的备用 OpenAI 兼容生图降级通道 |
| `theme` | `"auto"` | 插件设置面板配色：`auto`（跟随宿主）/ `light`（浅色）/ `dark`（深色） |
| `DOUBAO_THINKING_GUARD` | `"1"`（开启） | 重复思考循环保护开关（设为 `0` 可关闭） |
| `cdpPort` / `relaunchClient` | `9222` / `false` | 可选豆包桌面端调试端口与重启开关（默认不启动桌面端） |

</details>

<details>
<summary>4. 常用开发与排障命令 + 模块结构</summary>

```bash
npm run setup                  # 30 秒接入向导（体检 + 各客户端配置片段）
npm run doctor                 # 终端一键体检（加 --markdown 导出脱敏 Issue 报告，--json 导出 JSON）
npm test                       # 全量 417 项离线单元测试与集成校验
npm run build:client           # 从 client/src/*.js 零依赖组装 client/doubao-card.js
npm run check:client           # 校验前端源码与组装产物字节级同步
npm run check:manifest         # 校验包白名单、cordis.patch.yml、LF 与无 BOM
npm run mount                  # 真实 Cordis 上下文挂载与模型选择器实测
npm run gateway                # 独立启动本机网关与 /ui 控制台
npm run mcp                    # 启动标准 stdio MCP 服务
```

```text
index.js                  DSH 插件主入口（11 工具、模型注册、设置页路由与内嵌网关）
scripts/setup.mjs         30 秒极速上手向导 CLI（doubao-setup）
scripts/doctor.mjs        终端一键体检与脱敏报告导出 CLI（doubao-doctor）
scripts/build-client.mjs  零依赖前端模块组装与同步校验脚本
scripts/gateway.mjs       独立本机 OpenAI / Anthropic / Vision / MCP 网关 CLI
scripts/mcp-stdio.mjs     标准 stdio MCP 服务（自动探测或内嵌拉起网关）
src/smart-router.js       doubao-smart 智能省流路由 & 电影级提示词扩写构造器
src/doubao-vision.js      「豆包之眼」8 模式免费视觉理解与 SHA-256 缓存
src/doctor.js             7 维只读一键健康体检引擎
src/activity-log.js       本机脱敏活动日志（北京时间归日、200 条/1 MiB 上限、仅看异常）
src/error-advisor.js      统一错误码中文翻译与脱敏 Markdown Bug 报告导出器
src/account-pool.js       多账号池管理（优先主力、失效自动切号、脱敏清单）
src/doubao-engine.js      核心双通道流式调度引擎（无痕分流、容灾、工具适配）
src/openai-gateway.js     OpenAI / Anthropic / Vision / Enhance / MCP 兼容网关
src/hub-dashboard.js      独立 /ui Web 控制台（含 AI 扩写、拖拽识图、历史条与 gpt-image 配置）
src/media-jobs.js         生图/生视频台账、四重消费保护、多引擎对比与统计
src/gpt-image-engine.js   可选第三生图引擎（OpenAI 兼容 API + 本机已登录浏览器模式）
src/doubao-checkin.js     免桌面端隐身签到与领奖引擎（含防猛点风控保护）
src/routes.js             DSH 本机设置卡、体检、多账号、gpt-image 与媒体 loopback 路由
client/src/               前端 7 个模块化源码（constants/styles/copy/settings-card/media-ui/capsule/entry）
client/doubao-card.js     自动组装的 DSH classic-script 前端包（设置卡/体检/多账号/内联媒体/胶囊）
```
</details>

---

## ❓ 常见问题（FAQ）

1. **遇到报错、签到 `710010702` 或不知道哪一步卡住了怎么办？**
   - 直接打开 **DSH 设置 → 豆包 → 体检**（或终端运行 `npm run doctor`），系统会自动标出红/黄项并给出**一键修复按钮**；若需提 Issue，点 **「复制脱敏报告」**（或 `npm run doctor -- --markdown`）直接粘贴即可。
2. **为什么模型选择器里默认看不到 Muse 和 `gpt-image`？**
   - 为避免未配置模型刷屏，插件默认仅展示豆包 18 个核心模型（含 `doubao-smart`、`doubao-image`、`doubao-video`）；当你在设置页配置好 Muse 或 `gpt-image` 后，对应模型会自动解锁显示。
3. **上游私有协议会不会失效？**
   - 坦诚说明：豆包网页接口、无水印视频换链与隐身签到均基于上游私有协议，无商业 SLA 承诺。一旦上游改版或触发人机验证，请优先通过「体检」排查并查看最新 Release；欢迎直接提 Issue 或 PR 一起维护！

---

## License

[MIT](LICENSE) — 仅限个人学习、技术研究与兼容性探索使用。
