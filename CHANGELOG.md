# Changelog

All notable changes to `dsh-doubao-signin` are documented in this file.

## [1.7.7] - 2026-12-29

### Fixed
- Parse Doubao's 2026-12 media blocks: SSE `patch_op` → `content_block[block_type=10084].content.rich_media_layout_block.media[].creation.image` (and message-list 10084 `content` JSON string `{"media":[{"creation":...}]}`), plus `block_type=10010` `images[].full_size_url` arrays. Previously only the old `creation_block.creations[]` shape was recognized, so real image/video responses always reported `媒体=0` even though the SSE carried `rc_gen_image` URLs and the image was actually generated.
- Skip the watermarked preview wrapper `gen_image_block` (block 10010) in streaming SSE, emitting only the single watermark-free original from block 10084 (`image_ori_raw`); message-list dedupe still prefers the highest-quality URL.
- Regression coverage for the real 10084/10010 block shapes and wrapped SSE frames (full suite now 566 tests).

## [1.7.6] - 2026-12-29

### Fixed
- Doubao image/video generation is async upstream: the SSE first round often only returns the completion claim text ("已生成……") and the real image/video appears later in the conversation. When no media was emitted and the reply reads as a creation-completion claim (or a pending/notice), the engine now polls the conversation message list (up to 180s images / 600s videos) and streams the finished media into the chat. Previously the poll never triggered for completion-claim replies, the ephemeral conversation was deleted ~250ms later, and generated media was silently lost.
- Polling trigger is limited to `doubao-image` / `doubao-video` skills (and explicit skill options), so ordinary chat models that merely say "已生成" are unaffected; clarifying replies ("你想生成什么内容……") never poll.

## [1.7.5] - 2026-12-28

### Added
- Gateway API key management: when `openaiGatewayEnabled` is on without an explicit key, the plugin generates or reuses a local token in `~/.dsh/doubao-signin/gateway-local-token` (mode `0600`) and enforces Bearer / x-api-key auth. The token is displayed with a one-click copy button in Settings → Gateway.
- New regression suites (`engine-fixes`, `frontend-fixes`, `gateway-fixes`, `security-fixes`, `integration-regression`, `audit-fixes-v175`); total test suite now covers 558 tests.

### Changed
- `openaiGatewayEnabled` remains `false` by default (aligned between `DEFAULTS` and `cordis.patch.yml`); `autoCheckin` stays `true` to preserve v1.7.4 behavior and now reacts to the settings toggle without a restart. `hiddenModels` defaults back to `[]` so upgrading does not hide models used by existing sessions.
- Gateway runs under a hot-reload controller: toggling `openaiGatewayEnabled` or changing port/key/whitelist settings starts or stops the listener within ~1.5s without restarting DSH, and closes all connections on dispose. `hiddenModels` (model-picker visibility) no longer affects the gateway or triggers gateway restarts.
- Prompt budget now scales with model context (`contextWindow * 3`, clamped between 120,000 and 600,000 characters, or explicit `promptMaxChars`) instead of truncating at 32K. `applyPromptBudget` keeps the leading `[系统设定]` block plus recent turns.
- LLM failures now carry host-standard `failure.code` values (`SERVER`, `TIMEOUT`, `ABORTED`, `RATE_LIMIT`, `ACCOUNT_SIGN_IN_REQUIRED`, etc.) for proper host retry/routing decisions, while preserving the original plugin code on `error.engineCode` and upstream code on `error.upstreamCode`. `RATE_LIMIT` (including 710022004 risk cooldowns) is excluded from automatic retries to avoid worsening risk-control cooldowns.
- README updated for `npx` gateway commands, local token auth, and official plugin manager / `.tgz` installation.

