# Changelog

All notable changes to `dsh-doubao-signin` are documented in this file.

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
