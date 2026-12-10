<div align="center">

<img src="icon.svg" alt="dsh-doubao-signin" width="76" height="76" />

# dsh-doubao-signin

**把豆包全家桶变成你的免费 AI 算力中台 —— 零 API Key · 零第三方依赖 · 100% 源码透明可审计**

[![Release](https://img.shields.io/badge/release-v1.6.0-5686fe.svg)](CHANGELOG.md)
[![CI](https://github.com/shuanglongdujian/dsh-doubao-signin/actions/workflows/ci.yml/badge.svg)](https://github.com/shuanglongdujian/dsh-doubao-signin/actions/workflows/ci.yml)
[![Node.js >= 22.19](https://img.shields.io/badge/node-%3E%3D22.19.0-brightgreen.svg)](https://nodejs.org/)
[![Zero Dependencies](https://img.shields.io/badge/dependencies-0-blue.svg)](package.json)
[![Tests](https://img.shields.io/badge/tests-417%20passing-22a06b.svg)](test/)
[![License: MIT](https://img.shields.io/badge/license-MIT-yellow.svg)](LICENSE)

[核心卖点](#-为什么选它6-大核心亮点) · [界面预览](#-界面预览) · [30 秒安装](#-30-秒极速安装) · [能力分层](#-能力分层主力核心-vs-可选扩展) · [生态接入](#-外部客户端与-apimcp-接入) · [安全边界](SECURITY.md) · [English](README.en.md) · [更新日志](CHANGELOG.md)

</div>

---

将 **豆包（15 对话/工作模型 · `doubao-smart` 智能省流 · 豆包之眼 8 模式免费识图 · Seedream 无水印生图与 8 套风格预设 · Seedance 无水印生视频 · 隐身每日/全号批量签到与里程碑领奖 · 7 天到期额度提醒）** 封装为轻量克制的 **[DeepSeek Harness](https://github.com/deepseek-ai/deepseek-harness)（DSH）原生插件**，并按需扩展 **OpenAI / Anthropic / MCP 开放网关、`/ui` 独立控制台、Muse / GPT 第三引擎与零依赖 ComfyUI 节点**。

> [!IMPORTANT]
> **开源透明与合规声明**
> - **100% 纯明文开源**：所有服务端、协议适配与前端源码（`src/`、`client/src/`、`scripts/`）均完全公开、零混淆、零远程遥测；你的 Cookie / 设备指纹仅保存在本机 `~/.dsh/doubao-signin/`（Windows DPAPI / `0600` 权限隔离），详见 [SECURITY.md](SECURITY.md)。
> - **仅限学习研究**：本项目遵循 MIT 协议，仅用于个人学习、技术研究与接口兼容性探索，**严禁用于违法违规、商业转售或批量自动化滥用**；遇到人机/滑块验证时严格交由用户手动完成，不提供任何验证码绕过能力；使用风险与合规责任由使用者自行承担。

---

## 🔥 为什么选它？6 大核心亮点

| | |
|---|---|
| **🧠 `doubao-smart` 智能省流 + 硬核稳态引擎**<br/>按提问意图、上下文长度（>40K 自动切 300K 长窗）与余量自动权衡 `0x` 免费 / `0.01x` 省流 / `0.46x` 深度推理；内置**重复思考循环保护**、**续聊 `710020202` 自动新建恢复**与**取消生成 3 秒止损停流**。 | **👁 「豆包之眼」零成本 8 模式免费识图**<br/>让纯文本模型免费看图：支持通用分析、OCR 表格、UI 走查、报错 Debug、多图对比、反推提示词、保留排版翻译与结构化 JSON 提取；内置 24h **SHA-256 秒回缓存**。 |
| **🎨 Seedream 无水印生图 + Seedance 无水印生视频**<br/>按 `/rc_gen_image/<hash>` 跨帧去重并**优先 `cgen_wm0` 无水印原图**，内置 8 套视觉风格预设；支持文生视频、双消息 I2V 与**首尾帧过渡**，自动换取无水印 MP4 直链并在聊天窗直接播放。 | **⚡ 免桌面端隐身签到 + 一键全号签到 + 到期提醒**<br/>无需安装豆包电脑版即可完成隐身每日签到、任务与 `500/2000/5000` 里程碑一键领完；多账号池支持**一键全号批量签到**、失效自动切号，并在总览与输入框胶囊高亮 **7 天内即将到期额度**。 |
| **🩺 三端一键体检 Doctor + 本机脱敏活动日志**<br/>覆盖终端、DSH 设置页与 `/ui`，红/黄项自带一键修复与**脱敏 Issue 报告复制**；内置按北京时间归日的本机活动日志（可筛异常/一键清空，零凭据落盘）及**跟随宿主/深色/浅色**配色切换。 | **🔌 一套账号，打通全生态（零第三方依赖）**<br/>不装 DSH 也能独立运行：自带 `/ui` 控制台、OpenAI/Anthropic 网关（Cursor / Claude Code / Cherry Studio）、标准 `stdio`/HTTP MCP 与零依赖 ComfyUI 节点包。 |

---

## ✨ 架构总览

```mermaid
flowchart LR
  subgraph Entry["使用入口（按需任选）"]
    DSH["DeepSeek Harness 插件<br/>模型选择器 · 11 工具 · 胶囊 · 设置页"]
    UI["独立 Web 控制台 /ui<br/>扫码 · 签到 · 识图 · 试跑 · AI 扩写"]
    EXT["外部客户端<br/>Cursor · Claude Code · Cherry Studio"]
    COMFY["ComfyUI 零依赖节点<br/>5 个云端节点 + 3 套工作流"]
  end

  subgraph Core["主力核心（零依赖 · 默认即用）"]
    SMART["doubao-smart 智能省流<br/>0x 免费 / 0.01x 省流 / 300K 长窗"]
    VISION["豆包之眼 Vision (8 模式)<br/>OCR · UI · Debug · 翻译 · JSON · SHA-256 缓存"]
    MEDIA["Seedream 生图 & Seedance 视频<br/>双消息 I2V · 首尾帧 · 无水印直链"]
    SIGN["隐身签到 · 任务里程碑 · 多账号池<br/>优先主力 + 失效自动切号 + 日报"]
    DOC["三端一键体检 Doctor<br/>CLI · DSH 设置页 · /ui · 脱敏报告"]
  end

  subgraph Opt["可选扩展（配置后自动解锁，默认隐藏）"]
    MUSE["Muse 引擎<br/>muse-image / video / spark"]
    GPT["第三生图引擎 gpt-image<br/>OpenAI 兼容 API / 本机浏览器"]
  end

  DSH --> Core
  UI --> Core
  EXT --> Core
  COMFY --> Core
  Core -. 按需解锁 .-> Opt
```

---

## 🖼 界面预览

| 创作统计与近期作品 | 账号额度看板与快捷入口 |
| :---: | :---: |
| ![创作统计与画廊](docs/screenshots/01-studio-gallery.png) | ![账号额度看板](docs/screenshots/02-credits-overview.png) |

| 本机网关（OpenAI / Anthropic / MCP）与防护设置 | 智能省流 + 生图/生视频 + 15 云端模型 |
| :---: | :---: |
| ![反代网关与运行设置](docs/screenshots/03-gateway-and-settings.png) | ![模型清单](docs/screenshots/04-models-catalog.png) |

---

## 🚀 30 秒极速安装

> **前置条件**：本机有 Chrome 或 Edge 即可（用于扫码登录与隐身签到），**无需安装豆包桌面客户端**；DSH 桌面端自带 Node，无需单独安装全局 Node（独立跑网关需 Node `>= 22.19.0`）。

### 方式 1：一键安装到 DeepSeek Harness 桌面端（最稳 · 国内免代理）

**Windows (PowerShell)：**
```powershell
git clone https://github.com/shuanglongdujian/dsh-doubao-signin.git
cd dsh-doubao-signin
$dshNode = "$env:USERPROFILE\.dsh\dsh-runtimes\dsh-primary-runtime\dependencies\node\bin\node.exe"
if (-not (Test-Path $dshNode)) { $dshNode = "node" }
& $dshNode scripts/install-dsh.mjs
```

<details>
<summary>macOS / Linux 一键安装与卸载命令</summary>

```bash
git clone https://github.com/shuanglongdujian/dsh-doubao-signin.git
cd dsh-doubao-signin
DSH_NODE="$HOME/.dsh/dsh-runtimes/dsh-primary-runtime/dependencies/node/bin/node"
[ -x "$DSH_NODE" ] || DSH_NODE="node"
"$DSH_NODE" scripts/install-dsh.mjs

# 卸载：加上 --uninstall
# 离线 .tgz 安装：加上 --source /path/to/dsh-doubao-signin.tgz
```
</details>

安装后**完全退出并重启 DSH**：左侧设置栏会出现 **「豆包」**，先点 **「登录」→「扫码登录」**，或直接点 **「体检」** 确认所有项目绿灯即可开始使用。

### 方式 2：通过 DSH 自定义插件市场索引安装

打开 DSH → **插件市场** → 添加自定义索引地址（需能访问 `raw.githubusercontent.com`）：
```text
https://raw.githubusercontent.com/shuanglongdujian/dsh-doubao-signin/main/market-index.json
```
*(若遇国内网络 5 秒探活超时，直接使用方式 1 即可秒装。)*

### 方式 3：不装 DSH，独立启动中台 + `/ui` 控制台

```bash
git clone https://github.com/shuanglongdujian/dsh-doubao-signin.git
cd dsh-doubao-signin

npm run setup     # 30 秒接入向导：自动体检 + 打印 Cursor/Claude Code/ComfyUI 现成配置
npm run gateway   # 启动本机网关 http://127.0.0.1:8793（打开 /ui 即可扫码/签到/识图/生图）
```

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
| **OpenAI / Anthropic / Vision / MCP 网关** | 在设置页开启 `openaiGatewayEnabled` 或独立跑 `npm run gateway` / `npm run mcp`；支持 `--host 0.0.0.0 --key`（远程访问强制鉴权） |
| **ComfyUI 零依赖节点包** | 执行 `npm run install:comfyui -- --comfyui "你的ComfyUI目录"`，零额外 pip 依赖直接接入 5 个云端节点与 3 套拖入即跑工作流 |

---

## 🔌 外部客户端与 API / MCP 接入

完整对接文档（含 Docker / 局域网 / ComfyUI 节点说明）见 **[docs/integrations.md](docs/integrations.md)**。

- **Cherry Studio / Cursor / Cline / Toonflow（OpenAI 协议）**：Base URL `http://127.0.0.1:8793/v1`，Key 填任意非空值（如 `local`），模型可用 `doubao-smart`、`doubao-image`、`doubao-video` 及全部豆包模型。
- **Claude Code（Anthropic 协议）**：`ANTHROPIC_BASE_URL=http://127.0.0.1:8793`、`ANTHROPIC_AUTH_TOKEN=local`。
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
3. **凭据零出机、日志零明文、损坏留证备份**：Cookie / 凭据仅存于 `~/.dsh/doubao-signin/`（Windows 走 DPAPI 保护），前端页面永不接触 Cookie 明文；状态文件损坏自动重命名为 `.broken-<timestamp>` 留证；本机活动日志采用白名单字段（最多 200 条 / 1 MiB）且经 `sanitizeUpstreamSnippet` 脱敏，`doctor --markdown` 自动抹除用户路径、设备 ID 与密钥。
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
| `doubao_login` | 独立浏览器扫码登录（传 `label` 独立存入多账号池） |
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
| `ephemeral` / `DOUBAO_EPHEMERAL` | `true` (`1`) | 无痕模式（不留记录、工作模型完结自动清理、标题本地拦截） |
| `openaiGatewayEnabled` | `false`（patch 默认 `true`） | 是否随 DSH 启动本机 OpenAI / Anthropic / Vision / MCP 网关 |
| `openaiGatewayPort` / `DOUBAO_GATEWAY_PORT` | `8793` | 网关监听端口（默认仅绑定 `127.0.0.1`） |
| `openaiGatewayKey` / `DOUBAO_GATEWAY_KEY` | `""` | 可选访问密钥（`--host 0.0.0.0` 远程访问时强制要求） |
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