### Fixed
- Settings panel: atomic save merge with full field whitelist, draft preserved on save failure with visible error, `subscribe`/`useSyncExternalStore` reactivity without `savedAt` churn, stable entry registration, 5-column Models table layout, and working check-in capsule action (`can_sign`).
- `cleanForWire` no longer wipes ordinary long system prompts or text containing `operating mode` / `AGENTS.md`; it only strips exact host wrapper tags and specific runtime lines.
- Local tool models (`:local`) cannot bypass `includeLocalModels: false` or `modelIds` whitelists via `:local` suffixes; explicit cloud model aliases still resolve to allowed canonical models. Gateway visibility/calls are controlled solely by `includeWorkModels` / `includeLocalModels` / `openaiGatewayModelIds`; `hiddenModels` only hides entries in the DSH model picker, so hidden `doubao` / `doubao-expert` no longer cause gateway 404s.
- Gateway SSE/non-stream timeouts now emit terminal error frames + `[DONE]` and end (or HTTP 504 for non-stream) instead of hanging forever on stalled generators.
- `outputTokens` in adapter streams now accumulates across close blocks instead of resetting to 0.
- Doubao engine cancellation vs timeout are distinguished; Pacer queueing is cancellable with late-lock release; direct fetch and CDP/signer streams abort on timeout and early exit; native ephemeral SSE throws immediately on 710012001/710012002 without waiting for EOF.
- Account pool marks failing accounts in an in-memory cooldown and skips them during failover instead of retrying a broken preferred account; `:local` responder continues bounded post-stream polling instead of exiting at `seq===0`.
- Signer reads HttpOnly cookies via CDP `Network.getCookies` with strict fallback validation; check-in CDP clients are constructed with valid page `webSocketDebuggerUrl`s and closed in `finally`.
- Browser relay (`src/browser-relay.js`) picks a free port when the default port is occupied, reuses instances owned by the plugin, tracks child processes without leaving detached orphans, and closes owned browsers via `closeBrowserRelay()` on plugin dispose.
- `scripts/install-dsh.mjs`: resolves DSH-bundled `pnpm.cjs` or falls back to running Node's own `npm-cli.js` via `process.execPath` (no Windows `pnpm.cmd` `EINVAL`), adds `--` separator and source/profile validation, writes profile manifests atomically with rollback on failure, and makes `--dry-run` non-mutating and honest in output.
- `scripts/install-dsh.mjs` now also locates DSH Desktop's bundled `pnpm.cjs` next to a custom installation directory when invoked from plain system Node (previously it fell back to npm, which cannot install profiles containing existing `link:` dependencies).
- `scripts/build-index.mjs`: validates with `parseMarketIndex` in memory before atomically replacing the output file, supports asar module paths, and provides a non-empty English fallback.

### Security
- Media downloads only attach cookies to HTTPS URLs under trusted Doubao domains, re-verify cookies/SSRF on every manual redirect hop (max 3), and enforce streamed size caps.
- Reference image uploads/URLs enforce SSRF blocking (private/loopback IPs) and strict real-image magic-byte checks (PNG/JPEG/WebP/GIF where required).
- Muse network decompression caps output size (`maxOutputLength`) to block zip bombs; Muse media downloads and API calls also follow the cookie-domain allowlist.
- Gallery file deletion only unlinks non-symlink files inside the realpath of the primary media directory; files from extra external scan directories are only removed from the gallery index.
- Muse and gpt-image credential files are persisted with `0o600` permissions. Changing GPT `baseUrl` clears the saved `apiKey` unless a new key is explicitly supplied, and non-HTTPS endpoints (except loopback) refuse to send Bearer keys. ComfyUI custom nodes only send the gateway Bearer key to the matching gateway origin.
- `scripts/mcp-stdio.mjs` refuses to forward credentials/requests to non-loopback gateways unless explicitly allowed over HTTPS, and verifies `/health` identity before forwarding.
- `scripts/mcp-stdio.mjs` reuses `~/.dsh/doubao-signin/gateway-local-token` for loopback gateways when no `--key` is given, and wraps non-JSON-RPC gateway responses (including 401) into proper JSON-RPC errors with an actionable hint.
- Plugin HTTP routes declare explicit `auth: 'required'` and rely on the host webServer's pre-handler admission (`peer`) plus loopback checks without re-reading an uninjected `ctx.connection` (which previously threw `without inject` and returned 503 for `/accounts`, `/quota`, `/login/*`); `/media` verifies realpath ownership against registered media jobs/scan directories.
- Login browser: always probes the port in `DevToolsActivePort` (including a reused stale file) instead of timing out, terminates the whole spawned browser process tree on Windows/POSIX so profile locks cannot linger, gives auxiliary cookies a short grace period before closing, and incomplete local cookies no longer mark an account as upstream risk-flagged or trip the circuit.
- Gateway listen failures (e.g. port already in use) clear the fingerprint and retry with backoff instead of leaving the gateway permanently stopped; the Hub dashboard login button is wired to the shared login session and recognises the `success` phase.
- `createLoginSession` isolates notification-hook failures so a failing `onResult` cannot turn a successful login into an error; a failed cancel request surfaces an error with retry guidance instead of leaving the panel stuck on "waiting".

## [1.7.4] - 2026-12-27

