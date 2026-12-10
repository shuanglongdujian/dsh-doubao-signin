# 本机数据、安全与服务边界（SECURITY）

本项目（`dsh-doubao-signin`）坚持 **100% 明文开源、零混淆、零第三方 npm 依赖、零远程遥测**。以下说明所有敏感凭据的存储位置、网络去向、路由访问控制及行为边界，便于任何用户直接审计。

## 1. 凭据与本机文件存储

- **全部凭据仅保存在你的本机目录** `~/.dsh/doubao-signin/`（可通过 `DSH_HOME` 自定义），插件不向任何开发者服务器或第三方遥测端点发送 Cookie、Token、设备指纹或对话内容。
- **Windows DPAPI 加密封装**：豆包账号 Cookie 与号池凭据在 Windows 下使用当前系统用户 DPAPI 密封落盘；macOS / Linux 下按 `0600` 权限落盘，目录与文件权限最小化。
- **独立临时浏览器扫码**：扫码登录 / 人工滑块验证仅启动独立临时 Profile 的本机 Chrome/Edge，绝不读取你日常浏览器的密码库、书签或其他网站 Cookie。
- **损坏 JSON 自动留证备份**：加载状态文件（账号池、风控冷却、活动日志）若遇 JSON 损坏，先重命名为 `.broken-<timestamp>` 保留现场，再安全降级初始化，避免静默清空数据。
- **常规只读接口永不回传明文凭据**：`/quota`、`/status`、`/accounts`、`/doctor`、`/activity` 及所有脱敏体检报告均严格按白名单字段构造，绝不返回 Cookie / Token / Authorization。

## 2. 本机 HTTP 路由与网关安全

- **DSH 插件路由（`src/routes.js`）**：
  - 优先执行宿主 `connection.requestRejection` 准入校验；
  - 叠加 `Host`（仅允许 `localhost` / `127.0.0.1` / `::1`）、`Origin` 回环校验与 `Sec-Fetch-Site`（仅允许 `same-origin` / `none`）防 DNS Rebinding 与跨站请求；
  - 所有 JSON 响应附加 `Cache-Control: no-store`，写操作与媒体文件读取均有路径白名单与大小上限。
- **本机 OpenAI / Anthropic / MCP 网关（`src/openai-gateway.js`）**：
  - 默认**关闭**，手动启用后默认仅监听 `127.0.0.1:8793`（仅本机可访问），支持配置 `openaiGatewayKey` Bearer Token 鉴权；
  - 请勿在未加鉴权与反向代理保护的情况下将其直接暴露至公网。

## 3. 上游服务交互与风控合规边界

- **请求目的地固定**：豆包模型、额度与签到请求固定发往 `www.doubao.com`（Muse 可选扩展固定发往 `muse.ai`），不允许通过设置页任意重定向会话凭据。
- **无痕模式默认开启（`ephemeral: true`）**：对话面模型优先走官方 `memory_type=2` 无痕端点，工作面模型在流完结/取消后自动调用删除接口清理云端临时会话；若用户主动关闭无痕（`ephemeral: false`），则按官方云端真会话续接。
- **取消及时止损**：用户在服务端 ACK 后取消或提前断开流时，插件自动发送限时 3 秒的 `/im/message/break_stream_msg` 停止上游继续消耗额度。
- **绝不绕过人机验证**：遇到 `710022004` / `710010702` 滑块或风控验证时，插件立即进入风控冷却/每日计数保护，严格交由用户本人在浏览器完成验证，**不内置任何 CAPTCHA / 滑块自动破解或绕过逻辑**。

## 4. 本机脱敏活动日志（`activity-log.json`）

- 严格按字段白名单记录（`id / ts / day / action / status / summary / accountId / accountLabel / model / detail`），`summary` 与 `detail` 均经凭据行清洗与长度截断；
- 最多保留 200 条且总大小不超过 1 MiB，按北京时间（`Asia/Shanghai`）归日；
- 用户可随时在 DSH 设置页「体检」标签一键筛选异常或清空全部日志。

## 5. 反馈安全问题

如发现本机路由鉴权缺陷、凭据脱敏遗漏或依赖/路径安全问题，请通过 [GitHub Issues](https://github.com/shuanglongdujian/dsh-doubao-signin/issues) 反馈，提交前请先确认截图与日志中不含个人 Cookie 或账号隐私。
