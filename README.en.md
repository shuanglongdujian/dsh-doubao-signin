<div align="center">

<img src="icon.png" alt="dsh-doubao-signin" width="84" height="84" />

# dsh-doubao-signin

**Use Doubao for chat, image analysis, and media creation in DeepSeek Harness or a local browser dashboard.**

[Quick start](#quick-start) · [Screenshots](README.md#-界面预览) · [Integrations](docs/integrations.md) · [Releases](https://github.com/shuanglongdujian/dsh-doubao-signin/releases) · [中文](README.md)

</div>

Use `doubao-smart` in a chat, extract text from a screenshot, or generate an image or video. The dashboard shows your remaining credits, and Doctor can help identify login or setup problems.

> Doubao features use your own account. Model availability and credits depend on your account and the upstream service. Sign-in credentials are stored locally, and model requests are sent to the upstream service. [Data and security](SECURITY.md)

## Quick start

### Install into DeepSeek Harness Desktop

Start [DeepSeek Harness Desktop](https://github.com/deepseek-ai/deepseek-harness) at least once. For QR sign-in, have Chrome or Edge installed and the Douyin app on your phone.

1. Open the DSH plugin marketplace and add this custom index. Search for `dsh-doubao-signin` and install it.
   ```text
   https://raw.githubusercontent.com/shuanglongdujian/dsh-doubao-signin/main/market-index.json
   ```
2. Fully quit and restart DSH. Go to **Settings → Doubao → Login** and follow the browser's QR sign-in prompt.
3. Start a chat, select `doubao-smart`, and send “Tell me what you can help with in one sentence.” A reply confirms that chat is connected.

If the marketplace is unavailable, download and extract a source archive from [Releases](https://github.com/shuanglongdujian/dsh-doubao-signin/releases). The [local installation steps](README.md#安装桌面插件) show how to use the installer on Windows, macOS, and Linux.

Each release also ships an offline package `dsh-doubao-signin-<version>.tgz`: extract the source archive, then run `node scripts/install-dsh.mjs --source <full path to the .tgz>` to install without npm or git access.

Use **Doctor** in the plugin to review browser cache usage and clear rebuildable files. Sign-in data stays in place. Complete any verification prompts yourself in the browser window. Verification does not send chat messages or delete conversations.

### Start the local dashboard

With Node.js 22.19.0 or newer and Chrome or Edge installed, download and extract a source archive from [Releases](https://github.com/shuanglongdujian/dsh-doubao-signin/releases). Open a terminal in the project folder and run:

```bash
npm run gateway
```

Leave the terminal open. Open the [local dashboard](http://127.0.0.1:8793/ui) and click **扫码登录豆包** to sign in. To test image analysis, select OCR in **豆包之眼**, upload an image containing a short line of text, and check that the dashboard extracts it.

## What else can I use it for?

- **Chat and image analysis.** Use the smart model router and scan screenshots for text, layouts, or errors.
- **Media creation.** Generate images with Seedream and videos with Seedance. The media studio lets you check job history and preview results.
- **Local integrations.** Set up OpenAI-compatible or Anthropic-compatible clients, MCP, and ComfyUI. [Integration guide](docs/integrations.md)

## Feedback

Run **Doctor** in the plugin settings or the local dashboard. Include your plugin version, the steps to reproduce the problem, and the redacted report in your issue. If the project helped you, a GitHub star helps others discover it. [Open an issue](https://github.com/shuanglongdujian/dsh-doubao-signin/issues/new/choose) · [GitHub repository](https://github.com/shuanglongdujian/dsh-doubao-signin)

[MIT License](LICENSE) · [Changelog](CHANGELOG.md)
