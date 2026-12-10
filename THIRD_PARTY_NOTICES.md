# Third-Party Notices & Open-Source Inspirations

`dsh-doubao-signin` is released under the MIT License with **zero third-party runtime npm dependencies**.

During development, we studied and cleanly adapted architectural ideas, reliability guardrails, and UX patterns from the following MIT-licensed open-source projects in the DeepSeek Harness (DSH) ecosystem. All code in this repository was re-implemented natively to fit `dsh-doubao-signin`'s architecture:

- **`dsh-doubao-dock`** (Copyright (c) 2026 Jensen0925, MIT License) — Inspired the sustained repeated-thinking loop guard (originally credited to `dsh-our-free-model`, MIT), stale continuation `710020202` single fresh-conversation recovery, bounded 3-second `/im/message/break_stream_msg` stop-generation on cancel, 7-day expiring incentive credits alert, field-whitelisted local activity log, batch multi-account check-in UX, `theme` (`auto | light | dark`) panel override, `screenshots.json`, and `SECURITY.md` structure.
- **`dsh-doubao-image`** (Copyright (c) 2026 xt765, MIT License) — Inspired `/rc_gen_image/<hash>` content-key deduplication prioritizing watermark-free `cgen_wm0` originals over `-cthumb` / `cgen_lwm3` variants, and the 8 built-in `STYLE_PRESETS` (`cinematic-cg`, `photorealistic`, `cyberpunk`, `chinese-ink`, `anime`, `3d-isometric`, `minimal-editorial`).
- **`dsh-doubao-video`** (Copyright (c) 2026 fangqiuci, MIT License) — Inspired corrupt state JSON `.broken-<timestamp>` safe-backup loading and natural randomized pacing jitter to protect user accounts from robotic bursts.
- **`dsh-doubao-image-free`** (LinLing4285, MIT License) — Inspired multi-engine image hub interoperability (`gpt-image` optional third engine) and unified studio ergonomics.
- **`dsh-connect-doubao` / `dsh-connect-workbuddy` / `dsh-jimeng` / `doubao-2api`** (MIT License) — Earlier community protocol, loopback security, and four-gate credit-guard inspirations.
