/**
 * dsh-doubao-signin Web 设置卡片（由 scripts/build-client.mjs 自动组装，请修改 client/src/*.js）。
 *
 * - 打包为 `window.__ModuleLoader__.load` classic script bundle，由 DSH Web GUI 加载；
 * - `apply(ctx)` 在设置页注册「豆包」区块（settings.section + settings.section.icon）、对话内联媒体卡片与输入框额度胶囊；
 * - 全部通信走同源 loopback 路由（`/plugins/dsh-doubao-signin/*`，credentials: 'same-origin'），cookie 永远不进页面；
 * - 极简专注：提供额度、一键体检（Doctor）、近期创作记录、Muse、网关、登录、签到、任务与模型清单。
 */
window.__ModuleLoader__.load({
  id: 'dsh-doubao-signin',
  factory: (require) => {
    const react = require('react')
    const h = react.createElement

    // === [client/src/constants.js] ===
    const SECTION_ID = 'dsh-doubao-signin'
    const LOCALE_NAMESPACE = 'settings.doubao-signin'
    const NS_CANDIDATES = ['dsh-doubao-signin', 'include:dsh-doubao-signin', 'doubao-signin']
    const STATUS_PATH = '/plugins/dsh-doubao-signin/quota'
    const PLUGIN_STATUS_PATH = '/plugins/dsh-doubao-signin/status'
    const DOCTOR_PATH = '/plugins/dsh-doubao-signin/doctor'
    const ACTIVITY_PATH = '/plugins/dsh-doubao-signin/activity'
    const GPT_CONFIG_PATH = '/plugins/dsh-doubao-signin/gpt/config'
    const ACCOUNTS_PATH = '/plugins/dsh-doubao-signin/accounts'
    const ACCOUNTS_ACTION_PATH = '/plugins/dsh-doubao-signin/accounts/action'
    const CHECKIN_RUN_PATH = '/plugins/dsh-doubao-signin/checkin/run'
    const CHECKIN_ALL_PATH = '/plugins/dsh-doubao-signin/checkin/all'
    const CHECKIN_STATUS_PATH = '/plugins/dsh-doubao-signin/checkin/status'
    const CHECKIN_RISK_RESET_PATH = '/plugins/dsh-doubao-signin/checkin/risk/reset'
    const TASKS_PATH = '/plugins/dsh-doubao-signin/tasks'
    const TASK_CLAIM_PATH = '/plugins/dsh-doubao-signin/task/claim'
    const LOGIN_START_PATH = '/plugins/dsh-doubao-signin/login/start'
    const LOGIN_POLL_PATH = '/plugins/dsh-doubao-signin/login/poll'
    const LOGIN_CANCEL_PATH = '/plugins/dsh-doubao-signin/login/cancel'
    const CIRCUIT_RESET_PATH = '/plugins/dsh-doubao-signin/circuit/reset'
    const MEDIA_ROUTE_PATH = '/plugins/dsh-doubao-signin/media'
    const MEDIA_REVEAL_PATH = '/plugins/dsh-doubao-signin/media/reveal'
    const MEDIA_JOBS_PATH = '/plugins/dsh-doubao-signin/media/jobs'
    const MEDIA_RESUME_PATH = '/plugins/dsh-doubao-signin/media/resume'
    const MEDIA_CANCEL_PATH = '/plugins/dsh-doubao-signin/media/cancel'
    const MODELS_PATH = '/plugins/dsh-doubao-signin/models'
    const VERIFY_START_PATH = '/plugins/dsh-doubao-signin/verify/start'
    const VERIFY_POLL_PATH = '/plugins/dsh-doubao-signin/verify/poll'
    const VERIFY_CANCEL_PATH = '/plugins/dsh-doubao-signin/verify/cancel'
    const MUSE_STATUS_PATH = '/plugins/dsh-doubao-signin/muse/status'
    const MUSE_IMPORT_PATH = '/plugins/dsh-doubao-signin/muse/accounts/import'
    const MUSE_ACTION_PATH = '/plugins/dsh-doubao-signin/muse/accounts/action'
    const MUSE_LOGIN_START_PATH = '/plugins/dsh-doubao-signin/muse/login/start'
    const MUSE_LOGIN_POLL_PATH = '/plugins/dsh-doubao-signin/muse/login/poll'
    const MUSE_LOGIN_CANCEL_PATH = '/plugins/dsh-doubao-signin/muse/login/cancel'
    const MUSE_OAUTH_START_PATH = '/plugins/dsh-doubao-signin/muse/oauth/start'
    const MUSE_OAUTH_POLL_PATH = '/plugins/dsh-doubao-signin/muse/oauth/poll'
    const MUSE_OAUTH_CANCEL_PATH = '/plugins/dsh-doubao-signin/muse/oauth/cancel'
    const CACHE_USAGE_PATH = '/plugins/dsh-doubao-signin/cache/usage'
    const CACHE_CLEAN_PATH = '/plugins/dsh-doubao-signin/cache/clean'
    const MEDIA_TOOLS = new Set(['doubao_image', 'doubao_video', 'doubao_show_media'])
    const MEDIA_KIND_BY_EXT = {
      png: 'image', jpg: 'image', jpeg: 'image', webp: 'image', gif: 'image', avif: 'image', bmp: 'image',
      mp4: 'video', mov: 'video', m4v: 'video', webm: 'video', mkv: 'video',
      mp3: 'audio', wav: 'audio', m4a: 'audio', flac: 'audio', ogg: 'audio', opus: 'audio', aac: 'audio',
    }
    const QUOTA_REFRESH_INTERVAL_MS = 30_000
    const LOGIN_POLL_INTERVAL_MS = 1500

    /**
     * 15 个豆包对话/工作模型静态展示目录（与 src/protocol.js 的 MODELS 一致）。
     */
    const MODEL_CATALOG = [
      { id: 'doubao', name: '豆包', key: '0', work: false, ctx: 131072, levels: '—' },
      { id: 'doubao-expert', name: '豆包 专家', key: '3', work: false, ctx: 131072, levels: '3/4/5' },
      { id: 'doubao-auto', name: '豆包 自动', key: '9', work: true, ctx: 256000, levels: '3/8/5' },
      { id: 'doubao-2.1-lite', name: '豆包 2.1 Lite', key: 'seed-lite-7b', work: true, ctx: 256000, levels: '3/4/5' },
      { id: 'doubao-2.1-pro', name: '豆包 2.1 Pro', key: '5', work: true, ctx: 256000, levels: '3/4/5' },
      { id: 'deepseek-v4.1-flash', name: 'DeepSeek V4.1 Flash', key: 'person-deepseek-v4-1-flash-261017', work: true, ctx: 300000, levels: '3–7' },
      { id: 'qwen4-max', name: 'Qwen 4 Max', key: 'person-qwen4-max', work: true, ctx: 300000, levels: '3/5/6' },
      { id: 'kimi-k3.1-pro', name: 'Kimi K3.1 Pro', key: 'person-kimi-k3-1-pro-261111', work: true, ctx: 300000, levels: '3–7' },
      { id: 'kimi-k3.1-pro-highspeed', name: 'Kimi K3.1 Pro 高速', key: 'person-kimi-k3-1-pro-highspeed-261111', work: true, ctx: 300000, levels: '3–7' },
      { id: 'kimi-k3', name: 'Kimi K3', key: 'person-kimi-k3-261111', work: true, ctx: 300000, levels: '3–7' },
      { id: 'glm-5.3', name: 'GLM 5.3', key: 'person-glm-5-3-261111', work: true, ctx: 300000, levels: '3/5/7' },
      { id: 'glm-5.3-flash', name: 'GLM 5.3 Flash', key: 'person-glm-5-3-flash-261111', work: true, ctx: 300000, levels: '3/5/7' },
      { id: 'deepseek-v4-pro', name: 'DeepSeek V4 Pro', key: 'person-deepseek-v4-pro-ga-260813', work: true, ctx: 300000, levels: '3–7' },
      { id: 'qwen3.8-max', name: 'Qwen 3.8 Max', key: 'person-qwen3-8-max', work: true, ctx: 300000, levels: '3/5/6' },
      { id: 'qwen3.8-flash', name: 'Qwen 3.8 Flash', key: 'person-qwen3-8-flash', work: true, ctx: 300000, levels: '3/5/6' },
    ]

    /** 上下文容量显示成 K（300000 → 300K）。 */
    const ctxLabel = n => (n >= 1000 ? Math.round(n / 1000) + 'K' : String(n))

    const CREATIVE_CATALOG = [
      { id: 'doubao-smart', name: '豆包 智能省流 (Auto)', mode: '省流路由', desc: '按意图、上下文长度与余额自动切换 0x 免费 / 0.01x 省流 / 0.46x 深度推理或 300K 长窗' },
      { id: 'doubao-image', name: '豆包 生图 Seedream', mode: '生图', desc: '文生图 / 参考图生图，自动下载无水印原图并内联展示' },
      { id: 'doubao-video', name: '豆包 生视频 Seedance', mode: '生视频', desc: '文生视频 / 首尾帧图生视频，自动换无水印直链、落盘 MP4 并内联播放' },
      { id: 'muse-image', name: 'Muse 生图（可选）', mode: 'Muse 生图', desc: '登录 Muse 后自动解锁，通过 muse.ai 生成图片或参考图编辑' },
      { id: 'muse-video', name: 'Muse 生视频（可选）', mode: 'Muse 视频', desc: '登录 Muse 后自动解锁，支持横竖屏文生/图生视频' },
      { id: 'muse-spark-1.3-contributor', name: 'Muse Spark 1.3 直连（可选）', mode: 'Muse 直连', desc: '通过 Meta OAuth 授权或 LLM|... 密钥直连 api.meta.ai/v1，零对话框、原生工具调用、1M 上下文' },
      { id: 'muse-spark-1.3', name: 'Muse Spark 1.3 旗舰直连（可选）', mode: 'Muse 直连', desc: 'Meta Model API 旗舰纯模型直连（零对话框）' },
      { id: 'muse-wonder-1.0', name: 'Muse Wonder 1.0 直连（可选）', mode: 'Muse 直连', desc: 'Meta 长程软件工程旗舰直连（零对话框）' },
      { id: 'muse-ember-1.0', name: 'Muse Ember 1.0 直连（可选）', mode: 'Muse 直连', desc: 'Meta 高速低耗直连模型（零对话框）' },
      { id: 'muse-spark', name: 'Muse Spark（可选）', mode: 'Muse 对话', desc: '有 OAuth/直连密钥时自动走纯模型直连（零对话框），否则走无痕 Hatch 通道' },
      { id: 'gpt-image', name: 'GPT Image（可选）', mode: '第三引擎', desc: '配置 OpenAI 兼容端点或本机浏览器后自动解锁的第三生图引擎' },
    ]

    const FALLBACK_RATE_BY_KEY = {
      '9': '小额免费',
      'seed-lite-7b': '限时优惠 0.01x',
      '5': '0.65x',
      'person-deepseek-v4-1-flash-261017': '限时优惠 0.01x',
      'person-kimi-k3-1-pro-261111': '0.95x',
      'person-kimi-k3-1-pro-highspeed-261111': '1.44x',
      'person-kimi-k3-261111': '1.48x',
      'person-glm-5-3-261111': '0.80x',
      'person-glm-5-3-flash-261111': '0.08x',
      'person-deepseek-v4-pro-ga-260813': '0.46x',
    }

    // === [client/src/styles.js] ===
    const CARD_CSS = `
    .dsm-doubao-signin-card{
      --dsm-doubao-signin-surface:var(--dsw-alias-bg-layer-1,#17181b);
      display:flex;flex-direction:column;gap:14px;margin:0;padding:12px 0 6px;
      color:var(--dsw-alias-label-primary,#e6e6e6);
      font-size:13px;line-height:1.5;
    }
    .dsm-doubao-signin-card[data-theme="light"]{
      --dsw-alias-bg-layer-1:#f7f8fa;
      --dsw-alias-bg-layer-2:#ffffff;
      --dsw-alias-bg-layer-3:#f1f3f7;
      --dsw-alias-border-l1:rgba(15,23,42,.10);
      --dsw-alias-border-l2:#d8dde6;
      --dsw-alias-label-primary:#111827;
      --dsw-alias-label-secondary:#374151;
      --dsw-alias-label-tertiary:#6b7280;
      --dsm-doubao-signin-surface:#f7f8fa;
      color:#111827;
    }
    .dsm-doubao-signin-card[data-theme="dark"]{
      --dsw-alias-bg-layer-1:#14161a;
      --dsw-alias-bg-layer-2:#1d2026;
      --dsw-alias-bg-layer-3:#262a33;
      --dsw-alias-border-l1:rgba(255,255,255,.10);
      --dsw-alias-border-l2:#343844;
      --dsw-alias-label-primary:#eceef2;
      --dsw-alias-label-secondary:#c4c8d1;
      --dsw-alias-label-tertiary:#8e95a3;
      --dsm-doubao-signin-surface:#14161a;
      color:#eceef2;
    }
    .dsm-doubao-signin-head{
      display:flex;align-items:flex-start;justify-content:space-between;gap:12px;flex-wrap:wrap;
      padding:14px 16px;border-radius:12px;
      border:1px solid var(--dsw-alias-border-l2,#3a3d45);
      background:var(--dsw-alias-bg-layer-2,#232529);
    }
    .dsm-doubao-signin-head-copy{display:flex;flex-direction:column;gap:4px;flex:1;min-width:210px}
    .dsm-doubao-signin-title{margin:0;font-size:16px;font-weight:600;line-height:1.35;color:var(--dsw-alias-label-primary,#e6e6e6)}
    .dsm-doubao-signin-desc{margin:0;font-size:12px;line-height:1.5;color:var(--dsw-alias-label-tertiary,#999)}
    .dsm-doubao-signin-badges{display:flex;align-items:center;gap:6px;flex-wrap:wrap}
    .dsm-doubao-signin-badge{
      display:inline-flex;align-items:center;gap:5px;flex:none;
      padding:3px 10px;border-radius:999px;font-size:12px;font-weight:500;line-height:16px;
      color:var(--dsw-alias-brand-primary,#5686fe);
      background:rgba(86,134,254,.12);border:1px solid rgba(86,134,254,.32);
      white-space:nowrap;max-width:100%;overflow:hidden;text-overflow:ellipsis;
    }
    .dsm-doubao-signin-badge-ok{
      color:var(--dsw-alias-state-success-primary,#22a06b);
      background:rgba(34,160,107,.12);border-color:rgba(34,160,107,.32);
    }
    .dsm-doubao-signin-badge-mute{
      color:var(--dsw-alias-label-secondary,#c6c9d0);
      background:rgba(127,127,127,.08);border-color:var(--dsw-alias-border-l2,#3a3d45);
    }
    .dsm-doubao-signin-badge-warn{
      color:#f0883e;
      background:rgba(240,136,62,.14);border-color:rgba(240,136,62,.36);
    }
    .dsm-doubao-signin-badge-fail{
      color:var(--dsw-alias-state-error-primary,#ef4444);
      background:rgba(239,68,68,.14);border-color:rgba(239,68,68,.36);
    }
    .dsm-doubao-signin-badge-btn{cursor:pointer}
    .dsm-doubao-signin-panels{
      position:sticky;top:-1px;z-index:2;display:flex;align-items:stretch;gap:4px;margin:0;
      border-bottom:1px solid var(--dsw-alias-border-l1,rgba(127,127,127,.24));
      background:var(--dsm-doubao-signin-surface,var(--dsw-alias-bg-layer-1,#17181b));
      overflow-x:auto;
    }
    .dsm-doubao-signin-panel-tab{
      appearance:none;font:inherit;cursor:pointer;border:0;background:transparent;
      padding:8px 12px;margin-bottom:-1px;border-bottom:2px solid transparent;
      color:var(--dsw-alias-label-tertiary,#999);font-size:13px;font-weight:600;line-height:20px;
      white-space:nowrap;transition:color .15s,border-color .15s;
    }
    .dsm-doubao-signin-panel-tab:hover:not(.dsm-doubao-signin-panel-tab-active){color:var(--dsw-alias-label-primary,#e6e6e6)}
    .dsm-doubao-signin-panel-tab:focus-visible{outline:2px solid var(--dsw-alias-brand-primary,#5686fe);outline-offset:1px}
    .dsm-doubao-signin-panel-tab-active{color:var(--dsw-alias-label-primary,#e6e6e6);border-bottom-color:var(--dsw-alias-brand-primary,#5686fe)}
    .dsm-doubao-signin-panel{display:flex;flex-direction:column;gap:14px;margin:0}
    .dsm-doubao-signin-panel[hidden]{display:none!important}
    .dsm-doubao-signin-section{display:flex;flex-direction:column;gap:10px;margin:0}
    .dsm-doubao-signin-section-head{display:flex;align-items:center;justify-content:space-between;gap:10px;flex-wrap:wrap;margin:0}
    .dsm-doubao-signin-group-title{margin:0;font-size:14px;font-weight:600;line-height:1.4;color:var(--dsw-alias-label-primary,#e6e6e6)}
    .dsm-doubao-signin-box{
      display:flex;flex-direction:column;gap:12px;padding:14px;border-radius:12px;
      border:1px solid var(--dsw-alias-border-l2,#3a3d45);
      background:var(--dsw-alias-bg-layer-2,#232529);
    }
    .dsm-doubao-signin-note{margin:0;font-size:12px;line-height:18px;color:var(--dsw-alias-label-secondary,#c6c9d0)}
    .dsm-doubao-signin-hint{margin:0;font-size:12px;line-height:18px;color:var(--dsw-alias-label-tertiary,#999)}
    .dsm-doubao-signin-error{margin:0;font-size:12px;line-height:18px;color:var(--dsw-alias-state-error-primary,#ef4444);white-space:pre-line}
    .dsm-doubao-signin-kvlist{
      display:flex;flex-direction:column;margin:0;padding:0;list-style:none;
      border:1px solid var(--dsw-alias-border-l2,#3a3d45);border-radius:12px;overflow:hidden;
      background:var(--dsw-alias-bg-layer-2,#232529);
    }
    .dsm-doubao-signin-kv{
      display:flex;align-items:center;justify-content:space-between;gap:12px;padding:10px 14px;
      border-top:1px solid var(--dsw-alias-border-l1,rgba(127,127,127,.24));
    }
    .dsm-doubao-signin-kv:first-child{border-top:0}
    .dsm-doubao-signin-kv-copy{display:flex;flex-direction:column;gap:2px;min-width:0;flex:1}
    .dsm-doubao-signin-kv-label{font-size:12px;font-weight:500;color:var(--dsw-alias-label-tertiary,#999)}
    .dsm-doubao-signin-kv-val{
      font-family:ui-monospace,SFMono-Regular,Menlo,monospace;font-size:12px;line-height:18px;
      color:var(--dsw-alias-label-primary,#e6e6e6);overflow-wrap:anywhere;user-select:all;
    }
    .dsm-doubao-signin-wcard{
      display:flex;flex-direction:column;gap:6px;padding:10px 12px;border-radius:10px;
      background:var(--dsw-alias-bg-layer-1,#17181b);
      border:1px solid var(--dsw-alias-border-l1,rgba(127,127,127,.24));
    }
    .dsm-doubao-signin-pbar{height:5px;border-radius:999px;background:rgba(127,127,127,.18);overflow:hidden}
    .dsm-doubao-signin-pfill{height:100%;border-radius:999px;background:var(--dsw-alias-state-success-primary,#22a06b);transition:width .25s ease}
    .dsm-doubao-signin-switchlist{
      display:flex;flex-direction:column;margin:0;padding:0;list-style:none;
      border:1px solid var(--dsw-alias-border-l2,#3a3d45);border-radius:12px;overflow:hidden;
      background:var(--dsw-alias-bg-layer-2,#232529);
    }
    .dsm-doubao-signin-switchrow{
      display:flex;align-items:center;gap:12px;padding:11px 14px;margin:0;
      border-top:1px solid var(--dsw-alias-border-l1,rgba(127,127,127,.24));
    }
    .dsm-doubao-signin-switchrow:first-child{border-top:0}
    .dsm-doubao-signin-switchrow-copy{display:flex;flex-direction:column;gap:2px;flex:1;min-width:0}
    .dsm-doubao-signin-switchrow-label{font-size:13px;font-weight:500;line-height:1.4;color:var(--dsw-alias-label-primary,#e6e6e6)}
    .dsm-doubao-signin-switchrow-desc{font-size:12px;line-height:17px;color:var(--dsw-alias-label-tertiary,#999)}
    .dsm-doubao-signin-switch{display:inline-flex;align-items:center;justify-content:center;flex:none;cursor:pointer}
    .dsm-doubao-signin-switch input{width:16px;height:16px;margin:0;cursor:pointer;accent-color:var(--dsw-alias-brand-primary,#5686fe)}
    .dsm-doubao-signin-fields{
      display:flex;flex-direction:column;margin:0;
      border:1px solid var(--dsw-alias-border-l2,#3a3d45);border-radius:12px;overflow:hidden;
      background:var(--dsw-alias-bg-layer-2,#232529);
    }
    .dsm-doubao-signin-field{
      display:flex;align-items:center;gap:12px;flex-wrap:wrap;padding:10px 14px;margin:0;
      border-top:1px solid var(--dsw-alias-border-l1,rgba(127,127,127,.24));
    }
    .dsm-doubao-signin-field:first-child{border-top:0}
    .dsm-doubao-signin-field-label{flex:1 1 160px;min-width:0;font-size:13px;font-weight:500;line-height:1.4}
    .dsm-doubao-signin-field-control{flex:0 1 160px;min-width:110px;display:flex;justify-content:flex-end}
    .dsm-doubao-signin-input{
      appearance:none;font:inherit;font-size:13px;line-height:20px;width:100%;text-align:right;
      padding:5px 10px;border-radius:8px;color:var(--dsw-alias-label-primary,#e6e6e6);
      background:var(--dsw-alias-bg-layer-1,#17181b);
      border:1px solid var(--dsw-alias-border-l2,#3a3d45);
    }
    .dsm-doubao-signin-textarea{
      appearance:none;font:inherit;font-size:12px;line-height:18px;width:100%;text-align:left;resize:vertical;
      font-family:ui-monospace,SFMono-Regular,Menlo,monospace;
      padding:8px 10px;border-radius:8px;color:var(--dsw-alias-label-primary,#e6e6e6);
      background:var(--dsw-alias-bg-layer-1,#17181b);
      border:1px solid var(--dsw-alias-border-l2,#3a3d45);
    }
    .dsm-doubao-signin-table{
      display:flex;flex-direction:column;margin:0;padding:0;list-style:none;
      border:1px solid var(--dsw-alias-border-l2,#3a3d45);border-radius:12px;overflow-x:auto;
      background:var(--dsw-alias-bg-layer-2,#232529);
    }
    .dsm-doubao-signin-table-row{
      display:grid;grid-template-columns:minmax(0,1fr) 54px 62px 66px 72px;align-items:center;gap:10px;
      padding:9px 14px;margin:0;border-top:1px solid var(--dsw-alias-border-l1,rgba(127,127,127,.24));font-size:12px;
    }
    .dsm-doubao-signin-table-row-creative{
      grid-template-columns:minmax(0,1fr) 64px 62px 72px;
    }
    .dsm-doubao-signin-table-head{
      border-top:0;background:rgba(127,127,127,.07);font-weight:600;color:var(--dsw-alias-label-secondary,#c6c9d0);
    }
    .dsm-doubao-signin-table-head .dsm-doubao-signin-table-name{
      font-size:12px;font-weight:600;color:inherit;
    }
    .dsm-doubao-signin-table-name{
      display:flex;align-items:baseline;gap:8px;min-width:0;overflow:hidden;
      font-size:13px;font-weight:500;color:var(--dsw-alias-label-primary,#e6e6e6);
    }
    .dsm-doubao-signin-table-name-id{
      font-family:ui-monospace,SFMono-Regular,Menlo,monospace;font-size:11px;
      color:var(--dsw-alias-label-tertiary,#999);overflow:hidden;text-overflow:ellipsis;white-space:nowrap;
    }
    .dsm-doubao-signin-table-meta{
      text-align:right;font-size:12px;color:var(--dsw-alias-label-tertiary,#999);white-space:nowrap;
    }
    .dsm-doubao-signin-task-row{
      display:flex;align-items:center;justify-content:space-between;gap:12px;flex-wrap:wrap;
      padding:10px 14px;margin:0;border-top:1px solid var(--dsw-alias-border-l1,rgba(127,127,127,.24));font-size:12px;
    }
    .dsm-doubao-signin-task-row:first-child{border-top:0}
    .dsm-doubao-signin-task-actions{display:flex;align-items:center;gap:10px;flex:none;margin-left:auto}
    .dsm-doubao-signin-bar{display:flex;align-items:center;gap:8px;flex-wrap:wrap;margin:0}
    .dsm-doubao-signin-bar-status{flex:1 1 auto;min-width:0;font-size:12px;line-height:18px;
      color:var(--dsw-alias-label-tertiary,#999);overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
    .dsm-doubao-signin-bar-actions{display:flex;gap:8px;flex:none;margin-left:auto}
    .dsm-doubao-signin-btn{
      appearance:none;font:inherit;cursor:pointer;border:1px solid transparent;border-radius:8px;
      padding:5px 12px;font-size:12px;line-height:18px;white-space:nowrap;transition:opacity .15s;
    }
    .dsm-doubao-signin-btn:hover:not(:disabled){opacity:.88}
    .dsm-doubao-signin-btn:disabled{opacity:.4;cursor:default}
    .dsm-doubao-signin-btn-outline{
      border-color:var(--dsw-alias-border-l2,#3a3d45);color:var(--dsw-alias-label-secondary,#c6c9d0);
      background:transparent;font-weight:500;
    }
    .dsm-doubao-signin-btn-primary{background:var(--dsw-alias-label-primary,#e6e6e6);color:var(--dsw-alias-bg-layer-3,#2a2c33);font-weight:600}
    .dsm-doubao-capsule{
      appearance:none;display:inline-flex;align-items:center;gap:6px;height:26px;padding:0 9px;
      border-radius:999px;border:1px solid var(--dsw-alias-border-l1,rgba(127,127,127,.26));
      background:var(--dsw-alias-bg-layer-2,rgba(127,127,127,.10));
      color:var(--dsw-alias-label-secondary,#b8bcc6);font:inherit;font-size:11.5px;line-height:1;
      white-space:nowrap;cursor:pointer;transition:background .15s,border-color .15s,color .15s;
    }
    .dsm-doubao-capsule:hover:not(:disabled){
      border-color:var(--dsw-alias-border-l2,rgba(127,127,127,.45));
      color:var(--dsw-alias-label-primary,#e6e6e6);
    }
    .dsm-doubao-capsule:disabled{opacity:.6;cursor:default}
    .dsm-doubao-capsule-dot{width:6px;height:6px;border-radius:50%;flex:none;background:var(--dsw-alias-label-tertiary,#8e929c)}
    .dsm-doubao-capsule-dot.is-ok{background:#22c55e}
    .dsm-doubao-capsule-dot.is-pending{background:#f59e0b}
    .dsm-doubao-capsule-dot.is-err{background:#ef4444}
    .dsm-doubao-capsule-sep{opacity:.38}
    .dsm-doubao-capsule-tag{
      padding:2px 6px;border-radius:999px;font-size:10.5px;font-weight:600;
      background:var(--dsw-alias-bg-layer-3,rgba(127,127,127,.16));
      color:var(--dsw-alias-label-primary,#e6e6e6);
    }
    .dsm-doubao-capsule-tag.is-action{background:rgba(245,158,11,.18);color:#f59e0b}
    .dsm-doubao-capsule-tag.is-warn{background:rgba(240,136,62,.18);color:#f0883e}
    `

    const CARD_CSS_ID = 'dsh-doubao-signin/client.css'
    if (typeof document !== 'undefined') {
      const existing = document.querySelector(`style[data-plugin-css="${CARD_CSS_ID}"]`)
      if (existing !== null) {
        existing.textContent = CARD_CSS
      } else {
        const styleTag = document.createElement('style')
        styleTag.dataset.plugin = 'dsh-doubao-signin'
        styleTag.dataset.pluginCss = CARD_CSS_ID
        styleTag.textContent = CARD_CSS
        document.head.appendChild(styleTag)
      }
    }

    // === [client/src/copy.js] ===
    const COPY = {
      zh: {
        'nav.panel': '豆包',
        'card.title': '豆包 Doubao',
        'card.desc': '15 模型反代（对话/识图/生图/生视频）· 隐身签到与领奖 · 默认无痕零记录。',
        'badge.ephemeral.on': '无痕模式：开',
        'badge.ephemeral.off': '真会话模式',
        'badge.gateway.on': '网关已监听',
        'badge.gateway.off': '网关未开',
        'badge.circuit.open': '风控冷却中',
        'action.resetCircuit': '仅清除本地计时',
        'action.resetting': '解除中…',
        'action.verify': '查看豆包验证',
        'action.verifying': '正在检查豆包页面…',
        'action.verifyOk': '验证提示已关闭',
        'action.noChallenge': '豆包拦截了插件请求（710022004）。原窗口未出现滑块，无需重复发消息。所有豆包模型共用本次冷却。',
        'action.refreshModels': '刷新线上模型',
        'circuit.banner': '豆包拦截了插件请求。若页面显示验证，请手动完成。若没有滑块，请等待冷却，无需反复发消息。',
        'circuit.rateLimit': '访问频繁（710022002），请等待冷却结束。此次没有要求滑块验证。',
        'circuit.cleared': '本地冷却已结束。豆包是否已放行仍需在 Harness 中确认。',
        'tab.overview': '额度',
        'tab.doctor': '体检',
        'tab.studio': '创作记录',
        'tab.localGateway': '反代网关',
        'tab.gateway': '登录',
        'tab.models': '签到',
    'tab.muse': 'Muse 引擎',
    'tab.catalog': '模型',
    'tab.more': '更多 ▾',
    'tab.less': '收起 ▴',
    'tab.tasks': '签到 · 任务',
        'group.doctor': '一键体检（Doctor）',
        'group.gptEngine': '第三生图引擎（gpt-image，可选）',
        'doctor.run': '重新体检',
        'doctor.running': '体检中…',
        'doctor.hint': '只读探测 Cookie、设备指纹、本机浏览器、风控/熔断、今日签到与可选扩展状态，不消耗任何额度。',
        'doctor.status.ok': '正常',
        'doctor.status.warn': '提醒',
        'doctor.status.fail': '异常',
        'doctor.status.info': '可选',
        'action.quickDoctor': '一键体检',
        'action.quickTasks': '签到与任务',
        'gpt.hint': '配置 OpenAI 兼容 /images/generations 端点（或切换本机已登录 ChatGPT 浏览器标签页，遇人机验证需手动完成），保存后自动解锁模型选择器与三引擎 A/B/C 对比。',
        'gpt.save': '保存 gpt-image 配置',
        'gpt.saving': '保存中…',
        'gpt.ready': '已就绪',
        'gpt.unconfigured': '未配置',
        'tasks.desc': '豆包工作「做任务领额度」：支持在插件内直接查看状态、执行签到、提交工作领域并领取奖励。',
        'tasks.refresh': '刷新任务',
        'tasks.claim': '领奖',
        'tasks.selectFields': '选领域领奖',
        'tasks.fieldsHint': '勾选工作领域后点「选领域领奖」（纯 HTTP 完成，无需安装桌面端）。',
        'tasks.claimed': '已领取',
        'tasks.empty': '暂无任务数据，先确认已登录。',
        'tasks.reward': '额度',
        'tasks.status.已完成': '已完成',
        'tasks.status.可领取': '可领取',
        'tasks.status.已领取': '已领取',
        'tasks.status.进行中': '进行中',
        'tasks.status.未开始': '未开始',
        'tasks.status.done': '已完成',
        'tasks.status.ready': '可领取',
        'tasks.status.': '任务状态',
        'source.': '凭据来源',
        'doctor.status.': '体检状态',
        'group.credits': '账号额度',
        'group.studio': '今日消耗统计与近期作品',
        'group.creativeModels': '生图 / 生视频与扩展通道',
        'group.museLogin': 'Muse 账号登录与 Cookie 导入（可选扩展）',
        'group.musePool': 'Muse 多账号池与 48h 续签保活',
        'group.museUsage': '如何反代生成 Muse 视频与图片',
        'group.login': '浏览器扫码登录（可脱离桌面端）',
        'group.accounts': '多账号池与轮换管理（失效自动切号）',
        'accounts.refresh': '刷新账号池',
        'accounts.empty': '扫码登录后，账号会出现在这里。可继续扫码添加其他账号。',
        'accounts.labelPlaceholder': '账号备注（选填），留空自动命名',
        'accounts.prefer': '设为优先',
        'accounts.enablePrimary': '启用并设为优先',
        'accounts.preferred': '优先主力',
        'accounts.enable': '启用',
        'accounts.disable': '停用',
        'accounts.resetErr': '清错恢复',
        'accounts.delete': '删除',
        'accounts.confirmDelete': '确认删除',
        'group.checkin': '每日签到（可直接在插件内完成）',
        'group.tasks': '做任务领额度',
        'group.catalog': '豆包云端模型清单（15 个）',
        'group.gateway': '本机反代网关（可选扩展，给外部软件用）',
        'group.gatewayUrls': '接入地址与启动命令',
        'group.settings': '运行与无痕开关',
        'action.refresh': '刷新额度',
        'action.checking': '处理中…',
        'action.copy': '复制',
        'action.copied': '已复制',
        'action.login': '扫码登录',
        'action.loginOk': '已登录',
        'action.starting': '正在拉起浏览器…',
        'action.waiting': '等待扫码',
        'action.cancel': '取消',
        'action.checkinStatus': '查看今日状态',
        'action.checkin': '执行每日签到',
        'action.resetCheckinRisk': '清除今日风控计数',
        'action.save': '保存设置',
        'action.saved': '已保存',
        'hint.saveFailed': '保存失败，请重试（更改已保留）',
        'hint.saveUnsaved': '有未保存的更改',
        'hint.credits': '每 30 秒自动刷新；读取失败会明确提示，不会静默显示 0。',
        'hint.login': '换号时请用另一个账号扫码。重复扫描同一账号会更新登录状态，原备注和优先设置会保留。',
        'hint.checkin': '优先使用隐身无头浏览器（零 JS 注入 + 对齐 Chromium Client Hints + 官方 bdms.js 真签名）免豆包桌面客户端直接签到；若本机装有桌面端也保留 CDP 兜底，并带每日防猛点保护。',
        'hint.gateway': '支持 Cursor、Cherry Studio、Cline、Roo Code、Claude Code 等外部软件接入（含 /v1/chat/completions、/v1/messages、/v1/images/generations、/v1/videos 与 /v1/vision/analyze）。',
        'gw.openai': 'OpenAI 兼容地址（Base URL）',
        'gw.anthropic': 'Anthropic 兼容地址（ANTHROPIC_BASE_URL）',
        'gw.mcp': 'HTTP MCP 地址（Claude Code / Cursor）',
        'gw.dashboard': '独立 Web 控制台（免 DSH 扫码/签到/识图）',
        'gw.stdioMcp': '标准 stdio MCP 启动命令（Claude Code / Cursor）',
        'gw.comfyui': 'ComfyUI 节点安装说明',
        'gw.comfyuiValue': '见 docs/integrations.md（设置页网关地址可直接接入）',
        'gw.cli': '不依赖 DSH 独立启动命令',
        'gw.keyTip': 'API Key：默认回环免密（随便填即可）；支持 doubao-image / doubao-video / muse-* / gpt-image 及 15 个豆包对话模型。',
        'tasks.milestones': '累计额度里程碑',
        'studio.empty': '暂无持久化创作记录；在聊天或网关生成图片/视频后会自动落盘并显示在这里。',
        'studio.refresh': '刷新记录',
        'studio.resume': '续查进度',
        'studio.cancel': '取消任务',
        'field.allowSpend': '允许消耗积分生图（关闭后仅预检）',
        'field.allowSpend.desc': '关闭后所有生图请求都会被拦截，仅允许 dryRun 预检。',
        'field.allowVideoSpend': '允许消耗积分生视频',
        'field.allowVideoSpend.desc': '视频耗时与额度占用较高，不需要时可单独锁定关闭。',
        'field.notifyDesktop': '长耗时生图/生视频完结桌面提醒',
        'field.notifyDesktop.desc': '视频渲染完成或失败时发送本机系统通知，不用死盯窗口。',
        'field.minCredits': '余额保护底线（积分 ≤ 此值自动停用创作）',
        'field.fallbackBaseUrl': '备用生图网关地址（如 http://127.0.0.1:3425/v1）',
        'field.fallbackModel': '备用生图模型名',
        'catalog.desc': '选择器默认展示豆包生图（doubao-image）、豆包生视频（doubao-video）及豆包云端模型；Muse 与 GPT Image 等可选扩展在完成配置后自动解锁显示，避免无用模型刷屏。',
        'catalog.col.name': '模型名称 / ID',
        'catalog.col.mode': '类型',
    'catalog.col.ctx': '上下文',
    'catalog.col.levels': '思考档',
    'catalog.col.show': '显示',
    'catalog.show.hint': '开关控制模型是否出现在 DSH 模型选择器里：关掉后云端与 :local 一起隐藏，设置页这里仍可重新打开。',
    'catalog.mode.chat': '对话',
        'catalog.mode.work': '工作',
        'catalog.count': '个可用模型',
        'field.includeLocalModels': '显示本地工具模式（:local）',
        'field.includeLocalModels.desc': '模型回复由豆包云端生成，需要联网。:local 让 DSH 在本机执行工具，推荐选择工作模式模型。',
        'field.ephemeral': '无痕对话（不在豆包账号留记录）',
        'field.ephemeral.desc': '默认开启：减少测试对话在账号历史里留痕，并拦截标题请求。',
        'field.directFirst': '健康账号优先直连',
        'field.directFirst.desc': '直连遇限流或风控时（若装有桌面版）自动回退客户端页面通道。',
        'field.relaunchClient': '允许自动带端口重启豆包客户端',
        'field.relaunchClient.desc': '仅在桌面版启用调试兜底或执行桌面签到且端口未开时触发。',
        'field.gatewayEnabled': '随 DSH 启动本机反代网关',
        'field.gatewayEnabled.desc': '本机监听 127.0.0.1（OpenAI /v1 与 Anthropic /v1/messages），独立启动可运行 npx -y --package dsh-doubao-signin doubao-gateway。',
        'field.gatewayPort': '网关监听端口',
        'total': '剩余额度合计',
        'resetIn': '重置',
        'minutes': '分钟后',
        'hours': '小时后',
        'days': '天后',
        'loading': '读取中…',
        'unavailable': '额度读不出来',
        'signedOut': '点击下方按钮会拉起独立 Edge/Chrome 窗口，用抖音 App 扫码登录即可（无需安装豆包桌面版）。',
        'source.saved': '凭据来源：本机扫码保存的凭据',
        'source.client': '凭据来源：豆包桌面客户端',
        'source.pool': '凭据来源：多账号池',
        'checkin.unavailable': '暂时无法查询签到状态，请重试。',
      },
      en: {
        'nav.panel': 'Doubao',
        'card.title': 'Doubao',
        'card.desc': '15-model proxy (chat/vision/image/video) · stealth check-in · ephemeral by default.',
        'badge.ephemeral.on': 'Ephemeral: On',
        'badge.ephemeral.off': 'Stateful mode',
        'badge.gateway.on': 'Gateway live',
        'badge.gateway.off': 'Gateway off',
        'badge.circuit.open': 'Risk cooldown',
        'action.resetCircuit': 'Clear local timer only',
        'action.resetting': 'Clearing…',
        'action.verify': 'Check Doubao verification',
        'action.verifying': 'Checking Doubao…',
        'action.verifyOk': 'Verification prompt closed',
        'action.noChallenge': 'Doubao blocked a plugin request (710022004). No challenge appeared. All Doubao models share this cooldown. No further test messages are needed.',
        'action.refreshModels': 'Sync live catalog',
        'circuit.banner': 'Doubao blocked the plugin request. Complete any visible challenge manually. If none appears, wait for the cooldown without resending messages.',
        'circuit.rateLimit': 'Too many requests (710022002). Wait for the cooldown to end. No challenge was requested.',
        'circuit.cleared': 'Local cooldown cleared. Access from Harness has not been confirmed.',
        'tab.overview': 'Credits',
        'tab.doctor': 'Doctor',
        'tab.studio': 'Media',
        'tab.localGateway': 'Gateway',
        'tab.gateway': 'Sign in',
        'tab.models': 'Check-in',
    'tab.muse': 'Muse',
    'tab.catalog': 'Models',
    'tab.more': 'More ▾',
    'tab.less': 'Less ▴',
        'tab.tasks': 'Check-in · Tasks',
        'group.doctor': 'One-Click Diagnostics (Doctor)',
        'group.gptEngine': '3rd Image Engine (gpt-image, Optional)',
        'doctor.run': 'Re-check',
        'doctor.running': 'Checking…',
        'doctor.hint': 'Read-only health check for Cookie, device fingerprint, browser binary, risk/circuit state, daily check-in, and optional extensions.',
        'doctor.status.ok': 'OK',
        'doctor.status.warn': 'Warn',
        'doctor.status.fail': 'Fail',
        'doctor.status.info': 'Optional',
        'action.quickDoctor': 'Run Doctor',
        'action.quickTasks': 'Check-in & Tasks',
        'gpt.hint': 'Configure an OpenAI-compatible /images/generations endpoint (or local signed-in ChatGPT browser mode; CAPTCHAs require manual completion). Unlocks gpt-image automatically when ready.',
        'gpt.save': 'Save gpt-image config',
        'gpt.saving': 'Saving…',
        'gpt.ready': 'Ready',
        'gpt.unconfigured': 'Not configured',
        'tasks.desc': 'Doubao Work tasks for extra credits. Check status, complete check-in, submit work fields, and claim rewards directly inside the plugin.',
        'tasks.refresh': 'Refresh tasks',
        'tasks.claim': 'Claim',
        'tasks.selectFields': 'Pick fields & claim',
        'tasks.fieldsHint': 'Pick work fields then claim — pure HTTP, no desktop client needed.',
        'tasks.claimed': 'Claimed',
        'tasks.empty': 'No task data yet. Sign in first.',
        'tasks.reward': 'credits',
        'tasks.status.已完成': 'Done',
        'tasks.status.可领取': 'Claimable',
        'tasks.status.已领取': 'Claimed',
        'tasks.status.进行中': 'In progress',
        'tasks.status.未开始': 'Not started',
        'tasks.status.done': 'Done',
        'tasks.status.ready': 'Ready to claim',
        'tasks.status.': 'Task status',
        'source.': 'Source',
        'doctor.status.': 'Check status',
        'group.credits': 'Credit breakdown',
        'group.studio': 'Today’s Media Usage & Recent Jobs',
        'group.creativeModels': 'Creative & Optional Engines',
        'group.museLogin': 'Muse Browser Sign-in & Cookie Import (Optional)',
        'group.musePool': 'Muse Account Pool & 48h Keepalive',
        'group.museUsage': 'How to Generate Muse Images & Videos',
        'group.login': 'Browser QR Sign-in (Client-optional)',
        'group.accounts': 'Multi-Account Pool & Auto-Failover',
        'accounts.refresh': 'Refresh pool',
        'accounts.empty': 'Sign in to see your accounts here. Scan again to add another account.',
        'accounts.labelPlaceholder': 'Optional account name (assigned automatically if blank)',
        'accounts.prefer': 'Set primary',
        'accounts.enablePrimary': 'Enable and set primary',
        'accounts.preferred': 'Primary',
        'accounts.enable': 'Enable',
        'accounts.disable': 'Disable',
        'accounts.resetErr': 'Clear error',
        'accounts.delete': 'Delete',
        'accounts.confirmDelete': 'Confirm',
        'group.checkin': 'Daily Check-in (Plugin HTTP)',
        'group.tasks': 'Tasks for Credits',
        'group.catalog': 'Doubao Cloud Models (15)',
        'group.gateway': 'Local Reverse-Proxy Gateway (Optional)',
        'group.gatewayUrls': 'Client Endpoints & CLI',
        'group.settings': 'Runtime & Privacy Settings',
        'action.refresh': 'Refresh',
        'action.checking': 'Working…',
        'action.copy': 'Copy',
        'action.copied': 'Copied',
        'action.login': 'QR Sign in',
        'action.loginOk': 'Signed in',
        'action.starting': 'Launching browser…',
        'action.waiting': 'Waiting for scan',
        'action.cancel': 'Cancel',
        'action.checkinStatus': 'Check today’s status',
        'action.checkin': 'Run daily check-in',
        'action.resetCheckinRisk': 'Reset risk counter',
        'action.save': 'Save settings',
        'action.saved': 'Saved',
        'hint.saveFailed': 'Save failed — please retry (changes kept)',
        'hint.saveUnsaved': 'Unsaved changes',
        'hint.credits': 'Auto-refreshes every 30s. Failed reads show unavailable instead of 0.',
        'hint.login': 'Scan with a different account to add it. Scanning the same account refreshes its session and keeps its name and priority.',
        'hint.checkin': 'Uses stealth headless browser (zero JS hooks + matched Chromium Client Hints + official bdms.js signature) for desktop-free check-in, with desktop CDP fallback and daily anti-spam throttling.',
        'hint.gateway': 'Connect ComfyUI, Cherry Studio, Cursor, Cline, or Claude Code (/v1/chat/completions, /v1/messages, /v1/images/generations, /v1/videos, /v1/vision/analyze, /ui).',
        'gw.openai': 'OpenAI Base URL',
        'gw.anthropic': 'Anthropic Base URL (ANTHROPIC_BASE_URL)',
        'gw.mcp': 'HTTP MCP Endpoint (Claude Code / Cursor)',
        'gw.dashboard': 'Standalone Web Dashboard (QR Login / Check-in / Vision)',
        'gw.stdioMcp': 'Standard stdio MCP Command (Claude Code / Cursor)',
        'gw.comfyui': 'ComfyUI Nodes Setup',
        'gw.comfyuiValue': 'See docs/integrations.md (connect to gateway URL above)',
        'gw.cli': 'Standalone CLI command',
        'gw.keyTip': 'API Key: any placeholder on localhost; supports doubao-image, doubao-video, muse-*, gpt-image, and 15 Doubao models.',
        'tasks.milestones': 'Points Milestones',
        'studio.empty': 'No persisted image/video jobs yet. Generated items appear here automatically.',
        'studio.refresh': 'Refresh',
        'studio.resume': 'Check status',
        'studio.cancel': 'Cancel',
        'field.allowSpend': 'Allow image credit spend',
        'field.allowSpend.desc': 'When off, image calls are blocked except dryRun checks.',
        'field.allowVideoSpend': 'Allow video credit spend',
        'field.allowVideoSpend.desc': 'Disable separately to prevent accidental video quota usage.',
        'field.notifyDesktop': 'Desktop notification when media finishes',
        'field.notifyDesktop.desc': 'Notifies you once long-running video generation completes or fails.',
        'field.minCredits': 'Minimum credits guard (stop when ≤ value)',
        'field.fallbackBaseUrl': 'Fallback Image Base URL (e.g. http://127.0.0.1:3425/v1)',
        'field.fallbackModel': 'Fallback Image Model',
        'catalog.desc': 'Shows Doubao Seedream/Seedance + 15 cloud models by default; optional Muse & GPT Image entries unlock automatically once configured.',
        'catalog.col.name': 'Model / ID',
        'catalog.col.mode': 'Type',
    'catalog.col.ctx': 'Context',
    'catalog.col.levels': 'Effort',
    'catalog.col.show': 'Show',
    'catalog.show.hint': 'Switches control what appears in the DSH model picker: turning one off hides both the cloud and :local variants; it stays listed here so you can turn it back on.',
    'catalog.mode.chat': 'Chat',
        'catalog.mode.work': 'Work',
        'catalog.count': 'models',
        'field.includeLocalModels': 'Show local tool mode (:local)',
        'field.includeLocalModels.desc': 'Doubao generates replies online. The :local option runs DSH tools on this computer. Work models are recommended.',
        'field.ephemeral': 'Ephemeral chat (zero Doubao history)',
        'field.ephemeral.desc': 'Avoids leaving test conversations in Doubao history and handles titles locally.',
        'field.directFirst': 'Prefer direct HTTP when healthy',
        'field.directFirst.desc': 'Falls back to desktop CDP page relay when installed and challenged.',
        'field.relaunchClient': 'Allow restarting Doubao with debug port',
        'field.relaunchClient.desc': 'Needed only when desktop CDP relay or check-in runs while port 9222 is closed.',
        'field.gatewayEnabled': 'Start local OpenAI/Anthropic gateway with DSH',
        'field.gatewayEnabled.desc': 'Listens on 127.0.0.1 (/v1/chat/completions & /v1/messages); standalone: npx -y --package dsh-doubao-signin doubao-gateway.',
        'field.gatewayPort': 'Gateway port',
        'total': 'Remaining credits',
        'resetIn': 'resets',
        'minutes': 'min',
        'hours': 'h',
        'days': 'd',
        'loading': 'Loading…',
        'unavailable': 'Credits unavailable',
        'signedOut': 'Launches an isolated Edge/Chrome window for Doubao QR sign-in (desktop app not required).',
        'source.saved': 'source: saved QR credentials',
        'source.client': 'source: Doubao desktop client',
        'source.pool': 'source: account pool',
        'checkin.unavailable': 'Check-in status is unavailable. Try again.',
      },
    }

    // === [client/src/settings-card.js] ===
    function Doubaocard(props) {
      const { t, settingsScope } = props
      const canSyncExternal = typeof react.useSyncExternalStore === 'function'
      const subscribeConfig = react.useCallback(cb => {
        if (typeof settingsScope?.subscribe !== 'function') return () => {}
        return settingsScope.subscribe(cb)
      }, [settingsScope])
      const getConfigSnapshot = react.useCallback(() => (
        typeof settingsScope?.getSnapshot === 'function' ? settingsScope.getSnapshot() : undefined
      ), [settingsScope])
      const externalSnapshot = canSyncExternal
        ? react.useSyncExternalStore(subscribeConfig, getConfigSnapshot)
        : undefined
      const [fallbackSnapshot, setFallbackSnapshot] = react.useState(getConfigSnapshot)
      react.useEffect(() => {
        if (canSyncExternal || typeof settingsScope?.subscribe !== 'function') return undefined
        const handle = () => setFallbackSnapshot(getConfigSnapshot())
        handle()
        const unsubscribe = settingsScope.subscribe(handle)
        return () => { if (typeof unsubscribe === 'function') unsubscribe() }
      }, [canSyncExternal, settingsScope, getConfigSnapshot])
      const snapshot = externalSnapshot ?? fallbackSnapshot
      const config = snapshot?.value ?? {}
      const [draft, setDraft] = react.useState(null)
      const [savedAt, setSavedAt] = react.useState(0)
      const [saveError, setSaveError] = react.useState('')
      const [saving, setSaving] = react.useState(false)
      const [status, setStatus] = react.useState(null)
      const [statusError, setStatusError] = react.useState(false)
      const [pluginStatus, setPluginStatus] = react.useState(null)
      const [checkingIn, setCheckingIn] = react.useState(false)
      const [checking, setChecking] = react.useState(false)
      const [checkingStatus, setCheckingStatus] = react.useState(false)
      const [now, setNow] = react.useState(() => Date.now())
      const quotaRequest = react.useRef(null)
      const quotaMounted = react.useRef(false)
      const loginPollTimer = react.useRef(null)
      const loginAttempt = react.useRef(0)
      const accountRequest = react.useRef(0)
      const verifyAttempt = react.useRef(0)
      const verifyPollTimer = react.useRef(null)
      const musePollTimer = react.useRef(null)
      const museOAuthPollTimer = react.useRef(null)
      const [tab, setTab] = react.useState('credits')
      const [cacheUsage, setCacheUsage] = react.useState(null)
      const [cacheCleaning, setCacheCleaning] = react.useState(false)
      const [cacheNotice, setCacheNotice] = react.useState('')
      const [tasks, setTasks] = react.useState(null)
      const [tasksLoading, setTasksLoading] = react.useState(false)
      const tasksLoadingRef = react.useRef(false)
      const [taskBusy, setTaskBusy] = react.useState('')
      const [taskAction, setTaskAction] = react.useState(null)
      const [selectedFields, setSelectedFields] = react.useState(['office'])
      const [login, setLogin] = react.useState({ phase: 'idle' })
      const [verify, setVerify] = react.useState({ phase: 'idle' })
      const [museStatus, setMuseStatus] = react.useState({ accounts: [], usableCount: 0, directAccounts: [], directUsableCount: 0 })
      const [museLoading, setMuseLoading] = react.useState(false)
      const [museLabel, setMuseLabel] = react.useState('')
      const [museCookieText, setMuseCookieText] = react.useState('')
      const [museNotice, setMuseNotice] = react.useState('')
      const [museImporting, setMuseImporting] = react.useState(false)
      const [museLoginState, setMuseLoginState] = react.useState({ phase: 'idle' })
      const [museOAuthState, setMuseOAuthState] = react.useState({ phase: 'idle' })
      const [museDirectKey, setMuseDirectKey] = react.useState('')
      const [museDirectLabel, setMuseDirectLabel] = react.useState('')
      const [museDirectNotice, setMuseDirectNotice] = react.useState('')
      const [museDirectBusy, setMuseDirectBusy] = react.useState(false)
      const [checkinResult, setCheckinResult] = react.useState(null)
      const [copiedKey, setCopiedKey] = react.useState('')
      const [resettingCircuit, setResettingCircuit] = react.useState(false)
      const [circuitNotice, setCircuitNotice] = react.useState('')
      const [mediaJobs, setMediaJobs] = react.useState([])
      const [mediaDaily, setMediaDaily] = react.useState(null)
      const [loadingJobs, setLoadingJobs] = react.useState(false)
      const [liveModels, setLiveModels] = react.useState(null)
      const [loadingModels, setLoadingModels] = react.useState(false)
      const [doctor, setDoctor] = react.useState(null)
      const [doctorLoading, setDoctorLoading] = react.useState(false)
      const [doctorBusy, setDoctorBusy] = react.useState('')
      const [gptCfg, setGptCfg] = react.useState({ ready: false, mode: 'api', baseUrl: '', apiKey: '', hasApiKey: false, model: 'gpt-image-1', cdpPort: 9222, enabled: true })
      const [gptSaving, setGptSaving] = react.useState(false)
      const [gptNotice, setGptNotice] = react.useState('')
      const [accountPool, setAccountPool] = react.useState({ accounts: [], enabledCount: 0, totalCount: 0 })
      const [accountsLoading, setAccountsLoading] = react.useState(false)
      const [accountBusy, setAccountBusy] = react.useState('')
      const [accountNotice, setAccountNotice] = react.useState('')
      const [newAccountLabel, setNewAccountLabel] = react.useState('')
      const [confirmDeleteId, setConfirmDeleteId] = react.useState('')
      const [batchCheckinBusy, setBatchCheckinBusy] = react.useState(false)
      const [batchCheckinResult, setBatchCheckinResult] = react.useState(null)
      const [activityData, setActivityData] = react.useState({ total: 0, errorCount: 0, entries: [], days: [] })
      const [activityLoading, setActivityLoading] = react.useState(false)
      const [activityErrorsOnly, setActivityErrorsOnly] = react.useState(false)
      const [themeOverride, setThemeOverride] = react.useState(() => {
        try {
          const saved = typeof localStorage !== 'undefined' ? localStorage.getItem('dsh-doubao-signin:theme') : ''
          return ['auto', 'light', 'dark'].includes(saved) ? saved : ''
        } catch { return '' }
      })

      const value = draft ?? config
      const dirty = draft !== null

      const refreshActivity = react.useCallback(async (onlyErr = activityErrorsOnly) => {
        setActivityLoading(true)
        try {
          const url = `${ACTIVITY_PATH}?errorsOnly=${onlyErr ? '1' : '0'}&limit=40`
          const response = await fetch(url, {
            credentials: 'same-origin',
            headers: { accept: 'application/json' },
          })
          const data = await response.json().catch(() => null)
          if (quotaMounted.current && data && Array.isArray(data.entries)) {
            setActivityData({
              total: Number(data.total ?? data.entries.length),
              errorCount: Number(data.errorCount ?? 0),
              entries: data.entries,
              days: Array.isArray(data.days) ? data.days : [],
            })
          }
        } catch { /* ignore */ }
        finally {
          if (quotaMounted.current) setActivityLoading(false)
        }
      }, [activityErrorsOnly])

      const clearActivityAction = async () => {
        setActivityLoading(true)
        try {
          const response = await fetch(ACTIVITY_PATH, {
            method: 'POST',
            credentials: 'same-origin',
            headers: { 'content-type': 'application/json', accept: 'application/json' },
            body: JSON.stringify({ action: 'clear' }),
          })
          if (response.ok && quotaMounted.current) {
            setActivityData({ total: 0, errorCount: 0, entries: [], days: [] })
          }
        } catch { /* ignore */ }
        finally {
          if (quotaMounted.current) setActivityLoading(false)
        }
      }

      const runBatchCheckinAction = async () => {
        if (batchCheckinBusy) return
        setBatchCheckinBusy(true)
        setBatchCheckinResult(null)
        try {
          const response = await fetch(CHECKIN_ALL_PATH, {
            method: 'POST',
            credentials: 'same-origin',
            headers: { accept: 'application/json' },
          })
          const data = await response.json().catch(() => null)
          if (quotaMounted.current) {
            setBatchCheckinResult(data || { ok: false, message: '批量签到无响应', results: [] })
            void refreshStatus(true)
            void refreshAccounts()
            void refreshActivity()
          }
        } catch (error) {
          if (quotaMounted.current) {
            setBatchCheckinResult({ ok: false, message: String(error?.message ?? error), results: [] })
          }
        } finally {
          if (quotaMounted.current) setBatchCheckinBusy(false)
        }
      }

      const refreshDoctor = react.useCallback(async () => {
        setDoctorLoading(true)
        try {
          const response = await fetch(DOCTOR_PATH, {
            credentials: 'same-origin',
            headers: { accept: 'application/json' },
          })
          const data = await response.json().catch(() => null)
          if (quotaMounted.current && data && typeof data === 'object') setDoctor(data)
        } catch (error) {
          if (quotaMounted.current) {
            setDoctor({ ok: false, summary: `体检请求失败: ${error?.message ?? error}`, checks: [] })
          }
        } finally {
          if (quotaMounted.current) setDoctorLoading(false)
        }
      }, [])

      const runDoctorFix = async action => {
        if (!action || doctorBusy) return
        if (action === 'tab_muse') { setTab('muse'); void refreshMuseStatus(); return }
        if (action === 'tab_gateway') { setTab('gateway'); void refreshGptConfig(); return }
        setDoctorBusy(action)
        try {
          if (action === 'login') { setTab('login'); void refreshAccounts(); await startLogin() }
          else if (action === 'verify') { setTab('login'); void refreshAccounts(); await startVerify() }
          else if (action === 'checkin') { await runCheckinAction() }
          else if (action === 'reset_risk') { await resetCheckinRiskAction() }
          else if (action === 'reset_circuit') { await resetCircuitAction() }
        } finally {
          if (quotaMounted.current) {
            setDoctorBusy('')
            void refreshDoctor()
          }
        }
      }

      const refreshAccounts = react.useCallback(async () => {
        const request = ++accountRequest.current
        setAccountsLoading(true)
        try {
          const response = await fetch(ACCOUNTS_PATH, {
            credentials: 'same-origin',
            headers: { accept: 'application/json' },
          })
          const data = await response.json().catch(() => null)
          if (!response.ok || !Array.isArray(data?.accounts)) throw new Error('读取账号列表失败，请刷新重试。')
          if (quotaMounted.current && request === accountRequest.current) {
            setAccountPool({
              accounts: data.accounts,
              enabledCount: Number(data.enabledCount ?? 0),
              totalCount: Number(data.totalCount ?? data.accounts.length),
            })
          }
        } catch (error) {
          if (quotaMounted.current && request === accountRequest.current) setAccountNotice('✗ ' + error.message)
        } finally {
          if (quotaMounted.current && request === accountRequest.current) setAccountsLoading(false)
        }
      }, [])

      const runAccountAction = async (action, id, extra = {}) => {
        if (!id || accountBusy) return
        setAccountBusy(`${action}:${id}`)
        setAccountNotice('')
        try {
          const response = await fetch(ACCOUNTS_ACTION_PATH, {
            method: 'POST',
            credentials: 'same-origin',
            headers: { 'content-type': 'application/json', accept: 'application/json' },
            body: JSON.stringify({ action, id, ...extra }),
          })
          const data = await response.json().catch(() => null)
          if (!response.ok || data?.ok !== true) throw new Error(data?.error || `HTTP ${response.status}`)
          if (quotaMounted.current) {
            accountRequest.current++
            setAccountsLoading(false)
            if (Array.isArray(data.accounts)) {
              setAccountPool({
                accounts: data.accounts,
                enabledCount: Number(data.enabledCount ?? 0),
                totalCount: Number(data.totalCount ?? data.accounts.length),
              })
            }
            setConfirmDeleteId('')
            setAccountNotice(
              action === 'prefer'
                ? '✓ 已设为优先主力账号'
                : action === 'delete'
                  ? '✓ 已移除账号及其隔离凭据'
                  : action === 'disable'
                    ? '✓ 已停用该账号'
                    : '✓ 账号状态已更新',
            )
            refreshAfterAccountChange()
          }
        } catch (error) {
          if (quotaMounted.current) setAccountNotice(`✗ 操作失败：${error?.message ?? error}`)
        } finally {
          if (quotaMounted.current) setAccountBusy('')
        }
      }

      const refreshGptConfig = react.useCallback(async () => {
        try {
          const response = await fetch(GPT_CONFIG_PATH, {
            credentials: 'same-origin',
            headers: { accept: 'application/json' },
          })
          const data = await response.json().catch(() => null)
          if (quotaMounted.current && data && typeof data === 'object') {
            setGptCfg(prev => ({
              ...prev,
              ready: Boolean(data.ready),
              enabled: data.enabled !== false,
              mode: data.mode === 'browser' ? 'browser' : 'api',
              baseUrl: String(data.baseUrl ?? ''),
              hasApiKey: Boolean(data.hasApiKey),
              model: String(data.model || 'gpt-image-1'),
              cdpPort: Number(data.cdpPort || 9222),
              apiKey: '',
            }))
          }
        } catch { /* ignore */ }
      }, [])

      const saveGptConfigAction = async () => {
        setGptSaving(true)
        setGptNotice('')
        try {
          const payload = {
            enabled: gptCfg.enabled !== false,
            mode: gptCfg.mode === 'browser' ? 'browser' : 'api',
            baseUrl: String(gptCfg.baseUrl ?? '').trim(),
            model: String(gptCfg.model || 'gpt-image-1').trim(),
            cdpPort: Number(gptCfg.cdpPort) || 9222,
            ...(gptCfg.apiKey ? { apiKey: gptCfg.apiKey } : {}),
          }
          const response = await fetch(GPT_CONFIG_PATH, {
            method: 'POST',
            credentials: 'same-origin',
            headers: { 'content-type': 'application/json', accept: 'application/json' },
            body: JSON.stringify(payload),
          })
          const data = await response.json().catch(() => null)
          if (!response.ok || data?.ok === false) throw new Error(data?.error || `HTTP ${response.status}`)
          if (quotaMounted.current) {
            setGptCfg(prev => ({
              ...prev,
              ready: Boolean(data.ready),
              hasApiKey: Boolean(data.hasApiKey),
              apiKey: '',
            }))
            setGptNotice(data.ready ? '✓ gpt-image 配置已保存并就绪（重启或刷新模型选择器即可见）' : '✓ 已保存（尚未就绪，请填写 Base URL 或切换浏览器模式）')
          }
        } catch (error) {
          if (quotaMounted.current) setGptNotice(`✗ 保存失败：${error?.message ?? error}`)
        } finally {
          if (quotaMounted.current) setGptSaving(false)
        }
      }

      const copyText = (key, text) => {
        const markCopied = () => {
          setCopiedKey(key)
          setTimeout(() => { if (quotaMounted.current) setCopiedKey(cur => (cur === key ? '' : cur)) }, 1800)
        }
        try {
          if (typeof navigator !== 'undefined' && navigator.clipboard?.writeText) {
            void navigator.clipboard.writeText(text).then(markCopied).catch(() => {})
            return
          }
          if (typeof document !== 'undefined') {
            const ta = document.createElement('textarea')
            ta.value = text
            document.body.appendChild(ta)
            ta.select()
            document.execCommand?.('copy')
            ta.remove()
            markCopied()
          }
        } catch { /* 复制失败不影响功能 */ }
      }

      const refreshPluginStatus = react.useCallback(async () => {
        try {
          const response = await fetch(PLUGIN_STATUS_PATH, {
            credentials: 'same-origin',
            headers: { accept: 'application/json' },
            signal: AbortSignal.timeout(10_000),
          })
          if (!response.ok) return
          const data = await response.json()
          if (data?.ok === true && quotaMounted.current) setPluginStatus(data)
        } catch {
          // 兼容精简测试环境（未注册 /status 时静默忽略）
        }
      }, [])

      const refreshStatus = react.useCallback(async (replace = false) => {
        if (!quotaMounted.current) return
        setNow(Date.now())
        if (quotaRequest.current && !replace) return
        quotaRequest.current?.abort()
        const request = new AbortController()
        quotaRequest.current = request
        setChecking(true)
        try {
          const response = await fetch(STATUS_PATH, {
            credentials: 'same-origin',
            headers: { accept: 'application/json' },
            signal: AbortSignal.any([request.signal, AbortSignal.timeout(25_000)]),
          })
          if (!response.ok) throw new Error(String(response.status))
          const data = await response.json()
          if (typeof data?.ok !== 'boolean') throw new Error('Invalid quota response')
          if (quotaRequest.current !== request) return
          setStatus(data)
          setStatusError(false)
        } catch {
          if (quotaRequest.current !== request) return
          setStatus(null)
          setStatusError(true)
        } finally {
          if (quotaRequest.current === request) {
            quotaRequest.current = null
            setNow(Date.now())
            setChecking(false)
          }
        }
      }, [])

      const refreshMediaJobs = react.useCallback(async () => {
        setLoadingJobs(true)
        try {
          const response = await fetch(MEDIA_JOBS_PATH, {
            credentials: 'same-origin',
            headers: { accept: 'application/json' },
            signal: AbortSignal.timeout(15_000),
          })
          if (!response.ok) return
          const data = await response.json()
          if (data?.ok === true && quotaMounted.current) {
            setMediaJobs(Array.isArray(data.jobs) ? data.jobs : [])
            setMediaDaily(data.daily ?? null)
          }
        } catch {
          // 兼容未注册创作画廊路由的测试环境
        } finally {
          if (quotaMounted.current) setLoadingJobs(false)
        }
      }, [])

      const refreshCatalogModels = react.useCallback(async (force = false) => {
        if (force) setLoadingModels(true)
        try {
          const response = await fetch(MODELS_PATH, {
            method: force ? 'POST' : 'GET',
            credentials: 'same-origin',
            headers: { accept: 'application/json' },
            signal: AbortSignal.timeout(15_000),
          })
          if (!response.ok) return
          const data = await response.json()
          if (Array.isArray(data?.models) && quotaMounted.current) {
            setLiveModels(data.models)
          }
        } catch {
          // 兼容精简测试环境
        } finally {
          if (force && quotaMounted.current) setLoadingModels(false)
        }
      }, [])

      const refreshCacheUsage = react.useCallback(async () => {
        try {
          const response = await fetch(CACHE_USAGE_PATH, {
            method: 'GET', credentials: 'same-origin', headers: { accept: 'application/json' },
            signal: AbortSignal.timeout(20_000),
          })
          const data = await response.json().catch(() => null)
          if (quotaMounted.current) setCacheUsage(response.ok && data?.ok ? data : null)
        } catch { /* ignore */ }
      }, [])

      const cleanBrowserCache = react.useCallback(async () => {
        if (cacheCleaning) return
        setCacheCleaning(true)
        setCacheNotice('')
        try {
          const response = await fetch(CACHE_CLEAN_PATH, {
            method: 'POST', credentials: 'same-origin', headers: { accept: 'application/json' },
            signal: AbortSignal.timeout(60_000),
          })
          const data = await response.json().catch(() => null)
          if (quotaMounted.current) {
            if (!response.ok || !Number.isFinite(data?.freedBytes)) {
              setCacheNotice(`清理失败: ${data?.error ?? '未知错误'}`)
            } else {
              const skipped = Array.isArray(data?.failed) && data.failed.length ? `（${data.failed.length} 项无法安全清理，已跳过）` : ''
              setCacheNotice(`已释放约 ${data?.freedMB ?? 0} MB 浏览器缓存${skipped}`)
            }
          }
          await refreshCacheUsage()
        } catch (error) {
          if (quotaMounted.current) setCacheNotice(`清理失败: ${String(error?.message ?? error)}`)
        } finally {
          if (quotaMounted.current) setCacheCleaning(false)
        }
      }, [cacheCleaning, refreshCacheUsage])

      const refreshTasks = react.useCallback(async () => {
        if (tasksLoadingRef.current) return
        const request = {}
        tasksLoadingRef.current = request
        setTasksLoading(true)
        try {
          const response = await fetch(TASKS_PATH, {
            method: 'GET',
            credentials: 'same-origin',
            headers: { accept: 'application/json' },
            signal: AbortSignal.timeout(15_000),
          })
          const data = await response.json().catch(() => null)
          if (quotaMounted.current && tasksLoadingRef.current === request) {
            setTasks(data || { ok: false, tasks: [], message: `任务面板响应异常（HTTP ${response.status}）` })
            const wf = Array.isArray(data?.tasks) ? data.tasks.find(x => x.code === 'select_work_fields') : null
            if (Array.isArray(wf?.selectedIds) && wf.selectedIds.length > 0) {
              setSelectedFields(wf.selectedIds)
            }
          }
        } catch {
          if (quotaMounted.current && tasksLoadingRef.current === request) setTasks({ ok: false, tasks: [], message: '任务面板读取失败' })
        } finally {
          if (tasksLoadingRef.current === request) {
            tasksLoadingRef.current = false
            if (quotaMounted.current) setTasksLoading(false)
          }
        }
      }, [])

      const runTaskClaim = react.useCallback(async task => {
        const code = typeof task === 'string' ? task : String(task?.code ?? '')
        const taskId = typeof task === 'object' ? String(task?.taskId ?? '') : ''
        const taskStatus = typeof task === 'object' ? Number(task?.status ?? 0) : 0
        if (!code || taskBusy) return
        if (code === 'select_work_fields' && taskStatus !== 2 && !taskId && selectedFields.length === 0) {
          setTaskAction({ ok: false, message: '请先至少勾选一个工作领域。' })
          return
        }
        setTaskBusy(code)
        try {
          const body = code === 'select_work_fields'
            ? { action: 'claim', taskCode: code, taskId, fields: selectedFields }
            : (code === 'daily_signin'
                ? { action: 'checkin', taskCode: code, taskId }
                : { action: 'claim', taskCode: code, taskId, ...(code === 'all' ? { fields: selectedFields } : {}) })
          const response = await fetch(TASK_CLAIM_PATH, {
            method: 'POST',
            credentials: 'same-origin',
            headers: { 'content-type': 'application/json', accept: 'application/json' },
            body: JSON.stringify(body),
            signal: AbortSignal.timeout(code === 'all' ? 90_000 : 45_000),
          })
          const data = await response.json().catch(() => null)
          if (quotaMounted.current) {
            setTaskAction(data || { ok: response.ok, message: response.ok ? '操作已提交' : `HTTP ${response.status}` })
            void refreshTasks()
            if (response.ok && data?.ok === true) void refreshStatus(true)
          }
        } catch (error) {
          if (quotaMounted.current) setTaskAction({ ok: false, message: String(error?.message ?? error) })
        } finally {
          if (quotaMounted.current) setTaskBusy('')
        }
      }, [taskBusy, selectedFields, refreshTasks, refreshStatus])

      react.useEffect(() => {
        quotaMounted.current = true
        void refreshStatus()
        void refreshPluginStatus()
        void refreshMediaJobs()
        void refreshCatalogModels(false)
        void refreshTasks()
        const timer = setInterval(() => {
          void refreshStatus()
          void refreshPluginStatus()
          void refreshMediaJobs()
        }, QUOTA_REFRESH_INTERVAL_MS)
        return () => {
          quotaMounted.current = false
          clearInterval(timer)
          if (loginPollTimer.current !== null) clearTimeout(loginPollTimer.current)
          if (verifyPollTimer.current !== null) clearTimeout(verifyPollTimer.current)
          if (musePollTimer.current !== null) clearTimeout(musePollTimer.current)
          if (museOAuthPollTimer.current !== null) clearTimeout(museOAuthPollTimer.current)
          quotaRequest.current?.abort()
          quotaRequest.current = null
        }
      }, [refreshStatus, refreshPluginStatus, refreshMediaJobs, refreshCatalogModels])

      const fmtNumber = n => Number.isFinite(n) ? n.toLocaleString('zh-CN') : '—'

      const checkTodayStatus = async () => {
        setCheckingStatus(true)
        setCheckinResult(null)
        try {
          const response = await fetch(CHECKIN_STATUS_PATH, {
            credentials: 'same-origin',
            headers: { accept: 'application/json' },
            signal: AbortSignal.timeout(25_000),
          })
          const data = await response.json()
          if (typeof data?.state !== 'string' || typeof data.message !== 'string') throw new Error('Invalid check-in status')
          setCheckinResult({ ok: response.ok && data.ok === true, state: data.state, message: data.message })
        } catch {
          setCheckinResult({ ok: false, state: 'error', message: t('checkin.unavailable') })
        } finally {
          setCheckingStatus(false)
        }
      }

      const runCheckinAction = async () => {
        setCheckingIn(true)
        setCheckinResult(null)
        try {
          const response = await fetch(CHECKIN_RUN_PATH, {
            method: 'POST',
            credentials: 'same-origin',
            headers: { accept: 'application/json' },
          })
          const data = await response.json()
          setCheckinResult({ ok: data?.ok === true, state: data?.state ?? 'unknown', message: data?.message ?? '' })
          if (response.ok && data?.ok === true) {
            void refreshStatus(true)
            void refreshTasks()
          }
        } catch (error) {
          setCheckinResult({ ok: false, state: 'error', message: String(error?.message ?? error) })
        } finally {
          setCheckingIn(false)
        }
      }

      const resetCheckinRiskAction = async () => {
        setCheckingStatus(true)
        try {
          const response = await fetch(CHECKIN_RISK_RESET_PATH, {
            method: 'POST',
            credentials: 'same-origin',
            headers: { accept: 'application/json' },
          })
          const data = await response.json().catch(() => null)
          setCheckinResult({
            ok: response.ok && data?.ok !== false,
            state: 'reset',
            message: data?.message ?? '已清除今日风控本地计数。',
          })
        } catch (error) {
          setCheckinResult({ ok: false, state: 'error', message: String(error?.message ?? error) })
        } finally {
          setCheckingStatus(false)
        }
      }

      const refreshAfterAccountChange = () => {
        setStatus(null)
        setCheckinResult(null)
        setTaskAction(null)
        setTasks(null)
        setSelectedFields(['office'])
        tasksLoadingRef.current = false
        void refreshStatus(true)
        void refreshPluginStatus()
        void refreshTasks()
      }

      const pollLogin = async attempt => {
        if (!quotaMounted.current || attempt !== loginAttempt.current) return
        try {
          const response = await fetch(LOGIN_POLL_PATH, {
            credentials: 'same-origin',
            headers: { accept: 'application/json' },
          })
          const data = await response.json()
          if (!response.ok || !data?.phase) throw new Error(data?.message || '无法获取登录进度，请重试。')
          const phase = data.phase
          if (!quotaMounted.current || attempt !== loginAttempt.current) return
          setLogin({ phase, message: data?.message ?? '' })
          if (phase === 'waiting' || phase === 'starting') {
            loginPollTimer.current = setTimeout(() => { void pollLogin(attempt) }, LOGIN_POLL_INTERVAL_MS)
          } else if (phase === 'success') {
            setCircuitNotice('')
            setNewAccountLabel('')
            refreshAfterAccountChange()
            void refreshAccounts()
          }
        } catch (error) {
          if (quotaMounted.current && attempt === loginAttempt.current) setLogin({ phase: 'error', message: String(error?.message ?? error) })
        }
      }

      const startLogin = async () => {
        const attempt = ++loginAttempt.current
        if (loginPollTimer.current !== null) clearTimeout(loginPollTimer.current)
        setLogin({ phase: 'starting', message: t('action.starting') })
        try {
          const cleanLabel = String(newAccountLabel ?? '').trim()
          const response = await fetch(LOGIN_START_PATH, {
            method: 'POST',
            credentials: 'same-origin',
            headers: {
              accept: 'application/json',
              ...(cleanLabel ? { 'content-type': 'application/json' } : {}),
            },
            ...(cleanLabel ? { body: JSON.stringify({ label: cleanLabel }) } : {}),
          })
          const data = await response.json()
          if (!quotaMounted.current || attempt !== loginAttempt.current) return
          if (!response.ok || data?.ok === false || !data?.phase) throw new Error(data?.message || '启动登录失败，请重试。')
          setLogin({ phase: data.phase, message: data.message ?? '' })
          void pollLogin(attempt)
        } catch (error) {
          if (quotaMounted.current && attempt === loginAttempt.current) setLogin({ phase: 'error', message: String(error?.message ?? error) })
        }
      }

      const cancelLogin = async () => {
        const attempt = ++loginAttempt.current
        if (loginPollTimer.current !== null) {
          clearTimeout(loginPollTimer.current)
          loginPollTimer.current = null
        }
        setLogin({ phase: 'waiting', message: '正在关闭扫码窗口…' })
        try {
          const response = await fetch(LOGIN_CANCEL_PATH, {
            method: 'POST',
            credentials: 'same-origin',
            headers: { accept: 'application/json' },
          })
          if (!response.ok) throw new Error('取消扫码失败，请重试。')
          if (quotaMounted.current && attempt === loginAttempt.current) setLogin({ phase: 'idle' })
        } catch (error) {
          if (quotaMounted.current && attempt === loginAttempt.current) {
            setLogin({ phase: 'error', message: `取消失败：${error.message || error}。可关闭弹出的浏览器窗口后重试。` })
          }
        }
      }

      const pollVerify = async attempt => {
        if (!quotaMounted.current || attempt !== verifyAttempt.current) return
        try {
          const response = await fetch(VERIFY_POLL_PATH, {
            credentials: 'same-origin',
            headers: { accept: 'application/json' },
          })
          const data = await response.json()
          const phase = data?.phase ?? 'waiting'
          if (!quotaMounted.current || attempt !== verifyAttempt.current) return
          setVerify({ phase, message: data?.message ?? '' })
          if (phase === 'waiting' || phase === 'starting') {
            verifyPollTimer.current = setTimeout(() => { void pollVerify(attempt) }, LOGIN_POLL_INTERVAL_MS)
          } else if (phase === 'success' || phase === 'no_challenge') {
            setCircuitNotice(data?.message || (phase === 'success' ? t('action.verifyOk') : t('action.noChallenge')))
            void refreshPluginStatus()
          }
        } catch (error) {
          if (quotaMounted.current && attempt === verifyAttempt.current) setVerify({ phase: 'error', message: String(error?.message ?? error) })
        }
      }

      const startVerify = async () => {
        const attempt = ++verifyAttempt.current
        setCircuitNotice('')
        if (verifyPollTimer.current !== null) clearTimeout(verifyPollTimer.current)
        setVerify({ phase: 'starting', message: t('action.starting') })
        try {
          const response = await fetch(VERIFY_START_PATH, {
            method: 'POST',
            credentials: 'same-origin',
            headers: { accept: 'application/json' },
          })
          const data = await response.json().catch(() => ({}))
          if (!quotaMounted.current || attempt !== verifyAttempt.current) return
          if (!response.ok || data?.ok === false) {
            setVerify({ phase: 'error', message: data?.message || `验证启动失败 (HTTP ${response.status})` })
            return
          }
          setVerify({ phase: data?.phase ?? 'waiting', message: data?.message ?? '' })
          void pollVerify(attempt)
        } catch (error) {
          if (quotaMounted.current && attempt === verifyAttempt.current) setVerify({ phase: 'error', message: String(error?.message ?? error) })
        }
      }

      const cancelVerify = async () => {
        ++verifyAttempt.current
        if (verifyPollTimer.current !== null) {
          clearTimeout(verifyPollTimer.current)
          verifyPollTimer.current = null
        }
        setVerify({ phase: 'idle' })
        try {
          await fetch(VERIFY_CANCEL_PATH, {
            method: 'POST',
            credentials: 'same-origin',
            headers: { accept: 'application/json' },
          })
        } catch { /* ignore */ }
      }

      const resetCircuitAction = async () => {
        setResettingCircuit(true)
        setCircuitNotice('')
        try {
          const response = await fetch(CIRCUIT_RESET_PATH, {
            method: 'POST',
            credentials: 'same-origin',
            headers: { accept: 'application/json' },
          })
          const data = await response.json().catch(() => ({}))
          if (response.ok && data?.ok !== false) {
            if (verify?.phase === 'starting' || verify?.phase === 'waiting') await cancelVerify()
            setVerify({ phase: 'idle' })
            setPluginStatus(cur => ({ ...(cur ?? {}), circuitOpen: false, rateLimited: false, noChallenge: false, circuitRemainingSec: 0 }))
            setCircuitNotice(data?.message || t('circuit.cleared'))
          }
        } catch {
          // 忽略偶发读取失败
        } finally {
          setResettingCircuit(false)
          void refreshPluginStatus()
        }
      }

      const setField = (key, next) => setDraft(current => ({ ...(current ?? config), [key]: next }))

      const resumeMediaJobAction = async id => {
        try {
          await fetch(`${MEDIA_RESUME_PATH}?id=${encodeURIComponent(id)}`, {
            method: 'POST',
            credentials: 'same-origin',
            headers: { accept: 'application/json' },
          })
        } catch { /* ignore */ }
        void refreshMediaJobs()
      }

      const cancelMediaJobAction = async id => {
        try {
          await fetch(`${MEDIA_CANCEL_PATH}?id=${encodeURIComponent(id)}`, {
            method: 'POST',
            credentials: 'same-origin',
            headers: { accept: 'application/json' },
          })
        } catch { /* ignore */ }
        void refreshMediaJobs()
      }

      const refreshMuseStatus = react.useCallback(async () => {
        setMuseLoading(true)
        try {
          const response = await fetch(MUSE_STATUS_PATH, {
            credentials: 'same-origin',
            headers: { accept: 'application/json' },
            signal: AbortSignal.timeout(15_000),
          })
          if (!response.ok) return
          const data = await response.json()
          if (data?.ok === true && quotaMounted.current) {
            setMuseStatus({
              accounts: Array.isArray(data.accounts) ? data.accounts : [],
              usableCount: Number(data.usableCount ?? 0),
              directAccounts: Array.isArray(data.directAccounts) ? data.directAccounts : [],
              directUsableCount: Number(data.directUsableCount ?? 0),
            })
            if (data.loginState?.phase && data.loginState.phase !== 'idle') {
              setMuseLoginState(data.loginState)
            }
            if (data.oauthState?.phase && data.oauthState.phase !== 'idle') {
              setMuseOAuthState(data.oauthState)
            }
          }
        } catch {
          // 兼容未注册 Muse 路由的测试环境
        } finally {
          if (quotaMounted.current) setMuseLoading(false)
        }
      }, [])

      const importMuseCookiesAction = async () => {
        const raw = String(museCookieText ?? '').trim()
        if (!raw) {
          setMuseNotice('请先粘贴 muse.ai 的 Cookie 头或导出的 JSON 数组。')
          return
        }
        setMuseImporting(true)
        setMuseNotice('')
        try {
          const response = await fetch(MUSE_IMPORT_PATH, {
            method: 'POST',
            credentials: 'same-origin',
            headers: { 'content-type': 'application/json', accept: 'application/json' },
            body: JSON.stringify({ cookies: raw, label: museLabel }),
          })
          const data = await response.json().catch(() => ({}))
          if (!response.ok || data?.ok === false) {
            setMuseNotice(data?.error || 'Muse Cookie 导入失败')
            return
          }
          setMuseCookieText('')
          setMuseLabel('')
          setMuseStatus({
            accounts: Array.isArray(data.accounts) ? data.accounts : [],
            usableCount: (data.accounts ?? []).filter(a => a.enabled && a.essentialOk).length,
          })
          setMuseNotice(`导入成功：${data.account?.label ?? '已入库'}${data.vmState ? `（VM=${data.vmState}）` : ''}`)
        } catch (err) {
          setMuseNotice(`导入异常: ${err?.message ?? err}`)
        } finally {
          if (quotaMounted.current) setMuseImporting(false)
        }
      }

      const runMuseAccountAction = async (action, id, extra = {}) => {
        setMuseLoading(true)
        setMuseNotice('')
        try {
          const response = await fetch(MUSE_ACTION_PATH, {
            method: 'POST',
            credentials: 'same-origin',
            headers: { 'content-type': 'application/json', accept: 'application/json' },
            body: JSON.stringify({ action, id, ...extra }),
          })
          const data = await response.json().catch(() => ({}))
          if (Array.isArray(data?.accounts) || Array.isArray(data?.directAccounts)) {
            setMuseStatus(prev => ({
              accounts: Array.isArray(data.accounts) ? data.accounts : (prev.accounts ?? []),
              usableCount: Array.isArray(data.accounts) ? data.accounts.filter(a => a.enabled && a.essentialOk).length : (prev.usableCount ?? 0),
              directAccounts: Array.isArray(data.directAccounts) ? data.directAccounts : (prev.directAccounts ?? []),
              directUsableCount: Array.isArray(data.directAccounts) ? data.directAccounts.filter(a => a.enabled).length : (prev.directUsableCount ?? 0),
            }))
          } else {
            void refreshMuseStatus()
          }
          if (action === 'keepalive' || action === 'keepaliveAll') {
            setMuseNotice(data?.ok === false ? `续签提示: ${data.error || '失败'}` : 'Muse 会话续签与 VM 保活完成')
          } else if (action === 'cleanupThreads' || action === 'cleanupThreadsAll') {
            setMuseNotice(data?.message || (data?.ok === false ? `清理失败: ${data.error || '未知错误'}` : 'Muse 副对话清理完成'))
          } else if (action.startsWith('direct')) {
            setMuseDirectNotice(data?.message || (data?.ok === false ? `直连操作失败: ${data.error || '未知错误'}` : 'Muse 直连凭据已更新'))
          }
        } catch (err) {
          setMuseNotice(`操作失败: ${err?.message ?? err}`)
        } finally {
          if (quotaMounted.current) setMuseLoading(false)
        }
      }

      const pollMuseLogin = () => {
        if (!quotaMounted.current) return
        if (musePollTimer.current !== null) clearTimeout(musePollTimer.current)
        musePollTimer.current = setTimeout(async () => {
          try {
            const response = await fetch(MUSE_LOGIN_POLL_PATH, {
              credentials: 'same-origin',
              headers: { accept: 'application/json' },
              signal: AbortSignal.timeout(10_000),
            })
            const data = await response.json().catch(() => ({}))
            if (!quotaMounted.current) return
            setMuseLoginState(data)
            if (data.phase === 'starting' || data.phase === 'waiting') {
              pollMuseLogin()
            } else {
              void refreshMuseStatus()
            }
          } catch {
            if (quotaMounted.current) pollMuseLogin()
          }
        }, LOGIN_POLL_INTERVAL_MS)
      }

      const startMuseLoginAction = async () => {
        if (musePollTimer.current !== null) clearTimeout(musePollTimer.current)
        setMuseLoginState({ phase: 'starting', message: '正在打开独立浏览器访问 muse.ai…' })
        try {
          const response = await fetch(MUSE_LOGIN_START_PATH, {
            method: 'POST',
            credentials: 'same-origin',
            headers: { 'content-type': 'application/json', accept: 'application/json' },
            body: JSON.stringify({ label: museLabel }),
          })
          const data = await response.json().catch(() => ({}))
          setMuseLoginState(data)
          if (data.phase === 'starting' || data.phase === 'waiting') {
            pollMuseLogin()
          }
        } catch (err) {
          setMuseLoginState({ phase: 'error', message: err?.message ?? '无法启动 Muse 登录浏览器' })
        }
      }

      const cancelMuseLoginAction = async () => {
        if (musePollTimer.current !== null) clearTimeout(musePollTimer.current)
        setMuseLoginState({ phase: 'idle' })
        try {
          await fetch(MUSE_LOGIN_CANCEL_PATH, { method: 'POST', credentials: 'same-origin' })
        } catch { /* ignore */ }
      }

      const pollMuseOAuth = () => {
        if (!quotaMounted.current) return
        if (museOAuthPollTimer.current !== null) clearTimeout(museOAuthPollTimer.current)
        museOAuthPollTimer.current = setTimeout(async () => {
          try {
            const response = await fetch(MUSE_OAUTH_POLL_PATH, {
              credentials: 'same-origin',
              headers: { accept: 'application/json' },
              signal: AbortSignal.timeout(10_000),
            })
            const data = await response.json().catch(() => ({}))
            if (!quotaMounted.current) return
            setMuseOAuthState(data)
            if (Array.isArray(data.directAccounts)) {
              setMuseStatus(prev => ({
                ...prev,
                directAccounts: data.directAccounts,
                directUsableCount: data.directAccounts.filter(a => a.enabled).length,
              }))
            }
            if (data.phase === 'waiting' || data.phase === 'exchanging') {
              pollMuseOAuth()
            } else {
              void refreshMuseStatus()
            }
          } catch {
            if (quotaMounted.current) pollMuseOAuth()
          }
        }, LOGIN_POLL_INTERVAL_MS)
      }

      const startMuseOAuthAction = async () => {
        if (museOAuthPollTimer.current !== null) clearTimeout(museOAuthPollTimer.current)
        setMuseDirectNotice('')
        setMuseOAuthState({ phase: 'starting', message: '正在向 auth.meta.com 申请 OAuth 设备授权码…' })
        try {
          const response = await fetch(MUSE_OAUTH_START_PATH, {
            method: 'POST',
            credentials: 'same-origin',
            headers: { 'content-type': 'application/json', accept: 'application/json' },
            body: JSON.stringify({ label: museDirectLabel }),
          })
          const data = await response.json().catch(() => ({}))
          setMuseOAuthState(data)
          if (data.phase === 'waiting' || data.phase === 'exchanging') {
            pollMuseOAuth()
          }
        } catch (err) {
          setMuseOAuthState({ phase: 'error', message: err?.message ?? '无法发起 Meta OAuth 授权' })
        }
      }

      const cancelMuseOAuthAction = async () => {
        if (museOAuthPollTimer.current !== null) clearTimeout(museOAuthPollTimer.current)
        setMuseOAuthState({ phase: 'idle' })
        try {
          await fetch(MUSE_OAUTH_CANCEL_PATH, { method: 'POST', credentials: 'same-origin' })
        } catch { /* ignore */ }
      }

      const importMuseDirectKeyAction = async () => {
        const raw = String(museDirectKey ?? '').trim()
        if (!raw) {
          setMuseDirectNotice('请先填入 LLM|... 格式的 Meta Model API Key。')
          return
        }
        setMuseDirectBusy(true)
        setMuseDirectNotice('')
        try {
          await runMuseAccountAction('directImportKey', '', { apiKey: raw, label: museDirectLabel })
          setMuseDirectKey('')
          setMuseDirectLabel('')
        } finally {
          if (quotaMounted.current) setMuseDirectBusy(false)
        }
      }

      const save = async () => {
        if (draft === null || saving) return
        const canMutate = typeof settingsScope?.mutate === 'function'
        const canSet = typeof settingsScope?.set === 'function'
        if (!canMutate && !canSet) return
        const whitelist = [
          'ephemeral', 'directFirst', 'allowBridgeFallback', 'relaunchClient',
          'autoCheckin', 'includeWorkModels', 'includeLocalModels', 'hiddenModels', 'openaiGatewayEnabled', 'openaiGatewayPort',
          'allowSpend', 'allowVideoSpend', 'notifyDesktop', 'minCreditsToKeep',
          'fallbackImageBaseUrl', 'fallbackImageModel', 'theme',
          'contextWindowPreset', 'contextWindowCustom', 'contextWindowAllowExceed',
        ]
        const entries = []
        for (const key of whitelist) {
          if (!Object.prototype.hasOwnProperty.call(draft, key)) continue
          if (draft[key] === undefined || draft[key] === config[key]) continue
          let next = draft[key]
          if (key === 'openaiGatewayPort') {
            const port = next === '' || next === null ? NaN : Number(next)
            if (!Number.isInteger(port) || port <= 0 || port > 65535) continue
            next = port
          }
          entries.push([key, next])
        }
        if (entries.length === 0) {
          setDraft(null)
          setSaveError('')
          return
        }
        setSaving(true)
        setSaveError('')
        try {
          let ok = false
          if (canMutate) {
            const ops = entries.map(([key, value]) => ({ op: 'set', path: [key], value }))
            ok = (await settingsScope.mutate(ops, snapshot?.revision)) !== false
          } else {
            const results = await Promise.all(entries.map(([key, next]) => settingsScope.set(key, next)))
            ok = results.every(result => result !== false)
          }
          if (!ok) {
            setSaveError(t('hint.saveFailed'))
            return
          }
          setDraft(null)
          setSavedAt(Date.now())
          void refreshPluginStatus()
        } catch (error) {
          console.error('[dsh-doubao-signin] failed to save settings:', error)
          setSaveError(`${t('hint.saveFailed')}${error?.message ? `：${error.message}` : ''}`)
        } finally {
          setSaving(false)
        }
      }

      const group = (key, title, children, rightEl = null) => h('section', { key, className: 'dsm-doubao-signin-section' },
        h('div', { className: 'dsm-doubao-signin-section-head' },
          h('h4', { className: 'dsm-doubao-signin-group-title' }, title),
          rightEl),
        ...(Array.isArray(children) ? children : [children]).filter(Boolean))

      const switchRow = (key, label, description, checked, onChange) => h('div', { key, className: 'dsm-doubao-signin-switchrow' },
        h('div', { className: 'dsm-doubao-signin-switchrow-copy' },
          h('span', { className: 'dsm-doubao-signin-switchrow-label' }, label),
          description ? h('span', { className: 'dsm-doubao-signin-switchrow-desc' }, description) : null),
        h('label', { className: 'dsm-doubao-signin-switch' },
          h('input', { type: 'checkbox', checked: checked === true, onChange: event => onChange(event.target.checked) })))

      const button = (key, label, onClick, variant = 'outline', disabled = false) => h('button', {
        key,
        type: 'button',
        className: `dsm-doubao-signin-btn dsm-doubao-signin-btn-${variant}`,
        disabled,
        onClick,
      }, label)

      const copyRow = (key, label, val) => h('div', { key, className: 'dsm-doubao-signin-kv' },
        h('div', { className: 'dsm-doubao-signin-kv-copy' },
          h('span', { className: 'dsm-doubao-signin-kv-label' }, label),
          h('span', { className: 'dsm-doubao-signin-kv-val' }, val)),
        button(`cp-${key}`, copiedKey === key ? t('action.copied') : t('action.copy'), () => copyText(key, val), 'outline'))

      const panel = (id, children) => h('div', {
        key: `panel-${id}`,
        className: 'dsm-doubao-signin-panel',
        hidden: tab !== id,
      }, ...children.filter(Boolean))

      const ephemeralOn = pluginStatus ? pluginStatus.ephemeral : value.ephemeral !== false
      const gwListening = pluginStatus?.gatewayListening === true
      const gwPort = pluginStatus?.gatewayPort ?? value.openaiGatewayPort ?? 8793
      const circuitOpen = pluginStatus?.circuitOpen === true
      const rateLimited = circuitOpen && pluginStatus?.rateLimited === true
      const noChallenge = circuitOpen && pluginStatus?.noChallenge === true
      const circuitHint = rateLimited ? 'circuit.rateLimit' : noChallenge ? 'action.noChallenge' : 'circuit.banner'
      const verifying = verify?.phase === 'starting' || verify?.phase === 'waiting'
      const circuitRemainSec = Number(pluginStatus?.circuitRemainingSec ?? 0)
      const openAiUrl = `http://127.0.0.1:${gwPort}/v1`
      const anthropicUrl = `http://127.0.0.1:${gwPort}`
      const mcpUrl = `http://127.0.0.1:${gwPort}/mcp`

      // 新的冷却不能沿用上一轮的重置或验证提示。
      const visibleNotice = circuitOpen && (rateLimited || verify?.phase === 'idle'
        || (verify?.phase === 'no_challenge' && !noChallenge)) ? '' : circuitNotice
      const circuitAlertBox = keyPrefix => (!circuitOpen && !visibleNotice && !verifying && verify?.phase !== 'error') ? null : h('div', {
        key: `${keyPrefix}-circuit`,
        className: 'dsm-doubao-signin-box',
      },
        circuitOpen
          ? h('div', { className: 'dsm-doubao-signin-bar' },
              h('span', { className: 'dsm-doubao-signin-badge dsm-doubao-signin-badge-warn' },
                `${t('badge.circuit.open')}${circuitRemainSec > 0 ? ` (${circuitRemainSec}s)` : ''}`),
              h('div', { className: 'dsm-doubao-signin-bar-actions' },
                !rateLimited && !noChallenge && !verifying ? button(`${keyPrefix}-open-verify`, t('action.verify'), startVerify, 'outline') : null,
                !rateLimited ? button(`${keyPrefix}-reset-circuit`, resettingCircuit ? t('action.resetting') : t('action.resetCircuit'), resetCircuitAction, 'outline', resettingCircuit) : null))
          : null,
        verifying ? button(`${keyPrefix}-cancel-verify`, t('action.cancel'), cancelVerify, 'outline') : null,
        // 两处入口都显示验证进度。
        (verify?.phase === 'starting' || verify?.phase === 'waiting')
          ? h('p', { key: `${keyPrefix}-verify-wait`, className: 'dsm-doubao-signin-hint' }, verify?.message || t('action.verifying'))
          : null,
        verify?.phase === 'error'
          ? h('p', { key: `${keyPrefix}-verify-err`, className: 'dsm-doubao-signin-error' }, verify?.message || t('action.verify'))
          : null,
        circuitOpen && !visibleNotice && !verifying ? h('p', { key: `${keyPrefix}-circuit-hint`, className: 'dsm-doubao-signin-hint' }, t(circuitHint)) : null,
        visibleNotice ? h('p', { key: `${keyPrefix}-circuit-note`, className: 'dsm-doubao-signin-note' }, visibleNotice) : null)

      const activeTheme = ['auto', 'light', 'dark'].includes(themeOverride || value.theme || pluginStatus?.theme)
        ? (themeOverride || value.theme || pluginStatus?.theme)
        : 'auto'
      const nextThemeOf = cur => (cur === 'auto' ? 'dark' : cur === 'dark' ? 'light' : 'auto')
      const themeLabelOf = cur => (cur === 'dark' ? '深色' : cur === 'light' ? '浅色' : '跟随宿主')
      const cycleTheme = () => {
        const next = nextThemeOf(activeTheme)
        setThemeOverride(next)
        try { if (typeof localStorage !== 'undefined') localStorage.setItem('dsh-doubao-signin:theme', next) } catch { /* ignore */ }
        if (typeof settingsScope?.set === 'function') {
          try { settingsScope.set('theme', next) } catch { /* ignore */ }
        }
      }

      const header = h('header', { key: 'head', className: 'dsm-doubao-signin-head' },
        h('div', { className: 'dsm-doubao-signin-head-copy' },
          h('h3', { className: 'dsm-doubao-signin-title' }, t('card.title')),
          h('p', { className: 'dsm-doubao-signin-desc' }, t('card.desc'))),
        h('div', { className: 'dsm-doubao-signin-badges' },
          h('button', {
            key: 'badge-theme',
            type: 'button',
            title: '切换插件面板配色（跟随宿主 / 深色 / 浅色）',
            onClick: cycleTheme,
            className: 'dsm-doubao-signin-badge dsm-doubao-signin-badge-btn dsm-doubao-signin-badge-mute',
          }, `配色：${themeLabelOf(activeTheme)}`),
          circuitOpen ? h('button', {
            key: 'badge-circuit',
            type: 'button',
            onClick: () => setTab('login'),
            className: 'dsm-doubao-signin-badge dsm-doubao-signin-badge-btn dsm-doubao-signin-badge-warn',
          }, `${t('badge.circuit.open')}${circuitRemainSec > 0 ? ` ${circuitRemainSec}s` : ''}`) : null,
          h('span', {
            key: 'badge-eph',
            className: `dsm-doubao-signin-badge${ephemeralOn ? ' dsm-doubao-signin-badge-ok' : ' dsm-doubao-signin-badge-mute'}`,
          }, ephemeralOn ? t('badge.ephemeral.on') : t('badge.ephemeral.off')),
          h('button', {
            key: 'badge-gw',
            type: 'button',
            onClick: () => setTab('gateway'),
            className: `dsm-doubao-signin-badge dsm-doubao-signin-badge-btn${gwListening ? ' dsm-doubao-signin-badge-ok' : ' dsm-doubao-signin-badge-mute'}`,
          }, gwListening ? `${t('badge.gateway.on')} :${gwPort}` : t('badge.gateway.off'))))

      const creditsPanel = []
      const creditsCircuit = circuitAlertBox('credits')
      if (creditsCircuit) creditsPanel.push(creditsCircuit)
      creditsPanel.push(group('g-credits', t('group.credits'), (() => {
        const items = []
        const win = status?.windows
        if (status?.ok === true) {
          items.push(h('div', { key: 'total', className: 'dsm-doubao-signin-bar' },
            h('span', { className: 'dsm-doubao-signin-badge dsm-doubao-signin-badge-ok' }, t('total') + ' ' + fmtNumber(status.total)),
            typeof status.expiringSoon === 'number' && status.expiringSoon > 0
              ? h('span', { className: 'dsm-doubao-signin-badge dsm-doubao-signin-badge-warn', title: '活动赠送额度将在 7 天内过期，建议优先消耗' },
                  `7天内到期 ${fmtNumber(status.expiringSoon)}`)
              : null,
            h('div', { className: 'dsm-doubao-signin-bar-actions' },
              button('credits-doctor', t('action.quickDoctor'), () => { setTab('doctor'); void refreshDoctor(); void refreshActivity() }, 'outline'),
              button('credits-tasks', t('action.quickTasks'), () => { setTab('checkin'); void refreshTasks() }, 'outline'),
              button('credits-refresh', checking ? t('action.checking') : t('action.refresh'), () => refreshStatus(), 'outline', checking))))
          const windows = Array.isArray(win) ? win : []
          if (windows.length > 0) {
            const rows = []
            for (const w of windows) {
              const parts = [w.name + '：' + fmtNumber(w.remaining) + ' / ' + fmtNumber(w.total) + '（已用 ' + w.usedPercent + '%）']
              const remaining = w.resetsAt - now
              if (remaining > 0) {
                const duration = remaining >= 86_400_000
                  ? Math.floor(remaining / 86_400_000) + ' ' + t('days')
                  : remaining >= 3_600_000
                    ? Math.floor(remaining / 3_600_000) + ' ' + t('hours')
                    : Math.ceil(remaining / 60_000) + ' ' + t('minutes')
                parts.push(t('resetIn') + ' ' + duration)
              }
              const pct = Math.max(0, Math.min(100, 100 - (Number(w.usedPercent) || 0)))
              rows.push(h('div', { key: 'w-' + rows.length, className: 'dsm-doubao-signin-wcard' },
                h('div', { key: rows.length, className: 'dsm-doubao-signin-note' }, parts.join(' · ')),
                h('div', { className: 'dsm-doubao-signin-pbar' },
                  h('div', { className: 'dsm-doubao-signin-pfill', style: { width: pct + '%' } }))))
            }
            items.push(h('div', { key: 'windows', className: 'dsm-doubao-signin-section' }, ...rows))
          }
          if (status?.source) {
            items.push(h('p', { key: 'source', className: 'dsm-doubao-signin-hint' }, t('source.' + status.source)))
          }
        } else {
          items.push(h('p', { key: 'unreadable', className: 'dsm-doubao-signin-hint' },
            statusError ? t('unavailable') : (status?.summary || (status ? t('unavailable') : t('loading')))))
          items.push(h('div', { key: 'credits-bar', className: 'dsm-doubao-signin-bar' },
            button('credits-login', t('action.login'), () => { setTab('login'); void refreshAccounts() }, 'primary'),
            button('credits-doctor', t('action.quickDoctor'), () => { setTab('doctor'); void refreshDoctor(); void refreshActivity() }, 'outline'),
            button('credits-refresh', checking ? t('action.checking') : t('action.refresh'), () => refreshStatus(), 'outline', checking)))
        }
        items.push(h('p', { key: 'credits-hint', className: 'dsm-doubao-signin-hint' }, t('hint.credits')))
        return h('div', { key: 'credits-box', className: 'dsm-doubao-signin-box' }, ...items)
      })()))

      const gatewayPanel = []
      gatewayPanel.push(group(
        'g-gateway',
        t('group.gatewayUrls'),
        [
          h('p', { key: 'gw-hint', className: 'dsm-doubao-signin-hint' }, t('hint.gateway')),
          h('div', { key: 'gw-kv', className: 'dsm-doubao-signin-kvlist' },
            copyRow('dashboard', t('gw.dashboard'), `http://127.0.0.1:${gwPort}/ui`),
            copyRow('openai', t('gw.openai'), openAiUrl),
            copyRow('anthropic', t('gw.anthropic'), anthropicUrl),
            copyRow('mcp', t('gw.mcp'), mcpUrl),
            ...(pluginStatus?.gatewayKey ? [copyRow('gw-api-key', 'API Key', pluginStatus.gatewayKey)] : []),
            copyRow('stdio-mcp', t('gw.stdioMcp'), 'npx -y --package dsh-doubao-signin doubao-muse-mcp'),
            copyRow('comfyui', t('gw.comfyui'), t('gw.comfyuiValue')),
            copyRow('cli', t('gw.cli'), 'npx -y --package dsh-doubao-signin doubao-gateway')),
          h('p', { key: 'gw-key', className: 'dsm-doubao-signin-hint' }, pluginStatus?.gatewayKey
            ? 'API Key：已自动启用本机密钥保护（请求头 Authorization: Bearer <API Key>，或 x-api-key），点上方「复制」填入外部客户端即可。'
            : t('gw.keyTip')),
        ],
        h('span', {
          className: `dsm-doubao-signin-badge${gwListening ? ' dsm-doubao-signin-badge-ok' : ' dsm-doubao-signin-badge-mute'}`,
        }, gwListening ? `${t('badge.gateway.on')} :${gwPort}` : t('badge.gateway.off')),
      ))
      if (settingsScope !== undefined) {
        gatewayPanel.push(group('g-settings', t('group.settings'), [
          h('div', { key: 'switches', className: 'dsm-doubao-signin-switchlist' },
            switchRow('sw-gw', t('field.gatewayEnabled'), t('field.gatewayEnabled.desc'), value.openaiGatewayEnabled === true, v => setField('openaiGatewayEnabled', v)),
            switchRow('sw-local', t('field.includeLocalModels'), t('field.includeLocalModels.desc'), value.includeLocalModels === true, v => setField('includeLocalModels', v)),
            switchRow('sw-eph', t('field.ephemeral'), t('field.ephemeral.desc'), value.ephemeral !== false, v => setField('ephemeral', v)),
            switchRow('sw-direct', t('field.directFirst'), t('field.directFirst.desc'), value.directFirst !== false, v => setField('directFirst', v)),
            switchRow('sw-spend', t('field.allowSpend'), t('field.allowSpend.desc'), value.allowSpend !== false, v => setField('allowSpend', v)),
            switchRow('sw-vspend', t('field.allowVideoSpend'), t('field.allowVideoSpend.desc'), value.allowVideoSpend !== false, v => setField('allowVideoSpend', v)),
            switchRow('sw-notify', t('field.notifyDesktop'), t('field.notifyDesktop.desc'), value.notifyDesktop !== false, v => setField('notifyDesktop', v)),
            switchRow('sw-relaunch', t('field.relaunchClient'), t('field.relaunchClient.desc'), value.relaunchClient === true, v => setField('relaunchClient', v))),
          h('div', { key: 'fields', className: 'dsm-doubao-signin-fields' },
            h('div', { key: 'f-port', className: 'dsm-doubao-signin-field' },
              h('label', { className: 'dsm-doubao-signin-field-label' }, t('field.gatewayPort')),
              h('div', { className: 'dsm-doubao-signin-field-control' },
                h('input', {
                  className: 'dsm-doubao-signin-input',
                  type: 'number',
                  value: value.openaiGatewayPort ?? 8793,
                  onChange: e => setField('openaiGatewayPort', e.target.value === '' ? '' : Number(e.target.value)),
                }))),
            h('div', { key: 'f-mincredits', className: 'dsm-doubao-signin-field' },
              h('label', { className: 'dsm-doubao-signin-field-label' }, t('field.minCredits')),
              h('div', { className: 'dsm-doubao-signin-field-control' },
                h('input', {
                  className: 'dsm-doubao-signin-input',
                  type: 'number',
                  value: value.minCreditsToKeep ?? 0,
                  onChange: e => setField('minCreditsToKeep', Math.max(0, Number(e.target.value) || 0)),
                }))),
            h('div', { key: 'f-fburl', className: 'dsm-doubao-signin-field' },
              h('label', { className: 'dsm-doubao-signin-field-label' }, t('field.fallbackBaseUrl')),
              h('div', { className: 'dsm-doubao-signin-field-control' },
                h('input', {
                  className: 'dsm-doubao-signin-input',
                  type: 'text',
                  placeholder: 'http://127.0.0.1:3425/v1',
                  value: value.fallbackImageBaseUrl ?? '',
                  onChange: e => setField('fallbackImageBaseUrl', e.target.value),
                }))),
            h('div', { key: 'f-fbmodel', className: 'dsm-doubao-signin-field' },
              h('label', { className: 'dsm-doubao-signin-field-label' }, t('field.fallbackModel')),
              h('div', { className: 'dsm-doubao-signin-field-control' },
                h('input', {
                  className: 'dsm-doubao-signin-input',
                  type: 'text',
                  placeholder: 'workbuddy-ai/hy-image-3.5',
                  value: value.fallbackImageModel ?? '',
                  onChange: e => setField('fallbackImageModel', e.target.value),
                }))),
            h('div', { key: 'f-ctx-preset', className: 'dsm-doubao-signin-field' },
              h('label', { className: 'dsm-doubao-signin-field-label' }, '模型上下文窗口档位（向下调档可更早压缩省积分）'),
              h('div', { className: 'dsm-doubao-signin-bar-actions', style: { flexWrap: 'wrap' } },
                ...[['auto', '自动(上限)'], ['64k', '64K'], ['128k', '128K'], ['200k', '200K'], ['256k', '256K'], ['300k', '300K'], ['custom', '自定义']].map(([k, lbl]) =>
                  button(`ctx-${k}`, lbl, () => setField('contextWindowPreset', k), (value.contextWindowPreset || 'auto') === k ? 'primary' : 'outline')))),
            (value.contextWindowPreset || 'auto') === 'custom'
              ? h('div', { key: 'f-ctx-custom', className: 'dsm-doubao-signin-field' },
                  h('label', { className: 'dsm-doubao-signin-field-label' }, '自定义上下文大小（tokens，如 131072 / 300000 / 1048576）'),
                  h('div', { className: 'dsm-doubao-signin-field-control' },
                    h('input', {
                      className: 'dsm-doubao-signin-input',
                      type: 'number',
                      min: 4096,
                      max: 2000000,
                      step: 1024,
                      placeholder: '300000',
                      value: value.contextWindowCustom || 300000,
                      onChange: e => setField('contextWindowCustom', Math.max(4096, Number(e.target.value) || 0)),
                    })))
              : null,
            (value.contextWindowPreset || 'auto') !== 'auto'
              ? switchRow(
                  'sw-ctx-exceed',
                  '允许突破模型默认上游上限（实验性）',
                  '关闭时自动按各模型真实上限裁剪，避免豆包服务端静默截断；仅 Muse 直连原生支持 1M',
                  value.contextWindowAllowExceed === true,
                  v => setField('contextWindowAllowExceed', v),
                )
              : null,
            h('p', { key: 'f-ctx-hint', className: 'dsm-doubao-signin-hint' },
              '上游真实上限：豆包对话 128K · 豆包 2.1 为 256K · 工作面（DeepSeek / Qwen / Kimi / GLM）为 300K（豆包服务端限制，并非插件限制）；如需 1M 上下文，请在「Muse 引擎」一键 OAuth 授权直连 muse-spark-1.3 / muse-wonder-1.0。')),
        ]))
      }
      gatewayPanel.push(group('g-gpt', t('group.gptEngine'), [
          h('p', { key: 'gpt-hint', className: 'dsm-doubao-signin-hint' }, t('gpt.hint')),
          h('div', { key: 'gpt-fields', className: 'dsm-doubao-signin-fields' },
            h('div', { key: 'gpt-mode', className: 'dsm-doubao-signin-field' },
              h('label', { className: 'dsm-doubao-signin-field-label' }, '运行模式（api 推荐 / browser 本机 CDP）'),
              h('div', { className: 'dsm-doubao-signin-bar-actions' },
                button('gpt-mode-api', 'OpenAI 兼容 API', () => setGptCfg(p => ({ ...p, mode: 'api' })), gptCfg.mode !== 'browser' ? 'primary' : 'outline'),
                button('gpt-mode-browser', '本机浏览器 CDP', () => setGptCfg(p => ({ ...p, mode: 'browser' })), gptCfg.mode === 'browser' ? 'primary' : 'outline'))),
            gptCfg.mode !== 'browser'
              ? h('div', { key: 'gpt-url', className: 'dsm-doubao-signin-field' },
                  h('label', { className: 'dsm-doubao-signin-field-label' }, 'Base URL（如 https://api.openai.com/v1）'),
                  h('div', { className: 'dsm-doubao-signin-field-control' },
                    h('input', {
                      className: 'dsm-doubao-signin-input',
                      type: 'text',
                      placeholder: 'https://api.openai.com/v1',
                      value: gptCfg.baseUrl ?? '',
                      onChange: e => setGptCfg(p => ({ ...p, baseUrl: e.target.value })),
                    })))
              : h('div', { key: 'gpt-cdp', className: 'dsm-doubao-signin-field' },
                  h('label', { className: 'dsm-doubao-signin-field-label' }, '本机浏览器 CDP 端口'),
                  h('div', { className: 'dsm-doubao-signin-field-control' },
                    h('input', {
                      className: 'dsm-doubao-signin-input',
                      type: 'number',
                      value: gptCfg.cdpPort ?? 9222,
                      onChange: e => setGptCfg(p => ({ ...p, cdpPort: Number(e.target.value) || 9222 })),
                    }))),
            gptCfg.mode !== 'browser'
              ? h('div', { key: 'gpt-key', className: 'dsm-doubao-signin-field' },
                  h('label', { className: 'dsm-doubao-signin-field-label' }, gptCfg.hasApiKey ? 'API Key（已保存，留空保持不变）' : 'API Key（可选）'),
                  h('div', { className: 'dsm-doubao-signin-field-control' },
                    h('input', {
                      className: 'dsm-doubao-signin-input',
                      type: 'password',
                      placeholder: gptCfg.hasApiKey ? '••••••••' : 'sk-...',
                      value: gptCfg.apiKey ?? '',
                      onChange: e => setGptCfg(p => ({ ...p, apiKey: e.target.value })),
                    })))
              : null,
            h('div', { key: 'gpt-model', className: 'dsm-doubao-signin-field' },
              h('label', { className: 'dsm-doubao-signin-field-label' }, '模型名称'),
              h('div', { className: 'dsm-doubao-signin-field-control' },
                h('input', {
                  className: 'dsm-doubao-signin-input',
                  type: 'text',
                  placeholder: 'gpt-image-1',
                  value: gptCfg.model ?? 'gpt-image-1',
                  onChange: e => setGptCfg(p => ({ ...p, model: e.target.value })),
                })))),
          h('div', { key: 'gpt-bar', className: 'dsm-doubao-signin-bar' },
            gptNotice ? h('span', { className: 'dsm-doubao-signin-note' }, gptNotice) : h('span', { className: 'dsm-doubao-signin-hint' }, '与独立控制台 /ui 共用 ~/.dsh/doubao-signin/gpt-image.json'),
            h('div', { className: 'dsm-doubao-signin-bar-actions' },
              button('gpt-save', gptSaving ? t('gpt.saving') : t('gpt.save'), saveGptConfigAction, 'primary', gptSaving))),
        ], h('span', { className: `dsm-doubao-signin-badge ${gptCfg.ready ? 'dsm-doubao-signin-badge-ok' : 'dsm-doubao-signin-badge-mute'}` }, gptCfg.ready ? t('gpt.ready') : t('gpt.unconfigured'))))

      const loginPanel = []
      const loginCircuit = circuitAlertBox('login')
      if (loginCircuit) loginPanel.push(loginCircuit)
      loginPanel.push(group('g-login', t('group.login'), h('div', { key: 'login-box', className: 'dsm-doubao-signin-box' }, ...(() => {
        const items = []
        const phase = login?.phase ?? 'idle'
        const vPhase = verify?.phase ?? 'idle'
        const verifyBtn = rateLimited
          ? h('span', { key: 'verify-limit', className: 'dsm-doubao-signin-hint' }, t('circuit.rateLimit'))
          : button('verify-start', verifying ? t('action.verifying') : t('action.verify'), startVerify, 'outline', verifying)
        if (phase === 'idle') {
          items.push(h('p', { key: 'login-idle', className: 'dsm-doubao-signin-hint' }, t('signedOut')))
          items.push(h('input', {
            key: 'login-label-input',
            className: 'dsm-doubao-signin-input',
            style: { textAlign: 'left' },
            type: 'text',
            placeholder: t('accounts.labelPlaceholder'),
            value: newAccountLabel,
            onChange: e => setNewAccountLabel(e.target.value),
          }))
          items.push(h('div', { key: 'login-bar', className: 'dsm-doubao-signin-bar' },
            button('login-start', newAccountLabel.trim() ? `扫码加入账号池（${newAccountLabel.trim()}）` : t('action.login'), startLogin, 'primary'),
            verifyBtn))
        } else if (phase === 'starting' || phase === 'waiting') {
          items.push(h('div', { key: 'login-wait', className: 'dsm-doubao-signin-bar' },
            h('span', { className: 'dsm-doubao-signin-badge' }, phase === 'starting' ? t('action.starting') : t('action.waiting')),
            h('div', { className: 'dsm-doubao-signin-bar-actions' },
              button('login-cancel', t('action.cancel'), cancelLogin, 'outline'))))
          items.push(h('p', { key: 'login-msg', className: 'dsm-doubao-signin-hint' }, login?.message ?? ''))
        } else if (phase === 'success') {
          items.push(h('div', { key: 'login-ok', className: 'dsm-doubao-signin-bar' },
            h('span', { className: 'dsm-doubao-signin-badge dsm-doubao-signin-badge-ok' }, t('action.loginOk')),
            h('div', { className: 'dsm-doubao-signin-bar-actions' }, verifyBtn)))
          items.push(h('p', { key: 'login-msg', className: 'dsm-doubao-signin-hint' }, login?.message ?? ''))
          items.push(h('input', {
            key: 'login-label-more',
            className: 'dsm-doubao-signin-input',
            style: { textAlign: 'left' },
            type: 'text',
            placeholder: t('accounts.labelPlaceholder'),
            value: newAccountLabel,
            onChange: e => setNewAccountLabel(e.target.value),
          }))
          items.push(h('div', { key: 'login-more-bar', className: 'dsm-doubao-signin-bar' },
            button('login-add-more', newAccountLabel.trim() ? `继续扫码加入（${newAccountLabel.trim()}）` : '扫码添加另一个账号', startLogin, 'outline')))
        } else {
          items.push(h('p', { key: 'login-err', className: 'dsm-doubao-signin-error' }, login?.message ?? t('unavailable')))
          items.push(h('input', {
            key: 'login-label-retry',
            className: 'dsm-doubao-signin-input',
            style: { textAlign: 'left' },
            type: 'text',
            placeholder: t('accounts.labelPlaceholder'),
            value: newAccountLabel,
            onChange: e => setNewAccountLabel(e.target.value),
          }))
          items.push(h('div', { key: 'login-bar', className: 'dsm-doubao-signin-bar' },
            button('login-retry', newAccountLabel.trim() ? `扫码加入账号池（${newAccountLabel.trim()}）` : t('action.login'), startLogin, 'primary'),
            verifyBtn))
        }
        if (vPhase === 'starting' || vPhase === 'waiting') {
          items.push(h('div', { key: 'verify-wait', className: 'dsm-doubao-signin-bar' },
            h('span', { className: 'dsm-doubao-signin-badge dsm-doubao-signin-badge-warn' }, t('action.verifying')),
            h('div', { className: 'dsm-doubao-signin-bar-actions' },
              button('verify-cancel', t('action.cancel'), cancelVerify, 'outline'))))
          items.push(h('p', { key: 'verify-msg', className: 'dsm-doubao-signin-hint' }, verify?.message ?? ''))
        } else if (vPhase === 'error') {
          items.push(h('p', { key: 'verify-err', className: 'dsm-doubao-signin-error' }, verify?.message ?? ''))
        }
        items.push(h('p', { key: 'login-hint', className: 'dsm-doubao-signin-hint' }, t('hint.login')))
        return items
      })())))
      loginPanel.push(group('g-accounts', t('group.accounts'), h('div', { key: 'accounts-box', className: 'dsm-doubao-signin-box' }, ...(() => {
        const items = []
        const list = Array.isArray(accountPool?.accounts) ? accountPool.accounts : []
        items.push(h('div', { key: 'acct-bar', className: 'dsm-doubao-signin-bar' },
          h('span', { className: `dsm-doubao-signin-badge${accountPool.enabledCount > 0 ? ' dsm-doubao-signin-badge-ok' : ' dsm-doubao-signin-badge-mute'}` },
            `已启用 ${accountPool.enabledCount ?? 0} / ${accountPool.totalCount ?? list.length} 个账号`),
          h('div', { className: 'dsm-doubao-signin-bar-actions' },
            list.length > 0
              ? button('accounts-checkin-all', batchCheckinBusy ? '批量签到中…' : '一键全号签到', runBatchCheckinAction, 'primary', batchCheckinBusy)
              : null,
            button('accounts-refresh', accountsLoading ? t('action.checking') : t('accounts.refresh'), refreshAccounts, 'outline', accountsLoading))))
        if (!list.length) {
          items.push(h('p', { key: 'acct-empty', className: 'dsm-doubao-signin-hint' }, t('accounts.empty')))
        } else {
          items.push(h('div', { key: 'acct-table', className: 'dsm-doubao-signin-table' },
            ...list.map(acct => {
              const hasErr = Boolean(acct.disabledReason || acct.lastError)
              const isDelConfirm = confirmDeleteId === acct.id
              return h('div', { key: 'acct-' + acct.id, className: 'dsm-doubao-signin-task-row' },
                h('div', { className: 'dsm-doubao-signin-kv-copy' },
                  h('span', { className: 'dsm-doubao-signin-table-name' },
                    acct.label || acct.id,
                    acct.selected ? h('span', { className: 'dsm-doubao-signin-badge dsm-doubao-signin-badge-ok' }, acct.preferred ? t('accounts.preferred') : '当前选用') : null,
                    !acct.enabled ? h('span', { className: 'dsm-doubao-signin-badge' }, '已停用') : null),
                  h('span', { className: hasErr ? 'dsm-doubao-signin-error' : 'dsm-doubao-signin-hint' },
                    hasErr
                      ? `异常：${acct.disabledReason || acct.lastError}`
                      : [
                          typeof acct.quotaTotal === 'number' ? `最近额度 ${fmtNumber(acct.quotaTotal)}` : '额度待刷新',
                          acct.hasCookie ? 'Cookie 就绪' : '缺少 Cookie',
                        ].join(' · '))),
                h('div', { className: 'dsm-doubao-signin-task-actions' },
                  (!acct.preferred || !acct.enabled) && acct.hasCookie
                    ? button('acct-prefer-' + acct.id, t(acct.enabled ? 'accounts.prefer' : 'accounts.enablePrimary'), () => runAccountAction('prefer', acct.id), 'outline', Boolean(accountBusy))
                    : null,
                  hasErr && acct.enabled
                    ? button('acct-reset-' + acct.id, t('accounts.resetErr'), () => runAccountAction('reset_errors', acct.id), 'primary', Boolean(accountBusy))
                    : null,
                  button('acct-toggle-' + acct.id, acct.enabled ? t('accounts.disable') : t('accounts.enable'), () => runAccountAction(acct.enabled ? 'disable' : 'enable', acct.id), 'outline', Boolean(accountBusy)),
                  button(
                    'acct-del-' + acct.id,
                    isDelConfirm ? t('accounts.confirmDelete') : t('accounts.delete'),
                    () => {
                      if (!isDelConfirm) { setConfirmDeleteId(acct.id); return }
                      void runAccountAction('delete', acct.id)
                    },
                    isDelConfirm ? 'primary' : 'outline',
                    Boolean(accountBusy),
                  )))
            })))
        }
        if (accountNotice) {
          items.push(h('p', { key: 'acct-notice', className: accountNotice.startsWith('✓') ? 'dsm-doubao-signin-hint' : 'dsm-doubao-signin-error' }, accountNotice))
        }
        if (batchCheckinResult) {
          const rows = Array.isArray(batchCheckinResult.results) ? batchCheckinResult.results : []
          items.push(h('div', { key: 'acct-batch-res', className: 'dsm-doubao-signin-wcard' },
            h('p', { className: batchCheckinResult.ok ? 'dsm-doubao-signin-note' : 'dsm-doubao-signin-error' }, batchCheckinResult.message || ''),
            ...rows.map(r => h('p', { key: `ackb-${r.id}`, className: 'dsm-doubao-signin-hint' },
              `${r.ok ? '✓' : '✗'} ${r.label || r.id} [${r.state || 'unknown'}]：${r.message || ''}`))))
        }
        return items
      })())))

      const checkinPanel = []
      checkinPanel.push(group('g-checkin', t('group.checkin'), h('div', { key: 'checkin-box', className: 'dsm-doubao-signin-box' }, ...(() => {
        const items = []
        const ck = checkinResult
        if (ck) {
          items.push(h('div', { key: 'checkin-result', role: 'status', className: 'dsm-doubao-signin-bar' },
            h('span', { className: 'dsm-doubao-signin-badge' + (ck.ok ? ' dsm-doubao-signin-badge-ok' : '') }, '[' + (ck.state ?? 'unknown') + ']'),
            h('span', { className: 'dsm-doubao-signin-note' }, ck.message ?? '')))
        }
        items.push(h('div', { key: 'checkin-bar', className: 'dsm-doubao-signin-bar' },
          button('checkin-status', checkingStatus ? t('action.checking') : t('action.checkinStatus'), checkTodayStatus, 'outline', checkingIn || checkingStatus || batchCheckinBusy),
          button('checkin-run', checkingIn ? t('action.checking') : t('action.checkin'), runCheckinAction, 'primary', checkingIn || checkingStatus || batchCheckinBusy),
          button('checkin-all', batchCheckinBusy ? '批量签到中…' : '一键全号签到', runBatchCheckinAction, 'outline', checkingIn || checkingStatus || batchCheckinBusy),
          button('checkin-reset-risk', t('action.resetCheckinRisk'), resetCheckinRiskAction, 'outline', checkingIn || checkingStatus || batchCheckinBusy)))
        if (batchCheckinResult) {
          const rows = Array.isArray(batchCheckinResult.results) ? batchCheckinResult.results : []
          items.push(h('div', { key: 'checkin-batch-res', className: 'dsm-doubao-signin-wcard' },
            h('p', { className: batchCheckinResult.ok ? 'dsm-doubao-signin-note' : 'dsm-doubao-signin-error' }, batchCheckinResult.message || ''),
            ...rows.map(r => h('p', { key: `ckb-${r.id}`, className: 'dsm-doubao-signin-hint' },
              `${r.ok ? '✓' : '✗'} ${r.label || r.id} [${r.state || 'unknown'}]：${r.message || ''}`))))
        }
        items.push(h('p', { key: 'checkin-note', className: 'dsm-doubao-signin-hint' }, t('hint.checkin')))
        return items
      })())))

      const todayStats = mediaDaily?.stats ?? { images: 0, videos: 0, fallbacks: 0, failures: 0, chatTurns: 0, inputTokens: 0, outputTokens: 0, models: {} }
      const modelUsageRows = Object.entries(todayStats.models ?? {}).sort(([, a], [, b]) => (b.turns ?? 0) - (a.turns ?? 0)).slice(0, 6)
      const studioPanel = []
      studioPanel.push(group(
        'g-studio',
        t('group.studio'),
        (() => {
          const items = []
          items.push(h('div', { key: 'studio-bar', className: 'dsm-doubao-signin-bar' },
            h('span', { className: 'dsm-doubao-signin-badge dsm-doubao-signin-badge-ok' }, `今日生图 ${todayStats.images ?? 0}`),
            h('span', { className: 'dsm-doubao-signin-badge dsm-doubao-signin-badge-ok' }, `今日视频 ${todayStats.videos ?? 0}`),
            h('span', { className: 'dsm-doubao-signin-badge' }, `今日对话 ${todayStats.chatTurns ?? 0} 轮`),
            ((todayStats.inputTokens ?? 0) + (todayStats.outputTokens ?? 0)) > 0
              ? h('span', { className: 'dsm-doubao-signin-badge' }, `Token ${fmtNumber(todayStats.inputTokens ?? 0)} / ${fmtNumber(todayStats.outputTokens ?? 0)}`)
              : null,
            (todayStats.fallbacks ?? 0) > 0 ? h('span', { className: 'dsm-doubao-signin-badge' }, `备用降级 ${todayStats.fallbacks}`) : null,
            (todayStats.failures ?? 0) > 0 ? h('span', { className: 'dsm-doubao-signin-badge dsm-doubao-signin-badge-warn' }, `失败 ${todayStats.failures}`) : null,
            h('div', { className: 'dsm-doubao-signin-bar-actions' },
              button('studio-refresh', loadingJobs ? t('action.checking') : t('studio.refresh'), refreshMediaJobs, 'outline', loadingJobs))))
          const recentDays = Array.isArray(mediaDaily?.recentDays) ? mediaDaily.recentDays : []
          if (recentDays.length > 1) {
            const wImgs = recentDays.reduce((s, d) => s + Number(d?.images || 0), 0)
            const wVids = recentDays.reduce((s, d) => s + Number(d?.videos || 0), 0)
            const wTurns = recentDays.reduce((s, d) => s + Number(d?.chatTurns || 0), 0)
            items.push(h('p', { key: 'studio-week-summary', className: 'dsm-doubao-signin-hint' },
              `近 ${recentDays.length} 天累计：生图 ${wImgs} 张 · 视频 ${wVids} 条 · 对话 ${wTurns} 轮`))
          }
          if (modelUsageRows.length > 0) {
            items.push(h('p', { key: 'studio-tokens-detail', className: 'dsm-doubao-signin-hint' },
              '今日分模型消耗：' + modelUsageRows.map(([mId, row]) => `${mId}(${row.turns}轮 · ${fmtNumber((row.inputTokens ?? 0) + (row.outputTokens ?? 0))} tok)`).join(' / ')))
          }
          if (!mediaJobs.length) {
            items.push(h('p', { key: 'studio-empty', className: 'dsm-doubao-signin-hint' }, t('studio.empty')))
          } else {
            for (const job of mediaJobs.slice(0, 12)) {
              const active = job.status === 'queued' || job.status === 'in_progress'
              const copyTarget = job.local_path || job.url
              const entries = Array.isArray(job.items) && job.items.length
                ? job.items.filter(it => it && (it.localPath || it.local_path || it.url))
                : ((job.local_path || job.url) ? [{ kind: job.kind, localPath: job.local_path, url: job.url }] : [])
              items.push(h('div', { key: `job-${job.id}`, className: 'dsm-doubao-signin-wcard' },
                h('div', { className: 'dsm-doubao-signin-bar' },
                  h('span', { className: `dsm-doubao-signin-badge${job.status === 'completed' ? ' dsm-doubao-signin-badge-ok' : active ? '' : ' dsm-doubao-signin-badge-mute'}` }, `${job.kind === 'image' ? '图片' : '视频'} · ${job.status}${active ? ` ${job.progress ?? 0}%` : ''}`),
                  h('span', { className: 'dsm-doubao-signin-note' }, `${job.model || 'doubao'}${job.via === 'fallback' ? ' (备用通道)' : ''}`),
                  h('div', { className: 'dsm-doubao-signin-bar-actions' },
                    active && job.conversation_id ? button(`resume-${job.id}`, t('studio.resume'), () => resumeMediaJobAction(job.id), 'outline') : null,
                    active ? button(`cancel-${job.id}`, t('studio.cancel'), () => cancelMediaJobAction(job.id), 'outline') : null,
                    copyTarget ? button(`cp-job-${job.id}`, copiedKey === job.id ? t('action.copied') : t('action.copy'), () => copyText(job.id, copyTarget), 'outline') : null)),
                h('p', { className: 'dsm-doubao-signin-hint' }, String(job.prompt ?? '').slice(0, 120)),
                entries.length
                  ? h('div', { className: 'dsdb-media-turn' }, ...entries.slice(0, 4).map((entry, idx) => {
                      const ep = entry.localPath || entry.local_path
                      const eu = entry.url
                      const ek = (ep && mediaKindOf(ep)) || entry.kind || (job.kind === 'video' ? 'video' : 'image')
                      return h(MediaBody, { key: `mb-${job.id}-${idx}`, kind: ek, path: ep, url: eu, title: job.prompt })
                    }))
                  : null,
                job.error ? h('p', { className: 'dsm-doubao-signin-error' }, job.error) : null))
            }
          }
          return h('div', { key: 'studio-box', className: 'dsm-doubao-signin-box' }, ...items.filter(Boolean))
        })(),
      ))

      const museAccounts = Array.isArray(museStatus?.accounts) ? museStatus.accounts : []
      const museDirectAccounts = Array.isArray(museStatus?.directAccounts) ? museStatus.directAccounts : []
      const musePhase = museLoginState?.phase ?? 'idle'
      const museBusy = musePhase === 'starting' || musePhase === 'waiting'
      const oauthPhase = museOAuthState?.phase ?? 'idle'
      const oauthBusy = oauthPhase === 'starting' || oauthPhase === 'waiting' || oauthPhase === 'exchanging'
      const musePanel = []
      musePanel.push(group('g-muse-direct', 'Muse 纯模型直连反代（OAuth 授权 · 零对话框 · 推荐）', h('div', { key: 'muse-direct-box', className: 'dsm-doubao-signin-box' }, ...(() => {
        const items = []
        items.push(h('p', { key: 'md-desc', className: 'dsm-doubao-signin-hint' },
          '与 Qoder / WorkBuddy / Codex 同款的无状态 OAuth 直连方案：通过 auth.meta.com 授权并签发 LLM|... 密钥，直接反代 api.meta.ai/v1 纯模型（支持 1M 上下文、原生工具调用与思考链），绝不在 muse.ai 账号里生成任何对话框。'))
        items.push(h('div', { key: 'md-bar', className: 'dsm-doubao-signin-bar' },
          h('span', { className: `dsm-doubao-signin-badge${museDirectAccounts.some(a => a.enabled) ? ' dsm-doubao-signin-badge-ok' : ' dsm-doubao-signin-badge-mute'}` },
            `直连凭据 ${museStatus?.directUsableCount ?? museDirectAccounts.filter(a => a.enabled).length} 个`),
          h('div', { className: 'dsm-doubao-signin-bar-actions' },
            oauthBusy
              ? button('muse-oauth-cancel', '取消 OAuth 授权', cancelMuseOAuthAction, 'outline')
              : button('muse-oauth-start', oauthPhase === 'success' ? '✓ OAuth 直连成功（可再加号）' : '一键 OAuth 授权直连（零对话框）', startMuseOAuthAction, 'primary'),
            button('muse-sync-cli', '同步本机 muse login', () => runMuseAccountAction('directSyncCli', ''), 'outline', museLoading || museDirectBusy))))
        if (oauthPhase === 'waiting' || oauthPhase === 'exchanging') {
          items.push(h('div', { key: 'md-oauth-card', className: 'dsm-doubao-signin-wcard' },
            h('p', { className: 'dsm-doubao-signin-note' }, museOAuthState?.message || '等待浏览器确认 OAuth 授权…'),
            museOAuthState?.userCode
              ? copyRow('muse-oauth-code', '授权码（User Code）', museOAuthState.userCode)
              : null,
            museOAuthState?.verificationUriComplete
              ? copyRow('muse-oauth-url', '授权页链接（如未自动弹出请复制打开）', museOAuthState.verificationUriComplete)
              : null))
        } else if (oauthPhase === 'error') {
          items.push(h('p', { key: 'md-oauth-err', className: 'dsm-doubao-signin-error' }, museOAuthState?.message ?? ''))
        } else if (oauthPhase === 'success') {
          items.push(h('p', { key: 'md-oauth-ok', className: 'dsm-doubao-signin-note' }, museOAuthState?.message ?? ''))
        }
        items.push(h('div', { key: 'md-key-form', className: 'dsm-doubao-signin-field' },
          h('input', {
            key: 'md-label-input',
            type: 'text',
            className: 'dsm-doubao-signin-input',
            style: { textAlign: 'left' },
            placeholder: '可选备注名（如 Meta主号）',
            value: museDirectLabel,
            onChange: e => setMuseDirectLabel(e.target.value),
          }),
          h('input', {
            key: 'md-key-input',
            type: 'password',
            className: 'dsm-doubao-signin-input',
            style: { textAlign: 'left' },
            placeholder: '或直接粘贴 LLM|... Model API Key（来自 muse login 或 dev.meta.ai）',
            value: museDirectKey,
            onChange: e => setMuseDirectKey(e.target.value),
          }),
          h('div', { className: 'dsm-doubao-signin-bar' },
            button('md-key-save', museDirectBusy ? '校验并保存中…' : '保存并测试直连密钥', importMuseDirectKeyAction, 'outline', museDirectBusy))))
        if (museDirectNotice) {
          items.push(h('p', { key: 'md-notice', className: 'dsm-doubao-signin-note' }, museDirectNotice))
        }
        if (museDirectAccounts.length) {
          for (const acc of museDirectAccounts) {
            items.push(h('div', { key: `md-acc-${acc.id}`, className: 'dsm-doubao-signin-wcard' },
              h('div', { className: 'dsm-doubao-signin-bar' },
                h('span', { className: `dsm-doubao-signin-badge${acc.ok !== false && acc.enabled ? ' dsm-doubao-signin-badge-ok' : ' dsm-doubao-signin-badge-warn'}` },
                  `${acc.label}${acc.ok === false ? ' · 异常' : acc.enabled ? ' · 直连就绪' : ' · 停用'}`),
                acc.maskedKey ? h('span', { className: 'dsm-doubao-signin-note' }, acc.maskedKey) : null,
                acc.subscriptionTier ? h('span', { className: 'dsm-doubao-signin-badge' }, acc.subscriptionTier) : null,
                acc.modelsCount ? h('span', { className: 'dsm-doubao-signin-badge' }, `${acc.modelsCount} 模型`) : null,
                h('div', { className: 'dsm-doubao-signin-bar-actions' },
                  button(`md-test-${acc.id}`, '测试连通', () => runMuseAccountAction('directTest', acc.id), 'outline', museLoading),
                  acc.authMethod !== 'env'
                    ? button(`md-tog-${acc.id}`, acc.enabled ? '停用' : '启用', () => runMuseAccountAction('directToggle', acc.id, { enabled: !acc.enabled }), 'outline', museLoading)
                    : null,
                  acc.authMethod !== 'env'
                    ? button(`md-del-${acc.id}`, '删除', () => runMuseAccountAction('directDelete', acc.id), 'outline', museLoading)
                    : null)),
              acc.note ? h('p', { className: 'dsm-doubao-signin-hint' }, acc.note) : null))
          }
        }
        return items.filter(Boolean)
      })())))
      musePanel.push(group('g-muse-login', `${t('group.museLogin')}（网页通道：生视频 / 备用生图）`, h('div', { key: 'muse-login-box', className: 'dsm-doubao-signin-box' }, ...(() => {
        const items = []
        items.push(h('div', { key: 'muse-login-bar', className: 'dsm-doubao-signin-bar' },
          museBusy
            ? button('muse-login-cancel', `${museLoginState?.message || '等待完成登录'}（点击取消）`, cancelMuseLoginAction, 'outline')
            : button('muse-login-start', musePhase === 'success' ? '✓ Muse 登录成功（可再加号）' : '打开浏览器登录 Muse（自动抓 Cookie）', startMuseLoginAction, 'primary'),
          button('muse-refresh', museLoading ? t('action.checking') : '刷新 Muse 号池', refreshMuseStatus, 'outline', museLoading)))
        if (musePhase === 'error') {
          items.push(h('p', { key: 'muse-login-err', className: 'dsm-doubao-signin-error' }, museLoginState?.message ?? ''))
        } else if (musePhase === 'success') {
          items.push(h('p', { key: 'muse-login-ok', className: 'dsm-doubao-signin-note' }, museLoginState?.message ?? ''))
        }
        items.push(h('div', { key: 'muse-import-form', className: 'dsm-doubao-signin-field' },
          h('input', {
            key: 'muse-label-input',
            type: 'text',
            className: 'dsm-doubao-signin-input',
            style: { textAlign: 'left' },
            placeholder: '可选账号备注名（如 muse-01）',
            value: museLabel,
            onChange: e => setMuseLabel(e.target.value),
          }),
          h('textarea', {
            key: 'muse-cookie-input',
            className: 'dsm-doubao-signin-textarea',
            rows: 3,
            placeholder: '或直接粘贴 muse.ai 的 Cookie（支持 Cookie 请求头或 JSON 导出，需含 hatch_sess / hatch_vml / hatch_native_auth_device）',
            value: museCookieText,
            onChange: e => setMuseCookieText(e.target.value),
          }),
          h('div', { className: 'dsm-doubao-signin-bar' },
            button('muse-import-btn', museImporting ? '导入并保活中…' : '导入 Cookie 并续签测试', importMuseCookiesAction, 'outline', museImporting))))
        if (museNotice) {
          items.push(h('p', { key: 'muse-notice', className: 'dsm-doubao-signin-note' }, museNotice))
        }
        items.push(h('p', { key: 'muse-login-hint', className: 'dsm-doubao-signin-hint' },
          '纯 Node CDP 实现，无需安装 Python 或额外浏览器扩展。点上方「打开浏览器登录 Muse」登录后自动采集 httpOnly Cookie 并落盘到 ~/.dsh/doubao-signin/muse-accounts.json。'))
        return items
      })())))

      musePanel.push(group('g-muse-pool', t('group.musePool'), (() => {
        const rows = []
        rows.push(h('div', { key: 'muse-pool-bar', className: 'dsm-doubao-signin-bar' },
          h('span', { className: 'dsm-doubao-signin-badge dsm-doubao-signin-badge-ok' }, `可用账号 ${museStatus?.usableCount ?? 0} / ${museAccounts.length}`),
          h('div', { className: 'dsm-doubao-signin-bar-actions' },
            button('muse-clean-all', museLoading ? t('action.checking') : '一键清理副对话', () => runMuseAccountAction('cleanupThreadsAll'), 'outline', museLoading || museAccounts.length === 0),
            button('muse-ka-all', museLoading ? t('action.checking') : '全部 48h 续签保活', () => runMuseAccountAction('keepaliveAll'), 'outline', museLoading || museAccounts.length === 0))))
        if (!museAccounts.length) {
          rows.push(h('p', { key: 'muse-pool-empty', className: 'dsm-doubao-signin-hint' }, '暂无 Muse 账号；请点击上方「打开浏览器登录 Muse」或粘贴 Cookie 导入。'))
        } else {
          for (const acc of museAccounts) {
            const expHours = acc.expiresAt ? Math.max(0, Math.round((acc.expiresAt * 1000 - now) / 3600_000)) : null
            rows.push(h('div', { key: `muse-acc-${acc.id}`, className: 'dsm-doubao-signin-wcard' },
              h('div', { className: 'dsm-doubao-signin-bar' },
                h('span', { className: `dsm-doubao-signin-badge${acc.ok !== false && acc.enabled ? ' dsm-doubao-signin-badge-ok' : ' dsm-doubao-signin-badge-warn'}` },
                  `${acc.label}${acc.ok === false ? ' · 异常' : acc.enabled ? ' · 就绪' : ' · 停用'}`),
                expHours !== null ? h('span', { className: 'dsm-doubao-signin-note' }, `约 ${expHours}h 后到期${acc.expiresEstimated ? '(估)' : ''}`) : null,
                acc.vmState ? h('span', { className: 'dsm-doubao-signin-badge' }, `VM:${acc.vmState}`) : null,
                h('div', { className: 'dsm-doubao-signin-bar-actions' },
                  button(`muse-clean-${acc.id}`, '清理副对话', () => runMuseAccountAction('cleanupThreads', acc.id), 'outline', museLoading),
                  button(`muse-ka-${acc.id}`, '续签保活', () => runMuseAccountAction('keepalive', acc.id), 'outline', museLoading),
                  button(`muse-tog-${acc.id}`, acc.enabled ? '停用' : '启用', () => runMuseAccountAction('toggle', acc.id, { enabled: !acc.enabled }), 'outline', museLoading),
                  button(`muse-del-${acc.id}`, '删除', () => runMuseAccountAction('delete', acc.id), 'outline', museLoading))),
              acc.note ? h('p', { className: 'dsm-doubao-signin-hint' }, acc.note) : null))
          }
        }
        return h('div', { key: 'muse-pool-box', className: 'dsm-doubao-signin-box' }, ...rows.filter(Boolean))
      })()))

      musePanel.push(group('g-muse-usage', t('group.museUsage'), h('div', { key: 'muse-usage-box', className: 'dsm-doubao-signin-box' },
        copyRow('muse-direct-spark-c', '1. 纯模型直连（免费/贡献档 · 零对话框 · 推荐）', 'muse-spark-1.3-contributor'),
        copyRow('muse-direct-spark', '2. 纯模型直连（旗舰推理/编程 · 1M 上下文）', 'muse-spark-1.3'),
        copyRow('muse-direct-wonder', '3. 纯模型直连（长程软件工程旗舰）', 'muse-wonder-1.0'),
        copyRow('muse-direct-ember', '4. 纯模型直连（高速轻量执行）', 'muse-ember-1.0'),
        copyRow('muse-chat-model', '5. 通用对话别名（有直连凭据自动直连，零对话框）', 'muse-spark'),
        copyRow('muse-img-model', '6. 生图模型（有直连凭据优先 muse-image-1.0 无痕直出）', 'muse-image'),
        copyRow('muse-vid-model', '7. 生视频模型（网页无痕通道，落盘后自动清理副对话）', 'muse-video'),
        h('p', { key: 'muse-usage-hint', className: 'dsm-doubao-signin-hint' },
          '配置上方 OAuth 直连或 LLM|... 密钥后，对话/编程/工具调用全部直连 https://api.meta.ai/v1，彻底无对话框、无 VM 延迟；网页通道仅用于生视频或备用生图，且默认自动清理副对话。'))))

      const modelPanel = []
      const hiddenList = Array.isArray(value.hiddenModels) ? value.hiddenModels : []
      const setModelVisible = (id, visible) => {
        const cur = Array.isArray(value.hiddenModels) ? value.hiddenModels : []
        setField('hiddenModels', visible ? cur.filter(x => x !== id) : [...new Set([...cur, id])])
      }
      const visibleSwitch = id => h('label', { key: 's', className: 'dsm-doubao-signin-switch', title: t('catalog.col.show') },
        h('input', { type: 'checkbox', checked: !hiddenList.includes(id), onChange: event => setModelVisible(id, event.target.checked) }))
      modelPanel.push(group(
        'g-creative',
        t('group.creativeModels'),
        h('div', { key: 'creative-table', className: 'dsm-doubao-signin-table' },
          ...CREATIVE_CATALOG.map(m => h('div', { key: 'crow-' + m.id, className: 'dsm-doubao-signin-table-row dsm-doubao-signin-table-row-creative' },
            h('span', { className: 'dsm-doubao-signin-table-name', title: m.desc },
              m.name, h('span', { className: 'dsm-doubao-signin-table-name-id' }, m.id)),
            h('span', { className: 'dsm-doubao-signin-table-meta' }, m.mode),
            h('span', { className: 'dsm-doubao-signin-table-meta' }, '直达'),
            h('span', { className: 'dsm-doubao-signin-table-meta' }, visibleSwitch(m.id))))),
        h('span', { className: 'dsm-doubao-signin-badge dsm-doubao-signin-badge-ok' }, `${CREATIVE_CATALOG.length} 个创作模型`),
      ))
      const displayCatalog = Array.isArray(liveModels) && liveModels.length ? liveModels : MODEL_CATALOG
      modelPanel.push(group(
        'g-catalog',
        t('group.catalog'),
        (() => {
          const items = []
          items.push(h('p', { key: 'catalog-show-hint', className: 'dsm-doubao-signin-hint' }, t('catalog.show.hint')))
          items.push(h('div', { key: 'catalog-table', className: 'dsm-doubao-signin-table' },
            h('div', { key: 'th', className: 'dsm-doubao-signin-table-row dsm-doubao-signin-table-head' },
              h('span', { key: 'n', className: 'dsm-doubao-signin-table-name' }, t('catalog.col.name')),
              h('span', { key: 'm', className: 'dsm-doubao-signin-table-meta' }, t('catalog.col.mode')),
              h('span', { key: 'c', className: 'dsm-doubao-signin-table-meta' }, t('catalog.col.ctx')),
              h('span', { key: 'l', className: 'dsm-doubao-signin-table-meta' }, t('catalog.col.levels')),
              h('span', { key: 's', className: 'dsm-doubao-signin-table-meta' }, t('catalog.col.show'))),
            ...displayCatalog.map(m => {
              const rateText = m.rate || FALLBACK_RATE_BY_KEY[m.key] || ''
              return h('div', { key: 'row-' + m.id, className: 'dsm-doubao-signin-table-row' },
                h('span', { key: 'n', className: 'dsm-doubao-signin-table-name', title: m.id },
                  m.name,
                  h('span', { className: 'dsm-doubao-signin-table-name-id' }, m.id),
                  rateText ? h('span', { className: 'dsm-doubao-signin-badge' }, rateText) : null,
                  m.discovered ? h('span', { className: 'dsm-doubao-signin-badge dsm-doubao-signin-badge-ok' }, '线上新增') : null),
                h('span', { key: 'm', className: 'dsm-doubao-signin-table-meta' },
                  m.work ? t('catalog.mode.work') : t('catalog.mode.chat')),
                h('span', { key: 'c', className: 'dsm-doubao-signin-table-meta' }, ctxLabel(m.ctx)),
                h('span', { key: 'l', className: 'dsm-doubao-signin-table-meta' }, m.levels),
                h('span', { key: 's', className: 'dsm-doubao-signin-table-meta' }, visibleSwitch(m.id)))
            })))
          return items
        })(),
        h('div', { className: 'dsm-doubao-signin-bar' },
          h('span', { className: 'dsm-doubao-signin-badge dsm-doubao-signin-badge-ok' }, `${displayCatalog.length} ${t('catalog.count')}`),
          button('catalog-refresh', loadingModels ? t('action.checking') : t('action.refreshModels'), () => refreshCatalogModels(true), 'outline', loadingModels)),
      ))

      // 任务状态 → 文案 key（与 src/doubao-tasks.js statusLabel 保持一致）
      const taskStatusLabel = (status, checked) => {
        if (checked) return '已完成'
        if (status === 2) return '可领取'
        if (status === 3) return '已领取'
        if (status === 1) return '进行中'
        return '未开始'
      }

      // —— 任务面板（做任务领额度）——
      const WORK_FIELDS_FALLBACK = [
        { id: 'finance', label: '金融' }, { id: 'education_research', label: '教育科研' },
        { id: 'enterprise_management', label: '企业管理' }, { id: 'research_development_operations', label: '研发运维' },
        { id: 'ecommerce', label: '电商' }, { id: 'legal_government', label: '法律政务' },
        { id: 'office', label: '办公' }, { id: 'marketing_sales', label: '营销销售' },
        { id: 'life_travel', label: '生活出行' }, { id: 'multimedia_creation', label: '多媒体创作' },
        { id: 'healthcare', label: '医疗' }, { id: 'content_creation', label: '内容创作' },
        { id: 'productivity_tools', label: '效率工具' }, { id: 'tax_payment', label: '财税支付' },
        { id: 'data_analysis', label: '数据分析' }, { id: 'product', label: '产品' },
        { id: 'engineering', label: '工程' }, { id: 'other', label: '其他' },
      ]
      const tasksPanel = [
        group('g-tasks', t('group.tasks'), (() => {
          const items = []
          items.push(h('p', { key: 'tasks-desc', className: 'dsm-doubao-signin-hint' }, t('tasks.desc')))
          items.push(h('div', { key: 'tasks-bar', className: 'dsm-doubao-signin-bar' },
            button('tasks-claim-all', taskBusy === 'all' ? t('action.checking') : '一键领完', () => runTaskClaim({ code: 'all' }), 'primary', Boolean(taskBusy)),
            button('tasks-refresh', tasksLoading ? t('action.checking') : t('tasks.refresh'), refreshTasks, 'outline', tasksLoading)))
          if (tasks && tasks.ok === false && tasks.message) {
            items.push(h('p', { key: 'tasks-err', className: 'dsm-doubao-signin-error' }, tasks.message))
          }
          const list = tasks?.tasks ?? []
          const fieldTask = list.find(x => x.code === 'select_work_fields')
          const fieldTaskDone = Boolean(fieldTask && (fieldTask.checked === true || fieldTask.status === 3))
          const fieldOptions = fieldTask?.options?.length ? fieldTask.options : (fieldTask && !fieldTaskDone ? WORK_FIELDS_FALLBACK : [])
          if (!list.length) {
            if (!tasks || tasks.ok !== false) {
              items.push(h('p', { key: 'tasks-empty', className: 'dsm-doubao-signin-hint' }, t('tasks.empty')))
            }
          } else {
            // 工作领域勾选（仅在有该任务且尚未提交进入可领状态时显示）
            if (fieldOptions.length && !fieldTaskDone && fieldTask?.status !== 2) {
              items.push(h('p', { key: 'fields-hint', className: 'dsm-doubao-signin-hint' }, t('tasks.fieldsHint')))
              items.push(h('div', { key: 'fields-picker', className: 'dsm-doubao-signin-bar' },
                ...fieldOptions.map(opt => h('button', {
                  key: 'field-' + opt.id,
                  type: 'button',
                  className: 'dsm-doubao-signin-panel-tab' + (selectedFields.includes(opt.id) ? ' dsm-doubao-signin-panel-tab-active' : ''),
                  onClick: () => setSelectedFields(prev => prev.includes(opt.id) ? prev.filter(x => x !== opt.id) : [...prev, opt.id]),
                }, opt.label))))
            }
            items.push(h('div', { key: 'tasks-table', className: 'dsm-doubao-signin-table' },
              ...list.map(task => {
                const isDone = task.checked === true || task.status === 3
                const isExternal = task.externalOnly === true || task.code === 'c2b_guide'
                const isDailyClaimable = task.code === 'daily_signin' && !isDone && (task.status === 1 || task.status === 2)
                const effectiveStatus = isDailyClaimable ? 2 : task.status
                const label = isExternal ? '企业认证引导' : t('tasks.status.' + taskStatusLabel(effectiveStatus, task.checked))
                const canAct = !isDone && !isExternal && (isDailyClaimable || task.status === 2 || task.code === 'select_work_fields')
                const btnLabel = taskBusy === task.code
                  ? t('action.checking')
                  : (task.code === 'select_work_fields'
                      ? (task.status === 2 ? t('tasks.claim') : t('tasks.selectFields'))
                      : (task.code === 'daily_signin' ? t('action.checkin') : t('tasks.claim')))
                return h('div', { key: 'task-' + task.code, className: 'dsm-doubao-signin-task-row' },
                  h('span', { key: 'n', className: 'dsm-doubao-signin-table-name', style: { flex: '1 1 200px' }, title: task.subtitle },
                    task.title || task.code,
                    task.subtitle ? h('span', { className: 'dsm-doubao-signin-table-name-id' }, task.subtitle) : null),
                  h('div', { key: 'act', className: 'dsm-doubao-signin-task-actions' },
                    task.reward ? h('span', { key: 'r', className: 'dsm-doubao-signin-table-meta' }, `+${task.reward} ${t('tasks.reward')}`) : null,
                    h('span', { key: 's', className: `dsm-doubao-signin-badge${isDone ? ' dsm-doubao-signin-badge-ok' : (effectiveStatus === 2 ? ' dsm-doubao-signin-badge-warn' : '')}` }, label),
                    canAct ? button('claim-' + task.code, btnLabel, () => runTaskClaim(task), effectiveStatus === 2 ? 'primary' : 'outline', Boolean(taskBusy)) : null))
              })))
          }
          const milestones = Array.isArray(tasks?.milestones) ? tasks.milestones : []
          const totalPts = Number(tasks?.progress?.total_amount ?? 0)
          if (milestones.length > 0) {
            items.push(h('p', { key: 'ms-title', className: 'dsm-doubao-signin-hint', style: { marginTop: '10px', fontWeight: 600 } },
              `${t('tasks.milestones')}${totalPts > 0 ? `（当前累计 ${fmtNumber(totalPts)} 点）` : ''}`))
            items.push(h('div', { key: 'ms-table', className: 'dsm-doubao-signin-table' },
              ...milestones.map(ms => {
                const isDone = ms.claimed === true || ms.status === 3
                const canClaim = !isDone && (ms.claimable === true || ms.status === 2)
                const badgeText = isDone ? t('tasks.status.done') : (canClaim ? t('tasks.status.ready') : `${fmtNumber(totalPts)} / ${fmtNumber(ms.threshold)}`)
                return h('div', { key: 'ms-' + ms.code, className: 'dsm-doubao-signin-task-row' },
                  h('span', { key: 'n', className: 'dsm-doubao-signin-table-name', style: { flex: '1 1 200px' }, title: ms.subtitle },
                    ms.title || ms.code,
                    ms.subtitle ? h('span', { className: 'dsm-doubao-signin-table-name-id' }, ms.subtitle) : null),
                  h('div', { key: 'act', className: 'dsm-doubao-signin-task-actions' },
                    ms.reward ? h('span', { key: 'r', className: 'dsm-doubao-signin-table-meta' }, `+${ms.reward} ${t('tasks.reward')}`) : null,
                    h('span', { key: 's', className: `dsm-doubao-signin-badge${isDone ? ' dsm-doubao-signin-badge-ok' : (canClaim ? ' dsm-doubao-signin-badge-warn' : '')}` }, badgeText),
                    canClaim ? button('claim-' + ms.code, taskBusy === ms.code ? t('action.checking') : t('tasks.claim'), () => runTaskClaim({ code: ms.code, taskId: ms.taskId || '' }), 'primary', Boolean(taskBusy)) : null))
              })))
          }
          if (taskAction) {
            items.push(h('p', { key: 'task-result', className: taskAction.ok ? 'dsm-doubao-signin-hint' : 'dsm-doubao-signin-error' },
              `${taskAction.ok ? '✓' : '✗'} ${taskAction.message ?? ''}`))
          }
          return items
        })()),
      ]

      const doctorPanel = [
        group('g-doctor', t('group.doctor'), (() => {
          const items = []
          const checks = Array.isArray(doctor?.checks) ? doctor.checks : []
          items.push(h('div', { key: 'doc-bar', className: 'dsm-doubao-signin-bar' },
            doctor
              ? h('span', { className: `dsm-doubao-signin-badge ${doctor.ok ? 'dsm-doubao-signin-badge-ok' : 'dsm-doubao-signin-badge-fail'}` }, doctor.summary || (doctor.ok ? '体检通过' : '发现异常'))
              : h('span', { className: 'dsm-doubao-signin-badge dsm-doubao-signin-badge-mute' }, doctorLoading ? t('doctor.running') : '尚未体检'),
            h('div', { className: 'dsm-doubao-signin-bar-actions' },
              doctor?.markdown
                ? button('doctor-copy-md', copiedKey === 'doctor-md' ? t('action.copied') : '复制脱敏报告', () => copyText('doctor-md', doctor.markdown), 'outline')
                : null,
              button('doctor-run', doctorLoading ? t('doctor.running') : t('doctor.run'), refreshDoctor, 'primary', doctorLoading))))
          items.push(h('p', { key: 'doc-hint', className: 'dsm-doubao-signin-hint' }, t('doctor.hint')))
          if (checks.length > 0) {
            items.push(h('div', { key: 'doc-list', className: 'dsm-doubao-signin-table' },
              ...checks.map(chk => {
                const stCls = chk.status === 'ok'
                  ? 'dsm-doubao-signin-badge-ok'
                  : chk.status === 'fail'
                    ? 'dsm-doubao-signin-badge-fail'
                    : chk.status === 'warn'
                      ? 'dsm-doubao-signin-badge-warn'
                      : 'dsm-doubao-signin-badge-mute'
                return h('div', { key: 'doc-' + chk.id, className: 'dsm-doubao-signin-task-row' },
                  h('div', { className: 'dsm-doubao-signin-kv-copy' },
                    h('span', { className: 'dsm-doubao-signin-table-name' },
                      chk.title || chk.id,
                      h('span', { className: 'dsm-doubao-signin-table-name-id' }, chk.summary || '')),
                    chk.detail ? h('span', { className: 'dsm-doubao-signin-hint' }, chk.detail) : null),
                  h('div', { className: 'dsm-doubao-signin-task-actions' },
                    h('span', { className: `dsm-doubao-signin-badge ${stCls}` }, t('doctor.status.' + (chk.status || 'info'))),
                    chk.fixAction
                      ? button('fix-' + chk.id, doctorBusy === chk.fixAction ? t('action.checking') : (chk.fixLabel || '修复'), () => runDoctorFix(chk.fixAction), chk.status === 'fail' ? 'primary' : 'outline', Boolean(doctorBusy))
                      : null))
              })))
          }
          return h('div', { key: 'doctor-box', className: 'dsm-doubao-signin-box' }, ...items.filter(Boolean))
        })()),
        group('g-cache', '浏览器缓存占用', (() => {
          const usedMB = Number(cacheUsage?.totalMB ?? 0)
          const totalBytes = Number(cacheUsage?.totalBytes ?? 0)
          const items = []
          items.push(h('div', { key: 'cache-bar', className: 'dsm-doubao-signin-bar' },
            h('span', { className: `dsm-doubao-signin-badge${totalBytes > 300 * 1048576 ? ' dsm-doubao-signin-badge-warn' : ' dsm-doubao-signin-badge-mute'}` },
              cacheUsage ? `缓存 ${usedMB} MB` : '缓存用量未知'),
            h('div', { key: 'cache-actions', className: 'dsm-doubao-signin-bar-actions' },
              button('cache-refresh', cacheCleaning ? t('action.checking') : '刷新用量', refreshCacheUsage, 'outline', cacheCleaning),
              button('cache-clean', cacheCleaning ? '清理中…' : '清理缓存', cleanBrowserCache, 'primary', cacheCleaning))))
          items.push(h('p', { key: 'cache-hint', className: 'dsm-doubao-signin-hint' },
            '只清 Chromium 可重建的缓存（Cache / Code Cache / GPUCache 等），不动 Cookie、登录态与账号数据；正在被浏览器占用的文件会跳过。'))
          const profiles = Array.isArray(cacheUsage?.profiles) ? cacheUsage.profiles : []
          if (profiles.length) {
            items.push(h('div', { key: 'cache-list', className: 'dsm-doubao-signin-table' },
              ...profiles.map(p => h('div', { key: 'cache-' + p.profile, className: 'dsm-doubao-signin-task-row' },
                h('span', { className: 'dsm-doubao-signin-table-name', style: { flex: '1 1 200px' } }, p.profile),
                h('span', { className: 'dsm-doubao-signin-table-meta' }, `${Math.round(Number(p.bytes ?? 0) / 1048576 * 10) / 10} MB`)))))
          }
          if (cacheNotice) items.push(h('p', { key: 'cache-notice', className: 'dsm-doubao-signin-note' }, cacheNotice))
          return h('div', { key: 'cache-box', className: 'dsm-doubao-signin-box' }, ...items.filter(Boolean))
        })()),
        group('g-activity', '本机脱敏活动日志', (() => {
          const items = []
          const days = Array.isArray(activityData?.days) ? activityData.days : []
          items.push(h('div', { key: 'act-bar', className: 'dsm-doubao-signin-bar' },
            h('span', { className: 'dsm-doubao-signin-badge dsm-doubao-signin-badge-mute' },
              `共 ${activityData.total ?? 0} 条 · 异常 ${activityData.errorCount ?? 0} 条`),
            h('div', { className: 'dsm-doubao-signin-bar-actions' },
              button(
                'act-filter-err',
                activityErrorsOnly ? '显示全部' : '仅看异常',
                () => {
                  const next = !activityErrorsOnly
                  setActivityErrorsOnly(next)
                  void refreshActivity(next)
                },
                activityErrorsOnly ? 'primary' : 'outline',
                activityLoading,
              ),
              button('act-refresh', activityLoading ? t('action.checking') : t('action.refresh'), () => refreshActivity(activityErrorsOnly), 'outline', activityLoading),
              (activityData.total ?? 0) > 0
                ? button('act-clear', '清空日志', clearActivityAction, 'outline', activityLoading)
                : null)))
          items.push(h('p', { key: 'act-hint', className: 'dsm-doubao-signin-hint' },
            '按北京时间归日、最多保留 200 条 / 1 MiB；仅记录操作类型与脱敏结果，绝不保存 Cookie、Token 或对话正文。'))
          if (!days.length) {
            items.push(h('p', { key: 'act-empty', className: 'dsm-doubao-signin-hint' },
              activityErrorsOnly ? '暂无异常记录。' : '暂无活动日志（执行签到、扫码登录或账号管理后自动记录）。'))
          } else {
            for (const grp of days.slice(0, 7)) {
              items.push(h('p', { key: `act-day-${grp.day}`, className: 'dsm-doubao-signin-hint', style: { fontWeight: 600, marginTop: '4px' } }, grp.day))
              items.push(h('div', { key: `act-tbl-${grp.day}`, className: 'dsm-doubao-signin-table' },
                ...(grp.entries ?? []).slice(0, 20).map(row => {
                  const badgeCls = row.status === 'error'
                    ? 'dsm-doubao-signin-badge-fail'
                    : row.status === 'warn'
                      ? 'dsm-doubao-signin-badge-warn'
                      : 'dsm-doubao-signin-badge-ok'
                  let timeText = ''
                  if (typeof row.ts === 'string' && row.ts) {
                    try {
                      timeText = new Intl.DateTimeFormat('zh-CN', {
                        timeZone: 'Asia/Shanghai',
                        hour12: false,
                        hour: '2-digit',
                        minute: '2-digit',
                        second: '2-digit',
                      }).format(new Date(row.ts))
                    } catch {
                      timeText = row.ts.length >= 19 ? row.ts.slice(11, 19) : ''
                    }
                  }
                  return h('div', { key: `act-row-${row.id}`, className: 'dsm-doubao-signin-task-row' },
                    h('div', { className: 'dsm-doubao-signin-kv-copy' },
                      h('span', { className: 'dsm-doubao-signin-table-name' },
                        row.action,
                        row.accountLabel ? h('span', { className: 'dsm-doubao-signin-table-name-id' }, row.accountLabel) : null,
                        timeText ? h('span', { className: 'dsm-doubao-signin-table-name-id' }, timeText) : null),
                      h('span', { className: 'dsm-doubao-signin-hint' }, row.summary || '')),
                    h('span', { className: `dsm-doubao-signin-badge ${badgeCls}` }, row.status || 'ok'))
                })))
            }
          }
          return h('div', { key: 'activity-box', className: 'dsm-doubao-signin-box' }, ...items.filter(Boolean))
        })()),
      ]

      // 常用 4 个标签直接显示；体检 / 创作记录 / 签到任务 / Muse 收进「更多」，不再一排 8 个。
      const primaryTabs = [
        ['credits', t('tab.overview')],
        ['login', t('tab.gateway')],
        ['catalog', t('tab.catalog')],
        ['gateway', t('tab.localGateway')],
      ]
      const moreTabs = [
        ['doctor', t('tab.doctor')],
        ['studio', t('tab.studio')],
        ['checkin', t('tab.tasks')],
        ['muse', t('tab.muse')],
      ]
      const moreActive = moreTabs.some(([id]) => id === tab)
      const [moreOpen, setMoreOpen] = react.useState(false)
      const renderTab = ([id, label]) => h('button', {
        key: `tab-${id}`,
        type: 'button',
        role: 'tab',
        'aria-selected': tab === id,
        className: `dsm-doubao-signin-panel-tab${tab === id ? ' dsm-doubao-signin-panel-tab-active' : ''}`,
        onClick: () => {
          setTab(id)
          if (id === 'doctor') { void refreshDoctor(); void refreshActivity(); void refreshCacheUsage() }
          else if (id === 'gateway') void refreshGptConfig()
          else if (id === 'login') void refreshAccounts()
          else if (id === 'studio') void refreshMediaJobs()
          else if (id === 'muse') void refreshMuseStatus()
          else if (id === 'checkin') void refreshTasks()
          else if (id === 'catalog') void refreshCatalogModels(false)
        },
      }, label)
      const showMore = moreOpen || moreActive
      const tabBar = h('div', { key: 'tabs', className: 'dsm-doubao-signin-panels', role: 'tablist' },
        ...primaryTabs.map(renderTab),
        h('button', {
          key: 'tab-more',
          type: 'button',
          className: `dsm-doubao-signin-panel-tab${moreActive ? ' dsm-doubao-signin-panel-tab-active' : ''}`,
          'aria-expanded': showMore,
          onClick: () => {
            if (showMore) { setMoreOpen(false); if (moreActive) setTab('credits') }
            else setMoreOpen(true)
          },
        }, showMore ? t('tab.less') : t('tab.more')),
        ...(showMore ? moreTabs.map(renderTab) : []))

      const showSaveBar = settingsScope !== undefined && (tab === 'gateway' || dirty)
      const saveBar = !showSaveBar ? null : h('div', { key: 'savebar', className: 'dsm-doubao-signin-bar' },
        saveError
          ? h('span', { key: 'save-error', className: 'dsm-doubao-signin-bar-status dsm-doubao-signin-error' }, saveError)
          : h('span', { className: 'dsm-doubao-signin-bar-status' }, dirty ? t('hint.saveUnsaved') : ''),
        h('div', { className: 'dsm-doubao-signin-bar-actions' },
          button('save', saving ? t('action.checking') : (savedAt > 0 && !dirty ? t('action.saved') : t('action.save')), save, 'primary', !dirty || saving)))

      return h('div', { className: 'dsm-doubao-signin-card', ...(activeTheme !== 'auto' ? { 'data-theme': activeTheme } : {}) },
        header,
        tabBar,
        panel('credits', creditsPanel),
        panel('doctor', doctorPanel),
        panel('studio', studioPanel),
        panel('muse', musePanel),
        panel('gateway', gatewayPanel),
        panel('login', loginPanel),
        panel('checkin', [...checkinPanel, ...tasksPanel]),
        panel('catalog', modelPanel),
        saveBar)
    }

    // === [client/src/media-ui.js] ===
    const DOUBAO_ICON_URI = 'data:image/png;base64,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'

    function PluginIcon(props) {
      const size = typeof props?.size === 'number' ? props.size : 16
      return h('img', {
        src: DOUBAO_ICON_URI,
        alt: '豆包',
        width: size,
        height: size,
        style: { width: size + 'px', height: size + 'px', borderRadius: '50%', objectFit: 'cover', display: 'block', opacity: props?.active === false ? 0.78 : 1 },
      })
    }

    // —— 聊天内联媒体播放器（支持 Windows/POSIX 路径 + HTTP 206 Range 路由） ——
    const MEDIA_STYLE_ID = 'dsh-doubao-signin-media-styles'
    const MEDIA_CSS = `
    .dsdb-media-row{display:flex;flex-direction:column;gap:6px;min-width:0}
    .dsdb-media-turn{display:flex;flex-direction:column;gap:12px;margin:10px 0 4px}
    .dsdb-media-head{display:flex;align-items:baseline;gap:8px;min-width:0}
    .dsdb-media-title{font-weight:600;font-size:13px;line-height:18px;color:var(--dsw-alias-label-primary,#e6e6e6)}
    .dsdb-media-badge{font-size:11px;color:var(--dsw-alias-label-caption,#999);overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
    .dsdb-media-hint{font-size:12px;line-height:17px;color:var(--dsw-alias-label-tertiary,#999);overflow-wrap:anywhere}
    .dsdb-media-dot{width:8px;height:8px;border-radius:50%;background:var(--dsw-alias-brand-primary,#5686fe);flex:none}
    .dsdb-media-video{display:block;width:100%;max-width:560px;max-height:420px;border-radius:8px;background:#000}
    .dsdb-media-image{display:block;max-width:100%;max-height:420px;border-radius:8px}
    .dsdb-media-path{font-size:11px;line-height:15px;color:var(--dsw-alias-label-caption,#999);overflow-wrap:anywhere;opacity:.8}
    .dsdb-media-link{font-size:12px;color:var(--dsw-alias-brand-primary,#5686fe);text-decoration:underline;overflow-wrap:anywhere}
    .dsdb-media-btn{font-size:11px;line-height:16px;padding:2px 8px;border-radius:6px;border:1px solid var(--dsw-alias-border-primary,rgba(128,128,128,.35));background:transparent;color:var(--dsw-alias-label-primary,#e6e6e6);cursor:pointer}
    .dsdb-media-btn:hover{opacity:.85}
    .dsdb-media-fallback{display:flex;align-items:center;gap:8px;flex-wrap:wrap;padding:8px 10px;border-radius:8px;border:1px dashed var(--dsw-alias-border-primary,rgba(128,128,128,.35));font-size:12px;color:var(--dsw-alias-label-tertiary,#999)}
    `

    function ensureMediaStyles() {
      if (typeof document === 'undefined' || !document.head) return
      if (typeof document.getElementById === 'function' && document.getElementById(MEDIA_STYLE_ID)) return
      const s = document.createElement('style')
      s.id = MEDIA_STYLE_ID
      s.textContent = MEDIA_CSS
      document.head.appendChild(s)
    }

    function mediaBaseName(p) {
      const parts = String(p ?? '').split(/[\\/]/)
      return parts[parts.length - 1] || String(p ?? '')
    }

    function mediaExtOf(p) {
      const clean = String(p ?? '').split(/[?#]/)[0]
      const dot = clean.lastIndexOf('.')
      return dot === -1 ? '' : clean.slice(dot + 1).toLowerCase()
    }

    function mediaKindOf(p) {
      return MEDIA_KIND_BY_EXT[mediaExtOf(p)]
    }

    // Consume angle-bracket Markdown targets whole, even when they are relative.
    // Bare paths must start at a text boundary so inner slashes do not start a card.
    const MEDIA_REFERENCE_RE = /<([^<>\r\n]+)>|"((?:file:\/\/|[A-Za-z]:[\\/]|\/)[^"\r\n]+)"|(?:^|(?<=[\s(（"'`：]))((?:file:\/\/|[A-Za-z]:[\\/]|\/)[^\s()"'`<>|]+)/gi

    function extractMediaPaths(text) {
      if (typeof text !== 'string' || !text) return []
      const paths = new Set()
      for (const [, angle, quoted, bare] of text.matchAll(MEDIA_REFERENCE_RE)) {
        const target = angle ?? quoted ?? bare.replace(/[.,;!?，。；！？、]+$/u, '')
        const p = target.replace(/^file:\/\/(?:\/(?=[A-Za-z]:[\\/]))?/i, '')
        if (/^(?:[A-Za-z]:[\\/]|\/)/.test(p) && mediaKindOf(p)) paths.add(p)
      }
      return [...paths]
    }

    function extractTextFromContent(content) {
      if (!Array.isArray(content)) return ''
      return content
        .filter(item => item && typeof item === 'object' && item.type === 'text' && typeof item.text === 'string')
        .map(item => item.text)
        .join('\n')
    }

    function mediaCandidates(p, fallbackUrl) {
      const base = (typeof document !== 'undefined' && document.baseURI) ? document.baseURI : 'http://127.0.0.1/'
      const list = []
      if (p) {
        try { list.push(new URL(`${MEDIA_ROUTE_PATH}?path=${encodeURIComponent(p)}`, base).href) } catch {}
        try { list.push(new URL(`/api/file?path=${encodeURIComponent(p)}`, base).href) } catch {}
      }
      if (fallbackUrl && /^https?:\/\//i.test(String(fallbackUrl))) list.push(String(fallbackUrl))
      return list
    }

    function revealLocalMedia(p) {
      if (!p || typeof fetch !== 'function') return
      try {
        void fetch(MEDIA_REVEAL_PATH, {
          method: 'POST',
          credentials: 'same-origin',
          headers: { 'content-type': 'application/json', accept: 'application/json' },
          body: JSON.stringify({ path: p }),
        })
      } catch { /* ignore */ }
    }

    function MediaBody({ kind, path, url, title, onMissing }) {
      const candidates = react.useMemo(() => mediaCandidates(path, url), [path, url])
      const [index, setIndex] = react.useState(0)
      const src = candidates[index]
      const label = title ?? (path ? mediaBaseName(path) : url ?? 'media')
      if (!src) {
        if (typeof onMissing === 'function') {
          return null
        }
        return h('div', { className: 'dsdb-media-fallback' },
          h('span', null, '当前无法内联预览该文件（可能编码暂不支持或文件已移动）'),
          path ? h('button', { type: 'button', className: 'dsdb-media-btn', onClick: () => revealLocalMedia(path) }, '打开所在文件夹') : null)
      }
      const onError = () => {
        const next = index + 1
        setIndex(next)
        if (next >= candidates.length && typeof onMissing === 'function') {
          onMissing()
        }
      }
      if (kind === 'image') {
        return h('img', { className: 'dsdb-media-image', src, alt: label, loading: 'lazy', onError })
      }
      if (kind === 'audio') {
        return h('audio', { controls: true, preload: 'metadata', src, onError })
      }
      return h('video', { className: 'dsdb-media-video', controls: true, preload: 'metadata', playsInline: true, src, onError })
    }

    function MediaToolRow(props) {
      const block = props?.block
      const phase = props?.phase
      const toolName = props?.toolName
      if (phase !== 'result') {
        const label = toolName === 'doubao_video'
          ? '正在调用豆包生成视频…'
          : toolName === 'doubao_image'
            ? '正在调用豆包生成图片…'
            : '正在准备媒体预览…'
        return h('div', { className: 'dsdb-media-row' },
          h('div', { className: 'dsdb-media-head' },
            h('span', { className: 'dsdb-media-dot', 'aria-hidden': 'true' }),
            h('span', { className: 'dsdb-media-title' }, label)))
      }
      if (block?.isError) {
        return h('div', { className: 'dsdb-media-row' },
          h('div', { className: 'dsdb-media-hint' }, extractTextFromContent(block.content).slice(0, 300) || '调用失败'))
      }
      const metaPaths = Array.isArray(block?.meta?.localPaths) ? block.meta.localPaths : (block?.meta?.local_path ? [block.meta.local_path] : [])
      const paths = metaPaths.length ? metaPaths.filter(p => mediaKindOf(p)) : extractMediaPaths(extractTextFromContent(block?.content))
      if (!paths.length) {
        return h('div', { className: 'dsdb-media-row' },
          h('div', { className: 'dsdb-media-hint' }, extractTextFromContent(block?.content).slice(0, 400)))
      }
      return h('div', { className: 'dsdb-media-row' },
        ...paths.map((p, idx) => h('div', { key: `${p}-${idx}`, className: 'dsdb-media-row' },
          h('div', { className: 'dsdb-media-head' },
            h('span', { className: 'dsdb-media-title' }, toolName === 'doubao_video' ? '豆包视频' : toolName === 'doubao_image' ? '豆包生图' : mediaBaseName(p)),
            h('span', { className: 'dsdb-media-badge' }, mediaKindOf(p))),
          h(MediaBody, { kind: mediaKindOf(p), path: p }),
          h('div', { className: 'dsdb-media-path', title: p }, p))))
    }

    const mediaTurnDefinition = {
      kind: 'doubao-media-shown',
      match: event => {
        if (event?.type === 'turn/start') return { id: String(event.data.turn), role: 'start' }
        if (event?.type === 'tool/call' || event?.type === 'tool/result' || event?.type === 'assistant/message') {
          return { id: String(event.data.turn), role: 'update' }
        }
        return null
      },
      start: (_context, match) => ({ turn: match.event.data.turn, calls: new Map(), items: [] }),
      update: (context, match) => {
        if (match.event.type === 'tool/call') {
          const calls = new Map(context.state.calls)
          calls.set(String(match.event.data.callId), { name: match.event.data.name })
          return { ...context.state, calls }
        }
        if (match.event.type === 'assistant/message') {
          const message = match.event.data?.message
          if (!message || message.role !== 'assistant') return context.state
          const text = extractTextFromContent(message.content)
          const paths = extractMediaPaths(text)
          if (!paths.length) return context.state
          const nextItems = [...context.state.items]
          const hasHttpMarkdownImg = /!\[[^\]]*\]\(\s*https?:\/\//i.test(text)
          for (const p of paths) {
            const kind = mediaKindOf(p)
            // 若正文已有可加载的 http(s) Markdown 图片，不重复渲染；本地文件/file:// 一律挂载真实图片卡片
            if (!kind || (kind === 'image' && hasHttpMarkdownImg)) continue
            if (nextItems.some(x => x.path === p)) continue
            nextItems.push({ callId: `msg:${match.event.data?.step ?? 0}:${nextItems.length}`, path: p, kind })
          }
          return nextItems.length === context.state.items.length ? context.state : { ...context.state, items: nextItems }
        }
        if (match.event.type !== 'tool/result') return context.state
        const message = match.event.data?.message
        if (!message || message.isError === true) return context.state
        const callId = String(message.source?.callId ?? '')
        const call = context.state.calls.get(callId)
        if (!call || !MEDIA_TOOLS.has(call.name)) return context.state
        const paths = extractMediaPaths(extractTextFromContent(message.content))
        if (!paths.length) return context.state
        const nextItems = [...context.state.items]
        for (const p of paths) {
          if (nextItems.some(x => x.path === p)) continue
          const kind = mediaKindOf(p)
          if (kind) nextItems.push({ callId: `${callId}:${nextItems.length}`, path: p, kind, tool: call.name })
        }
        return { ...context.state, items: nextItems }
      },
      buildLocationData: (context, scope, previous) => {
        if (scope !== 'turn' || !context.state) return null
        if (previous?.kind === 'turn' && previous.turn === context.state.turn && previous.key === 'doubao-media-shown' && previous.value.items === context.state.items) {
          return previous
        }
        return { kind: 'turn', turn: context.state.turn, key: 'doubao-media-shown', value: { items: context.state.items } }
      },
    }

    function TurnMediaCard(props) {
      const data = props?.turn?.data?.get?.('doubao-media-shown')
      const items = Array.isArray(data?.items) ? data.items : []
      const canProbe = typeof fetch === 'function' && typeof document !== 'undefined'
      const [probeMap, setProbeMap] = react.useState(() => ({}))
      const probeKey = items.filter(it => !it.tool && it.path).map(it => it.path).join('\n')

      react.useEffect(() => {
        if (!canProbe || !probeKey) return
        let alive = true
        const targets = probeKey.split('\n').filter(Boolean)
        for (const p of targets) {
          if (probeMap[p]) continue
          const probeUrl = mediaCandidates(p)[0]
          if (!probeUrl) {
            setProbeMap(cur => ({ ...cur, [p]: 'missing' }))
            continue
          }
          fetch(probeUrl, { method: 'HEAD', credentials: 'same-origin' })
            .then(res => {
              if (alive) setProbeMap(cur => ({ ...cur, [p]: res && res.ok ? 'ok' : 'missing' }))
            })
            .catch(() => {
              if (alive) setProbeMap(cur => ({ ...cur, [p]: 'missing' }))
            })
        }
        return () => { alive = false }
      }, [canProbe, probeKey])

      if (!items.length) return null
      const visible = items.filter(item => {
        if (!canProbe || item.tool || !item.path) return true
        return probeMap[item.path] !== 'missing'
      })
      if (!visible.length) return null
      return h('div', { className: 'dsdb-media-turn' },
        ...visible.map(item => {
          const name = mediaBaseName(item.path)
          const title = item.tool === 'doubao_video' ? '豆包视频' : item.tool === 'doubao_image' ? '豆包生图' : ''
          return h('div', { key: item.callId, className: 'dsdb-media-row' },
            h('div', { className: 'dsdb-media-head' },
              h('span', { className: 'dsdb-media-title' }, title || name),
              title ? h('span', { className: 'dsdb-media-badge' }, name) : null,
              item.path ? h('button', {
                type: 'button',
                className: 'dsdb-media-btn',
                style: { marginLeft: 'auto' },
                onClick: () => revealLocalMedia(item.path),
              }, '打开目录') : null),
            h(MediaBody, {
              kind: item.kind,
              path: item.path,
              onMissing: !item.tool ? () => setProbeMap(cur => ({ ...cur, [item.path]: 'missing' })) : undefined,
            }),
            h('div', { className: 'dsdb-media-path', title: item.path }, item.path))
        }))
    }

    // === [client/src/capsule.js] ===
    /**
     * 对话输入框旁的轻量只读额度与签到胶囊（挂载于 `conversation.composer.dock`）。
     * 严格使用 `--dsw-alias-*` 宿主主题 Token 随亮/暗色同步；未签时支持一键静默补签。
     */
    function DoubaoQuotaCapsule() {
      const [snap, setSnap] = react.useState({
        loaded: false,
        quotaOk: false,
        total: null,
        expiringSoon: 0,
        checkinState: '',
        museUsable: 0,
        busy: false,
        note: '',
      })

      const refresh = react.useCallback(async () => {
        try {
          const [qRes, cRes, mRes] = await Promise.all([
            fetch(STATUS_PATH, { credentials: 'same-origin' }).then(r => (r.ok ? r.json() : null)).catch(() => null),
            fetch(CHECKIN_STATUS_PATH, { credentials: 'same-origin' }).then(r => (r.ok ? r.json() : null)).catch(() => null),
            fetch(MUSE_STATUS_PATH, { credentials: 'same-origin' }).then(r => (r.ok ? r.json() : null)).catch(() => null),
          ])
          setSnap(prev => ({
            ...prev,
            loaded: true,
            quotaOk: qRes?.ok === true,
            total: typeof qRes?.total === 'number' ? qRes.total : prev.total,
            expiringSoon: typeof qRes?.expiringSoon === 'number' ? qRes.expiringSoon : 0,
            checkinState: String(cRes?.state ?? prev.checkinState ?? ''),
            museUsable: Number(mRes?.usableCount ?? prev.museUsable ?? 0),
            note: cRes?.message || qRes?.summary || '',
          }))
        } catch {
          // 静默忽略网络抖动，不干扰对话输入框
        }
      }, [])

      react.useEffect(() => {
        let alive = true
        const tick = () => { if (alive) void refresh() }
        tick()
        const timer = setInterval(tick, 60_000)
        return () => { alive = false; clearInterval(timer) }
      }, [refresh])

      if (!snap.loaded || (!snap.quotaOk && !snap.museUsable && !snap.checkinState)) return null

      const canSign = snap.checkinState === 'can_sign' || snap.checkinState === 'claimable' || snap.checkinState === 'available'
      const signed = ['already', 'already_signed', 'signed', 'claimed'].includes(snap.checkinState)
      const dotCls = snap.busy
        ? 'is-pending'
        : (canSign ? 'is-pending' : (snap.quotaOk || snap.museUsable > 0 ? 'is-ok' : 'is-err'))

      const onClick = async () => {
        if (snap.busy) return
        if (canSign) {
          setSnap(prev => ({ ...prev, busy: true }))
          try {
            const res = await fetch(CHECKIN_RUN_PATH, {
              method: 'POST',
              credentials: 'same-origin',
              headers: { 'content-type': 'application/json' },
              body: '{}',
            }).then(r => r.json()).catch(() => null)
            setSnap(prev => ({
              ...prev,
              busy: false,
              checkinState: res?.state || prev.checkinState,
              note: res?.message || prev.note,
            }))
          } finally {
            setSnap(prev => ({ ...prev, busy: false }))
            void refresh()
          }
          return
        }
        setSnap(prev => ({ ...prev, busy: true }))
        await refresh()
        setSnap(prev => ({ ...prev, busy: false }))
      }

      const fmtNum = n => (typeof n === 'number' && Number.isFinite(n) ? n.toLocaleString('en-US') : '—')
      const titleParts = []
      if (snap.quotaOk) titleParts.push(`豆包剩余额度: ${fmtNum(snap.total)}`)
      if (snap.expiringSoon > 0) titleParts.push(`7 天内即将到期: ${fmtNum(snap.expiringSoon)}`)
      if (snap.museUsable > 0) titleParts.push(`Muse 可用账号: ${snap.museUsable}`)
      if (snap.note) titleParts.push(snap.note)
      titleParts.push(canSign ? '点击立即执行隐身每日签到' : '点击刷新豆包与 Muse 实时额度')

      return h(
        'button',
        {
          type: 'button',
          className: 'dsm-doubao-capsule',
          disabled: snap.busy,
          title: titleParts.join(' · '),
          onClick,
        },
        h('span', { className: `dsm-doubao-capsule-dot ${dotCls}` }),
        snap.quotaOk ? h('span', null, `豆包 ${fmtNum(snap.total)}`) : null,
        snap.expiringSoon > 0 ? h('span', { className: 'dsm-doubao-capsule-tag is-warn' }, `快过期 ${fmtNum(snap.expiringSoon)}`) : null,
        snap.quotaOk && snap.museUsable > 0 ? h('span', { className: 'dsm-doubao-capsule-sep' }, '·') : null,
        snap.museUsable > 0 ? h('span', null, `Muse ${snap.museUsable}号`) : null,
        snap.busy
          ? h('span', { className: 'dsm-doubao-capsule-tag' }, '刷新中…')
          : canSign
            ? h('span', { className: 'dsm-doubao-capsule-tag is-action' }, '领签到')
            : signed
              ? h('span', { className: 'dsm-doubao-capsule-tag' }, '已签')
              : null,
      )
    }

    // === [client/src/entry.js] ===
    function apply(ctx) {
      try {
        ensureMediaStyles()
        ctx.effect(() => ctx.locale.register(LOCALE_NAMESPACE, COPY), 'dsh-doubao-signin: settings copy')
        const t = ctx.locale.bind(LOCALE_NAMESPACE)
        let settingsScope
        let liveDisposers = []
        let boundScope

        const registerMediaUi = () => {
          for (const key of MEDIA_TOOLS) {
            try {
              ctx.slots.inject('tool.call.toolview', () => ctx.slots.register({ name: 'tool.call.toolview', key }, MediaToolRow))
            } catch { /* 宿主版本不支持此插槽时不阻断主设置卡 */ }
          }
          const mountTail = scope => {
            try {
              const conv = scope?.get?.('uiConversation') ?? scope?.uiConversation
              conv?.events?.register?.(mediaTurnDefinition)
              ctx.slots.inject('conversation.chat.turnTail', () => ctx.slots.register(
                { name: 'conversation.chat.turnTail', id: 'doubao-media-shown', order: 32 },
                TurnMediaCard,
              ))
            } catch { /* ignore */ }
          }
          try {
            const directConv = typeof ctx.get === 'function' ? ctx.get('uiConversation') : ctx.uiConversation
            if (directConv) mountTail({ uiConversation: directConv })
            else if (typeof ctx.inject === 'function') {
              ctx.inject(['uiConversation'], mountTail)
            }
          } catch { /* uiConversation 未就绪时不阻断主设置卡 */ }
        }
        registerMediaUi()

        const registerComposerCapsule = () => {
          try {
            ctx.slots.inject('conversation.composer.dock', () => ctx.slots.register(
              { name: 'conversation.composer.dock', id: 'dsh-doubao-signin-quota', order: 14 },
              DoubaoQuotaCapsule,
            ))
          } catch { /* 旧版宿主不含 conversation.composer.dock 时不影响主设置卡 */ }
        }
        registerComposerCapsule()

        const registerSlots = () => {
          const disposers = []
          disposers.push(ctx.slots.inject('settings.section', () => {
            const inner = []
            inner.push(ctx.slots.register({
              name: 'settings.section',
              id: SECTION_ID,
              order: 36,
              label: () => t('nav.panel'),
              locale: LOCALE_NAMESPACE,
              inject: () => ({ t, settingsScope, surface: 'settings' }),
            }, Doubaocard))
            try {
              const iconInject = ctx.slots.inject('settings.section.icon', () => ctx.slots.register({
                name: 'settings.section.icon',
                id: SECTION_ID,
                locale: LOCALE_NAMESPACE,
              }, iconProps => PluginIcon(iconProps)))
              if (typeof iconInject === 'function') inner.push(iconInject)
            } catch (error) {
              console.error('[dsh-doubao-signin] settings nav icon failed (page unaffected):', error)
            }
            return () => {
              for (const dispose of inner) try { dispose() } catch {}
            }
          }))
          return disposers
        }

        const rebind = () => {
          if (liveDisposers.length > 0 && boundScope === settingsScope) return
          for (const dispose of liveDisposers) try { dispose() } catch {}
          liveDisposers = registerSlots()
          boundScope = settingsScope
        }

        const bindForms = (forms) => {
          if (forms === undefined || typeof forms.whileServed !== 'function') {
            const legacy = forms?.get?.(NS_CANDIDATES[0]) ?? ctx.get?.('settingsScope')
            if (legacy !== undefined) settingsScope = legacy
            rebind()
            return
          }
          ctx.effect(() => forms.whileServed(NS_CANDIDATES, served => {
            const ns = NS_CANDIDATES.find(candidate => served.has(candidate)) ?? [...served].find(entry => /doubao-signin/i.test(entry))
            settingsScope = ns === undefined ? undefined : forms.get(ns)
            rebind()
            return () => {
              for (const dispose of liveDisposers) try { dispose() } catch {}
              liveDisposers = []
              boundScope = undefined
            }
          }), 'dsh-doubao-signin: settings namespace binding')
          rebind()
        }

        const inlineForms = ctx.get?.('configForms')
        if (inlineForms !== undefined) {
          bindForms(inlineForms)
        } else {
          rebind()
          if (typeof ctx.inject === 'function') {
            ctx.inject(['configForms'], formsCtx => {
              bindForms(formsCtx?.configForms ?? formsCtx?.get?.('configForms'))
            })
          }
        }
      } catch (error) {
        console.error('[dsh-doubao-signin] client card failed to load:', error)
      }
    }

    const exports = { name: 'dsh-doubao-signin-client', inject: ['slots', 'locale'], apply }
    return exports
  },
})
