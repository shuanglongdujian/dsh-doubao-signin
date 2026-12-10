<div align="center">

<img src="icon.svg" alt="dsh-doubao-signin" width="76" height="76" />

# dsh-doubao-signin

**Zero API Key · Zero npm Dependencies · 100% Open-Source Multimodal & Check-in Plugin for DeepSeek Harness**

[中文文档 (README.md)](README.md) · [Security & Data Boundaries](SECURITY.md) · [Changelog](CHANGELOG.md) · [Integrations](docs/integrations.md)

</div>

---

`dsh-doubao-signin` wraps **Doubao** (15 chat/work models, `doubao-smart` credit-saving router, 8-mode free Vision, Seedream image generation with `cgen_wm0` watermark-free dedup & 8 style presets, Seedance watermark-free video generation, stealth daily & batch multi-account check-in, and visual account-pool failover) into a clean, zero-dependency **[DeepSeek Harness](https://github.com/deepseek-ai/deepseek-harness) (DSH)** plugin, with optional **OpenAI / Anthropic / MCP local gateway**, standalone `/ui` console, Muse / GPT third-engine extensions, and zero-dep ComfyUI nodes.

## Key Capabilities

- **Engine Reliability**:
  - **Repeated-Thinking Loop Guard**: Stops forwarding runaway repetitive reasoning chunks without cancelling the upstream turn so final answers and tool calls still complete.
  - **Stale Continuation Recovery (`710020202`)**: Automatically drops a rejected stateful `conversation_id` and retries once with full history when no output has been emitted yet.
  - **Stop-Generation on Cancel**: Sends a bounded 3s `/im/message/break_stream_msg` when a stream is aborted after ACK so Doubao stops consuming credits.
  - **Corrupt JSON Safe Backup**: Automatically backs up corrupted local state files to `.broken-<timestamp>` instead of silently discarding user data.
- **Smart Routing & Vision**:
  - `doubao-smart` automatically selects between `0x` free, `0.01x` low-cost, `0.46x` deep-reasoning, and `300K` long-context models based on prompt intent, context size, and remaining credits.
  - **8-Mode Vision (`doubao_vision`)**: `reverse_prompt`, `describe`, `ocr`, `ui_inspect`, `debug`, `compare`, `translate`, `extract_json` with SHA-256 local cache.
- **Image & Video Creation**:
  - **Seedream (`doubao-image`)**: `/rc_gen_image/<hash>` deduplication preferring watermark-free `cgen_wm0` originals + 8 built-in `STYLE_PRESETS` (`cinematic-cg`, `photorealistic`, `cyberpunk`, `chinese-ink`, `anime`, `3d-isometric`, `minimal-editorial`).
  - **Seedance (`doubao-video`)**: Text-to-video, dual-message I2V, start/end-frame transitions, automatic watermark-free download link exchange, and local Range-206 playback.
- **Credits, Check-in & Operations**:
  - **7-Day Expiring Credits Alert**: Highlights incentive credits expiring within 7 days in both the DSH composer capsule and Overview panel.
  - **Single & Batch Multi-Account Check-in**: Stealth check-in for one account or sequentially across all enabled pooled accounts, plus daily milestone tasks.
  - **One-Click Doctor & Local Activity Log**: 9-check diagnostics (CLI / DSH UI / `/ui`) with redacted Markdown export and a Beijing-day grouped local activity log (200 entries / 1 MiB cap, zero secrets, "Errors only" filter).
  - **Explicit Theme Mode**: Switch between `auto` (host-synced), `light`, and `dark` directly from the plugin header.

## Quick Install

### Install into DeepSeek Harness (Recommended)

```bash
git clone https://github.com/shuanglongdujian/dsh-doubao-signin.git
cd dsh-doubao-signin
node scripts/install-dsh.mjs
```

Restart DeepSeek Harness, open **Settings → Doubao**, sign in via QR code, and run **Doctor** to verify all checks are green.

### Standalone Local Gateway + `/ui` Console (No DSH Required)

```bash
npm run setup     # 30s guided check + ready-to-paste Cursor / Claude Code / ComfyUI snippets
npm run gateway   # Starts http://127.0.0.1:8793 (open /ui in browser)
```

## Security & License

- 100% transparent, un-obfuscated source code under the [MIT License](LICENSE).
- All credentials stay strictly on your local machine (see [SECURITY.md](SECURITY.md)).
- Never bypasses CAPTCHA / anti-bot challenges; intended strictly for personal learning and research.