### Added
- Model visibility switches now cover cloud creative models too: every row in the Models tab (doubao-smart, doubao-image, doubao-video, Muse, gpt-image) has a show switch, hidden via the same `hiddenModels` list.

### Changed
- Slimmer settings panel: 8 tabs are reduced to 4 primary tabs (Credits, Login, Models, Gateway); Doctor, Media, Check-in & Tasks and Muse are folded under a "More" toggle.
- The Models tab drops two verbose hint paragraphs and keeps a single line.

## [1.7.3] - 2026-12-27

### Fixed
- Settings switches in the DSH panel now actually save. The plugin exports a schemastery `Config` schema with volatile fields, so DSH's configForms exposes `settingsScope` and `settings.mutate` accepts edits (previously every save was a silent no-op). `apply()` reads the live config reference and unwraps volatile values, so changes take effect without restarting the plugin.
- Per-model visibility switches (v1.7.2) now work end to end: hidden models disappear from the DSH model picker as soon as the list is refreshed.

## [1.7.2] - 2026-12-27

### Added
- Per-model visibility switches in Settings → Doubao → Models. Turning a model off hides it (and its `:local` variant) from the DSH model picker via the new `hiddenModels` config; the catalog in Settings still lists it so it can be turned back on.

### Fixed
- Standalone gateway `/ui` dashboard rendered a broken inline script (issue #3): `\/` inside the template string was unescaped to `/`, causing a SyntaxError that stopped every button and status poll. Escaped as `\\/` with a regression test.

## [1.7.1] - 2026-12-23

### Fixed
- CDP page requests now use the page's own web fingerprint again (`s_v_web_id`, `__tea_cache_tokens_497858.web_id`, `pc_version`, `web_platform=browser`, `os`, `tz_name`) and wait for it before sending. Falling back to the device identity (`verify_<deviceId>`, `desktop`, `2.38.16`) made the query contradict the page and triggered 710022004 on every request.
- Isolate the account-risk memory test from the local account pool so the suite no longer depends on how many accounts are enabled on the machine.

### Changed
- Verification observes the official Doubao page and reports whether a challenge actually appeared instead of assuming 710022004 always means a slider.
- Risk and rate-limit errors now say the request was blocked, and only claim a slider when the page really shows one.

## [1.7.0] - 2026-12-23

### Added
- The Doctor panel reports browser cache usage and can clear rebuildable data on demand. It skips linked directories and preserves sign-in files.
- Check-in and task controls share one tab. A separate toggle controls the visibility of local models.

### Fixed
- Verification uses a dedicated browser window and checks the selected account before saving. Closing a window alone cannot confirm verification.
- Keep check-in and conversation cleanup tied to the originating account. Failed cleanup may leave a copy in the upstream history.
- Discard stale verification responses, handle client disconnects and prevent duplicate text from overlapping stream events or final summaries.
- Use a single package version for the dashboard, gateway and MCP server.

## [1.6.3] - 2026-12-15

### Fixed
- Prefer PowerShell 7 when installed, allow extra time for a cold start, and send Windows credential requests one line at a time.
- When Windows credential encryption is enabled and fails, cancel the save and keep the existing login file intact.

## [1.6.2] - 2026-12-15

### Fixed
- Show the previously saved default Doubao account alongside other accounts. When another account is already configured, the default stays disabled until explicitly enabled.
- Isolate new QR sign-ins in separate browser profiles. Scanning the same account refreshes its session, and duplicate labels no longer overwrite another account.
- Ignore stale sign-in results after cancellation and refresh the settings panel when switching accounts.
- Preserve manual account disabling and prevent failed account requests from falling back to an unrelated browser session.

## [1.6.1] - 2026-12-11

### Added
- **Muse Direct Stateless Proxy via Meta OAuth Device Flow (`src/muse-direct.js`, `src/muse-net.js`)**: Pure Node.js RFC 8628 OAuth Device Flow (`https://auth.meta.com/oidc/device/authorization/` → `POST https://api.meta.ai/muse-code/key` → `LLM|...` key) + automatic `~/.config/muse/auth.json` sync + multi-account pool, enabling **zero-dialog-box** direct streaming to `https://api.meta.ai/v1` with native `tool_calls`, `reasoning_content`, 1M context (`muse-spark-1.3-contributor`, `muse-spark-1.3`, `muse-wonder-1.0`, `muse-ember-1.0`), and `muse-image-1.0` direct image generation.
- **Muse Ephemeral Hatch Auto-Clean & 1-Click Thread Cleanup (`src/muse-hatch.js`, `src/muse-engine.js`)**: Automatically deletes/archives temporary Hatch side-chat sessions strictly after media downloads complete, falls back to reusing 1 pinned scratch slot if a VM disables deletion, sends `/chat/cancel` on abort, and adds 1-click 「清理副对话」 in DSH Settings (strictly protecting `is_primary === true` main chat).
- **Context Window Presets & Custom Size (Issue #2, `src/doubao-adapter.js`, `client/src/settings-card.js`)**: Added `contextWindowPreset` (`auto` / `64k` / `128k` / `200k` / `256k` / `300k` / `custom`), `contextWindowCustom`, and safe upstream ceiling clamping (Doubao chat 128K / 2.1 256K / work models 300K / Muse Direct 1M) with optional experimental override toggle and clear model ceiling labels.
- **Refreshed Doubao Avatar Icon (`icon.png`, `icon.svg`, `client/src/media-ui.js`)**: Updated README, DSH Marketplace inline SVG icon, and DSH Settings sidebar icon to the circular Doubao avatar.

### Fixed
- **Relative Media Path Truncation & ENOENT Cards (Issue #1, `client/src/media-ui.js`)**: Rewrote `MEDIA_REFERENCE_RE` to skip relative paths and remote URLs without slicing `/video/out/...`, limited 「豆包视频 / 豆包生图」 titles strictly to Doubao tool outputs, added lightweight `HEAD` existence verification to auto-hide non-existent prose paths, and added 1-click 「打开目录 / 打开所在文件夹」 fallback controls.
- **Focused Quick-Start Docs & Market Index (`README.md`, `README.en.md`, `scripts/build-index.mjs`)**: Streamlined onboarding for DSH Desktop and standalone `/ui`, and removed the obsolete `needs-doubao-client` label.

## [1.6.0] - 2026-12-10

### Added
- **Smart Cost-Aware Router (`doubao-smart`, `src/smart-router.js`)**: Automatically selects between `0x` free, `0.01x` economical, `0.46x` deep-reasoning, and `300K` long-context models by prompt intent, context length, and remaining credits; wired end-to-end across DSH picker, `DoubaoEngine`, and OpenAI/Anthropic gateway.
- **Engine Reliability Guardrails (`src/hardening.js`, `src/doubao-engine.js`, `src/conversation-store.js`)**:
  - **Repeated-Thinking Loop Guard** (`DOUBAO_THINKING_GUARD`): Silences runaway repetitive reasoning chunks without cancelling upstream so final answers & tool calls still succeed.
  - **Stale Continuation `710020202` Auto-Recovery**: Automatically clears a rejected stateful `conversation_id` and retries once with full history when no output has been emitted yet.
  - **Stop-Generation on Cancel**: Sends a bounded 3-second `POST /im/message/break_stream_msg` (`cmd: 2240`) on abort/early consumer exit after ACK to stop unnecessary upstream credit consumption.
  - **Corrupt JSON Safe Backup & Pacing Jitter**: Renames unreadable local state JSON files to `.broken-<timestamp>` instead of silently discarding data, and adds optional randomized `jitterMs` on `Pacer`.
- **Watermark-Free `cgen_wm0` Dedup & 8 Built-in Style Presets (`src/media.js`, `src/media-jobs.js`)**: Filters `-cthumb` / UI icons, deduplicates by `/rc_gen_image/<hash>` across frames preferring `cgen_wm0` originals over `cgen_lwm3`, and expands 8 built-in `STYLE_PRESETS` (`cinematic-cg`, `photorealistic`, `cyberpunk`, `chinese-ink`, `anime`, `3d-isometric`, `minimal-editorial`).
- **7-Day Expiring Credits Alert (`src/quota.js`, `client/src/capsule.js`, `client/src/settings-card.js`)**: Computes and highlights incentive credits expiring within 7 days in both the DSH composer capsule and Overview panel.
- **Visual Multi-Account Pool & Batch Check-in (`src/account-pool.js`, `src/routes.js`, `POST /plugins/dsh-doubao-signin/checkin/all`)**: Full pool management (labeled QR login, set preferred primary, enable/disable, clear errors, delete) plus 1-click sequential batch check-in across all enabled accounts with in-flight re-entrancy guard.
- **Local Redacted Activity Log (`src/activity-log.js`, `GET/POST /plugins/dsh-doubao-signin/activity`)**: Beijing-day grouped local log (capped at 200 entries / 1 MiB, strict field whitelist, zero secrets) rendered in the DSH Doctor tab with "Errors only" filter and 1-click clear.
- **Explicit Panel Theme Mode (`auto` | `light` | `dark`)**: Header toggle persisted via `settingsScope` + `localStorage` fallback.
- **Zero-Cost Prompt Enhancer (`POST /v1/prompt/enhance` & MCP `doubao_enhance_prompt`)** & **2 New `doubao_vision` Modes** (`translate` and `extract_json`, 8 modes total, plus `getVisionCacheStats()`).
- **Unified Error Advisor, Redacted Bug Report Export & CLI Setup Wizard (`src/error-advisor.js`, `scripts/setup.mjs`)**: 1-click 「复制脱敏报告」 across DSH Doctor, `/ui`, and `npm run doctor -- --markdown`; interactive `npm run setup`.
- **DSH Market & Open-Source Governance Docs**: Added `screenshots.json`, `SECURITY.md`, `README.en.md`, `THIRD_PARTY_NOTICES.md`, and `.github/ISSUE_TEMPLATE/{bug_report,feature_request}.yml`; redesigned `README.md` for transparent open-source positioning.

### Fixed
- Upgraded cross-frame `cgen_lwm3` images to watermark-free `cgen_wm0` in `DoubaoEngine` without duplicate downloads.
- Counted `nativeEphemeral` thinking chunks in `emittedThinking` for accurate `reasoningTokens` reporting.
- Short-circuited `710020202` continuation retries before CDP fallback and reset stream state cleanly on retry.
- Deduplicated identical quota windows across sections to prevent double-counting `expiringSoon`.
- Formatted activity log timestamps in Beijing time (`Asia/Shanghai`) to match Beijing-day headers, synced batch check-in results on the Accounts tab, and refreshed activity logs from Overview quick-Doctor buttons.

## [1.5.0] - 2026-12-09

### Added
- **「豆包之眼」Zero-Cost Vision (`doubao_vision` / `/v1/vision/analyze` / MCP / ComfyUI node)**: 6 visual modes (`general`, `ocr`, `ui`, `debug`, `diff`, `reverse_prompt`) with SHA-256 local content cache and 20 MiB magic-byte validation.
- **One-Click Doctor Diagnostics (`src/doctor.js`, `npm run doctor`, DSH Doctor tab, `/v1/hub/doctor`)**: 7-point read-only health check with instant 1-click repair actions.
- **Watermark-Free Doubao Video & Dual-Message I2V**: Calls `/creativity/resource/get_without_watermark` (`{ vid: [vid] }`) and splits `videoGen` image attachments (`10052`) + text (`10000`) into two messages.
- **Seedance 2.0 5-Track Storyboard Recipes & First+Last Frame (`endImagePath`) Video**.
- **Optional 3rd Image Engine (`gpt-image`)**: OpenAI-compatible `/images/generations` API + local signed-in browser CDP mode (strictly zero CAPTCHA/Turnstile bypass), unified across DSH Settings and `/ui`.
- **Composer Quota & Check-in Capsule** (`conversation.composer.dock`) synced with DSH `--dsw-alias-*` theme tokens.
- **Multi-Platform Daily Digest Webhooks**: Feishu, DingTalk, WeCom, Telegram, and generic JSON payloads.
- **Modular Frontend (`client/src/*` + `scripts/build-client.mjs`)** and 3-OS GitHub Actions CI.

### Changed & Removed
- **Removed ~5,000-line Sidebar Creative Workshop / ComfyUI Canvas** from `client/doubao-card.js` (~70% bundle size reduction) while keeping inline chat media cards, settings card, and composer capsule.
- **Restrained Default Model Picker**: Unconfigured Muse & GPT models stay hidden until configured.
- **Security Hardening**: Enforced DSH `connection.requestRejection`, blocked `Sec-Fetch-Site: same-site` & `Origin: null`, added `/ui` HTML/URL XSS escaping, and sanitized upstream error snippets.

## [1.4.0] - 2026-12-07

### Added
- Desktop-free stealth headless browser daily check-in (zero JS hooks + matched Client Hints + official `bdms.js` signature).
- Standalone `/ui` web dashboard, milestone rewards (`500 / 2000 / 5000`), ComfyUI 3 starter workflows & installer, and route CSRF hardening.

## [1.3.0] - 2026-12-04

### Added
- Free Media Hub architecture: ComfyUI zero-dependency custom nodes, standard stdio/HTTP MCP server, Base64 reference image inputs, and remote gateway API key enforcement.

## [1.2.0] - 2026-12-02

### Added
- Tasks tab in DSH settings card for viewing and claiming Doubao Work tasks.
