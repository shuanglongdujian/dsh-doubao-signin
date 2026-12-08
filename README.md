# dsh-doubao-signin · 豆包 + Muse 免费多模态算力中台（Free Media Hub）

> **零 API Key、零 Playwright 重依赖、免本地显存** —— 将 **豆包（Seedream 生图 / Seedance 生视频 / 15 对话与工作模型）** 与 **Muse（`muse-image` / `muse-video` / `muse-spark`）** 聚合为统一的 **OpenAI / Anthropic / MCP 算力网关**，开箱即插 **ComfyUI（附赠原生自定义节点包）**、**Claude Code / Cursor（stdio & HTTP MCP）**、**Toonflow / ArcReel / Cherry Studio** 以及 **[DeepSeek Harness](https://github.com/deepseek-ai/deepseek-harness)（DSH）原生插件**。

- 详细外部生态接入配置见 👉 **[docs/integrations.md](docs/integrations.md)**
- 开箱即用 ComfyUI 云端节点包见 👉 **[integrations/comfyui/ComfyUI-Doubao-Muse-Hub/](integrations/comfyui/ComfyUI-Doubao-Muse-Hub/README.md)**

> **⚠️ 重要声明｜仅限学习研究 · 严禁违法用途 · 后果自负**
>
> - **唯一用途**：本项目仅用于**个人学习、技术研究与接口兼容性探索**。
> - **严禁违规**：**严禁用于任何违法犯罪活动、商业牟利/转售、恶意刷量、批量自动化滥用或违反相关平台服务条款的行为。**
> - **责任自负**：使用本项目所产生的一切操作行为、账号封禁/限制风险、数据问题及任何直接或间接法律后果，**均由使用者本人自行全部承担，与本项目作者及贡献者完全无关。**
> - **英文声明 (Notice)**：*This project is provided strictly for personal study and interoperability research. Any unlawful activity, commercial resale, abuse, or Terms-of-Service violation is strictly prohibited. Users assume sole legal and account responsibility for any actions taken with this software; the authors and contributors bear no liability.*

> **🔒 技术公开范围与隐私核查说明**
>
> - **部分核心技术保留（不完全公开）**：为避免底层通信机制与策略被恶意利用，本项目在公开文档与对外说明中**仅公开标准兼容接口、安装用法与插件能力清单，保留部分核心底层实现细节与协议调度机制，不予公开详述。**
> - **敏感信息核查结论**：经排查，本仓库及构建产物**未包含任何真实账号 Cookie、Token、API Key、设备指纹文件、个人路径或个人聊天记录**。运行时凭证仅保存在使用者本机用户目录（`~/.dsh/doubao-signin/`），已被 `.gitignore` 严格隔离。

---

## 一、界面预览 Showcase

| 创作统计与持久化画廊 | 账号额度看板 |
| :---: | :---: |
| ![创作统计与画廊](docs/screenshots/01-studio-gallery.png) | ![账号额度看板](docs/screenshots/02-credits-overview.png) |

| 本机网关（OpenAI / Anthropic / MCP）与防护设置 | 生图/生视频直达 + 15 模型清单 |
| :---: | :---: |
| ![反代网关与运行设置](docs/screenshots/03-gateway-and-settings.png) | ![模型清单](docs/screenshots/04-models-catalog.png) |

---

## 二、核心功能概览

| 入口形态 | 适用对象 | 核心能力 |
|---|---|---|
| **ComfyUI 云端节点包 + 3 套工作流**<br>`npm run install:comfyui` | 正版 ComfyUI 创作者 | 零额外 pip 依赖、零 API Key，附赠 3 套拖入即跑工作流，在 ComfyUI 画布中直接调用 **Seedream 生图 / 多参考图改图、Seedance 首帧图生视频、Muse 生图/生视频与免费提示词润色** |
| **标准 OpenAI / Anthropic / MCP + `/ui` 独立控制台**<br>`http://127.0.0.1:8793/ui` + `scripts/mcp-stdio.mjs` | Claude Code、Cursor、Toonflow、ArcReel、Cherry Studio、Cline | 内置零依赖 Web 控制台（免 DSH 直接扫码登录、一键隐身签到、里程碑领奖与在线试跑），提供 `/v1/images/generations`（Base64 垫图）、`/v1/videos`、`/v1/chat/completions`、`/v1/messages`、HTTP `/mcp` 与零配置 `stdio` MCP；支持 `--host 0.0.0.0 --key` 供 Docker/局域网访问 |
| **DSH 原生插件**<br>模型选择器 + 10 个 Agent 工具 + 设置面板 | DeepSeek Harness 桌面版 / Web / CLI | 安装即接入 `doubao-image` / `doubao-video` / `muse-image` / `muse-video` / `muse-spark` 与 15 个豆包对话/工作模型；内置额度看板、创作画廊、多账号池容灾、四重消费保护与防风控签到 |

### 核心特性
1. **Seedream 生图 & Seedance 生视频直达**：
   - 聊天选择器选中 `doubao-image` / `doubao-video` 或调用工具 `doubao_image` / `doubao_video`，即可文生图、参考图改图、文生视频、首帧图生视频。
   - 自动识别媒体字节类型并下载无水印原图与 MP4 到本机 `~/.dsh/doubao-signin/media/`，在 DSH 聊天窗内联预览和播放。
   - 长耗时视频支持宽限期异步返还 `jobId`、中断后只读续查云端渲染状态（绝不重复扣费），并在完结或失败时发送桌面系统通知（可选 Webhook）。
2. **「创作」统计与持久化画廊**：
   - 无论通过 **DSH 聊天模型选择器**、**Agent 工具** 还是 **本机网关** 生成的图片/视频，都会统一记录到 `~/.dsh/doubao-signin/media-jobs.json` 并按北京时间统计当日创作次数。
   - 在设置页「创作」标签中可直接查看成片预览、进度、取消任务或一键复制路径。
3. **四重消费防护与备用生图降级**：
   - 支持 `dryRun` 预检、`allowSpend` / `allowVideoSpend` 总开关、`minCreditsToKeep` 余额保护底线；
   - 支持配置任意 OpenAI 兼容 `/images/generations` 服务作为备用生图通道（如本机 Magpie）。
4. **默认无痕零留痕体验**：
   - 默认优先启用无痕对话与完结自动清理策略，避免测试与工具调用在账号历史中留存大量记录，并在本地直接拦截处理标题生成等辅助请求（可在设置中关闭无痕以使用服务端连续多轮）。
5. **真逐字流式 + 独立网页中转 + 多账号池**：
   - 支持直连流式与独立浏览器网页中转容灾（不依赖也不强行拉起豆包桌面软件）；支持登记多账号标签、查看各自额度并在异常或限流时自动切换。

---

## 三、详细安装指南（按网络环境任选其一）

### 环境准备
- **DeepSeek Harness（DSH）**：`>= 0.1.0`（完整兼容 `0.2.0` / `0.2.1` / `0.2.2` / `0.2.3-alpha` 等桌面端与 Web 版；若仅使用独立网关，可不装 DSH）
- **Node.js**：DSH 桌面端已内置 Node 与 pnpm，普通用户**无需单独安装全局 Node.js**（若独立运行网关，需 Node `>= 22.19.0`）
- **浏览器**：本机已安装 Chrome 或 Edge（用于扫码登录及可选网页中转）
- **豆包桌面客户端（可选）**：日常对话、生图、生视频及网页签到均**无需安装桌面版**

> **⚠️ 国内网络安装必读**：
> - DSH 官方插件市场对 GitHub 源强制执行 **5 秒 `git ls-remote` 探活**，且自定义索引地址需直连 `raw.githubusercontent.com`。如果你没有给系统/Git 配置代理，直接从 GitHub 源安装容易超时。
> - **最稳的装法**：优先用 **方式 1（本地/离线 `.tgz` 一键安装）**；如果作者已发布 npm 包，则在 DSH「设置 → 插件」直接输入包名 `dsh-doubao-signin` 走国内 `npmmirror` 镜像秒装。

---

### 方式 1：一键安装到 DSH 桌面端（最稳，无需全局 Node，自动启用插件）

> **注意**：直接对 `~/.dsh/profiles/desktop` 手动执行 `pnpm add` **不会**写入 `dsh.profile.bundles`，重启 DSH 后插件不会生效！请使用仓库自带的 `scripts/install-dsh.mjs`（或下方完整脚本），它会自动调用 DSH 内置运行时并完成注册。

#### Windows（PowerShell）

1. 下载本仓库（任选其一）：
   - 有 Git：`git clone https://github.com/shuanglongdujian/dsh-doubao-signin.git`
   - 无 Git：在 GitHub 页面点击 **Code → Download ZIP** 解压（或从 Releases 下载 `dsh-doubao-signin.tgz`）
2. 进入解压后的仓库目录，用 **DSH 自带的 Node** 运行一键安装脚本：
   ```powershell
   cd dsh-doubao-signin
   $dshNode = "$env:USERPROFILE\.dsh\dsh-runtimes\dsh-primary-runtime\dependencies\node\bin\node.exe"
   if (-not (Test-Path $dshNode)) { $dshNode = "node" }
   & $dshNode scripts/install-dsh.mjs
   ```
   *(如果下载的是离线 `.tgz` 文件，也可在任意目录执行 `& $dshNode scripts/install-dsh.mjs --source "C:\path\to\dsh-doubao-signin.tgz"`；需要卸载时加 `--uninstall`。)*

#### macOS / Linux

```bash
git clone https://github.com/shuanglongdujian/dsh-doubao-signin.git
cd dsh-doubao-signin
DSH_NODE="$HOME/.dsh/dsh-runtimes/dsh-primary-runtime/dependencies/node/bin/node"
[ -x "$DSH_NODE" ] || DSH_NODE="node"
"$DSH_NODE" scripts/install-dsh.mjs
```

> 安装完成后，请**完全退出并重启 DeepSeek Harness**，即可在左侧设置栏看到 **「豆包」**，模型选择器顶部会出现豆包系列模型。

---

### 方式 2：通过 DSH 插件市场安装

- **若已发布到 npm（推荐，国内可走淘宝镜像免代理）**：
  1. 打开 DeepSeek Harness → **设置 → 插件（Settings → Plugins）**。
  2. 在手动安装输入框填入 `dsh-doubao-signin` 点击安装，完成后重启 DSH。
- **使用自定义 GitHub 市场索引（需能稳定访问 GitHub 与 `raw.githubusercontent.com`，且本机已安装 Git）**：
  1. 打开 DeepSeek Harness → **插件市场 / Plugin Market** → 添加自定义插件市场索引地址：
     ```text
     https://raw.githubusercontent.com/shuanglongdujian/dsh-doubao-signin/main/market-index.json
     ```
  2. 在市场列表中找到 **「豆包兼容网关与创作研究插件 (`dsh-doubao-signin`)」**，点击安装并重启 DSH。
  3. 若提示 `connection to github.com timed out`（DSH 默认 5 秒探活超时），请改用上方 **方式 1** 本地安装。

---

### 方式 3：独立启动本机网关（不依赖 DSH）

如果你只想给 Cursor、Cherry Studio、Claude Code、Cline 等外部软件提供本机 OpenAI / Anthropic / MCP 接口：

```bash
git clone https://github.com/shuanglongdujian/dsh-doubao-signin.git
cd dsh-doubao-signin

# 启动本机网关（默认监听 http://127.0.0.1:8793）
npm run gateway

# 或自定义端口与访问密钥：
node scripts/gateway.mjs --port 8793 --key your-local-secret
```

*(独立网关会读取 `~/.dsh/doubao-signin/` 下由扫码登录保存的本机凭据；若尚未登录，可先在 DSH 设置里扫码一次，或运行内置登录流程保存凭据。)*

---

## 四、快速上手步骤

### 1. 扫码登录（脱离豆包桌面端可用）
1. 打开 **DSH 设置 → 豆包 → 登录**（或直接在聊天中输入「帮我扫码登录豆包」调用 `doubao_login`）。
2. 点击 **「扫码登录」**，插件会拉起一个独立的受控 Chrome/Edge 窗口展示登录二维码。
3. 使用抖音 / 豆包 App 扫码确认，提示登录成功后即可开始对话、生图与生视频。
   - 如需多账号切换防限流，可在工具参数传入 `label`（例如 `号1`、`工作号`），插件会自动轮询并使用额度最充足的账号。

### 2. 在聊天里生图与生视频
- **推荐用法 1（选择器直达）**：在 DSH 聊天窗口左下角模型选择器中，直接选择 **`豆包 生图 Seedream (doubao-image)`** 或 **`豆包 生视频 Seedance (doubao-video)`**，输入画面描述即可直接出图 / 出视频（注意：若当前模型选的是纯对话模型 `doubao-expert` 等，建议明确要求调用 `doubao_image` / `doubao_video` 工具，避免文字模型仅口头描述）。
- **推荐用法 2（Agent 工具调用）**：在任意对话 Agent 中让它调用 `doubao_image`（支持 `aspectRatio` 比例、`style` 风格、`referenceImagePath` 参考图）、`doubao_video`（支持 `imagePath` 首帧图、`duration` 时长、`wait` 策略）或 `doubao_show_media`（直接内联预览本机媒体文件）。
- **查看与续查**：打开 **DSH 设置 → 豆包 → 创作**，即可查看今日生图/视频统计与画廊预览；未完成的视频任务可直接点 **「续查进度」** 或 **「取消任务」**。

### 3. 每日签到与风控恢复
- **签到（已支持完全免豆包桌面客户端）**：进入 **设置 → 豆包 → 签到**，点 **「查看今日状态」** 或 **「执行每日签到」** 均**无需安装豆包桌面客户端**——插件优先通过本机 Edge/Chrome 隐身无头浏览器通道（零 JS 注入、动态对齐 Chromium Client Hints、平滑鼠标轨迹与官方 `bdms.js` 真签名）直接完成每日签到（平日 +200、周一 +400 额度），并在本机装有桌面端时保留桌面端 CDP 兜底。
- **遇到人机滑块提示**：若提示需要人机验证，在弹出的独立浏览器窗口或网页端完成一次滑块验证后，到 **设置 → 豆包** 点击 **「解除风控冷却」**（或重新「扫码登录」）即可立即恢复，无需干等冷却倒计时。

---

## 五、第三方客户端与 API / MCP 接入示例

### 1. Cherry Studio / Cursor / Cline / Roo Code（OpenAI 协议）
- **API 地址 (Base URL)**：`http://127.0.0.1:8793/v1`
- **API Key**：回环免密可填任意字符串（如设置了 `DOUBAO_GATEWAY_KEY` 则填对应密钥）
- **可用模型**：`doubao-image`、`doubao-video`，以及下方列表中的全部 15 个模型 ID

### 2. Claude Code（Anthropic 协议）
```bash
export ANTHROPIC_BASE_URL="http://127.0.0.1:8793"
export ANTHROPIC_AUTH_TOKEN="local-dev"
```

### 3. 直接调用生图 / 生视频 / MCP 接口示例
```bash
# 1) OpenAI 兼容生图
curl -s http://127.0.0.1:8793/v1/images/generations \
  -H "Content-Type: application/json" \
  -d '{"model":"doubao-image","prompt":"雨后霓虹街道，赛博朋克写实摄影","size":"16:9"}'

# 2) 创建异步视频任务并轮询
curl -s http://127.0.0.1:8793/v1/videos \
  -H "Content-Type: application/json" \
  -d '{"model":"doubao-video","prompt":"海风轻拂的金色麦田，镜头缓慢推进","seconds":5}'

curl -s http://127.0.0.1:8793/v1/videos/<jobId>

# 3) 本机 HTTP MCP 工具清单（POST /mcp）
curl -s http://127.0.0.1:8793/mcp \
  -H "Content-Type: application/json" \
  -d '{"jsonrpc":"2.0","id":1,"method":"tools/list"}'
```

---

## 六、完整配置项与环境变量说明

可以在 **DSH 设置 → 豆包 → 反代网关** 面板中可视化调整后点 **「保存设置」**，或直接编辑 `cordis.patch.yml`：

| 配置项 / 环境变量 | 默认值 | 说明 |
|---|---|---|
| `ephemeral` / `DOUBAO_EPHEMERAL` | `true` (`1`) | 无痕模式（对话面不留记录，工作模型完结自动清理，标题请求本地拦截） |
| `openaiGatewayEnabled` | `true` (patch) | 是否随 DSH 自动开启本机 OpenAI / Anthropic / MCP 兼容网关 |
| `openaiGatewayPort` / `DOUBAO_GATEWAY_PORT` | `8793` | 本机回环网关监听端口（仅绑定 `127.0.0.1`） |
| `openaiGatewayKey` / `DOUBAO_GATEWAY_KEY` | `""` | 可选网关调用密钥（支持 `Authorization: Bearer` 与 `x-api-key`） |
| `allowSpend` | `true` | 是否允许消耗积分进行生图；设为 `false` 后仅放行 `dryRun: true` 预检 |
| `allowVideoSpend` | `true` | 是否允许消耗积分生成视频（可单独锁定防止误扣高额视频积分） |
| `minCreditsToKeep` | `0` | 余额保护底线：剩余总积分 `<=` 此值时自动拦截新的生图/生视频请求 |
| `persistJobs` | `true` | 是否将创作记录与每日统计持久化到 `~/.dsh/doubao-signin/media-jobs.json` |
| `notifyDesktop` | `true` | 长耗时生图或视频渲染完成/失败时发送操作系统桌面通知 |
| `notifyWebhookUrl` | `""` | 可选完结回调 Webhook 地址（仅发脱敏状态摘要，不含任何凭据） |
| `fallbackImageBaseUrl` | `""` | 可选备用 OpenAI 兼容 `/images/generations` 地址（如 Magpie：`http://127.0.0.1:3425/v1`） |
| `fallbackImageModel` | `""` | 备用生图模型名（如 `workbuddy-ai/hy-image-3.5`） |
| `fallbackImageApiKey` / `DOUBAO_FALLBACK_IMAGE_KEY` | `""` | 备用生图通道所需的 API Key（建议优先用环境变量传入） |
| `cdpPort` / `DOUBAO_CDP_PORT` | `9222` | 桌面客户端调试端口（仅桌面签到或启用调试兜底时使用） |
| `relaunchClient` / `DOUBAO_RELAUNCH` | `false` | 端口未开时是否允许自动带调试端口重启豆包桌面客户端 |

---

## 七、Agent 工具列表（9 个）

| 工具名称 | 功能说明 |
|---|---|
| `doubao_image` | 调用 Seedream 生图 / 参考图生图，自动提取原图落盘并在聊天内联预览，支持 `aspectRatio`、`style` 与 `dryRun` |
| `doubao_video` | 调用 Seedance 生成视频 / 首帧图生视频，支持异步 `jobId` 跟踪、只读续查与随时取消，支持 MP4 落盘与内联播放 |
| `doubao_show_media` | 在聊天窗口直接内联展示或播放本机已有图片、视频或音频文件（不消耗云端额度） |
| `doubao_login` | 唤起独立浏览器扫码登录（支持通过 `label` 命名存入多账号池），凭证仅落盘于本机 `~/.dsh/doubao-signin/` |
| `doubao_chat` | 调用统一引擎发起对话（默认无痕、支持全部模型与结构化工具调用适配） |
| `doubao_checkin` | 桌面端日常签到（支持 `dryRun: true` 只读检查今日是否已签，不盲调网页高风险接口） |
| `doubao_status` | 只读环境自检（客户端检测、调试端口连通性、无痕/网关运行状态与今日签到状态） |
| `doubao_quota` | 只读额度概览（套餐积分、活动赠送额度及重置倒计时） |
| `doubao_accounts` | 多账号池管理（查看各账号状态/余额，支持启用、停用与调度选择） |

---

## 八、支持模型清单（2 个创作直达 + 15 个对话/工作模型）

- **创作直达模型（2 个）**：`doubao-image`（Seedream 文生图/图生图）、`doubao-video`（Seedance 文生视频/图生视频）
- **对话模式（2 个，原生无痕优先）**：`doubao`、`doubao-expert`
- **工作模式（13 个，支持完结自动清理）**：`doubao-auto`、`doubao-2.1-lite`、`doubao-2.1-pro`、`deepseek-v4.1-flash`、`qwen4-max`、`kimi-k3.1-pro`、`kimi-k3.1-pro-highspeed`、`kimi-k3`、`glm-5.3`、`glm-5.3-flash`、`deepseek-v4-pro`、`qwen3.8-max`、`qwen3.8-flash`

---

## 九、开发调试、校验与模块概览

```bash
npm test                 # 离线单元测试与集成校验
npm run mount            # Cordis 上下文、工具 Schema、路由与模型挂载实测
npm run check:manifest   # 发布前文件白名单、行尾 LF 与无 BOM 检查
npm run install:dsh      # 一键安装并注册到本机 DSH desktop profile
npm run gateway          # 独立启动豆包 + Muse 免费多模态算力中台（127.0.0.1:8793）
npm run mcp              # 启动标准 stdio MCP 服务（供 Claude Code / Cursor 零配置接入）
```

公开模块概览（底层细节实现已按需收敛）：
```text
index.js                  DSH 插件主入口（模型注册、9 工具、设置页路由与内嵌网关）
scripts/gateway.mjs       独立本机 OpenAI / Anthropic / MCP 兼容网关 CLI
scripts/build-index.mjs   生成并校验 DSH 插件市场索引（market-index.json）
src/doubao-engine.js      核心调度引擎（双通道流式调度、无痕分流、容灾与工具适配）
src/openai-gateway.js     OpenAI / Anthropic / 媒体接口与本机 POST /mcp 协议网关
src/media-jobs.js         生图/生视频任务台账、消费防护开关、备用生图降级与每日统计
src/media.js              媒体提取、字节魔数识别与自动下载落盘
src/notify.js             长耗时创作完结桌面系统通知与可选 Webhook 推送
src/doubao-adapter.js     DSH LLM Provider 适配器
src/protocol.js           模型档案定义、流式帧解析与结构化工具调用状态机
src/hardening.js          请求限流、预算裁剪、熔断器与安全过滤
src/routes.js             DSH 本机设置卡片与媒体/画廊 loopback API 路由
client/doubao-card.js     DSH Web 设置面板与「创作」统计画廊组件
docs/screenshots/         README 展示截图（全部使用脱敏示例数据渲染）
```

---

## 十、常见问题（FAQ）

1. **为什么选中豆包模型对话时，没有打开豆包桌面客户端？**
   - 默认配置 `allowBridgeFallback: false` 且 `relaunchClient: false`，日常对话、生图与生视频优先走本机直连与独立浏览器中转，刻意避免自动弹出豆包桌面软件。
2. **为什么选 `doubao-expert` 让它画图时，出现了「图片无法预览」？**
   - `doubao-expert` 等纯对话模型不会自动启用图片生成技能，有时会文本模仿链接格式。生图请直接在模型选择器切换到 **`doubao-image`**，或在对话里让 Agent 显式调用 **`doubao_image`** 工具。
3. **为什么生成记录没有立刻显示在「创作」页？**
   - 修改配置或升级插件版本后请重启一次 DSH；在 `v1.0.0` 起，聊天选择器、Agent 工具与反代网关生成的图片/视频均已统一记入「创作」画廊并支持点击「刷新画廊」即时刷新。

---

## License

MIT — 本项目**仅限个人学习与兼容性研究使用**；禁止任何违法违规用途，使用者因使用或修改本软件产生的任何后果均与作者无关。
