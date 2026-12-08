/**
 * dsh-doubao-signin Web 设置卡片。
 *
 * - 打包为 `window.__ModuleLoader__.load` classic script bundle，由 DSH Web GUI 加载；
 * - `apply(ctx)` 在设置页注册「豆包」区块（settings.section + settings.section.icon）；
 * - 全部通信走同源 loopback 路由（`/plugins/dsh-doubao-signin/*`，credentials: 'same-origin'），cookie 永远不进页面；
 * - 提供独立「反代网关」标签页、额度进度卡、扫码登录、桌面安全签到与整齐的 15 模型清单。
 */
window.__ModuleLoader__.load({
  id: 'dsh-doubao-signin',
  factory: (require) => {
    const react = require('react')
    const h = react.createElement

    const SECTION_ID = 'dsh-doubao-signin'
    const LOCALE_NAMESPACE = 'settings.doubao-signin'
    const NS_CANDIDATES = ['dsh-doubao-signin', 'include:dsh-doubao-signin', 'doubao-signin']
    const STATUS_PATH = '/plugins/dsh-doubao-signin/quota'
    const PLUGIN_STATUS_PATH = '/plugins/dsh-doubao-signin/status'
    const CHECKIN_RUN_PATH = '/plugins/dsh-doubao-signin/checkin/run'
    const CHECKIN_STATUS_PATH = '/plugins/dsh-doubao-signin/checkin/status'
    const CHECKIN_RISK_RESET_PATH = '/plugins/dsh-doubao-signin/checkin/risk/reset'
const TASKS_PATH = '/plugins/dsh-doubao-signin/tasks'
const TASK_CLAIM_PATH = '/plugins/dsh-doubao-signin/task/claim'
    const LOGIN_START_PATH = '/plugins/dsh-doubao-signin/login/start'
    const LOGIN_POLL_PATH = '/plugins/dsh-doubao-signin/login/poll'
    const LOGIN_CANCEL_PATH = '/plugins/dsh-doubao-signin/login/cancel'
    const CIRCUIT_RESET_PATH = '/plugins/dsh-doubao-signin/circuit/reset'
    const MEDIA_ROUTE_PATH = '/plugins/dsh-doubao-signin/media'
    const MEDIA_JOBS_PATH = '/plugins/dsh-doubao-signin/media/jobs'
    const MEDIA_RESUME_PATH = '/plugins/dsh-doubao-signin/media/resume'
    const MEDIA_CANCEL_PATH = '/plugins/dsh-doubao-signin/media/cancel'
    const MEDIA_GENERATE_PATH = '/plugins/dsh-doubao-signin/media/generate'
    const MEDIA_MUTATE_PATH = '/plugins/dsh-doubao-signin/media/mutate'
    const MEDIA_REVEAL_PATH = '/plugins/dsh-doubao-signin/media/reveal'
    const MEDIA_RECIPES_PATH = '/plugins/dsh-doubao-signin/media/recipes'
    const MEDIA_ASSETS_PATH = '/plugins/dsh-doubao-signin/media/assets'
    const MEDIA_MONTAGE_PATH = '/plugins/dsh-doubao-signin/media/montage'
    const GALLERY_PANEL_ID = 'dsh-doubao-gallery'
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
    const MEDIA_TOOLS = new Set(['doubao_image', 'doubao_video', 'doubao_show_media'])
    const MEDIA_KIND_BY_EXT = {
      png: 'image', jpg: 'image', jpeg: 'image', webp: 'image', gif: 'image', avif: 'image', bmp: 'image',
      mp4: 'video', mov: 'video', m4v: 'video', webm: 'video', mkv: 'video',
      mp3: 'audio', wav: 'audio', m4a: 'audio', flac: 'audio', ogg: 'audio', opus: 'audio', aac: 'audio',
    }
    const QUOTA_REFRESH_INTERVAL_MS = 30_000
    const LOGIN_POLL_INTERVAL_MS = 1500

    /**
     * 15 个模型静态展示目录（与 src/protocol.js 的 MODELS 一致）。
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
    const ctxLabel = n => n >= 1000 ? Math.round(n / 1000) + 'K' : String(n)

    const CREATIVE_CATALOG = [
      { id: 'doubao-image', name: '豆包 生图 Seedream', mode: '生图', desc: '文生图 / 参考图生图，自动下载无水印原图并内联展示' },
      { id: 'doubao-video', name: '豆包 生视频 Seedance', mode: '生视频', desc: '文生视频 / 首帧图生视频，自动轮询 10 分钟、落盘 MP4 并内联播放' },
      { id: 'muse-image', name: 'Muse 生图（Muse2API）', mode: 'Muse 生图', desc: '通过 muse.ai 无头浏览器生成图片或参考图编辑，自动落盘到本地画廊' },
      { id: 'muse-video', name: 'Muse 生视频（Muse2API）', mode: 'Muse 视频', desc: '通过 muse.ai 生成 9:16 竖屏 / 16:9 横屏视频或首帧图生视频，自动落盘 MP4' },
      { id: 'muse-spark', name: 'Muse Spark（对话）', mode: 'Muse 对话', desc: '连接 muse.ai 原生文本对话与推理通道' },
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

    const CARD_CSS = `
.dsm-doubao-signin-card{
  --dsm-doubao-signin-surface:var(--dsw-alias-bg-layer-1,#17181b);
  display:flex;flex-direction:column;gap:14px;margin:0;padding:12px 0 6px;
  color:var(--dsw-alias-label-primary,#e6e6e6);
  font-size:13px;line-height:1.5;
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
  border:1px solid var(--dsw-alias-border-l2,#3a3d45);border-radius:12px;overflow:hidden;
  background:var(--dsw-alias-bg-layer-2,#232529);
}
.dsm-doubao-signin-table-row{
  display:grid;grid-template-columns:minmax(0,1fr) 54px 62px 66px;align-items:center;gap:10px;
  padding:9px 14px;margin:0;border-top:1px solid var(--dsw-alias-border-l1,rgba(127,127,127,.24));font-size:12px;
}
.dsm-doubao-signin-table-row:first-child{
  border-top:0;background:rgba(127,127,127,.07);font-weight:600;color:var(--dsw-alias-label-secondary,#c6c9d0);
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

    const COPY = {
      zh: {
        'nav.panel': '豆包',
        'card.title': '豆包 Doubao',
        'card.desc': '15 模型反代（图文/视频/文件）· 本机 OpenAI/Anthropic 网关 · 默认无痕零记录。',
        'badge.ephemeral.on': '无痕模式：开',
        'badge.ephemeral.off': '真会话模式',
        'badge.gateway.on': '网关已监听',
        'badge.gateway.off': '网关未开',
        'badge.circuit.open': '风控冷却中',
        'action.resetCircuit': '解除风控冷却',
        'action.resetting': '解除中…',
        'action.verify': '打开验证页过滑块',
        'action.verifying': '验证窗口已打开…',
        'action.verifyOk': '验证通过',
        'action.refreshModels': '刷新线上模型',
        'circuit.banner': '当前处于风控熔断冷却中（为防继续被拦截，插件暂停自动发请求）。若你已完成扫码或在网页端过完滑块验证，点右侧按钮即可立即恢复。',
        'circuit.cleared': '已解除风控冷却，可立即发送测试对话。',
        'tab.overview': '额度',
        'tab.localGateway': '反代网关',
        'tab.studio': '创作',
        'tab.localGateway': '网关',
        'tab.gateway': '登录',
        'tab.models': '签到',
        'tab.muse': 'Muse 引擎',
        'tab.catalog': '模型',
        'tab.tasks': '任务',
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
        'group.credits': '账号额度',
        'group.studio': '今日创作统计与近期画廊',
        'group.creativeModels': '生图 / 生视频与 Muse 直达模型（5 个）',
        'group.museLogin': 'Muse 账号登录与 Cookie 导入（免装扩展）',
        'group.musePool': 'Muse 多账号池与 48h 续签保活',
        'group.museUsage': '如何反代生成 Muse 视频与图片',
        'group.login': '浏览器扫码登录（可脱离桌面端）',
        'group.checkin': '每日签到（可直接在插件内完成）',
        'group.catalog': '模型清单（15 个全部可见）',
        'group.gateway': '本机反代网关（给外部软件用）',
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
        'hint.saveUnsaved': '有未保存的更改',
        'hint.credits': '每 30 秒自动刷新；读取失败会明确提示，不会静默显示 0。',
        'hint.login': '扫码后 Cookie 与网页指纹保存在本机 ~/.dsh/doubao-signin/，可脱离豆包桌面客户端直接生图/对话/生视频。',
        'hint.checkin': '优先使用隐身无头浏览器（零 JS 注入 + 对齐 Chromium Client Hints + 官方 bdms.js 真签名）免豆包桌面客户端直接签到；若本机装有桌面端也保留 CDP 兜底，并带每日防猛点保护。',
        'hint.gateway': '支持 Cursor、Cherry Studio、Cline、Roo Code、Claude Code 等外部软件接入（含 /v1/chat/completions、/v1/messages、/v1/images/generations 与 /v1/videos，无需装豆包桌面端）。',
        'gw.openai': 'OpenAI 兼容地址（Base URL）',
        'gw.anthropic': 'Anthropic 兼容地址（ANTHROPIC_BASE_URL）',
        'gw.mcp': 'HTTP MCP 地址（Claude Code / Cursor）',
        'gw.dashboard': '独立 Web 控制台（免 DSH 扫码/签到/生图）',
        'gw.stdioMcp': '标准 stdio MCP 启动命令（Claude Code / Cursor）',
        'gw.comfyui': 'ComfyUI 零依赖节点安装命令',
        'gw.cli': '不依赖 DSH 独立启动命令',
        'gw.keyTip': 'API Key：默认回环免密（随便填即可）；支持 doubao-image / doubao-video / muse-image / muse-video / muse-spark 及 15 个豆包对话模型。',
        'tasks.milestones': '累计额度里程碑',
        'studio.empty': '暂无持久化创作记录；在聊天或网关生成图片/视频后会自动落盘并显示在这里。',
        'studio.refresh': '刷新画廊',
        'studio.resume': '续查进度',
        'studio.cancel': '取消任务',
        'field.allowSpend': '允许消耗积分生图（关闭后仅预检）',
        'field.allowSpend.desc': '关闭后所有生图请求都会被拦截，仅允许 dryRun 预检。',
        'field.allowVideoSpend': '允许消耗积分生视频',
        'field.allowVideoSpend.desc': '视频耗时与额度占用较高，不需要时可单独锁定关闭。',
        'field.notifyDesktop': '长耗时生图/生视频完结桌面提醒',
        'field.notifyDesktop.desc': '视频渲染完成或失败时发送本机系统通知，不用死盯窗口。',
        'field.minCredits': '余额保护底线（积分 ≤ 此值自动停用创作）',
        'field.fallbackBaseUrl': '备用生图网关地址（如 Magpie http://127.0.0.1:3425/v1）',
        'field.fallbackModel': '备用生图模型名（如 workbuddy-ai/hy-image-3.5）',
        'catalog.desc': '选择器顶部提供「豆包 生图 Seedream」（doubao-image）与「豆包 生视频 Seedance」（doubao-video）直达模型，配合下方 15 个云端模型与 doubao_image / doubao_video 工具使用；无需安装或启动豆包桌面端（:local 本地操控已默认关闭）。',
        'catalog.col.name': '模型名称 / ID',
        'catalog.col.mode': '类型',
        'catalog.col.ctx': '上下文',
        'catalog.col.levels': '思考档',
        'catalog.mode.chat': '对话',
        'catalog.mode.work': '工作',
        'catalog.count': '个可用模型',
        'field.ephemeral': '无痕对话（不在豆包账号留记录）',
        'field.ephemeral.desc': '默认开启：减少测试对话在账号历史里留痕，并拦截标题请求。',
        'field.directFirst': '健康账号优先直连',
        'field.directFirst.desc': '直连遇限流或风控时（若装有桌面版）自动回退客户端页面通道。',
        'field.relaunchClient': '允许自动带端口重启豆包客户端',
        'field.relaunchClient.desc': '仅在桌面版启用调试兜底或执行桌面签到且端口未开时触发。',
        'field.gatewayEnabled': '随 DSH 启动本机反代网关',
        'field.gatewayEnabled.desc': '本机监听 127.0.0.1（OpenAI /v1 与 Anthropic /v1/messages），独立启动可运行 npm run gateway。',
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
        'card.desc': '15-model proxy (text/image/video/file) · local OpenAI/Anthropic gateway · ephemeral by default.',
        'badge.ephemeral.on': 'Ephemeral: On',
        'badge.ephemeral.off': 'Stateful mode',
        'badge.gateway.on': 'Gateway live',
        'badge.gateway.off': 'Gateway off',
        'badge.circuit.open': 'Risk cooldown',
        'action.resetCircuit': 'Clear cooldown',
        'action.resetting': 'Clearing…',
        'action.verify': 'Open verify page',
        'action.verifying': 'Verify window open…',
        'action.verifyOk': 'Verified',
        'action.refreshModels': 'Sync live catalog',
        'circuit.banner': 'Risk-control cooldown is active to prevent repeated challenges. After completing QR login or web slider verification, click to resume immediately.',
        'circuit.cleared': 'Cooldown cleared — you can retry immediately.',
        'tab.overview': 'Credits',
        'tab.localGateway': 'Gateway',
        'tab.studio': 'Studio',
        'tab.gateway': 'Sign in',
        'tab.models': 'Check-in',
        'tab.muse': 'Muse',
        'tab.catalog': 'Models',
        'tab.tasks': 'Tasks',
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
        'group.credits': 'Credit breakdown',
        'group.studio': 'Today’s Media Usage & Gallery',
        'group.creativeModels': 'Creative & Muse Models (5)',
        'group.museLogin': 'Muse Browser Sign-in & Cookie Import',
        'group.musePool': 'Muse Account Pool & 48h Keepalive',
        'group.museUsage': 'How to Generate Muse Images & Videos',
        'group.login': 'Browser QR Sign-in (Client-optional)',
        'group.checkin': 'Daily Check-in (Plugin HTTP)',
        'group.catalog': 'Model Catalog (all 15 visible)',
        'group.gateway': 'Local Reverse-Proxy Gateway',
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
        'hint.saveUnsaved': 'Unsaved changes',
        'hint.credits': 'Auto-refreshes every 30s. Failed reads show unavailable instead of 0.',
        'hint.login': 'QR credentials & web fingerprint persist in ~/.dsh/doubao-signin/, so chat/gateway/media work even without the desktop app.',
        'hint.checkin': 'Uses stealth headless browser (zero JS hooks + matched Chromium Client Hints + official bdms.js signature) for desktop-free check-in, with desktop CDP fallback and daily anti-spam throttling.',
        'hint.gateway': 'Connect ComfyUI, Cherry Studio, Cursor, Cline, or Claude Code (/v1/chat/completions, /v1/messages, /v1/images/generations, /v1/videos, /ui) without the Doubao desktop app.',
        'gw.openai': 'OpenAI Base URL',
        'gw.anthropic': 'Anthropic Base URL (ANTHROPIC_BASE_URL)',
        'gw.mcp': 'HTTP MCP Endpoint (Claude Code / Cursor)',
        'gw.dashboard': 'Standalone Web Dashboard (QR Login / Check-in / Playground)',
        'gw.stdioMcp': 'Standard stdio MCP Command (Claude Code / Cursor)',
        'gw.comfyui': 'ComfyUI Zero-Dep Nodes Installer',
        'gw.cli': 'Standalone CLI command',
        'gw.keyTip': 'API Key: any placeholder on localhost; supports doubao-image, doubao-video, muse-image, muse-video, muse-spark, and 15 Doubao models.',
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
        'field.fallbackBaseUrl': 'Fallback Image Base URL (e.g. Magpie http://127.0.0.1:3425/v1)',
        'field.fallbackModel': 'Fallback Image Model (e.g. workbuddy-ai/hy-image-3.5)',
        'catalog.desc': 'Selector includes dedicated "Doubao Image Seedream" (doubao-image) & "Doubao Video Seedance" (doubao-video) entries plus 15 cloud models and doubao_image / doubao_video tools without launching the desktop app (:local disabled by default).',
        'catalog.col.name': 'Model / ID',
        'catalog.col.mode': 'Type',
        'catalog.col.ctx': 'Context',
        'catalog.col.levels': 'Effort',
        'catalog.mode.chat': 'Chat',
        'catalog.mode.work': 'Work',
        'catalog.count': 'models',
        'field.ephemeral': 'Ephemeral chat (zero Doubao history)',
        'field.ephemeral.desc': 'Avoids leaving test conversations in Doubao history and handles titles locally.',
        'field.directFirst': 'Prefer direct HTTP when healthy',
        'field.directFirst.desc': 'Falls back to desktop CDP page relay when installed and challenged.',
        'field.relaunchClient': 'Allow restarting Doubao with debug port',
        'field.relaunchClient.desc': 'Needed only when desktop CDP relay or check-in runs while port 9222 is closed.',
        'field.gatewayEnabled': 'Start local OpenAI/Anthropic gateway with DSH',
        'field.gatewayEnabled.desc': 'Listens on 127.0.0.1 (/v1/chat/completions & /v1/messages); standalone: npm run gateway.',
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

    function Doubaocard(props) {
      const { t, settingsScope } = props
      const snapshot = typeof settingsScope?.getSnapshot === 'function' ? settingsScope.getSnapshot() : undefined
      const config = snapshot?.value ?? {}
      const [draft, setDraft] = react.useState(null)
      const [savedAt, setSavedAt] = react.useState(0)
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
      const verifyPollTimer = react.useRef(null)
      const musePollTimer = react.useRef(null)
      const [tab, setTab] = react.useState('credits')
      const [tasks, setTasks] = react.useState(null)
      const [tasksLoading, setTasksLoading] = react.useState(false)
      const tasksLoadingRef = react.useRef(false)
      const [taskBusy, setTaskBusy] = react.useState('')
      const [taskAction, setTaskAction] = react.useState(null)
      const [selectedFields, setSelectedFields] = react.useState(['office'])
      const [login, setLogin] = react.useState({ phase: 'idle' })
      const [verify, setVerify] = react.useState({ phase: 'idle' })
      const [museStatus, setMuseStatus] = react.useState({ accounts: [], usableCount: 0 })
      const [museLoading, setMuseLoading] = react.useState(false)
      const [museLabel, setMuseLabel] = react.useState('')
      const [museCookieText, setMuseCookieText] = react.useState('')
      const [museNotice, setMuseNotice] = react.useState('')
      const [museImporting, setMuseImporting] = react.useState(false)
      const [museLoginState, setMuseLoginState] = react.useState({ phase: 'idle' })
      const [checkinResult, setCheckinResult] = react.useState(null)
      const [copiedKey, setCopiedKey] = react.useState('')
      const [resettingCircuit, setResettingCircuit] = react.useState(false)
      const [circuitNotice, setCircuitNotice] = react.useState('')
      const [mediaJobs, setMediaJobs] = react.useState([])
      const [mediaDaily, setMediaDaily] = react.useState(null)
      const [loadingJobs, setLoadingJobs] = react.useState(false)
      const [liveModels, setLiveModels] = react.useState(null)
      const [loadingModels, setLoadingModels] = react.useState(false)

      const value = draft ?? config
      const dirty = draft !== null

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

      const refreshTasks = react.useCallback(async () => {
        if (tasksLoadingRef.current === true) return
        tasksLoadingRef.current = true
        setTasksLoading(true)
        try {
          const response = await fetch(TASKS_PATH, {
            method: 'GET',
            credentials: 'same-origin',
            headers: { accept: 'application/json' },
            signal: AbortSignal.timeout(15_000),
          })
          const data = await response.json().catch(() => null)
          if (quotaMounted.current) {
            setTasks(data || { ok: false, tasks: [], message: `任务面板响应异常（HTTP ${response.status}）` })
          }
        } catch {
          if (quotaMounted.current) setTasks({ ok: false, tasks: [], message: '任务面板读取失败' })
        } finally {
          tasksLoadingRef.current = false
          if (quotaMounted.current) setTasksLoading(false)
        }
      }, [])

      const runTaskClaim = react.useCallback(async task => {
        const code = typeof task === 'string' ? task : String(task?.code ?? '')
        const taskId = typeof task === 'object' ? String(task?.taskId ?? '') : ''
        if (!code || taskBusy) return
        if (code === 'select_work_fields' && selectedFields.length === 0) {
          setTaskAction({ ok: false, message: '请先至少勾选一个工作领域。' })
          return
        }
        setTaskBusy(code)
        try {
          const body = code === 'select_work_fields'
            ? { action: 'claim', taskCode: code, taskId, fields: selectedFields }
            : (code === 'daily_signin'
                ? { action: 'checkin', taskCode: code, taskId }
                : { action: 'claim', taskCode: code, taskId })
          const response = await fetch(TASK_CLAIM_PATH, {
            method: 'POST',
            credentials: 'same-origin',
            headers: { 'content-type': 'application/json', accept: 'application/json' },
            body: JSON.stringify(body),
            signal: AbortSignal.timeout(40_000),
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
          quotaRequest.current?.abort()
          quotaRequest.current = null
        }
      }, [refreshStatus, refreshPluginStatus, refreshMediaJobs, refreshCatalogModels, savedAt])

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

      const pollLogin = async () => {
        if (!quotaMounted.current) return
        try {
          const response = await fetch(LOGIN_POLL_PATH, {
            credentials: 'same-origin',
            headers: { accept: 'application/json' },
          })
          const data = await response.json()
          const phase = data?.phase ?? 'waiting'
          if (!quotaMounted.current) return
          setLogin({ phase, message: data?.message ?? '' })
          if (phase === 'waiting' || phase === 'starting') {
            loginPollTimer.current = setTimeout(() => { void pollLogin() }, LOGIN_POLL_INTERVAL_MS)
          } else if (phase === 'success') {
            setCircuitNotice('')
            void refreshStatus(true)
            void refreshPluginStatus()
          }
        } catch (error) {
          if (quotaMounted.current) setLogin({ phase: 'error', message: String(error?.message ?? error) })
        }
      }

      const startLogin = async () => {
        if (loginPollTimer.current !== null) clearTimeout(loginPollTimer.current)
        setLogin({ phase: 'starting', message: t('action.starting') })
        try {
          const response = await fetch(LOGIN_START_PATH, {
            method: 'POST',
            credentials: 'same-origin',
            headers: { accept: 'application/json' },
          })
          const data = await response.json()
          setLogin({ phase: data?.phase ?? 'waiting', message: data?.message ?? '' })
          void pollLogin()
        } catch (error) {
          setLogin({ phase: 'error', message: String(error?.message ?? error) })
        }
      }

      const cancelLogin = async () => {
        if (loginPollTimer.current !== null) {
          clearTimeout(loginPollTimer.current)
          loginPollTimer.current = null
        }
        setLogin({ phase: 'idle' })
        try {
          await fetch(LOGIN_CANCEL_PATH, {
            method: 'POST',
            credentials: 'same-origin',
            headers: { accept: 'application/json' },
          })
        } catch { /* 取消失败不影响后续 */ }
      }

      const pollVerify = async () => {
        if (!quotaMounted.current) return
        try {
          const response = await fetch(VERIFY_POLL_PATH, {
            credentials: 'same-origin',
            headers: { accept: 'application/json' },
          })
          const data = await response.json()
          const phase = data?.phase ?? 'waiting'
          if (!quotaMounted.current) return
          setVerify({ phase, message: data?.message ?? '' })
          if (phase === 'waiting' || phase === 'starting') {
            verifyPollTimer.current = setTimeout(() => { void pollVerify() }, LOGIN_POLL_INTERVAL_MS)
          } else if (phase === 'success') {
            setCircuitNotice(data?.message || t('circuit.cleared'))
            void refreshStatus(true)
            void refreshPluginStatus()
            void refreshCatalogModels(false)
          }
        } catch (error) {
          if (quotaMounted.current) setVerify({ phase: 'error', message: String(error?.message ?? error) })
        }
      }

      const startVerify = async () => {
        if (verifyPollTimer.current !== null) clearTimeout(verifyPollTimer.current)
        setVerify({ phase: 'starting', message: t('action.starting') })
        try {
          const response = await fetch(VERIFY_START_PATH, {
            method: 'POST',
            credentials: 'same-origin',
            headers: { accept: 'application/json' },
          })
          const data = await response.json()
          setVerify({ phase: data?.phase ?? 'waiting', message: data?.message ?? '' })
          void pollVerify()
        } catch (error) {
          setVerify({ phase: 'error', message: String(error?.message ?? error) })
        }
      }

      const cancelVerify = async () => {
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
            setPluginStatus(cur => ({ ...(cur ?? {}), circuitOpen: false, circuitRemainingSec: 0 }))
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
            })
            if (data.loginState?.phase && data.loginState.phase !== 'idle') {
              setMuseLoginState(data.loginState)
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
          if (Array.isArray(data?.accounts)) {
            setMuseStatus({
              accounts: data.accounts,
              usableCount: data.accounts.filter(a => a.enabled && a.essentialOk).length,
            })
          } else {
            void refreshMuseStatus()
          }
          if (action === 'keepalive' || action === 'keepaliveAll') {
            setMuseNotice(data?.ok === false ? `续签提示: ${data.error || '失败'}` : 'Muse 会话续签与 VM 保活完成')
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

      const save = () => {
        if (draft === null || typeof settingsScope?.set !== 'function') return
        for (const key of [
          'ephemeral', 'directFirst', 'allowBridgeFallback', 'relaunchClient',
          'autoCheckin', 'includeWorkModels', 'openaiGatewayEnabled', 'openaiGatewayPort',
          'allowSpend', 'allowVideoSpend', 'notifyDesktop', 'minCreditsToKeep',
          'fallbackImageBaseUrl', 'fallbackImageModel',
        ]) {
          if (draft[key] !== undefined && draft[key] !== config[key]) {
            try {
              settingsScope.set(key, draft[key])
            } catch (error) {
              console.error('[dsh-doubao-signin] failed to save', key, error)
            }
          }
        }
        setDraft(null)
        setSavedAt(Date.now())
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
      const circuitRemainSec = Number(pluginStatus?.circuitRemainingSec ?? 0)
      const openAiUrl = `http://127.0.0.1:${gwPort}/v1`
      const anthropicUrl = `http://127.0.0.1:${gwPort}`
      const mcpUrl = `http://127.0.0.1:${gwPort}/mcp`

      const circuitAlertBox = keyPrefix => (!circuitOpen && !circuitNotice) ? null : h('div', {
        key: `${keyPrefix}-circuit`,
        className: 'dsm-doubao-signin-box',
      },
        circuitOpen
          ? h('div', { className: 'dsm-doubao-signin-bar' },
              h('span', { className: 'dsm-doubao-signin-badge dsm-doubao-signin-badge-warn' },
                `${t('badge.circuit.open')}${circuitRemainSec > 0 ? ` (${circuitRemainSec}s)` : ''}`),
              h('div', { className: 'dsm-doubao-signin-bar-actions' },
                button(`${keyPrefix}-open-verify`, (verify?.phase === 'starting' || verify?.phase === 'waiting') ? t('action.verifying') : t('action.verify'), startVerify, 'outline', verify?.phase === 'starting' || verify?.phase === 'waiting'),
                button(`${keyPrefix}-reset-circuit`, resettingCircuit ? t('action.resetting') : t('action.resetCircuit'), resetCircuitAction, 'primary', resettingCircuit)))
          : null,
        circuitOpen ? h('p', { className: 'dsm-doubao-signin-hint' }, t('circuit.banner')) : null,
        circuitNotice ? h('p', { className: 'dsm-doubao-signin-note' }, circuitNotice) : null)

      const header = h('header', { key: 'head', className: 'dsm-doubao-signin-head' },
        h('div', { className: 'dsm-doubao-signin-head-copy' },
          h('h3', { className: 'dsm-doubao-signin-title' }, t('card.title')),
          h('p', { className: 'dsm-doubao-signin-desc' }, t('card.desc'))),
        h('div', { className: 'dsm-doubao-signin-badges' },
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
            h('div', { className: 'dsm-doubao-signin-bar-actions' },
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
            copyRow('stdio-mcp', t('gw.stdioMcp'), 'npm run mcp'),
            copyRow('comfyui', t('gw.comfyui'), 'npm run install:comfyui'),
            copyRow('cli', t('gw.cli'), 'npm run gateway')),
          h('p', { key: 'gw-key', className: 'dsm-doubao-signin-hint' }, t('gw.keyTip')),
        ],
        h('span', {
          className: `dsm-doubao-signin-badge${gwListening ? ' dsm-doubao-signin-badge-ok' : ' dsm-doubao-signin-badge-mute'}`,
        }, gwListening ? `${t('badge.gateway.on')} :${gwPort}` : t('badge.gateway.off')),
      ))
      if (settingsScope !== undefined) {
        gatewayPanel.push(group('g-settings', t('group.settings'), [
          h('div', { key: 'switches', className: 'dsm-doubao-signin-switchlist' },
            switchRow('sw-gw', t('field.gatewayEnabled'), t('field.gatewayEnabled.desc'), value.openaiGatewayEnabled === true, v => setField('openaiGatewayEnabled', v)),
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
                  onChange: e => setField('openaiGatewayPort', Number(e.target.value)),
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
                })))),
        ]))
      }

      const loginPanel = []
      const loginCircuit = circuitAlertBox('login')
      if (loginCircuit) loginPanel.push(loginCircuit)
      loginPanel.push(group('g-login', t('group.login'), h('div', { key: 'login-box', className: 'dsm-doubao-signin-box' }, ...(() => {
        const items = []
        const phase = login?.phase ?? 'idle'
        const vPhase = verify?.phase ?? 'idle'
        const verifyBtn = button(
          'verify-start',
          (vPhase === 'starting' || vPhase === 'waiting') ? t('action.verifying') : t('action.verify'),
          startVerify,
          'outline',
          vPhase === 'starting' || vPhase === 'waiting',
        )
        if (phase === 'idle') {
          items.push(h('p', { key: 'login-idle', className: 'dsm-doubao-signin-hint' }, t('signedOut')))
          items.push(h('div', { key: 'login-bar', className: 'dsm-doubao-signin-bar' },
            button('login-start', t('action.login'), startLogin, 'primary'),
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
        } else {
          items.push(h('p', { key: 'login-err', className: 'dsm-doubao-signin-error' }, login?.message ?? t('unavailable')))
          items.push(h('div', { key: 'login-bar', className: 'dsm-doubao-signin-bar' },
            button('login-retry', t('action.login'), startLogin, 'primary'),
            verifyBtn))
        }
        if (vPhase === 'starting' || vPhase === 'waiting') {
          items.push(h('div', { key: 'verify-wait', className: 'dsm-doubao-signin-bar' },
            h('span', { className: 'dsm-doubao-signin-badge dsm-doubao-signin-badge-warn' }, t('action.verifying')),
            h('div', { className: 'dsm-doubao-signin-bar-actions' },
              button('verify-cancel', t('action.cancel'), cancelVerify, 'outline'))))
          items.push(h('p', { key: 'verify-msg', className: 'dsm-doubao-signin-hint' }, verify?.message ?? ''))
        } else if (vPhase === 'success') {
          items.push(h('p', { key: 'verify-ok', className: 'dsm-doubao-signin-hint' }, `${t('action.verifyOk')}：${verify?.message ?? ''}`))
        } else if (vPhase === 'error') {
          items.push(h('p', { key: 'verify-err', className: 'dsm-doubao-signin-error' }, verify?.message ?? ''))
        }
        items.push(h('p', { key: 'login-hint', className: 'dsm-doubao-signin-hint' }, t('hint.login')))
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
          button('checkin-status', checkingStatus ? t('action.checking') : t('action.checkinStatus'), checkTodayStatus, 'outline', checkingIn || checkingStatus),
          button('checkin-run', checkingIn ? t('action.checking') : t('action.checkin'), runCheckinAction, 'primary', checkingIn || checkingStatus),
          button('checkin-reset-risk', t('action.resetCheckinRisk'), resetCheckinRiskAction, 'outline', checkingIn || checkingStatus)))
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
              button('open-gallery', '打开全屏创作画廊 →', () => openGalleryPanel(), 'primary'),
              button('studio-refresh', loadingJobs ? t('action.checking') : t('studio.refresh'), refreshMediaJobs, 'outline', loadingJobs))))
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
      const musePhase = museLoginState?.phase ?? 'idle'
      const museBusy = musePhase === 'starting' || musePhase === 'waiting'
      const musePanel = []
      musePanel.push(group('g-muse-login', t('group.museLogin'), h('div', { key: 'muse-login-box', className: 'dsm-doubao-signin-box' }, ...(() => {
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
                  button(`muse-ka-${acc.id}`, '续签保活', () => runMuseAccountAction('keepalive', acc.id), 'outline', museLoading),
                  button(`muse-tog-${acc.id}`, acc.enabled ? '停用' : '启用', () => runMuseAccountAction('toggle', acc.id, { enabled: !acc.enabled }), 'outline', museLoading),
                  button(`muse-del-${acc.id}`, '删除', () => runMuseAccountAction('delete', acc.id), 'outline', museLoading))),
              acc.note ? h('p', { className: 'dsm-doubao-signin-hint' }, acc.note) : null))
          }
        }
        return h('div', { key: 'muse-pool-box', className: 'dsm-doubao-signin-box' }, ...rows.filter(Boolean))
      })()))

      musePanel.push(group('g-muse-usage', t('group.museUsage'), h('div', { key: 'muse-usage-box', className: 'dsm-doubao-signin-box' },
        copyRow('muse-img-model', '1. 生图模型名（DSH 选择器 / 工具 doubao_image / 网关 /v1/images/generations）', 'muse-image'),
        copyRow('muse-vid-model', '2. 生视频模型名（DSH 选择器 / 工具 doubao_video / 网关 /v1/videos）', 'muse-video'),
        copyRow('muse-chat-model', '3. 文本对话模型名（DSH 选择器 / /v1/chat/completions）', 'muse-spark'),
        h('p', { key: 'muse-usage-hint', className: 'dsm-doubao-signin-hint' },
          '生成的 Muse 图片与 MP4 视频会自动落盘到 ~/.dsh/doubao-signin/media，可在「创作」画廊查看并通过本地网关 GET /v1/media/<文件名> 访问。'))))

      const modelPanel = []
      modelPanel.push(group(
        'g-creative',
        t('group.creativeModels'),
        h('div', { key: 'creative-table', className: 'dsm-doubao-signin-table' },
          ...CREATIVE_CATALOG.map(m => h('div', { key: 'crow-' + m.id, className: 'dsm-doubao-signin-table-row' },
            h('span', { className: 'dsm-doubao-signin-table-name', title: m.desc },
              m.name, h('span', { className: 'dsm-doubao-signin-table-name-id' }, m.id)),
            h('span', { className: 'dsm-doubao-signin-table-meta' }, m.mode),
            h('span', { className: 'dsm-doubao-signin-table-meta' }, '直达'),
            h('span', { className: 'dsm-doubao-signin-table-meta' }, '自动')))),
        h('span', { className: 'dsm-doubao-signin-badge dsm-doubao-signin-badge-ok' }, `${CREATIVE_CATALOG.length} 个创作模型`),
      ))
      const displayCatalog = Array.isArray(liveModels) && liveModels.length ? liveModels : MODEL_CATALOG
      modelPanel.push(group(
        'g-catalog',
        t('group.catalog'),
        (() => {
          const items = []
          items.push(h('p', { key: 'catalog-desc', className: 'dsm-doubao-signin-hint' }, t('catalog.desc')))
          items.push(h('div', { key: 'catalog-table', className: 'dsm-doubao-signin-table' },
            h('div', { key: 'th', className: 'dsm-doubao-signin-table-row' },
              h('span', { key: 'n', className: 'dsm-doubao-signin-table-name' }, t('catalog.col.name')),
              h('span', { key: 'm', className: 'dsm-doubao-signin-table-meta' }, t('catalog.col.mode')),
              h('span', { key: 'c', className: 'dsm-doubao-signin-table-meta' }, t('catalog.col.ctx')),
              h('span', { key: 'l', className: 'dsm-doubao-signin-table-meta' }, t('catalog.col.levels'))),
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
                h('span', { key: 'l', className: 'dsm-doubao-signin-table-meta' }, m.levels))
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
        group('g-tasks', t('tab.tasks'), (() => {
          const items = []
          items.push(h('p', { key: 'tasks-desc', className: 'dsm-doubao-signin-hint' }, t('tasks.desc')))
          items.push(h('div', { key: 'tasks-bar', className: 'dsm-doubao-signin-bar' },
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
            // 工作领域勾选（仅在有该任务且未完成时显示）
            if (fieldOptions.length && !fieldTaskDone) {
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
                const isDailyClaimable = task.code === 'daily_signin' && !isDone && (task.status === 1 || task.status === 2)
                const effectiveStatus = isDailyClaimable ? 2 : task.status
                const label = t('tasks.status.' + taskStatusLabel(effectiveStatus, task.checked))
                const canAct = !isDone && (isDailyClaimable || task.status === 2 || task.code === 'select_work_fields')
                const btnLabel = taskBusy === task.code
                  ? t('action.checking')
                  : (task.code === 'select_work_fields'
                      ? t('tasks.selectFields')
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

      const tabs = [
        ['credits', t('tab.overview')],
        ['studio', t('tab.studio')],
        ['muse', t('tab.muse')],
        ['gateway', t('tab.localGateway')],
        ['login', t('tab.gateway')],
        ['checkin', t('tab.models')],
        ['tasks', t('tab.tasks')],
        ['catalog', t('tab.catalog')],
      ]
      const tabBar = h('div', { key: 'tabs', className: 'dsm-doubao-signin-panels', role: 'tablist' },
        ...tabs.map(([id, label]) => h('button', {
          key: `tab-${id}`,
          type: 'button',
          role: 'tab',
          'aria-selected': tab === id,
          className: `dsm-doubao-signin-panel-tab${tab === id ? ' dsm-doubao-signin-panel-tab-active' : ''}`,
          onClick: () => {
            setTab(id)
            if (id === 'studio') void refreshMediaJobs()
            else if (id === 'muse') void refreshMuseStatus()
            else if (id === 'tasks') void refreshTasks()
            else if (id === 'catalog') void refreshCatalogModels(false)
          },
        }, label)))

      const showSaveBar = settingsScope !== undefined && (tab === 'gateway' || dirty)
      const saveBar = !showSaveBar ? null : h('div', { key: 'savebar', className: 'dsm-doubao-signin-bar' },
        h('span', { className: 'dsm-doubao-signin-bar-status' }, dirty ? t('hint.saveUnsaved') : ''),
        h('div', { className: 'dsm-doubao-signin-bar-actions' },
          button('save', savedAt > 0 && !dirty ? t('action.saved') : t('action.save'), save, 'primary', !dirty)))

      return h('div', { className: 'dsm-doubao-signin-card' },
        header,
        tabBar,
        panel('credits', creditsPanel),
        panel('studio', studioPanel),
        panel('muse', musePanel),
        panel('gateway', gatewayPanel),
        panel('login', loginPanel),
        panel('checkin', checkinPanel),
        panel('tasks', tasksPanel),
        panel('catalog', modelPanel),
        saveBar)
    }

    function PluginIcon(props) {
      const size = typeof props?.size === 'number' ? props.size : 16
      return h('svg', {
        width: size, height: size, viewBox: '0 0 24 24', fill: 'none',
        style: { borderRadius: '4px', display: 'block', opacity: props?.active === false ? 0.75 : 1 },
      }, h('path', {
        d: 'M12 2.5c-2.2 3.4-5.3 5-9 5 1.9 4.6 4.6 8.1 9 14 4.4-5.9 7.1-9.4 9-14-3.7 0-6.8-1.6-9-5z',
        fill: 'currentColor', opacity: 0.9,
      }))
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

    const QUOTED_LOCAL_PATH_RE = /"((?:[A-Za-z]:[\\/]|\/)[^"\n]+?\.(?:mp4|mov|m4v|webm|mkv|mp3|wav|m4a|flac|ogg|opus|aac|png|jpe?g|webp|gif|avif|bmp))"/gi
    const BARE_LOCAL_PATH_RE = /((?:[A-Za-z]:\\|\/)[^\s()"'<>|]+?\.(?:mp4|mov|m4v|webm|mkv|mp3|wav|m4a|flac|ogg|opus|aac|png|jpe?g|webp|gif|avif|bmp))/gi

    function extractMediaPaths(text) {
      if (typeof text !== 'string' || !text) return []
      const seen = new Set()
      const out = []
      for (const re of [QUOTED_LOCAL_PATH_RE, BARE_LOCAL_PATH_RE]) {
        re.lastIndex = 0
        let m
        while ((m = re.exec(text)) !== null) {
          const p = m[1]
          if (p && !seen.has(p) && mediaKindOf(p)) {
            seen.add(p)
            out.push(p)
          }
        }
      }
      return out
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

    function MediaBody({ kind, path, url, title }) {
      const candidates = react.useMemo(() => mediaCandidates(path, url), [path, url])
      const [index, setIndex] = react.useState(0)
      const src = candidates[index]
      const label = title ?? (path ? mediaBaseName(path) : url ?? 'media')
      if (!src) {
        return h('a', { className: 'dsdb-media-link', href: candidates[0] ?? url ?? '#', title: path || url || '' }, path ? mediaBaseName(path) : (url ?? label))
      }
      const onError = () => setIndex(i => i + 1)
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
            nextItems.push({ callId: `msg:${match.event.data?.step ?? 0}:${nextItems.length}`, path: p, kind, tool: 'doubao-selector' })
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
      if (!items.length) return null
      return h('div', { className: 'dsdb-media-turn' },
        ...items.map(item => h('div', { key: item.callId, className: 'dsdb-media-row' },
          h('div', { className: 'dsdb-media-head' },
            h('span', { className: 'dsdb-media-title' }, item.kind === 'video' ? '豆包视频' : item.kind === 'audio' ? '豆包音频' : '豆包生图'),
            h('span', { className: 'dsdb-media-badge' }, mediaBaseName(item.path))),
          h(MediaBody, { kind: item.kind, path: item.path }),
          h('div', { className: 'dsdb-media-path', title: item.path }, item.path))))
    }

    let hostLayoutRef = null
    function openGalleryPanel() {
      try {
        if (typeof hostLayoutRef?.selectPanel === 'function') {
          hostLayoutRef.selectPanel(GALLERY_PANEL_ID)
          return true
        }
      } catch { /* ignore */ }
      return false
    }

    const GALLERY_STYLE_ID = 'dsh-doubao-gallery-styles'
    const STUDIO_GRAPH_KEY = 'dsh-doubao-studio:graph-v2'

    const PORT_COLORS = {
      prompt: '#fb923c',
      neg: '#f87171',
      image: '#60a5fa',
      recipe: '#facc15',
      media: '#f0abfc',
      model: '#a78bfa',
      compare: '#34d399',
      note: '#fbbf24',
      concat: '#38bdf8',
      enhance: '#c084fc',
      reroute: '#94a3b8',
    }

    const PORT_TYPE_COLORS = {
      STRING: PORT_COLORS.prompt,
      NEGATIVE: PORT_COLORS.neg,
      IMAGE: PORT_COLORS.image,
      MEDIA: PORT_COLORS.media,
      ANY: PORT_COLORS.reroute,
    }

    const NODE_DEFS = {
      prompt: {
        label: 'CLIP 文本编码 · Prompt',
        shortLabel: 'Prompt 文本',
        desc: '正向画面/运镜描述，可添加多个分别连入不同采样器或拼接节点',
        color: PORT_COLORS.prompt,
        defaultW: 296,
        defaultH: 256,
        slotStartY: 49,
        inputs: [],
        outputs: [{ id: 'text', label: 'STRING', type: 'STRING' }],
        defaultData: () => ({ text: '', stylePreset: '' }),
      },
      negative: {
        label: '负面约束 · Negative',
        shortLabel: 'Negative 负面',
        desc: '排除水印/畸变/崩坏词，可连到任意采样器 negative 端口',
        color: PORT_COLORS.neg,
        defaultW: 290,
        defaultH: 176,
        slotStartY: 49,
        inputs: [],
        outputs: [{ id: 'negative', label: 'NEGATIVE', type: 'NEGATIVE' }],
        defaultData: () => ({ text: '' }),
      },
      loadImage: {
        label: '参考图像 · LoadImage',
        shortLabel: 'LoadImage 参考图',
        desc: '上传/拖入本地图或从画廊喂入，可拖线同时接多个采样器或对比器',
        color: PORT_COLORS.image,
        defaultW: 288,
        defaultH: 244,
        slotStartY: 49,
        inputs: [],
        outputs: [{ id: 'image', label: 'IMAGE', type: 'IMAGE' }],
        defaultData: () => ({ src: '', name: '' }),
      },
      recipe: {
        label: '视觉配方 · StyleRecipe',
        shortLabel: 'StyleRecipe 配方',
        desc: '内置 ComfyUI 与影视摄影结构化配方卡片，输出 STRING',
        color: PORT_COLORS.recipe,
        defaultW: 292,
        defaultH: 224,
        slotStartY: 49,
        inputs: [],
        outputs: [{ id: 'text', label: 'STRING', type: 'STRING' }],
        defaultData: () => ({ recipeId: '', slots: {}, resolvedText: '' }),
      },
      textConcat: {
        label: '文本拼接 · StringJoin',
        shortLabel: '文本拼接 Join',
        desc: '将多路 Prompt/配方拼成一条完整描述后传给后续节点',
        color: PORT_COLORS.concat,
        defaultW: 268,
        defaultH: 162,
        slotStartY: 49,
        inputs: [
          { id: 'text_a', label: 'text_a', type: 'STRING', multi: true },
          { id: 'text_b', label: 'text_b', type: 'STRING', multi: true },
        ],
        outputs: [{ id: 'text', label: 'JOINED', type: 'STRING' }],
        defaultData: () => ({ delimiter: '，', extra: '' }),
      },
      promptEnhance: {
        label: '提示词润色 · PromptEnhance',
        shortLabel: 'AI 润色 Enhance',
        desc: '注入机位/光影参数并结构化润色上游 Prompt 后向下输出',
        color: PORT_COLORS.enhance,
        defaultW: 286,
        defaultH: 204,
        slotStartY: 49,
        inputs: [{ id: 'text', label: 'prompt', type: 'STRING', multi: true }],
        outputs: [{ id: 'text', label: 'ENHANCED', type: 'STRING' }],
        defaultData: () => ({ camera: '', lighting: '', enhancedText: '' }),
      },
      sampler: {
        label: '采样器 · Doubao / Muse',
        shortLabel: 'AI 采样器 Sampler',
        desc: '豆包 Seedream/Seedance 与 Muse 生图/生视频，支持多参考图与级联接力',
        color: PORT_COLORS.model,
        defaultW: 318,
        defaultH: 416,
        slotStartY: 49,
        inputs: [
          { id: 'prompt', label: 'prompt (可多连)', type: 'STRING', multi: true },
          { id: 'ref_images', label: 'ref_images (可多图)', type: 'IMAGE', multi: true },
          { id: 'negative', label: 'negative (可选)', type: 'NEGATIVE', multi: false },
          { id: 'style', label: 'style (可选)', type: 'STRING', multi: true },
        ],
        outputs: [{ id: 'media', label: 'MEDIA', type: 'MEDIA' }],
        defaultData: () => ({
          model: 'muse-image',
          aspectRatio: '16:9',
          count: 1,
          duration: 5,
          batchRuns: 1,
          inlinePrompt: '',
          status: 'idle',
          progress: 0,
          stage: '',
          error: '',
          lastJobId: '',
          lastResult: null,
        }),
      },
      preview: {
        label: '输出预览 · Save & Preview',
        shortLabel: 'Preview 输出预览',
        desc: '接收任意采样器输出，支持多分支预览及输出再次连往下游参考',
        color: PORT_COLORS.media,
        defaultW: 312,
        defaultH: 328,
        slotStartY: 49,
        inputs: [{ id: 'media', label: 'media', type: 'MEDIA', multi: false }],
        outputs: [{ id: 'image', label: 'IMAGE (接力)', type: 'IMAGE' }],
        defaultData: () => ({ fallbackEntry: null }),
      },
      compare: {
        label: 'A/B 对比 · ImageCompare',
        shortLabel: 'ImageCompare A/B',
        desc: 'rgthree 风格滑块对比，可接任意两张图像节点输出对比效果',
        color: PORT_COLORS.compare,
        defaultW: 308,
        defaultH: 274,
        slotStartY: 49,
        inputs: [
          { id: 'image_a', label: 'image_a', type: 'IMAGE', multi: false },
          { id: 'image_b', label: 'image_b', type: 'IMAGE', multi: false },
        ],
        outputs: [],
        defaultData: () => ({ manualA: null, manualB: null, split: 50 }),
      },
      reroute: {
        label: '转接点 · Reroute',
        shortLabel: 'Reroute 转接点',
        desc: 'ComfyUI 走线中继点，Alt+点击连线即可在连线中点插入',
        color: PORT_COLORS.reroute,
        defaultW: 136,
        defaultH: 52,
        slotStartY: 20,
        inputs: [{ id: 'in', label: 'in', type: 'ANY', multi: false }],
        outputs: [{ id: 'out', label: 'out', type: 'ANY' }],
        defaultData: () => ({}),
      },
      note: {
        label: '创作便签 · StickyNote',
        shortLabel: 'StickyNote 便签',
        desc: '记录分镜脚本、测试备忘与工作流说明',
        color: PORT_COLORS.note,
        defaultW: 276,
        defaultH: 184,
        slotStartY: 49,
        inputs: [],
        outputs: [],
        defaultData: () => ({ text: '' }),
      },
    }

    let _graphUidSeq = 1
    function genGraphId(prefix = 'n') {
      _graphUidSeq += 1
      return `${prefix}_${Date.now().toString(36)}_${_graphUidSeq}`
    }

    function cloneGraph(g) {
      return {
        nodes: (g?.nodes || []).map(n => ({ ...n, data: n.data ? { ...n.data } : {} })),
        edges: (g?.edges || []).map(e => ({ ...e })),
        groups: (g?.groups || []).map(gr => ({ ...gr })),
      }
    }

    function getSlotMeta(node, side, slotId) {
      const def = NODE_DEFS[node?.type]
      if (!def) return null
      const list = side === 'out' ? def.outputs : def.inputs
      const idx = list.findIndex(s => s.id === slotId)
      if (idx < 0) return null
      return { ...list[idx], rowIndex: idx, side }
    }

    function getPortPosition(node, side, slotId) {
      const def = NODE_DEFS[node?.type] || NODE_DEFS.prompt
      const meta = getSlotMeta(node, side, slotId)
      const row = meta?.rowIndex ?? 0
      const w = Number(node?.w) || def.defaultW
      const startY = def.slotStartY ?? 49
      return {
        x: side === 'out' ? node.x + w : node.x,
        y: node.y + startY + row * 22,
      }
    }

    function estimateNodeHeight(node) {
      const def = NODE_DEFS[node?.type] || NODE_DEFS.prompt
      if (node?.type === 'reroute') return def.defaultH
      const slotRows = Math.max(def.inputs.length, def.outputs.length)
      if (node?.collapsed) return 44 + slotRows * 22
      return def.defaultH
    }

    function isPortCompatible(outType, inType) {
      if (!outType || !inType) return false
      if (outType === 'ANY' || inType === 'ANY') return true
      if (outType === inType) return true
      if (inType === 'MEDIA' && (outType === 'IMAGE' || outType === 'VIDEO')) return true
      if (inType === 'IMAGE' && outType === 'MEDIA') return true
      if (inType === 'NEGATIVE' && outType === 'STRING') return true
      return false
    }

    function wouldCreateCycle(edges, sourceId, targetId) {
      if (!sourceId || !targetId) return true
      if (sourceId === targetId) return true
      const adj = new Map()
      for (const e of (edges || [])) {
        if (!adj.has(e.source)) adj.set(e.source, [])
        adj.get(e.source).push(e.target)
      }
      const stack = [targetId]
      const seen = new Set()
      while (stack.length) {
        const cur = stack.pop()
        if (cur === sourceId) return true
        if (seen.has(cur)) continue
        seen.add(cur)
        for (const nxt of (adj.get(cur) || [])) stack.push(nxt)
      }
      return false
    }

    function connectGraphEdge(graph, a, b) {
      let outEnd = a?.side === 'out' ? a : (b?.side === 'out' ? b : null)
      let inEnd = a?.side === 'in' ? a : (b?.side === 'in' ? b : null)
      if (!outEnd || !inEnd) return { ok: false, reason: '需要连接一个输出端口与一个输入端口' }
      const nodesById = new Map((graph.nodes || []).map(n => [n.id, n]))
      const srcNode = nodesById.get(outEnd.nodeId)
      const dstNode = nodesById.get(inEnd.nodeId)
      const srcMeta = getSlotMeta(srcNode, 'out', outEnd.slotId)
      const dstMeta = getSlotMeta(dstNode, 'in', inEnd.slotId)
      if (!srcNode || !dstNode || !srcMeta || !dstMeta) return { ok: false, reason: '端口不存在' }
      if (!isPortCompatible(srcMeta.type, dstMeta.type)) {
        return { ok: false, reason: `类型不兼容: ${srcMeta.type} 不能接到 ${dstMeta.type}` }
      }
      if (wouldCreateCycle(graph.edges, srcNode.id, dstNode.id)) {
        return { ok: false, reason: '不能形成循环回路连线' }
      }
      const dup = (graph.edges || []).some(e =>
        e.source === srcNode.id && e.sourceHandle === srcMeta.id
        && e.target === dstNode.id && e.targetHandle === dstMeta.id)
      if (dup) return { ok: false, reason: '该连线已存在' }
      const nextEdges = dstMeta.multi
        ? [...(graph.edges || [])]
        : (graph.edges || []).filter(e => !(e.target === dstNode.id && e.targetHandle === dstMeta.id))
      const edge = {
        id: genGraphId('e'),
        source: srcNode.id,
        sourceHandle: srcMeta.id,
        target: dstNode.id,
        targetHandle: dstMeta.id,
      }
      nextEdges.push(edge)
      return { ok: true, edge, graph: { ...graph, edges: nextEdges } }
    }

    function disconnectGraphEdge(graph, edgeId) {
      return { ...graph, edges: (graph.edges || []).filter(e => e.id !== edgeId) }
    }

    function splitEdgeWithReroute(graph, edgeId, wx, wy) {
      const edge = (graph.edges || []).find(e => e.id === edgeId)
      if (!edge) return graph
      const rr = {
        id: genGraphId('rr'),
        type: 'reroute',
        x: Math.round(wx - 68),
        y: Math.round(wy - 22),
        w: 136,
        title: '',
        collapsed: false,
        bypassed: false,
        locked: false,
        data: {},
      }
      const remaining = graph.edges.filter(e => e.id !== edgeId)
      remaining.push(
        { id: genGraphId('e'), source: edge.source, sourceHandle: edge.sourceHandle, target: rr.id, targetHandle: 'in' },
        { id: genGraphId('e'), source: rr.id, sourceHandle: 'out', target: edge.target, targetHandle: edge.targetHandle },
      )
      return { ...graph, nodes: [...graph.nodes, rr], edges: remaining }
    }

    function getEdgeVisualType(graph, edge) {
      const nodeMap = new Map((graph.nodes || []).map(n => [n.id, n]))
      let curEdge = edge
      const seen = new Set()
      while (curEdge && !seen.has(curEdge.id)) {
        seen.add(curEdge.id)
        const src = nodeMap.get(curEdge.source)
        const srcMeta = getSlotMeta(src, 'out', curEdge.sourceHandle)
        if (srcMeta && srcMeta.type !== 'ANY') return srcMeta.type
        if (src?.type === 'reroute') {
          curEdge = (graph.edges || []).find(e => e.target === src.id)
          continue
        }
        break
      }
      const dst = nodeMap.get(edge.target)
      return getSlotMeta(dst, 'in', edge.targetHandle)?.type || 'ANY'
    }

    function collectAncestorsSet(graph, targetIds) {
      const incoming = new Map()
      for (const e of (graph.edges || [])) {
        if (!incoming.has(e.target)) incoming.set(e.target, [])
        incoming.get(e.target).push(e.source)
      }
      const set = new Set()
      const stack = [...(Array.isArray(targetIds) ? targetIds : [targetIds])].filter(Boolean)
      while (stack.length) {
        const cur = stack.pop()
        if (set.has(cur)) continue
        set.add(cur)
        for (const p of (incoming.get(cur) || [])) stack.push(p)
      }
      return set
    }

    function getTopologicalOrder(graph, targetNodeIds = null) {
      const nodes = graph?.nodes || []
      const edges = graph?.edges || []
      const subset = targetNodeIds ? collectAncestorsSet(graph, targetNodeIds) : new Set(nodes.map(n => n.id))
      const inDeg = new Map()
      const adj = new Map()
      for (const id of subset) {
        inDeg.set(id, 0)
        adj.set(id, [])
      }
      for (const e of edges) {
        if (!subset.has(e.source) || !subset.has(e.target)) continue
        adj.get(e.source).push(e.target)
        inDeg.set(e.target, (inDeg.get(e.target) || 0) + 1)
      }
      const waves = []
      const order = []
      let curWave = [...inDeg.entries()].filter(([, d]) => d === 0).map(([id]) => id)
      const visited = new Set()
      while (curWave.length) {
        waves.push(curWave)
        const nextWave = []
        for (const id of curWave) {
          visited.add(id)
          order.push(id)
          for (const nxt of (adj.get(id) || [])) {
            const nd = (inDeg.get(nxt) || 0) - 1
            inDeg.set(nxt, nd)
            if (nd === 0 && !visited.has(nxt)) nextWave.push(nxt)
          }
        }
        curWave = nextWave
      }
      for (const id of subset) {
        if (!visited.has(id)) { order.push(id); waves.push([id]) }
      }
      return { order, waves, subset }
    }

    function resolveNodeTextOutput(node, graph, visited = new Set(), runtime = {}) {
      if (!node || visited.has(node.id)) return ''
      const nextVisited = new Set(visited)
      nextVisited.add(node.id)
      const nodeMap = new Map((graph.nodes || []).map(n => [n.id, n]))
      const incoming = (graph.edges || []).filter(e => e.target === node.id)

      if (node.bypassed || node.type === 'reroute') {
        return incoming
          .map(e => resolveNodeTextOutput(nodeMap.get(e.source), graph, nextVisited, runtime))
          .filter(Boolean)
          .join('，')
      }
      if (node.type === 'prompt') {
        const parts = [String(node.data?.text || '').trim(), String(node.data?.stylePreset || '').trim()].filter(Boolean)
        return parts.join('，')
      }
      if (node.type === 'negative') {
        return String(node.data?.text || '').trim()
      }
      if (node.type === 'recipe') {
        return String(node.data?.resolvedText || '').trim()
      }
      if (node.type === 'promptEnhance') {
        if (runtime[node.id]?.enhancedText) return String(runtime[node.id].enhancedText).trim()
        if (node.data?.enhancedText) return String(node.data.enhancedText).trim()
        return incoming
          .map(e => resolveNodeTextOutput(nodeMap.get(e.source), graph, nextVisited, runtime))
          .filter(Boolean)
          .join('，')
      }
      if (node.type === 'textConcat') {
        const delim = typeof node.data?.delimiter === 'string' ? node.data.delimiter : '，'
        const sorted = [...incoming].sort((a, b) => (a.targetHandle === 'text_a' ? -1 : 1) - (b.targetHandle === 'text_a' ? -1 : 1))
        const parts = sorted
          .map(e => resolveNodeTextOutput(nodeMap.get(e.source), graph, nextVisited, runtime))
          .filter(Boolean)
        if (node.data?.extra) parts.push(String(node.data.extra).trim())
        return parts.filter(Boolean).join(delim)
      }
      return ''
    }

    function resolveNodeMediaOutput(node, graph, visited = new Set(), runtime = {}) {
      if (!node || visited.has(node.id)) return null
      const nextVisited = new Set(visited)
      nextVisited.add(node.id)
      const nodeMap = new Map((graph.nodes || []).map(n => [n.id, n]))
      const incoming = (graph.edges || []).filter(e => e.target === node.id)

      if (node.bypassed || node.type === 'reroute') {
        for (const e of incoming) {
          const hit = resolveNodeMediaOutput(nodeMap.get(e.source), graph, nextVisited, runtime)
          if (hit) return hit
        }
        return null
      }
      if (node.type === 'loadImage') {
        const src = String(node.data?.src || '').trim()
        return src ? { kind: 'image', local_path: src.startsWith('data:') ? undefined : src, url: src.startsWith('data:') ? src : undefined, src, label: node.title || node.data?.name || 'LoadImage' } : null
      }
      if (node.type === 'sampler') {
        const res = runtime[node.id] || node.data?.lastResult
        if (!res) return null
        const src = res.local_path || res.localPath || res.url
        return src ? { ...res, src, label: node.title || res.model || 'Sampler' } : null
      }
      if (node.type === 'preview') {
        for (const e of incoming) {
          const hit = resolveNodeMediaOutput(nodeMap.get(e.source), graph, nextVisited, runtime)
          if (hit) return hit
        }
        const fb = node.data?.fallbackEntry
        if (fb) {
          const src = fb.local_path || fb.localPath || fb.url
          if (src) return { ...fb, src }
        }
        return null
      }
      return null
    }

    function resolveUpstreamInputs(nodeId, graph, runtime = {}) {
      const nodeMap = new Map((graph.nodes || []).map(n => [n.id, n]))
      const node = nodeMap.get(nodeId)
      if (!node) return { prompt: '', negPrompt: '', style: '', refImages: [], mediaEntry: null, imageA: null, imageB: null }
      const incoming = (graph.edges || []).filter(e => e.target === nodeId)

      const promptParts = []
      const styleParts = []
      const negParts = []
      const refEntries = []
      const seenRefs = new Set()

      for (const e of incoming) {
        const srcNode = nodeMap.get(e.source)
        if (!srcNode) continue
        if (e.targetHandle === 'prompt' || e.targetHandle === 'text' || e.targetHandle === 'text_a' || e.targetHandle === 'text_b') {
          const txt = resolveNodeTextOutput(srcNode, graph, new Set([nodeId]), runtime)
          if (txt) promptParts.push(txt)
        } else if (e.targetHandle === 'style') {
          const txt = resolveNodeTextOutput(srcNode, graph, new Set([nodeId]), runtime)
          if (txt) styleParts.push(txt)
        } else if (e.targetHandle === 'negative') {
          const txt = resolveNodeTextOutput(srcNode, graph, new Set([nodeId]), runtime)
          if (txt) negParts.push(txt)
        } else if (e.targetHandle === 'ref_images') {
          const med = resolveNodeMediaOutput(srcNode, graph, new Set([nodeId]), runtime)
          if (med?.src && !seenRefs.has(med.src)) {
            seenRefs.add(med.src)
            refEntries.push(med)
          }
        }
      }

      if (node.type === 'sampler' && node.data?.inlinePrompt) {
        const ip = String(node.data.inlinePrompt).trim()
        if (ip && !promptParts.includes(ip)) promptParts.push(ip)
      }

      let mediaEntry = null
      let imageA = null
      let imageB = null
      if (node.type === 'preview') {
        const e = incoming.find(x => x.targetHandle === 'media') || incoming[0]
        if (e) mediaEntry = resolveNodeMediaOutput(nodeMap.get(e.source), graph, new Set([nodeId]), runtime)
      }
      if (node.type === 'compare') {
        const ea = incoming.find(x => x.targetHandle === 'image_a')
        const eb = incoming.find(x => x.targetHandle === 'image_b')
        if (ea) imageA = resolveNodeMediaOutput(nodeMap.get(ea.source), graph, new Set([nodeId]), runtime)
        if (eb) imageB = resolveNodeMediaOutput(nodeMap.get(eb.source), graph, new Set([nodeId]), runtime)
      }

      return {
        prompt: promptParts.join('\n').trim(),
        style: styleParts.join('，').trim(),
        negPrompt: negParts.join('，').trim(),
        refImages: refEntries.map(r => r.src),
        refEntries,
        mediaEntry,
        imageA,
        imageB,
      }
    }

    function autoLayoutGraph(graph) {
      const { waves } = getTopologicalOrder(graph)
      const nodesById = new Map((graph.nodes || []).map(n => [n.id, n]))
      const placed = new Map()
      const COL_X_START = 36
      const COL_GAP = 56
      const ROW_GAP = 26

      let curX = COL_X_START
      for (const wave of waves) {
        let maxW = 280
        let curY = 58
        for (const id of wave) {
          const n = nodesById.get(id)
          if (!n) continue
          const def = NODE_DEFS[n.type] || NODE_DEFS.prompt
          const w = Number(n.w) || def.defaultW
          if (w > maxW) maxW = w
          placed.set(id, { ...n, x: curX, y: curY })
          curY += estimateNodeHeight(n) + ROW_GAP
        }
        curX += maxW + COL_GAP
      }
      const nextNodes = (graph.nodes || []).map(n => placed.get(n.id) || n)
      return { ...graph, nodes: nextNodes }
    }

    const STUDIO_LAYOUT_KEY = 'dsh-doubao-studio:layout-v3'
    const STUDIO_VIEW_KEY = 'dsh-doubao-studio:prefs-v2'
    const STUDIO_HISTORY_KEY = 'dsh-doubao-studio:prompt-history-v1'

    const STYLE_TAG_OPTIONS = [
      { value: '', label: '默认原味' },
      { value: '电影胶片质感，真实颗粒与胶片色调', label: '电影胶片' },
      { value: '日系剧场版二次元赛璐璐动画光影', label: '二次元赛璐璐' },
      { value: '商业棚拍高清写实摄影质感', label: '写实棚拍' },
      { value: '赛博朋克霓虹雨夜高反差光效', label: '赛博霓虹' },
      { value: '潮玩盲盒 3D 磨砂树脂 Octane 渲染', label: '3D盲盒' },
      { value: '东方水墨丹青意境留白国风', label: '水墨国风' },
    ]

    const NEGATIVE_PRESET_TAGS = ['文字水印', '畸变多指', '模糊噪点', '边框黑边', '过曝过暗']

    const STUDIO_RATIOS = [
      { id: '16:9', ratio: 16 / 9 },
      { id: '9:16', ratio: 9 / 16 },
      { id: '1:1', ratio: 1 },
      { id: '4:3', ratio: 4 / 3 },
      { id: '3:4', ratio: 3 / 4 },
    ]
    const NON_PROMPT_VALUE_RE = /^(?:\d+(?:\.\d+)?|true|false|null|none|auto|enable|disable|disabled|enabled|fixed|randomize|increment|decrement|simple|normal|karras|exponential|sgm_uniform|beta|ddim|euler|euler_ancestral|dpmpp_2m|dpmpp_sde|uni_pc|lcm|res_multistep|cpu|gpu|cuda|fp16|bf16|fp8|safetensors|ckpt|vae|lora|clip|lanczos|bilinear|nearest|bicubic|area|\d+:\d+|\d{3,4}p|\d{3,4}[xX]\d{3,4}|.*\.(?:png|jpe?g|webp|gif|mp4|webm|mov|safetensors|ckpt|pt|pth|bin))$/i
    const VIDEO_WORKFLOW_NODE_RE = /Seedance|Video|SaveVideo|VHS_VideoCombine|CreateVideo|SaveAnimated|WanImageToVideo|WanTextToVideo|Wan22|LTXV|HunyuanVideo|CogVideo|Mochi|Kling|Minimax|Hailuo|Veo|Sora|I2V|T2V/i
    const IMAGE_INPUT_NODE_RE = /LoadImage|LoadImageMask|ImageToVideo|I2V|ImageEdit|Kontext|SeedEdit|Inpaint|ControlNet|IPAdapter|Reference|FirstLastFrame|StartEndFrame/i
    const PROMPT_TEXT_NODE_RE = /CLIPTextEncode|PrimitiveString|String|Text|Prompt|ShowText|ByteDance|Seedream|Seedance|Wan|Kling|Minimax|Hailuo|Gemini|Veo|Sora|FluxGuidance|Conditioning/i
    const GENERATOR_NODE_RE = /KSampler|SamplerCustom|CFGGuider|BasicGuider|DualCFGGuider|WanImageToVideo|WanTextToVideo|Wan22|ByteDance|Seedream|Seedance|Kling|Minimax|Hailuo|LTXV|Hunyuan|CogVideo|Mochi|Gemini|Veo|Sora|QwenImage/i

    function snapStudioAspectRatio(width, height, rawRatio) {
      const text = String(rawRatio ?? '').trim()
      const explicit = text.match(/^(16:9|9:16|1:1|4:3|3:4)$/)
      if (explicit) return explicit[1]
      const dimMatch = text.match(/^(\d{3,4})\s*[xX×*]\s*(\d{3,4})$/)
      const w = Number(width) || (dimMatch ? Number(dimMatch[1]) : 0)
      const h = Number(height) || (dimMatch ? Number(dimMatch[2]) : 0)
      if (!Number.isFinite(w) || !Number.isFinite(h) || w <= 0 || h <= 0) return ''
      const target = w / h
      let best = STUDIO_RATIOS[0].id
      let minDiff = Infinity
      for (const r of STUDIO_RATIOS) {
        const diff = Math.abs(r.ratio - target)
        if (diff < minDiff) { minDiff = diff; best = r.id }
      }
      return best
    }

    function snapStudioDuration(rawDuration, rawFrames, rawFps) {
      let sec = Number(rawDuration)
      if ((!Number.isFinite(sec) || sec <= 0) && Number(rawFrames) > 0) {
        const fps = Number(rawFps) > 0 ? Number(rawFps) : 16
        sec = Number(rawFrames) / fps
      }
      if (!Number.isFinite(sec) || sec <= 0) return null
      return [5, 8, 10].reduce((a, b) => (Math.abs(b - sec) < Math.abs(a - sec) ? b : a), 5)
    }

    function isLikelyPromptText(s) {
      const t = String(s ?? '').trim()
      if (t.length < 2) return false
      if (NON_PROMPT_VALUE_RE.test(t)) return false
      if (/^https?:\/\/\S+$/i.test(t)) return false
      return true
    }

    function parseComfyWorkflowJson(rawText, options = {}) {
      const parsed = JSON.parse(rawText)
      if (parsed?.schema === 'dsh-doubao-studio/workflow/v2' && Array.isArray(parsed?.nodes)) {
        const gNodes = parsed.nodes.map(n => ({
          ...n,
          type: NODE_DEFS[n?.type] ? n.type : 'prompt',
          data: n?.data ? { ...n.data } : {},
        }))
        const validIds = new Set(gNodes.map(n => n.id))
        const gEdges = Array.isArray(parsed.edges) ? parsed.edges.filter(e => validIds.has(e?.source) && validIds.has(e?.target)) : []
        const gGroups = Array.isArray(parsed.groups) ? parsed.groups : []
        return {
          ok: true,
          format: 'studio-v2',
          graph: { nodes: gNodes, edges: gEdges, groups: gGroups },
          vp: parsed.vp && Number.isFinite(parsed.vp.zoom) ? parsed.vp : null,
        }
      }
      const wf = parsed?.workflow
      if (wf && parsed?.schema === 'dsh-doubao-studio/workflow/v1') {
        const legacyNodes = []
        const legacyEdges = []
        const pId = genGraphId('n')
        const sId = genGraphId('n')
        const outId = genGraphId('n')
        legacyNodes.push({ id: pId, type: 'prompt', x: 36, y: 58, w: 296, title: 'CLIP Prompt', collapsed: false, bypassed: false, locked: false, data: { text: wf.prompt || '', stylePreset: wf.stylePreset || '' } })
        legacyNodes.push({ id: sId, type: 'sampler', x: 388, y: 58, w: 318, title: 'Sampler', collapsed: false, bypassed: false, locked: false, data: { ...NODE_DEFS.sampler.defaultData(), model: wf.model || 'muse-image', aspectRatio: wf.aspectRatio || '16:9', count: wf.count || 1, duration: wf.duration || 5, batchRuns: wf.batchRuns || 1 } })
        legacyNodes.push({ id: outId, type: 'preview', x: 764, y: 58, w: 312, title: 'Preview', collapsed: false, bypassed: false, locked: false, data: { fallbackEntry: null } })
        legacyEdges.push({ id: genGraphId('e'), source: pId, sourceHandle: 'text', target: sId, targetHandle: 'prompt' })
        legacyEdges.push({ id: genGraphId('e'), source: sId, sourceHandle: 'media', target: outId, targetHandle: 'media' })
        if (wf.negPrompt || wf.useNegativeNode) {
          const negId = genGraphId('n')
          legacyNodes.push({ id: negId, type: 'negative', x: 36, y: 340, w: 290, title: 'Negative', collapsed: false, bypassed: !wf.useNegativeNode, locked: false, data: { text: wf.negPrompt || '' } })
          legacyEdges.push({ id: genGraphId('e'), source: negId, sourceHandle: 'negative', target: sId, targetHandle: 'negative' })
        }
        if (wf.useImageNode) {
          const imgId = genGraphId('n')
          legacyNodes.push({ id: imgId, type: 'loadImage', x: 36, y: 540, w: 288, title: 'LoadImage', collapsed: false, bypassed: false, locked: false, data: { src: options.existingRef || '', name: '' } })
          legacyEdges.push({ id: genGraphId('e'), source: imgId, sourceHandle: 'image', target: sId, targetHandle: 'ref_images' })
        }
        if (wf.notesText) {
          legacyNodes.push({ id: genGraphId('n'), type: 'note', x: 388, y: 498, w: 276, title: 'Note', collapsed: false, bypassed: false, locked: false, data: { text: wf.notesText } })
        }
        return {
          ok: true,
          format: 'studio',
          workflow: wf,
          graph: autoLayoutGraph({ nodes: legacyNodes, edges: legacyEdges, groups: [] }),
        }
      }

      const nodesList = Array.isArray(parsed?.nodes) ? parsed.nodes : null
      const apiCandidate = !nodesList && parsed && typeof parsed === 'object'
        ? (parsed.prompt && typeof parsed.prompt === 'object' && !Array.isArray(parsed.prompt) ? parsed.prompt : (!Array.isArray(parsed) ? parsed : null))
        : null
      const isApiDict = Boolean(apiCandidate && Object.values(apiCandidate).some(v => v && typeof v === 'object' && typeof v.class_type === 'string'))

      if (!nodesList && !isApiDict) {
        return { ok: false, error: '未能识别该工作流 JSON 格式（支持本工作台 JSON、ComfyUI 工作流图 JSON 及 API JSON）' }
      }

      const nodeMap = new Map()
      if (nodesList) {
        const linksById = new Map()
        for (const l of (Array.isArray(parsed.links) ? parsed.links : [])) {
          if (Array.isArray(l) && l.length >= 4) linksById.set(l[0], String(l[1]))
        }
        for (const n of nodesList) {
          if (!n || typeof n !== 'object') continue
          const id = String(n.id ?? '')
          if (!id) continue
          const muted = n.mode === 2 || n.mode === 4
          const type = String(n.type || '')
          const title = String(n.title || n.properties?.['Node name for S&R'] || type)
          const wv = n.widgets_values
          const widgetsObj = wv && !Array.isArray(wv) && typeof wv === 'object' ? wv : {}
          const widgetsArr = Array.isArray(wv) ? wv : []
          const inputsList = []
          const rawInputs = { ...widgetsObj }
          for (const inp of (Array.isArray(n.inputs) ? n.inputs : [])) {
            if (!inp || typeof inp !== 'object') continue
            if (inp.link !== null && inp.link !== undefined && linksById.has(inp.link)) {
              inputsList.push({ name: String(inp.name || ''), fromId: linksById.get(inp.link) })
            }
          }
          nodeMap.set(id, { id, type, title, muted, inputsList, widgetsArr, rawInputs })
        }
      } else {
        for (const [id, n] of Object.entries(apiCandidate)) {
          if (!n || typeof n !== 'object' || typeof n.class_type !== 'string') continue
          const type = String(n.class_type)
          const title = String(n._meta?.title || type)
          const inputsList = []
          const rawInputs = {}
          for (const [k, v] of Object.entries(n.inputs || {})) {
            if (Array.isArray(v) && v.length >= 1 && (typeof v[0] === 'string' || typeof v[0] === 'number')) {
              inputsList.push({ name: k, fromId: String(v[0]) })
            } else {
              rawInputs[k] = v
            }
          }
          nodeMap.set(String(id), { id: String(id), type, title, muted: false, inputsList, widgetsArr: [], rawInputs })
        }
      }

      const activeNodes = [...nodeMap.values()].filter(n => !n.muted)
      const collectNodeStrings = (node, depth = 0, visited = new Set()) => {
        if (!node || node.muted || visited.has(node.id) || depth > 6) return []
        visited.add(node.id)
        if (/ConditioningZeroOut/i.test(node.type)) return []
        if (/StringConcat|JoinString/i.test(node.type)) {
          const delim = typeof node.rawInputs.delimiter === 'string' ? node.rawInputs.delimiter : (typeof node.widgetsArr[0] === 'string' ? node.widgetsArr[0] : ', ')
          const parts = []
          for (const inp of node.inputsList) {
            const upstream = nodeMap.get(inp.fromId)
            parts.push(...collectNodeStrings(upstream, depth + 1, new Set(visited)))
          }
          for (const w of node.widgetsArr) {
            if (isLikelyPromptText(w) && w !== delim) parts.push(String(w).trim())
          }
          const joined = parts.filter(Boolean).join(delim || ', ').trim()
          return joined ? [joined] : []
        }
        const directKeys = ['prompt', 'positive_prompt', 'text', 'string', 'value', 'text_g', 'text_l', 'description', 'caption']
        const out = []
        for (const k of directKeys) {
          const val = node.rawInputs?.[k]
          if (typeof val === 'string' && isLikelyPromptText(val)) out.push(val.trim())
        }
        if (/Conditioning|FluxGuidance|Reroute|SetNode|GetNode/i.test(node.type) || out.length === 0) {
          for (const inp of node.inputsList) {
            if (/clip|vae|model|latent/i.test(inp.name)) continue
            const upstream = nodeMap.get(inp.fromId)
            if (upstream) out.push(...collectNodeStrings(upstream, depth + 1, visited))
          }
        }
        if (out.length === 0 && PROMPT_TEXT_NODE_RE.test(`${node.type} ${node.title}`)) {
          for (const w of node.widgetsArr) {
            if (typeof w === 'string' && isLikelyPromptText(w)) out.push(w.trim())
          }
        }
        return out
      }

      const linkedPos = []
      const linkedNeg = []
      const visitedInRole = new Set()
      for (const n of activeNodes) {
        if (!GENERATOR_NODE_RE.test(`${n.type} ${n.title}`)) continue
        if (typeof n.rawInputs?.negative_prompt === 'string' && isLikelyPromptText(n.rawInputs.negative_prompt)) {
          linkedNeg.push(n.rawInputs.negative_prompt.trim())
        }
        for (const inp of n.inputsList) {
          const slot = inp.name.toLowerCase()
          const up = nodeMap.get(inp.fromId)
          if (!up) continue
          if (/negative|^neg$/.test(slot)) {
            visitedInRole.add(up.id)
            linkedNeg.push(...collectNodeStrings(up))
          } else if (/^(positive|pos|prompt|conditioning|guider|text|text_g|text_l|description)$/.test(slot)) {
            visitedInRole.add(up.id)
            linkedPos.push(...collectNodeStrings(up))
          }
        }
      }

      const fallbackPos = []
      const fallbackNeg = []
      const noteTexts = []
      let isVideo = false
      let isSeedance = false
      let isSeedream = false
      let needsImage = false
      let refFileName = ''
      let foundRatio = ''
      let foundDuration = null

      for (const n of activeNodes) {
        const sig = `${n.type} ${n.title}`
        if (VIDEO_WORKFLOW_NODE_RE.test(sig)) isVideo = true
        if (/Seedance|ByteDance.*Video/i.test(sig)) { isSeedance = true; isVideo = true }
        if (/Seedream/i.test(sig)) isSeedream = true

        if (IMAGE_INPUT_NODE_RE.test(sig)) {
          needsImage = true
          const candidateRef = n.rawInputs?.image || n.widgetsArr.find(v => typeof v === 'string' && /\.(png|jpe?g|webp|gif)$/i.test(v))
          if (candidateRef && !refFileName) refFileName = String(candidateRef)
        }
        if (GENERATOR_NODE_RE.test(sig) && n.inputsList.some(inp => /image|first_frame|start_frame|start_image|ref_image|end_frame/i.test(inp.name))) {
          needsImage = true
        }

        if (!foundRatio) {
          const ratioStr = n.rawInputs?.aspect_ratio ?? n.rawInputs?.ratio ?? n.widgetsArr.find(v => typeof v === 'string' && /^(16:9|9:16|1:1|4:3|3:4|\d{3,4}[xX×*]\d{3,4})$/.test(v.trim()))
          let rw = n.rawInputs?.width
          let rh = n.rawInputs?.height
          if ((!rw || !rh) && /Empty.*Latent|Wan|Seedream|Seedance|ImageScale/i.test(sig) && n.widgetsArr.length >= 2) {
            const nums = n.widgetsArr.filter(v => typeof v === 'number' && v >= 256 && v <= 4096)
            if (nums.length >= 2) { rw = rw || nums[0]; rh = rh || nums[1] }
          }
          const snapped = snapStudioAspectRatio(rw, rh, ratioStr)
          if (snapped) foundRatio = snapped
        }

        if (foundDuration === null) {
          let frames = n.rawInputs?.length ?? n.rawInputs?.num_frames
          if (!frames && /Wan|Video|LTX|CogVideo|Hunyuan|Seedance/i.test(sig) && n.widgetsArr.length >= 3) {
            const nums = n.widgetsArr.filter(v => typeof v === 'number' && v >= 16 && v <= 4096)
            if (nums.length >= 3 && nums[2] <= 600) frames = nums[2]
          }
          const snappedDur = snapStudioDuration(n.rawInputs?.duration ?? n.rawInputs?.seconds, frames, n.rawInputs?.fps ?? n.rawInputs?.frame_rate)
          if (snappedDur !== null) foundDuration = snappedDur
        }

        if (/Note/i.test(n.type)) {
          const nt = n.rawInputs?.text ?? n.widgetsArr.find(v => typeof v === 'string' && v.trim())
          if (typeof nt === 'string' && nt.trim()) noteTexts.push(nt.trim())
          continue
        }

        if (!visitedInRole.has(n.id) && (/CLIPTextEncode|PrimitiveString|Prompt/i.test(sig) || /Seedream|Seedance|Wan/i.test(n.type))) {
          const strs = collectNodeStrings(n)
          if (/negative|\bneg\b|负面|反向|避坑/i.test(sig)) fallbackNeg.push(...strs)
          else fallbackPos.push(...strs)
        }
      }

      const dedupe = list => [...new Set(list.map(x => String(x || '').trim()).filter(Boolean))]
      const posList = dedupe(linkedPos.length ? linkedPos : fallbackPos)
      const negList = dedupe(linkedNeg.length ? linkedNeg : fallbackNeg).filter(x => !posList.includes(x))
      const preferDoubao = String(options.currentModel || '').includes('doubao')
      const targetModel = isSeedance
        ? 'doubao-video'
        : isSeedream
          ? 'doubao-image'
          : (isVideo ? (preferDoubao ? 'doubao-video' : 'muse-video') : (preferDoubao ? 'doubao-image' : 'muse-image'))

      // 按真实 ComfyUI 节点连线构建可执行的多实例 Studio 节点图
      const studioNodes = []
      const studioEdges = []
      const comfyIdToStudioId = new Map()
      const existingRefs = Array.isArray(options.existingRefs) ? options.existingRefs.filter(Boolean) : []
      let usedExistingIdx = 0

      const loadImageNodes = activeNodes.filter(n => /LoadImage/i.test(`${n.type} ${n.title}`))
      for (const ln of loadImageNodes) {
        const sid = genGraphId('img')
        comfyIdToStudioId.set(ln.id, sid)
        const fn = String(ln.rawInputs?.image || ln.widgetsArr.find(v => typeof v === 'string' && /\.(png|jpe?g|webp|gif)$/i.test(v)) || '')
        const carrySrc = existingRefs[usedExistingIdx] || ''
        if (carrySrc) usedExistingIdx += 1
        studioNodes.push({
          id: sid,
          type: 'loadImage',
          x: 36,
          y: 340,
          w: NODE_DEFS.loadImage.defaultW,
          title: ln.title && ln.title !== 'LoadImage' ? ln.title : (fn || 'LoadImage'),
          collapsed: false,
          bypassed: false,
          locked: false,
          data: { src: carrySrc, name: fn },
        })
      }

      const genNodes = activeNodes.filter(n => GENERATOR_NODE_RE.test(`${n.type} ${n.title}`))
      const textStudioIdsByComfy = new Map()
      const ensureTextStudioNode = (kind, rawTitle, text) => {
        const clean = String(text || '').trim()
        if (!clean) return null
        const key = `${kind}:${clean}`
        if (textStudioIdsByComfy.has(key)) return textStudioIdsByComfy.get(key)
        const sid = genGraphId(kind === 'negative' ? 'neg' : 'p')
        const def = NODE_DEFS[kind]
        studioNodes.push({
          id: sid,
          type: kind,
          x: 36,
          y: 58,
          w: def.defaultW,
          title: rawTitle || '',
          collapsed: false,
          bypassed: false,
          locked: false,
          data: kind === 'negative' ? { text: clean } : { text: clean, stylePreset: '' },
        })
        textStudioIdsByComfy.set(key, sid)
        return sid
      }

      const traceImageUpstream = (startComfyId, seen = new Set()) => {
        if (!startComfyId || seen.has(startComfyId)) return []
        seen.add(startComfyId)
        if (comfyIdToStudioId.has(startComfyId)) return [comfyIdToStudioId.get(startComfyId)]
        const cn = nodeMap.get(startComfyId)
        if (!cn || cn.muted) return []
        const out = []
        for (const inp of cn.inputsList) {
          if (/image|samples|latent|pixels|video|media|first_frame|start_image/i.test(inp.name)) {
            out.push(...traceImageUpstream(inp.fromId, seen))
          }
        }
        return out
      }

      const samplerStudioIds = []
      const effectiveGens = genNodes.length ? genNodes : [{ id: '__synthetic_gen', type: targetModel, title: '', inputsList: [], widgetsArr: [], rawInputs: {} }]
      for (const gn of effectiveGens) {
        const sSid = genGraphId('sam')
        comfyIdToStudioId.set(gn.id, sSid)
        samplerStudioIds.push({ comfy: gn, sid: sSid })
      }

      for (const { comfy: gn, sid: sSid } of samplerStudioIds) {
        const sig = `${gn.type} ${gn.title}`
        const gIsVid = effectiveGens.length === 1 ? isVideo : VIDEO_WORKFLOW_NODE_RE.test(sig)
        const gModel = /Seedance/i.test(sig)
          ? 'doubao-video'
          : /Seedream/i.test(sig)
            ? 'doubao-image'
            : (gIsVid ? (preferDoubao ? 'doubao-video' : 'muse-video') : (preferDoubao ? 'doubao-image' : 'muse-image'))

        const ratioStr = gn.rawInputs?.aspect_ratio ?? gn.rawInputs?.ratio ?? gn.widgetsArr.find(v => typeof v === 'string' && /^(16:9|9:16|1:1|4:3|3:4|\d{3,4}[xX×*]\d{3,4})$/.test(v.trim()))
        const gRatio = snapStudioAspectRatio(gn.rawInputs?.width, gn.rawInputs?.height, ratioStr) || foundRatio || '16:9'
        const gDur = snapStudioDuration(gn.rawInputs?.duration ?? gn.rawInputs?.seconds, gn.rawInputs?.length ?? gn.rawInputs?.num_frames, gn.rawInputs?.fps) || foundDuration || 5

        let gPosIds = []
        let gNegIds = []
        let gImgIds = []
        for (const inp of (gn.inputsList || [])) {
          const slot = inp.name.toLowerCase()
          const up = nodeMap.get(inp.fromId)
          if (!up) continue
          if (/negative|^neg$/.test(slot)) {
            const strs = collectNodeStrings(up)
            if (strs.length) gNegIds.push(ensureTextStudioNode('negative', up.title, strs.join('，')))
          } else if (/^(positive|pos|prompt|conditioning|guider|text|text_g|text_l|description)$/.test(slot)) {
            const strs = collectNodeStrings(up)
            if (strs.length) gPosIds.push(ensureTextStudioNode('prompt', up.title, strs.join('\n')))
          } else if (/image|first_frame|start_frame|start_image|ref_image|end_frame|samples|latent|pixels|vae/i.test(slot)) {
            gImgIds.push(...traceImageUpstream(inp.fromId))
          }
        }
        const directPosText = typeof gn.rawInputs?.prompt === 'string' && isLikelyPromptText(gn.rawInputs.prompt)
          ? gn.rawInputs.prompt.trim()
          : (gn.widgetsArr.find(v => typeof v === 'string' && isLikelyPromptText(v)) || '')
        if (!gPosIds.length && (directPosText || posList.length)) {
          gPosIds.push(ensureTextStudioNode('prompt', gn.title || 'Prompt', directPosText || posList[0]))
        }
        if (!gNegIds.length && negList.length && effectiveGens.length === 1) {
          gNegIds.push(ensureTextStudioNode('negative', 'Negative', negList.join('，')))
        }
        if (!gImgIds.length && effectiveGens.length === 1 && studioNodes.some(n => n.type === 'loadImage')) {
          gImgIds.push(...studioNodes.filter(n => n.type === 'loadImage').map(n => n.id))
        }
        if (!gImgIds.length && (needsImage || IMAGE_INPUT_NODE_RE.test(sig)) && studioNodes.every(n => n.type !== 'loadImage')) {
          const extraImgId = genGraphId('img')
          const carrySrc = existingRefs[usedExistingIdx] || ''
          if (carrySrc) usedExistingIdx += 1
          studioNodes.push({ id: extraImgId, type: 'loadImage', x: 36, y: 340, w: NODE_DEFS.loadImage.defaultW, title: 'LoadImage', collapsed: false, bypassed: false, locked: false, data: { src: carrySrc, name: refFileName || '' } })
          gImgIds.push(extraImgId)
        }

        studioNodes.push({
          id: sSid,
          type: 'sampler',
          x: 388,
          y: 58,
          w: NODE_DEFS.sampler.defaultW,
          title: gn.title || (gIsVid ? '视频采样器' : '生图采样器'),
          collapsed: false,
          bypassed: false,
          locked: false,
          data: { ...NODE_DEFS.sampler.defaultData(), model: gModel, aspectRatio: gRatio, duration: gDur },
        })
        for (const pid of [...new Set(gPosIds.filter(Boolean))]) {
          studioEdges.push({ id: genGraphId('e'), source: pid, sourceHandle: 'text', target: sSid, targetHandle: 'prompt' })
        }
        for (const nid of [...new Set(gNegIds.filter(Boolean))]) {
          studioEdges.push({ id: genGraphId('e'), source: nid, sourceHandle: 'negative', target: sSid, targetHandle: 'negative' })
        }
        for (const iid of [...new Set(gImgIds.filter(Boolean))]) {
          const srcType = studioNodes.find(n => n.id === iid)?.type
          studioEdges.push({
            id: genGraphId('e'),
            source: iid,
            sourceHandle: srcType === 'sampler' ? 'media' : 'image',
            target: sSid,
            targetHandle: 'ref_images',
          })
        }
      }

      const terminalSamplers = samplerStudioIds.filter(({ sid }) => !studioEdges.some(e => e.source === sid))
      for (const { sid } of (terminalSamplers.length ? terminalSamplers : samplerStudioIds.slice(-1))) {
        const pvId = genGraphId('pv')
        studioNodes.push({ id: pvId, type: 'preview', x: 764, y: 58, w: NODE_DEFS.preview.defaultW, title: 'Save & Preview', collapsed: false, bypassed: false, locked: false, data: { fallbackEntry: null } })
        studioEdges.push({ id: genGraphId('e'), source: sid, sourceHandle: 'media', target: pvId, targetHandle: 'media' })
      }
      if (noteTexts.length) {
        studioNodes.push({ id: genGraphId('note'), type: 'note', x: 388, y: 498, w: NODE_DEFS.note.defaultW, title: 'Workflow Note', collapsed: false, bypassed: false, locked: false, data: { text: dedupe(noteTexts).join('\n\n') } })
      }

      return {
        ok: true,
        format: 'comfyui',
        isApiFormat: isApiDict,
        nodeCount: activeNodes.length,
        prompt: posList.join('\n'),
        negPrompt: negList.join('，'),
        notes: dedupe(noteTexts).join('\n\n'),
        model: targetModel,
        isVideo,
        needsImage,
        refFileName,
        aspectRatio: foundRatio,
        duration: foundDuration,
        graph: autoLayoutGraph({ nodes: studioNodes, edges: studioEdges, groups: [] }),
      }
    }

    const COMFY_TEMPLATE_CATS = [
      { id: 'all', label: '全部工作流' },
      { id: 't2i', label: '文生图 (T2I)' },
      { id: 'edit', label: '编辑与重绘 (Edit)' },
      { id: 'character', label: '角色与人像 (Character)' },
      { id: 'product', label: '产品与商业 (Product)' },
      { id: 'video', label: '视频与运镜 (Video)' },
      { id: 'utility', label: '修复与工具 (Utility)' },
    ]

    const WORKFLOW_TEMPLATES = [
      {
        id: 'txt2img',
        cat: 't2i',
        badge: 'ComfyUI 基础',
        label: '文生图 · 标准双步流',
        desc: '经典 CLIP 正向编码 -> 采样器 -> 输出节点，极速纯净直发不附带冗余修饰',
        model: 'muse-image',
        aspect: '16:9',
        count: 1,
        useImage: false,
        useRecipe: false,
        useNegative: false,
        showCompare: false,
        starterPrompt: '雨夜东京窄巷暖黄灯笼下撑透明伞的年轻旅人，35mm 胶片电影质感',
        starterNote: '纯文生图起步工作流：直接修改 Prompt 并 Ctrl+Enter 运行',
      },
      {
        id: 'batch4',
        cat: 't2i',
        badge: '4x + 对比',
        label: '多方案 · 4连抽 + A/B对比流',
        desc: '单轮抽 4 张构图变体，并自动开启 rgthree A/B 滑块对比器挑选最优成图',
        model: 'muse-image',
        aspect: '1:1',
        count: 4,
        useImage: false,
        useRecipe: false,
        useNegative: false,
        showCompare: true,
        starterPrompt: '戴着飞行员护目镜的橘色小柴犬，盲盒潮玩 3D 磨砂树脂，极简棚拍光线',
        starterNote: '抽卡后可在右侧产出栏点 A / B 图标放入对比器拉动对比',
      },
      {
        id: 'doubaoImg',
        cat: 't2i',
        badge: 'Seedream',
        label: 'Seedream · 高清海报与中文排版',
        desc: '复刻 ComfyUI Seedream 5.0 Pro 文生图流：擅长复杂场景细节、中文标题排版与商业构图',
        model: 'doubao-image',
        aspect: '16:9',
        count: 1,
        useImage: false,
        useRecipe: false,
        useNegative: true,
        showCompare: false,
        negPrompt: '文字水印，畸变多指，模糊噪点',
        starterPrompt: '赛博朋克复古咖啡馆霓虹招贴海报，雨夜玻璃倒影，高级平面版式构图，主标题为「夜光咖啡」',
        starterNote: '豆包 Seedream 对中文书法/招牌/商业排版与精细静物材质极强',
      },
      {
        id: 'contactSheet3x3',
        cat: 't2i',
        badge: 'ComfyUI 3×3',
        label: '3×3 电影导演接触表多机位拼图',
        desc: '复刻 ComfyUI template_3x3_contact_sheet：围绕同一场戏一次生成 9 种不同机位镜头变化',
        model: 'muse-image',
        aspect: '16:9',
        count: 1,
        useImage: false,
        useRecipe: false,
        useNegative: true,
        showCompare: false,
        negPrompt: '数字编号，文字水印，画风不一致',
        starterPrompt: '一张 3×3 九宫格等分电影导演机位接触表（3x3 cinematic contact sheet grid），展现「雨夜摩天大楼天台上身穿风衣的赛博侦探」的 9 个连续镜头变化（远景、过肩、特写、仰拍、侧逆光），角色外观与冷色调严密统一，白线干净分格',
        starterNote: '挑中某格构图后，可直接把该构图描述重新单张出高清大图',
      },
      {
        id: 'img2img',
        cat: 'edit',
        badge: 'ComfyUI I2I',
        label: '图生图 · 参考重绘 + A/B对比流',
        desc: '经典 LoadImage 参考重绘 + 负面约束 + ImageCompare 前后对比完整工作流',
        model: 'muse-image',
        aspect: '16:9',
        count: 1,
        useImage: true,
        useRecipe: false,
        useNegative: true,
        showCompare: true,
        negPrompt: '文字水印，模糊噪点，面部崩坏',
        starterPrompt: '严格保留参考图主角外貌与构图透视，将整体质感转换为吉卜力手绘水彩动画风格，柔和午后阳光穿透云层',
        starterNote: '在 LoadImage 上传参考图，完成后用 A/B 对比器查看前后重绘变化',
      },
      {
        id: 'seedreamEdit',
        cat: 'edit',
        badge: 'Seedream Edit',
        label: 'Seedream Pro · 局部精确改图编辑',
        desc: '复刻 ComfyUI api_bytedance_seedream_5_0_pro_image_edit：锁死光照与纹理，仅按指令改局部',
        model: 'doubao-image',
        aspect: '16:9',
        count: 1,
        useImage: true,
        useRecipe: false,
        useNegative: true,
        showCompare: true,
        negPrompt: '拼接痕迹，文字水印，比例失真',
        starterPrompt: '保持参考照片主体人物姿势、面部与光影方向完全不变，仅把背景替换为日落时分金色海滨长廊，增加自然环境暖色边缘反光',
        starterNote: '豆包 Seedream 局部编辑需合规参考图；可在右侧预览点「设A」对比原图',
      },
      {
        id: 'sketchToRender',
        cat: 'edit',
        badge: '线稿转写实',
        label: '草图 / 线稿转电影实景渲染',
        desc: '复刻 ByteDanceSeedreamNodeV3 草图渲染流：把白描草图/线稿升级为真实摄影空间',
        model: 'muse-image',
        aspect: '16:9',
        count: 1,
        useImage: true,
        useRecipe: false,
        useNegative: true,
        showCompare: true,
        negPrompt: '残留黑线稿，草图噪点，平面贴图',
        starterPrompt: '将草图/线稿参考图彻底转化为逼真的建筑室内实景摄影（cohesive realistic interior photography）：落地飘窗旁摆满龟背竹与琴叶榕绿植，温暖橡木地板与阳光百叶窗投影，自然材质光影',
        starterNote: '上传建筑/分镜草图或手绘线稿即可出写实效果图',
      },
      {
        id: 'multiangle3d',
        cat: 'edit',
        badge: '3D 多视角',
        label: '3D 相机多角度旋转重拍',
        desc: '复刻 ComfyUI template_qwen_multiangle：保持原图主体不变，改换高空俯拍或仰拍立体视角',
        model: 'muse-image',
        aspect: '16:9',
        count: 1,
        useImage: true,
        useRecipe: false,
        useNegative: false,
        showCompare: true,
        starterPrompt: '严格保留参考图像主体造型、配色、服饰材质与场景逻辑完全一致，切换为低机位广角仰拍 45 度动态透视镜头，展现立体空间纵深感',
        starterNote: '上传参考图并修改 Prompt 中的机位角度（如高空俯拍/背后跟拍/45度侧面）',
      },
      {
        id: 'characterSheet',
        cat: 'character',
        badge: '360° 设定集',
        label: '角色 360° 四视图转面设定集',
        desc: '复刻 ComfyUI templates-character_sheet：纯白底生成正/半侧/侧/背四视角一致转面图',
        model: 'muse-image',
        aspect: '16:9',
        count: 1,
        useImage: true,
        useRecipe: false,
        useNegative: true,
        showCompare: false,
        negPrompt: '杂乱背景，角色五官变化，断肢多指，乱码文字',
        starterPrompt: '严格保持参考图人物脸型、发型与服饰细节一致，生成角色 360 度全身四视图转面设定表（360 turnaround full body view: front view, half turn, side profile, back view），四个人物并排站立于纯净纯白摄影棚背景，三点均匀柔光，无杂乱文字',
        starterNote: '适合动漫/漫剧立绘定妆；若无参考图，关闭 LoadImage 眼睛并写清角色外观即可直接出四视图',
      },
      {
        id: 'portraitRelight',
        cat: 'character',
        badge: '人像重打光',
        label: '人物肖像电影级重打光（双轮廓光）',
        desc: '复刻 ComfyUI portrait_relighting：锁定人脸身份不变，改造冷暖硬轮廓逆光氛围',
        model: 'muse-image',
        aspect: '3:4',
        count: 1,
        useImage: true,
        useRecipe: false,
        useNegative: true,
        showCompare: true,
        negPrompt: '换脸改貌，塑料磨皮，过曝过暗',
        starterPrompt: '严格保留参考照片人物的面部五官与身份特征不变，重构人物光影方向（dual rim backlight, no front key）：来自左后方的冰蓝硬轮廓光与右后方琥珀暖逆光勾勒发丝与肩颈边缘，深邃低调暗房背景，电影人像棚拍质感',
        starterNote: '适合给普通白底/平光人像照快速加上电影氛围打光',
      },
      {
        id: 'characterOutfit',
        cat: 'character',
        badge: '角色换装',
        label: '人物一致换装与时尚穿搭棚拍',
        desc: '复刻 ComfyUI seedance_subject_and_outfit：固定参考人脸特征，换装为目标质感服饰',
        model: 'muse-image',
        aspect: '3:4',
        count: 1,
        useImage: true,
        useRecipe: false,
        useNegative: true,
        showCompare: true,
        negPrompt: '脸部变形，衣物穿帮，多余手指',
        starterPrompt: '保持参考图人物五官容貌、神态与发型完全一致，将其服装更换为深卡其挺括羊毛风衣搭配黑色高领针织衫与银色细框眼镜，半身商业时尚棚拍构图，柔和轮廓光展现布料细腻纹理',
        starterNote: '提示：豆包对性感泳装图会审核拦截，该类穿搭建议用 Muse 引擎',
      },
      {
        id: 'productRelight',
        cat: 'product',
        badge: '电商合成',
        label: '产品场景合成与环境重打光',
        desc: '复刻 ComfyUI product_scene_relight：保留产品外形商标，融进天然洞石/水面光影展台',
        model: 'doubao-image',
        aspect: '1:1',
        count: 1,
        useImage: true,
        useRecipe: false,
        useNegative: true,
        showCompare: true,
        negPrompt: '商标错字，畸变变形，文字水印',
        starterPrompt: '提取参考图中的商品主体，保持商标字体、瓶身比例与材质完全不变，将其摆放在阳光斜照的浅米色天然洞石展示台面上，旁有微湿绿叶与柔和自然倒影，Hasselblad 中画幅商业静物摄影质感',
        starterNote: '上传产品白底图或手机实拍图即可直出高端电商场景主图',
      },
      {
        id: 'productPoster',
        cat: 'product',
        badge: '广告海报',
        label: '商业产品主视觉广告海报',
        desc: '复刻 ComfyUI poster_product_integration：为上传单品打造大牌级视觉构图与留白设计',
        model: 'doubao-image',
        aspect: '3:4',
        count: 1,
        useImage: true,
        useRecipe: false,
        useNegative: true,
        showCompare: false,
        negPrompt: '低俗廉价排版，乱码文字，水印',
        starterPrompt: '以参考商品为核心C位视觉焦点，置于镜面水波折射桌面之上，背后是清透蓝天与云朵构成的极简留白构图，周围环绕晶莹水花微粒与冷暖轮廓边缘光，高定饮品/数码品牌主视觉宣传海报',
        starterNote: '如需自定义海报文案，直接在 Prompt 末尾写明引号内的中文标题即可',
      },
      {
        id: 'logo3dExtrude',
        cat: 'product',
        badge: '3D 标志',
        label: '平面 Logo 转 3D 金属立体材质',
        desc: '复刻 ComfyUI 3D_logo_texture：把平面 Logo 挤出为纯黑底悬空 3D 金属/液态玻璃字标',
        model: 'muse-image',
        aspect: '16:9',
        count: 1,
        useImage: true,
        useRecipe: false,
        useNegative: false,
        showCompare: true,
        starterPrompt: '严格遵循参考 Logo 的矢量几何轮廓与字母结构，将其立体挤出化为精致拉丝钛金属与局部微弱蓝光描边的 3D 标志（extruded 3D metallic logo floating against pure dark obsidian background），低角度英雄视角的影棚边缘反射光，8K C4D 渲染质感',
        starterNote: '配合下一步「3D Logo 动感片头视频」可直接生成片头动画',
      },
      {
        id: 'img2vid',
        cat: 'video',
        badge: 'Wan / Muse I2V',
        label: '图生视频 · 首帧动态微风延续',
        desc: '复刻 ComfyUI image_to_video_wan：严格以 LoadImage 为首帧，生成自然流畅 5 秒动态短片',
        model: 'muse-video',
        aspect: '16:9',
        duration: 5,
        useImage: true,
        useRecipe: false,
        useNegative: true,
        showCompare: false,
        negPrompt: '闪烁，鬼畜抽搐，人脸融化变形',
        starterPrompt: '严格延续参考首帧构图、人物特征与色调不变，缓慢稳步推进镜头（slow steady dolly in），微风轻拂发丝与衣角，光影微微晃动，角色自然眨眼微笑，动作柔和物理规律真实',
        starterNote: '提示：人像/舞蹈类图生视频优先推荐 Muse 视频，容错率高且不卡内容审核',
      },
      {
        id: 'doubaoI2v',
        cat: 'video',
        badge: 'Seedance I2V',
        label: 'Seedance · 首帧图生视频 (豆包)',
        desc: '豆包 Seedance 官方图生视频流：锁定 LoadImage 参考图为首帧画面并执行运镜动画',
        model: 'doubao-video',
        aspect: '16:9',
        duration: 5,
        useImage: true,
        useRecipe: false,
        useNegative: true,
        showCompare: false,
        negPrompt: '画面崩坏，人物变形，闪烁抖动，文字水印',
        starterPrompt: '严格以参考图片作为视频首帧画面，保持主体外观特征与场景光影一致，镜头缓慢平稳推进，画面产生自然流畅动态',
        starterNote: '请在左侧 LoadImage 上传或从画廊喂入合规参考图；若遇审核拦截可切换 Muse 视频引擎',
      },
      {
        id: 'doubaoVid',
        cat: 'video',
        badge: 'Seedance T2V',
        label: 'Seedance · 电影感文生动态视频',
        desc: '复刻 ComfyUI text_to_video_wan：豆包 Seedance 纯文生高清动态视频流（默认纯文本）',
        model: 'doubao-video',
        aspect: '16:9',
        duration: 5,
        useImage: false,
        useRecipe: false,
        useNegative: true,
        showCompare: false,
        negPrompt: '闪烁畸变，物理穿帮，文字水印',
        starterPrompt: '电影航拍缓缓掠过金色日落时分的海滨悬崖灯塔，海浪拍打礁石溅起白色浪花，夕阳金光洒满海面波光粼粼，24fps 电影级运镜质感',
        starterNote: '如需首帧图生视频，点击左上「+ 添加节点 -> 参考图像 LoadImage」挂载合规图片即可',
      },
      {
        id: 'product360Vid',
        cat: 'video',
        badge: '商品广告视频',
        label: '电商单品 360° 炫酷环绕大片',
        desc: '复刻 ComfyUI photo_to_product_vid / car_product：产品主图直接转 360° 弧线绕拍广告视频',
        model: 'muse-video',
        aspect: '16:9',
        duration: 5,
        useImage: true,
        useRecipe: false,
        useNegative: true,
        showCompare: false,
        negPrompt: '产品变形走样，商标乱码，画面卡顿',
        starterPrompt: '高定商业产品广告视频，摄影机围绕参考图商品执行 180 到 360 度平滑弧线环绕展示（smooth orbital showcase），戏剧性聚光灯划过产品金属与玻璃边缘高光，空气中悬浮细腻微尘粒子，景深层次分明，产品形状始终严格一致',
        starterNote: '电商爆款工作流：先用「产品场景合成」出静图，点「首帧视频」套用本模板即可成片',
      },
      {
        id: 'logoMotionVid',
        cat: 'video',
        badge: 'Logo 片头动画',
        label: '3D 标志粒子扫光动感片头',
        desc: '复刻 ComfyUI 3D_logo_texture_animation：让静态 3D Logo 完成光束扫射与粒子浮现片头',
        model: 'muse-video',
        aspect: '16:9',
        duration: 5,
        useImage: true,
        useRecipe: false,
        useNegative: false,
        showCompare: false,
        starterPrompt: '保持参考 3D Logo 核心外形清晰稳固，柔和激光高光沿标志边缘扫过亮起，深邃暗场空间中有微弱金色科技粒子向四周缓缓飘散，摄影机微微向前推近定格，高级品牌片头动画',
        starterNote: '适合游戏/工作室/视频频道 5 秒片头动画制作',
      },
      {
        id: 'upscaleEnhance',
        cat: 'utility',
        badge: 'SeedVR2 放大',
        label: '老照片/模糊图 · 细节重建与皮肤精修',
        desc: '复刻 ComfyUI facegen_skindetail_upscale：修复低分辨率模糊噪点，强化毛孔发丝纹理并 A/B 对比',
        model: 'muse-image',
        aspect: '3:4',
        count: 1,
        useImage: true,
        useRecipe: false,
        useNegative: true,
        showCompare: true,
        negPrompt: '过度磨皮塑料脸，改变原人物相貌，多余杂物',
        starterPrompt: '对参考图像进行超高清画质修复与细节重建，完全忠实保留原图构图、人物五官相貌与色彩光线不变，彻底清除压缩模糊与噪点，细致还原真实自然皮肤肌理、眼眸神采、根根分明的发丝及衣物纤维织纹',
        starterNote: '生成后直接拖动右下方 A/B 对比滑块检验画质增强效果',
      },
      {
        id: 't2iToI2v',
        cat: 'video',
        badge: '两级接力链',
        label: '文生首帧 -> 接力豆包 Seedance 生视频',
        desc: '展示真正的多采样器连线接力：先用 Seedream 生成高清首帧图，自动把图片输出接进 Seedance 采样器生成视频',
        model: 'doubao-video',
        aspect: '16:9',
        duration: 5,
        useImage: false,
        useRecipe: false,
        useNegative: true,
        showCompare: false,
        negPrompt: '闪烁畸变，人物融化，文字水印',
        starterPrompt: '赛博朋克雨夜霓虹咖啡馆窗边的红衣女侦探回眸微笑，35mm 电影胶片感',
        secondPrompt: '以上传参考首帧图为基础，人物轻轻抬眸露出微笑，窗外雨滴滑落霓虹倒影柔和流动，缓慢推进镜头',
        starterNote: '多节点链式流水线：可单独点上游「运行此链路」微调首帧，也可点顶部「运行 Queue」一键两级连跑',
      },
      {
        id: 'dualEngineCompare',
        cat: 't2i',
        badge: '双引擎 A/B',
        label: '同词双采样 · Seedream vs Muse 实时对比',
        desc: '1 个 Prompt 同时拖出两条线并发跑豆包 Seedream 与 Muse 生图，输出自动汇总到 A/B 对比滑块',
        model: 'doubao-image',
        aspect: '16:9',
        count: 1,
        useImage: false,
        useRecipe: false,
        useNegative: false,
        showCompare: true,
        starterPrompt: '宋代极简山水云雾茶室室内空间，整面原木格栅窗斜射清晨阳光，桌上青瓷茶盏飘起细烟，写实建筑摄影',
        starterNote: '同一个 Prompt 端口可拖出多根连线到多个采样器并发对比，省去反复切模型试错',
      },
      {
        id: 'removeBgWhite',
        cat: 'utility',
        badge: 'RMBG 3.0 抠图',
        label: '智能去背景 · 发丝/透明材质纯白底抠图',
        desc: '复刻 ComfyUI rmbg3_remove_background：保留复杂发丝与半透明边缘，抽离成纯净 #FFFFFF 白底图',
        model: 'muse-image',
        aspect: '1:1',
        count: 1,
        useImage: true,
        useRecipe: false,
        useNegative: true,
        showCompare: true,
        negPrompt: '杂乱背景，阴影残留，边缘锯齿，变色',
        starterPrompt: '精确提取并保留参考图片的核心主体，完整细腻保留发丝边缘、薄纱与透明玻璃材质的自然边缘质感，彻底清空所有原始环境背景与地面阴影，把主体孤立放置在纯净均匀的 #FFFFFF 纯白影棚背景正中央，主体本身颜色与外形完全不变',
        starterNote: '抠出来的纯白底素材可点「存资产」供下次任意合成场景直接调用',
      },
    ]

    const STUDIO_DEFAULT_VISIBLE = {
      prompt: true,
      negative: false,
      image: true,
      recipe: false,
      sampler: true,
      preview: true,
      compare: false,
      note: false,
    }

    function buildTemplateGraph(tpl, opts = {}) {
      if (!tpl) return createDefaultGraph()
      const nodes = []
      const edges = []
      const groups = []
      const existingRefs = Array.isArray(opts.existingRefs) ? opts.existingRefs.filter(Boolean) : []
      const keepPrompt = opts.keepPrompt && opts.currentPrompt ? String(opts.currentPrompt).trim() : ''
      const mainPrompt = keepPrompt || tpl.starterPrompt || ''

      if (tpl.id === 't2iToI2v') {
        const p1 = genGraphId('p')
        const p2 = genGraphId('p')
        const neg = genGraphId('neg')
        const s1 = genGraphId('sam')
        const s2 = genGraphId('sam')
        const pv1 = genGraphId('pv')
        const pv2 = genGraphId('pv')
        nodes.push(
          { id: p1, type: 'prompt', x: 28, y: 58, w: 296, title: 'Prompt #1 · 首帧画面', collapsed: false, bypassed: false, locked: false, data: { text: mainPrompt, stylePreset: '' } },
          { id: neg, type: 'negative', x: 28, y: 340, w: 290, title: 'Negative 避坑词', collapsed: false, bypassed: false, locked: false, data: { text: tpl.negPrompt || '' } },
          { id: s1, type: 'sampler', x: 376, y: 58, w: 318, title: 'Step 1 · Seedream 出首帧', collapsed: false, bypassed: false, locked: false, data: { ...NODE_DEFS.sampler.defaultData(), model: 'doubao-image', aspectRatio: tpl.aspect || '16:9', count: 1 } },
          { id: p2, type: 'prompt', x: 376, y: 500, w: 300, title: 'Prompt #2 · 运镜与动态', collapsed: false, bypassed: false, locked: false, data: { text: tpl.secondPrompt || '严格保持首帧主体一致，镜头缓慢推进，画面自然流动', stylePreset: '' } },
          { id: s2, type: 'sampler', x: 750, y: 58, w: 318, title: 'Step 2 · Seedance 视频生成', collapsed: false, bypassed: false, locked: false, data: { ...NODE_DEFS.sampler.defaultData(), model: 'doubao-video', aspectRatio: tpl.aspect || '16:9', duration: tpl.duration || 5 } },
          { id: pv1, type: 'preview', x: 750, y: 500, w: 300, title: '首帧预览', collapsed: false, bypassed: false, locked: false, data: { fallbackEntry: null } },
          { id: pv2, type: 'preview', x: 1122, y: 58, w: 312, title: '成片输出 · SaveVideo', collapsed: false, bypassed: false, locked: false, data: { fallbackEntry: null } },
        )
        if (tpl.starterNote) {
          nodes.push({ id: genGraphId('note'), type: 'note', x: 1122, y: 416, w: 290, title: '流水线说明', collapsed: false, bypassed: false, locked: false, data: { text: tpl.starterNote } })
        }
        edges.push(
          { id: genGraphId('e'), source: p1, sourceHandle: 'text', target: s1, targetHandle: 'prompt' },
          { id: genGraphId('e'), source: neg, sourceHandle: 'negative', target: s1, targetHandle: 'negative' },
          { id: genGraphId('e'), source: s1, sourceHandle: 'media', target: pv1, targetHandle: 'media' },
          { id: genGraphId('e'), source: s1, sourceHandle: 'media', target: s2, targetHandle: 'ref_images' },
          { id: genGraphId('e'), source: p2, sourceHandle: 'text', target: s2, targetHandle: 'prompt' },
          { id: genGraphId('e'), source: neg, sourceHandle: 'negative', target: s2, targetHandle: 'negative' },
          { id: genGraphId('e'), source: s2, sourceHandle: 'media', target: pv2, targetHandle: 'media' },
        )
        groups.push(
          { id: genGraphId('g'), title: 'Stage 1 · 文本生首帧', x: 14, y: 24, w: 696, h: 506, color: 'rgba(251,146,60,.08)', border: 'rgba(251,146,60,.28)' },
          { id: genGraphId('g'), title: 'Stage 2 · 首帧图生视频', x: 734, y: 24, w: 718, h: 740, color: 'rgba(139,124,248,.09)', border: 'rgba(139,124,248,.3)' },
        )
        return { nodes, edges, groups }
      }

      if (tpl.id === 'dualEngineCompare') {
        const p1 = genGraphId('p')
        const s1 = genGraphId('sam')
        const s2 = genGraphId('sam')
        const cmp = genGraphId('cmp')
        nodes.push(
          { id: p1, type: 'prompt', x: 32, y: 120, w: 296, title: 'Prompt · 共享提示词', collapsed: false, bypassed: false, locked: false, data: { text: mainPrompt, stylePreset: '' } },
          { id: s1, type: 'sampler', x: 386, y: 44, w: 318, title: '路线 A · 豆包 Seedream', collapsed: false, bypassed: false, locked: false, data: { ...NODE_DEFS.sampler.defaultData(), model: 'doubao-image', aspectRatio: tpl.aspect || '16:9', count: 1 } },
          { id: s2, type: 'sampler', x: 386, y: 486, w: 318, title: '路线 B · Muse 生图', collapsed: false, bypassed: false, locked: false, data: { ...NODE_DEFS.sampler.defaultData(), model: 'muse-image', aspectRatio: tpl.aspect || '16:9', count: 1 } },
          { id: cmp, type: 'compare', x: 764, y: 220, w: 316, title: 'A/B 实时滑块对比', collapsed: false, bypassed: false, locked: false, data: { manualA: null, manualB: null, split: 50 } },
        )
        edges.push(
          { id: genGraphId('e'), source: p1, sourceHandle: 'text', target: s1, targetHandle: 'prompt' },
          { id: genGraphId('e'), source: p1, sourceHandle: 'text', target: s2, targetHandle: 'prompt' },
          { id: genGraphId('e'), source: s1, sourceHandle: 'media', target: cmp, targetHandle: 'image_a' },
          { id: genGraphId('e'), source: s2, sourceHandle: 'media', target: cmp, targetHandle: 'image_b' },
        )
        return { nodes, edges, groups }
      }

      const pId = genGraphId('p')
      const samId = genGraphId('sam')
      const pvId = genGraphId('pv')
      const preserveExistingRef = existingRefs.length > 0
      const includeImage = Boolean(tpl.useImage) || preserveExistingRef

      nodes.push({ id: pId, type: 'prompt', x: 32, y: 58, w: 296, title: 'CLIP 文本编码 · Prompt', collapsed: false, bypassed: false, locked: false, data: { text: mainPrompt, stylePreset: tpl.stylePreset || '' } })
      let leftY = 340
      if (tpl.useNegative) {
        const negId = genGraphId('neg')
        nodes.push({ id: negId, type: 'negative', x: 32, y: leftY, w: 290, title: '负面约束 · Negative', collapsed: false, bypassed: false, locked: false, data: { text: tpl.negPrompt || '' } })
        edges.push({ id: genGraphId('e'), source: negId, sourceHandle: 'negative', target: samId, targetHandle: 'negative' })
        leftY += 204
      }
      const imgNodeIds = []
      if (includeImage) {
        const sources = existingRefs.length ? existingRefs : ['']
        sources.forEach((src, i) => {
          const iId = genGraphId('img')
          imgNodeIds.push(iId)
          nodes.push({ id: iId, type: 'loadImage', x: 32, y: leftY + i * 268, w: 288, title: sources.length > 1 ? `LoadImage #${i + 1}` : '参考图像 · LoadImage', collapsed: false, bypassed: false, locked: false, data: { src, name: '' } })
          edges.push({ id: genGraphId('e'), source: iId, sourceHandle: 'image', target: samId, targetHandle: 'ref_images' })
        })
      }

      nodes.push(
        { id: samId, type: 'sampler', x: 388, y: 58, w: 318, title: tpl.model?.includes('video') ? '视频采样器 · VideoSampler' : '引擎采样器 · Sampler', collapsed: false, bypassed: false, locked: false, data: { ...NODE_DEFS.sampler.defaultData(), model: tpl.model || 'muse-image', aspectRatio: tpl.aspect || '16:9', count: tpl.count || 1, duration: tpl.duration || 5 } },
        { id: pvId, type: 'preview', x: 766, y: 58, w: 312, title: '画廊输出 · Save & Preview', collapsed: false, bypassed: false, locked: false, data: { fallbackEntry: null } },
      )
      edges.push(
        { id: genGraphId('e'), source: pId, sourceHandle: 'text', target: samId, targetHandle: 'prompt' },
        { id: genGraphId('e'), source: samId, sourceHandle: 'media', target: pvId, targetHandle: 'media' },
      )
      if (tpl.showCompare) {
        const cmpId = genGraphId('cmp')
        nodes.push({ id: cmpId, type: 'compare', x: 766, y: 412, w: 308, title: 'A/B 对比 · ImageCompare', collapsed: false, bypassed: false, locked: false, data: { manualA: null, manualB: null, split: 50 } })
        if (imgNodeIds[0]) {
          edges.push({ id: genGraphId('e'), source: imgNodeIds[0], sourceHandle: 'image', target: cmpId, targetHandle: 'image_a' })
        }
        edges.push({ id: genGraphId('e'), source: samId, sourceHandle: 'media', target: cmpId, targetHandle: 'image_b' })
      }
      if (tpl.starterNote) {
        nodes.push({ id: genGraphId('note'), type: 'note', x: 388, y: 498, w: 300, title: '工作流备忘', collapsed: false, bypassed: false, locked: false, data: { text: tpl.starterNote } })
      }
      groups.push(
        { id: genGraphId('g'), title: '1. 输入与参考 · Inputs', x: 16, y: 24, w: 328, h: Math.max(300, leftY + (includeImage ? 236 : 0)), color: 'rgba(251,146,60,.08)', border: 'rgba(251,146,60,.25)' },
        { id: genGraphId('g'), title: '2. 采样与输出 · Sampling & Output', x: 370, y: 24, w: 726, h: 454, color: 'rgba(139,124,248,.09)', border: 'rgba(139,124,248,.28)' },
      )
      return { nodes, edges, groups }
    }

    function createDefaultGraph() {
      const base = buildTemplateGraph(WORKFLOW_TEMPLATES[0], { existingRefs: [] })
      // 默认在画布左侧也放置一个待命的 LoadImage 节点，用户上传/拖图或直接拖线即可接入任意采样器
      if (!base.nodes.some(n => n.type === 'loadImage')) {
        base.nodes.push({
          id: genGraphId('img'),
          type: 'loadImage',
          x: 32,
          y: 340,
          w: 288,
          title: '参考图像 · LoadImage',
          collapsed: false,
          bypassed: false,
          locked: false,
          data: { src: '', name: '' },
        })
        if (base.groups[0]) base.groups[0].h = 584
      }
      return base
    }

    const GALLERY_CSS = `
.dsgal-root{
  --dscf-bg:#0b0c10;--dscf-surface:rgba(16,17,22,.94);--dscf-surface-2:rgba(24,25,32,.96);
  --dscf-node:#15161c;--dscf-node-head:#1a1c24;--dscf-input:#101116;
  --dscf-border:#252733;--dscf-border-hi:#393c4d;--dscf-text:#eceef4;
  --dscf-text-dim:#9ca3b4;--dscf-text-mute:#646b7d;--dscf-accent:#8b7cf8;
  --dscf-accent-hi:#a296ff;--dscf-accent-soft:rgba(139,124,248,.16);
  --dscf-dot:rgba(255,255,255,.09);--dscf-popover:#121319;--dscf-hover:rgba(255,255,255,.05);
  color-scheme:dark;height:100%;min-height:540px;display:flex;flex-direction:column;overflow:hidden;
  color:var(--dscf-text);background:var(--dscf-bg);font-family:inherit;font-size:12.5px;box-sizing:border-box;
  position:relative;user-select:text
}
.dsgal-root.dsgal-glass{--dscf-bg:rgba(10,11,15,.72);--dscf-surface:rgba(16,17,22,.82);--dscf-surface-2:rgba(24,25,32,.86);backdrop-filter:blur(22px)}
html[data-dsh-dream-skin-scheme="light"] .dsgal-root,
body[data-ds-dark-theme="false"] .dsgal-root,
body[data-ds-dark-theme="light"] .dsgal-root{
  --dscf-bg:#f4f5f7;--dscf-surface:rgba(255,255,255,.95);--dscf-surface-2:#f8f9fb;
  --dscf-node:#ffffff;--dscf-node-head:#f3f4f8;--dscf-input:#f6f7fa;
  --dscf-border:#dfe2ea;--dscf-border-hi:#c3c8d6;--dscf-text:#181a20;
  --dscf-text-dim:#525866;--dscf-text-mute:#868e9e;--dscf-accent:#5d4df4;
  --dscf-accent-hi:#4a3ae0;--dscf-accent-soft:rgba(93,77,244,.12);
  --dscf-dot:rgba(24,26,32,.11);--dscf-popover:#ffffff;--dscf-hover:rgba(24,26,32,.05);
  color-scheme:light
}
.dsgal-root *,.dsgal-root *::before,.dsgal-root *::after{box-sizing:border-box}
.dsgal-root select,.dsgal-root option{color-scheme:inherit;background:var(--dscf-popover);color:var(--dscf-text)}
.dsgal-root ::-webkit-scrollbar{width:5px;height:5px}
.dsgal-root ::-webkit-scrollbar-track{background:transparent}
.dsgal-root ::-webkit-scrollbar-thumb{background:var(--dscf-border-hi);border-radius:4px}

.dsgal-topbar{
  min-height:46px;flex:none;display:flex;flex-wrap:wrap;align-items:center;justify-content:space-between;gap:8px;
  padding:5px 14px;background:var(--dscf-surface);border-bottom:1px solid var(--dscf-border);z-index:30
}
.dsgal-top-left,.dsgal-top-right{display:flex;align-items:center;gap:8px;min-width:0}
.dsgal-brand{display:flex;align-items:center;gap:8px;font-weight:600;font-size:13px;letter-spacing:-.01em;white-space:nowrap}
.dsgal-brand-mark{
  width:24px;height:24px;border-radius:7px;background:linear-gradient(135deg,#8b7cf8,#60a5fa);
  color:#fff;display:inline-flex;align-items:center;justify-content:center;flex:none
}
.dsgal-divider{width:1px;height:18px;background:var(--dscf-border);margin:0 2px;flex:none}
.dsgal-seg{
  display:inline-flex;align-items:center;gap:2px;padding:3px;border-radius:9px;
  background:var(--dscf-input);border:1px solid var(--dscf-border)
}
.dsgal-seg-btn{
  height:26px;padding:0 10px;border:none;border-radius:6px;background:transparent;color:var(--dscf-text-dim);
  font:inherit;font-size:12px;font-weight:500;cursor:pointer;display:inline-flex;align-items:center;gap:5px;
  white-space:nowrap;transition:background .15s,color .15s
}
.dsgal-seg-btn:hover{color:var(--dscf-text);background:var(--dscf-hover)}
.dsgal-seg-btn.is-on{background:var(--dscf-surface-2);color:var(--dscf-text);box-shadow:0 1px 2px rgba(0,0,0,.22),inset 0 0 0 1px var(--dscf-border-hi)}

.dsgal-shell{flex:1;min-height:0;display:flex;position:relative;overflow:hidden}
.dsgal-rail{
  width:46px;flex:none;display:flex;flex-direction:column;align-items:center;gap:6px;
  padding:10px 0;background:var(--dscf-surface);border-right:1px solid var(--dscf-border);z-index:20
}
.dsgal-rail-btn{
  width:32px;height:32px;border-radius:8px;border:1px solid transparent;background:transparent;
  color:var(--dscf-text-dim);display:inline-flex;align-items:center;justify-content:center;cursor:pointer;
  transition:background .14s,color .14s,border-color .14s
}
.dsgal-rail-btn:hover{color:var(--dscf-text);background:var(--dscf-hover)}
.dsgal-rail-btn.is-on{color:var(--dscf-accent-hi);background:var(--dscf-accent-soft);border-color:rgba(139,124,248,.35)}
.dsgal-rail-sp{flex:1}
.dsgal-stage{flex:1;min-width:0;min-height:0;position:relative;display:flex;flex-direction:column;overflow:hidden}

.dsgal-btn{
  height:30px;padding:0 11px;border-radius:7px;border:1px solid var(--dscf-border);
  background:var(--dscf-surface-2);color:var(--dscf-text);font:inherit;font-size:12px;font-weight:500;
  cursor:pointer;display:inline-flex;align-items:center;justify-content:center;gap:6px;white-space:nowrap;
  transition:border-color .14s,background .14s,color .14s,opacity .14s
}
.dsgal-btn:hover:not(:disabled){border-color:var(--dscf-border-hi);background:var(--dscf-hover)}
.dsgal-btn:disabled{opacity:.48;cursor:not-allowed}
.dsgal-btn-sm{height:25px;padding:0 8px;font-size:11.5px;border-radius:6px}
.dsgal-btn-pri{
  background:var(--dscf-accent);border-color:transparent;color:#fff;font-weight:600;
  box-shadow:0 2px 10px rgba(139,124,248,.28)
}
.dsgal-btn-pri:hover:not(:disabled){background:var(--dscf-accent-hi);border-color:transparent}
.dsgal-btn-pri.is-running{animation:dsgalPulse 1.5s ease-in-out infinite}
.dsgal-btn-danger{color:#f87171;border-color:rgba(248,113,113,.3);background:rgba(248,113,113,.08)}
.dsgal-btn-danger:hover:not(:disabled){background:rgba(248,113,113,.16);border-color:rgba(248,113,113,.5)}
@keyframes dsgalPulse{0%,100%{box-shadow:0 0 0 0 rgba(139,124,248,.45)}50%{box-shadow:0 0 0 6px rgba(139,124,248,0)}}

.dsgal-input,.dsgal-textarea{
  border-radius:7px;border:1px solid var(--dscf-border);background:var(--dscf-input);
  color:var(--dscf-text);font:inherit;font-size:12px;outline:none;transition:border-color .14s
}
.dsgal-input{height:30px;padding:0 10px}
.dsgal-textarea{padding:8px 10px;line-height:1.5;resize:vertical;width:100%}
.dsgal-input:focus,.dsgal-textarea:focus{border-color:var(--dscf-accent)}
.dsgal-input::placeholder,.dsgal-textarea::placeholder{color:var(--dscf-text-mute)}

.dscf-sel-wrap{position:relative;display:inline-block}
.dscf-sel-btn{
  height:30px;min-width:110px;max-width:260px;padding:0 10px;border-radius:7px;
  border:1px solid var(--dscf-border);background:var(--dscf-input);color:var(--dscf-text);
  font:inherit;font-size:12px;font-weight:500;cursor:pointer;display:flex;align-items:center;
  justify-content:space-between;gap:8px;white-space:nowrap;transition:border-color .14s
}
.dscf-sel-btn:hover,.dscf-sel-btn.is-open{border-color:var(--dscf-border-hi)}
.dscf-sel-label{overflow:hidden;text-overflow:ellipsis;white-space:nowrap;display:inline-flex;align-items:center;gap:5px}
.dscf-sel-prefix{color:var(--dscf-text-mute);font-size:11px;font-weight:400}
.dscf-sel-pop{
  position:absolute;top:calc(100% + 5px);min-width:100%;width:max-content;max-width:300px;max-height:280px;
  overflow-y:auto;padding:4px;border-radius:9px;background:var(--dscf-popover);
  border:1px solid var(--dscf-border-hi);box-shadow:0 14px 36px rgba(0,0,0,.62);z-index:500
}
.dscf-sel-opt{
  width:100%;padding:7px 9px;border:none;border-radius:6px;background:transparent;color:var(--dscf-text-dim);
  font:inherit;font-size:12px;text-align:left;cursor:pointer;display:flex;align-items:center;
  justify-content:space-between;gap:10px;white-space:nowrap
}
.dscf-sel-opt:hover{background:var(--dscf-hover);color:var(--dscf-text)}
.dscf-sel-opt.is-sel{background:var(--dscf-accent-soft);color:var(--dscf-text);font-weight:600}

.dsgal-chip{
  display:inline-flex;align-items:center;gap:5px;height:24px;padding:0 9px;border-radius:6px;
  background:var(--dscf-surface-2);border:1px solid var(--dscf-border);color:var(--dscf-text-dim);font-size:11.5px;white-space:nowrap
}
.dsgal-chip-btn{cursor:pointer;font:inherit;transition:border-color .14s,color .14s,background .14s}
.dsgal-chip-btn:hover{border-color:var(--dscf-border-hi);color:var(--dscf-text)}
.dsgal-chip-btn.is-on{background:var(--dscf-accent-soft);border-color:rgba(139,124,248,.45);color:var(--dscf-accent-hi)}
.dsgal-toast{
  position:absolute;top:12px;left:50%;transform:translateX(-50%);z-index:80;padding:6px 14px;border-radius:99px;
  background:var(--dscf-popover);border:1px solid var(--dscf-border-hi);box-shadow:0 8px 24px rgba(0,0,0,.45);
  font-size:12px;display:flex;align-items:center;gap:8px;max-width:min(540px,86vw);pointer-events:auto
}
.dsgal-toast.is-err{border-color:rgba(248,113,113,.55);color:#fca5a5}

.dscf-canvas-wrap{flex:1;min-height:0;display:flex;position:relative;overflow:hidden}
.dscf-canvas-viewport{
  flex:1;min-width:0;min-height:0;position:relative;overflow:hidden;
  background-color:var(--dscf-bg);background-image:radial-gradient(var(--dscf-dot) 1.25px,transparent 1.25px);
  user-select:none
}
.dscf-canvas-world{position:absolute;left:0;top:0;transform-origin:0 0;width:1px;height:1px}
.dscf-wire-svg{position:absolute;left:-2000px;top:-2000px;width:6000px;height:6000px;pointer-events:none;overflow:visible}
.dscf-wire-glow{fill:none;stroke-width:5;opacity:.16;stroke-linecap:round}
.dscf-wire-line{fill:none;stroke-width:2.1;stroke-linecap:round;transition:opacity .18s}
.dscf-wire-flow{fill:none;stroke-width:2.2;stroke-dasharray:6 7;animation:dscfDash 1.1s linear infinite}
@keyframes dscfDash{to{stroke-dashoffset:-26}}

.dscf-node{
  position:absolute;border-radius:11px;background:var(--dscf-node);border:1px solid var(--dscf-border);
  box-shadow:0 10px 28px rgba(0,0,0,.4);display:flex;flex-direction:column;transition:box-shadow .2s,border-color .2s,opacity .2s
}
.dscf-node.is-bypassed{opacity:.52;border-style:dashed}
.dscf-node.is-selected{border-color:var(--dscf-accent-hi);box-shadow:0 0 0 1.5px var(--dscf-accent),0 12px 30px rgba(0,0,0,.48)}
.dscf-node.is-running{border-color:var(--dscf-accent);box-shadow:0 0 0 1px var(--dscf-accent),0 0 28px rgba(139,124,248,.34)}
.dscf-node.is-reroute{border-radius:99px;background:var(--dscf-surface-2)}
.dscf-edge-hit{fill:none;stroke:transparent;stroke-width:14;cursor:pointer;pointer-events:stroke}
.dscf-edge-del{
  width:18px;height:18px;border-radius:50%;background:var(--dscf-popover);border:1px solid var(--dscf-border-hi);
  color:#f87171;display:flex;align-items:center;justify-content:center;cursor:pointer;box-shadow:0 2px 8px rgba(0,0,0,.55);
  position:absolute;transform:translate(-50%,-50%);z-index:12;font-size:11px;line-height:1;padding:0
}
.dscf-edge-del:hover{background:#f87171;color:#fff;border-color:#f87171}
.dscf-select-box{
  position:absolute;border:1.5px solid var(--dscf-accent-hi);background:rgba(139,124,248,.12);
  border-radius:4px;pointer-events:none;z-index:25
}
.dscf-port{
  width:12px;height:12px;border-radius:50%;border:2px solid var(--dscf-node);position:absolute;top:5px;
  cursor:crosshair;transition:transform .12s,box-shadow .12s,opacity .12s;z-index:4
}
.dscf-port:hover{transform:scale(1.38)}
.dscf-port.is-snap-target{transform:scale(1.52);box-shadow:0 0 0 4px rgba(255,255,255,.28)}
.dscf-port.is-dimmed{opacity:.26;cursor:not-allowed}
.dscf-port-in{left:-6px}
.dscf-port-out{right:-6px}
.dscf-group-box{
  position:absolute;border-radius:14px;border:1.5px dashed rgba(255,255,255,.18);
  display:flex;flex-direction:column;justify-content:space-between;pointer-events:none
}
.dscf-group-head{
  padding:5px 10px;font-size:11.5px;font-weight:600;letter-spacing:.02em;display:flex;align-items:center;
  justify-content:space-between;gap:6px;cursor:grab;pointer-events:auto;border-radius:13px 13px 0 0
}
.dscf-group-resize{
  position:absolute;right:2px;bottom:2px;width:14px;height:14px;cursor:nwse-resize;pointer-events:auto;
  opacity:.45;border-right:2px solid currentColor;border-bottom:2px solid currentColor;border-radius:0 0 8px 0
}
.dscf-quick-menu{
  position:absolute;z-index:65;width:236px;max-height:310px;overflow-y:auto;padding:6px;border-radius:10px;
  background:var(--dscf-popover);border:1px solid var(--dscf-border-hi);box-shadow:0 16px 40px rgba(0,0,0,.68);
  display:flex;flex-direction:column;gap:3px
}
.dscf-ref-strip{
  display:flex;align-items:center;gap:5px;flex-wrap:wrap;padding:5px 7px;border-radius:7px;
  background:var(--dscf-input);border:1px solid var(--dscf-border);font-size:11px
}
.dscf-ref-thumb{
  width:28px;height:28px;border-radius:5px;object-fit:cover;border:1px solid var(--dscf-border-hi);flex:none
}
.dscf-node-mini-res{
  height:110px;border-radius:7px;background:#090a0e;border:1px solid var(--dscf-border);
  overflow:hidden;display:flex;align-items:center;justify-content:center;position:relative
}
.dscf-node-mini-res img,.dscf-node-mini-res video{width:100%;height:100%;object-fit:contain;display:block}
.dscf-node-status{
  display:inline-flex;align-items:center;gap:4px;font-size:10px;padding:1px 6px;border-radius:99px;font-weight:600
}
.dscf-node-head{
  height:34px;padding:0 10px;background:var(--dscf-node-head);border-bottom:1px solid var(--dscf-border);
  border-radius:10px 10px 0 0;display:flex;align-items:center;justify-content:space-between;gap:8px;cursor:grab
}
.dscf-node-head:active{cursor:grabbing}
.dscf-node-title{display:flex;align-items:center;gap:7px;font-size:12px;font-weight:600;color:var(--dscf-text)}
.dscf-node-dot{width:8px;height:8px;border-radius:50%;flex:none}
.dscf-slots{padding:6px 0 2px;display:flex;flex-direction:column}
.dscf-slot-row{height:22px;padding:0 10px;display:flex;align-items:center;justify-content:space-between;font-size:10.5px;letter-spacing:.03em;color:var(--dscf-text-mute);position:relative}
.dscf-slot-in,.dscf-slot-out{display:flex;align-items:center;gap:6px}
.dscf-port{
  width:10px;height:10px;border-radius:50%;border:2px solid var(--dscf-node);position:absolute;top:6px;
  cursor:pointer;transition:transform .14s
}
.dscf-port:hover{transform:scale(1.3)}
.dscf-port-in{left:-5px}
.dscf-port-out{right:-5px}
.dscf-node-body{padding:8px 11px 11px;display:flex;flex-direction:column;gap:8px;user-select:text}
.dscf-row{display:flex;align-items:center;gap:6px;flex-wrap:wrap}
.dscf-ratio-grid{display:grid;grid-template-columns:repeat(5,1fr);gap:4px}
.dscf-ratio-btn{
  height:28px;border-radius:6px;border:1px solid var(--dscf-border);background:var(--dscf-input);
  color:var(--dscf-text-dim);font:inherit;font-size:11px;cursor:pointer;display:flex;align-items:center;justify-content:center;gap:4px
}
.dscf-ratio-btn:hover{border-color:var(--dscf-border-hi);color:var(--dscf-text)}
.dscf-ratio-btn.is-on{background:var(--dscf-accent-soft);border-color:var(--dscf-accent);color:var(--dscf-text);font-weight:600}
.dscf-dropzone{
  height:112px;border-radius:8px;border:1px dashed var(--dscf-border-hi);background:var(--dscf-input);
  display:flex;align-items:center;justify-content:center;gap:10px;padding:8px;cursor:pointer;overflow:hidden;position:relative
}
.dscf-dropzone:hover{border-color:var(--dscf-accent)}
.dscf-dropzone img{width:100%;height:100%;object-fit:contain;border-radius:6px}
.dscf-preview-box{
  min-height:208px;max-height:280px;border-radius:8px;background:#090a0e;border:1px solid var(--dscf-border);
  display:flex;align-items:center;justify-content:center;overflow:hidden;position:relative
}
.dscf-preview-box img,.dscf-preview-box video{width:100%;max-height:278px;object-fit:contain;display:block}
.dscf-preview-2x{display:grid;grid-template-columns:repeat(2,1fr);gap:4px;width:100%;padding:4px}
.dscf-preview-2x img{height:126px;width:100%;object-fit:cover;border-radius:5px;cursor:pointer}

.dscf-hud-br{
  position:absolute;right:14px;bottom:14px;z-index:15;display:flex;align-items:center;gap:4px;
  padding:4px;border-radius:10px;background:var(--dscf-surface);border:1px solid var(--dscf-border);
  box-shadow:0 8px 24px rgba(0,0,0,.42)
}
.dscf-hud-bl{
  position:absolute;left:14px;bottom:14px;z-index:15;padding:6px;border-radius:10px;
  background:var(--dscf-surface);border:1px solid var(--dscf-border);box-shadow:0 8px 24px rgba(0,0,0,.42)
}
.dscf-canvas-tophud{
  position:absolute;left:14px;top:12px;z-index:22;display:flex;align-items:center;gap:5px;flex-wrap:wrap;
  padding:4px;border-radius:10px;background:var(--dscf-surface);border:1px solid var(--dscf-border);
  box-shadow:0 8px 24px rgba(0,0,0,.36)
}
.dscf-palette-pop{
  position:absolute;left:14px;top:52px;z-index:45;width:248px;padding:7px;border-radius:10px;
  background:var(--dscf-popover);border:1px solid var(--dscf-border-hi);box-shadow:0 14px 36px rgba(0,0,0,.62);
  display:flex;flex-direction:column;gap:4px
}
.dscf-palette-item{
  width:100%;padding:6px 8px;border:1px solid transparent;border-radius:7px;background:transparent;color:var(--dscf-text);
  font:inherit;font-size:12px;cursor:pointer;display:flex;align-items:center;justify-content:space-between;gap:8px;text-align:left
}
.dscf-palette-item:hover{background:var(--dscf-hover);border-color:var(--dscf-border)}
.dscf-palette-item.is-on{background:var(--dscf-accent-soft);border-color:rgba(139,124,248,.35)}
.dscf-group-box{
  position:absolute;border-radius:14px;border:1px dashed rgba(255,255,255,.14);pointer-events:none;
  display:flex;flex-direction:column;justify-content:flex-start
}
.dscf-group-label{
  padding:5px 10px;font-size:11px;font-weight:600;letter-spacing:.03em;opacity:.85;display:inline-flex;align-items:center;gap:6px
}
.dscf-style-row{display:flex;flex-wrap:wrap;gap:4px}
.dscf-style-chip{
  height:22px;padding:0 7px;border-radius:5px;border:1px solid var(--dscf-border);background:var(--dscf-input);
  color:var(--dscf-text-dim);font:inherit;font-size:11px;cursor:pointer;display:inline-flex;align-items:center;gap:4px
}
.dscf-style-chip:hover{border-color:var(--dscf-border-hi);color:var(--dscf-text)}
.dscf-style-chip.is-on{background:var(--dscf-accent-soft);border-color:var(--dscf-accent);color:var(--dscf-accent-hi);font-weight:600}
.dscf-compare-box{
  position:relative;height:186px;border-radius:8px;overflow:hidden;border:1px solid var(--dscf-border);
  background:#090a0e;cursor:ew-resize;user-select:none
}
.dscf-compare-box img{position:absolute;inset:0;width:100%;height:100%;object-fit:contain;pointer-events:none}
.dscf-compare-line{position:absolute;top:0;bottom:0;width:2px;background:#fff;box-shadow:0 0 8px rgba(0,0,0,.8);pointer-events:none}
.dscf-compare-knob{
  position:absolute;top:50%;transform:translate(-50%,-50%);width:22px;height:22px;border-radius:50%;
  background:var(--dscf-accent);border:2px solid #fff;box-shadow:0 2px 8px rgba(0,0,0,.55);pointer-events:none
}
.dscf-compare-tag{
  position:absolute;top:6px;padding:1px 6px;border-radius:4px;background:rgba(10,11,16,.78);border:1px solid rgba(255,255,255,.15);
  font-size:10px;color:#eceef4;pointer-events:none
}
.dscf-note-node{border-color:rgba(251,191,36,.38)}
.dscf-err-callout{
  padding:7px 9px;border-radius:7px;background:rgba(248,113,113,.09);border:1px solid rgba(248,113,113,.36);
  color:#fca5a5;font-size:11px;line-height:1.45;display:flex;flex-direction:column;gap:5px
}
.dscf-canvas-rail{
  width:240px;flex:none;background:var(--dscf-surface);border-left:1px solid var(--dscf-border);
  display:flex;flex-direction:column;min-height:0
}
.dscf-rail-head{
  min-height:36px;padding:4px 9px;border-bottom:1px solid var(--dscf-border);display:flex;align-items:center;
  justify-content:space-between;gap:4px;font-size:12px;font-weight:600
}
.dscf-hist-list{flex:1;overflow-y:auto;padding:8px;display:flex;flex-direction:column;gap:6px}
.dscf-hist-row{
  padding:7px 8px;border-radius:8px;border:1px solid var(--dscf-border);background:var(--dscf-node);
  display:flex;flex-direction:column;gap:4px;font-size:11px
}
.dscf-rail-list{flex:1;overflow-y:auto;padding:8px;display:grid;grid-template-columns:repeat(2,1fr);gap:6px;align-content:start}
.dscf-mini-card{
  position:relative;aspect-ratio:1/1;border-radius:7px;overflow:hidden;border:1px solid var(--dscf-border);
  background:#090a0e;cursor:pointer
}
.dscf-mini-card:hover{border-color:var(--dscf-accent)}
.dscf-mini-card img,.dscf-mini-card video{width:100%;height:100%;object-fit:cover;display:block}
.dscf-mini-act{position:absolute;right:4px;bottom:4px;left:4px;opacity:0;transition:opacity .12s;display:flex;justify-content:flex-end;gap:3px}
.dscf-mini-card:hover .dscf-mini-act{opacity:1}

.dsgal-pane{flex:1;min-height:0;display:flex;overflow:hidden}
.dsgal-pane-main{flex:1;min-width:0;min-height:0;overflow-y:auto;padding:14px 18px 36px;display:flex;flex-direction:column;gap:12px}
.dsgal-toolbar{
  display:flex;flex-wrap:wrap;align-items:center;justify-content:space-between;gap:8px;
  padding:8px 10px;border-radius:10px;background:var(--dscf-surface);border:1px solid var(--dscf-border)
}
.dsgal-grid{display:grid;grid-template-columns:repeat(auto-fill,minmax(196px,1fr));gap:12px}
.dsgal-card{
  position:relative;border-radius:10px;overflow:hidden;border:1px solid var(--dscf-border);background:var(--dscf-node);
  cursor:pointer;display:flex;flex-direction:column;transition:transform .12s,border-color .14s,box-shadow .14s
}
.dsgal-card:hover{transform:translateY(-2px);border-color:var(--dscf-border-hi)}
.dsgal-card.is-sel{border-color:var(--dscf-accent);box-shadow:0 0 0 1px var(--dscf-accent)}
.dsgal-thumb{position:relative;width:100%;aspect-ratio:1/1;background:#090a0e;overflow:hidden}
.dsgal-thumb img,.dsgal-thumb video{width:100%;height:100%;object-fit:cover;display:block}
.dsgal-card-top{position:absolute;top:7px;right:7px;display:flex;gap:4px;opacity:0;transition:opacity .14s}
.dsgal-card:hover .dsgal-card-top,.dsgal-card:focus-within .dsgal-card-top,.dsgal-fav-active{opacity:1}
.dsgal-ibtn{
  width:26px;height:26px;border-radius:7px;border:1px solid rgba(255,255,255,.14);background:rgba(12,13,18,.78);
  color:#f4f4f5;cursor:pointer;display:inline-flex;align-items:center;justify-content:center;backdrop-filter:blur(6px)
}
.dsgal-ibtn:hover{background:rgba(12,13,18,.96);border-color:rgba(255,255,255,.32)}
.dsgal-badge{
  position:absolute;left:7px;bottom:7px;padding:2px 6px;border-radius:5px;background:rgba(12,13,18,.78);
  border:1px solid rgba(255,255,255,.1);color:#eceef4;font-size:10.5px;display:inline-flex;align-items:center;gap:4px;backdrop-filter:blur(6px)
}
.dsgal-cap{padding:7px 9px;font-size:11.5px;line-height:1.4;color:var(--dscf-text-dim);white-space:nowrap;overflow:hidden;text-overflow:ellipsis}

.dsgal-inspector{
  width:316px;flex:none;background:var(--dscf-surface);border-left:1px solid var(--dscf-border);
  overflow-y:auto;padding:12px;display:flex;flex-direction:column;gap:10px
}
@media (max-width:960px){.dsgal-inspector,.dscf-canvas-rail{display:none}}
.dsgal-insp-media{border-radius:9px;overflow:hidden;background:#090a0e;border:1px solid var(--dscf-border);aspect-ratio:4/3;display:flex;align-items:center;justify-content:center}
.dsgal-insp-media img,.dsgal-insp-media video{width:100%;height:100%;object-fit:contain}
.dsgal-card-box{
  border:1px solid var(--dscf-border);border-radius:11px;padding:13px;background:var(--dscf-node);
  display:flex;flex-direction:column;gap:9px
}
.dsgal-prompt-pre{
  padding:9px 10px;border-radius:7px;background:var(--dscf-input);border:1px solid var(--dscf-border);
  font-size:12px;line-height:1.5;max-height:150px;overflow-y:auto;white-space:pre-wrap;word-break:break-word;color:var(--dscf-text)
}

.dsgal-lb{position:fixed;inset:0;z-index:9999;background:rgba(7,8,12,.88);backdrop-filter:blur(8px);display:flex;align-items:center;justify-content:center;padding:18px}
.dsgal-lb-box{width:min(1200px,96vw);height:min(88vh,860px);background:#121318;color:#eceef4;border-radius:14px;overflow:hidden;display:grid;grid-template-columns:1fr 330px;border:1px solid #2b2e3b}
@media (max-width:860px){.dsgal-lb-box{grid-template-columns:1fr;grid-template-rows:1fr auto;height:92vh}}
.dsgal-lb-stage{position:relative;background:#08090c;display:flex;align-items:center;justify-content:center;overflow:hidden;user-select:none}
.dsgal-lb-stage img,.dsgal-lb-stage video{max-width:94%;max-height:94%;object-fit:contain}
.dsgal-lb-side{padding:15px;overflow-y:auto;display:flex;flex-direction:column;gap:11px;border-left:1px solid #252733;background:#14151b}
.dsgal-zoombar{position:absolute;bottom:14px;left:50%;transform:translateX(-50%);display:flex;align-items:center;gap:4px;padding:4px 8px;border-radius:99px;background:rgba(16,17,22,.85);border:1px solid rgba(255,255,255,.12);color:#eceef4;font-size:12px}
.dscf-tpl-box{
  width:min(980px,95vw);height:min(82vh,760px);background:var(--dscf-surface);color:var(--dscf-text);
  border-radius:14px;border:1px solid var(--dscf-border-hi);box-shadow:0 22px 54px rgba(0,0,0,.65);
  display:flex;flex-direction:column;overflow:hidden
}
.dscf-tpl-head{
  padding:12px 16px;border-bottom:1px solid var(--dscf-border);background:var(--dscf-node-head);
  display:flex;flex-wrap:wrap;align-items:center;justify-content:space-between;gap:10px
}
.dscf-tpl-body{flex:1;min-height:0;overflow-y:auto;padding:14px 16px;display:flex;flex-direction:column;gap:12px}
.dscf-tpl-grid{display:grid;grid-template-columns:repeat(auto-fill,minmax(272px,1fr));gap:10px}
.dscf-tpl-card{
  padding:12px;border-radius:10px;border:1px solid var(--dscf-border);background:var(--dscf-node);
  display:flex;flex-direction:column;gap:7px;transition:border-color .15s,transform .12s
}
.dscf-tpl-card:hover{border-color:var(--dscf-accent);transform:translateY(-1px)}
.dscf-tpl-card.is-cur{border-color:var(--dscf-accent);box-shadow:0 0 0 1px var(--dscf-accent-soft)}
.dscf-tpl-badge{
  font-size:10.5px;padding:1px 6px;border-radius:5px;background:var(--dscf-accent-soft);color:var(--dscf-accent-hi);
  border:1px solid rgba(139,124,248,.3);white-space:nowrap
}
`

    function ensureGalleryStyles() {
      if (typeof document === 'undefined' || !document.head) return
      const existing = typeof document.getElementById === 'function' ? document.getElementById(GALLERY_STYLE_ID) : null
      if (existing) {
        if (existing.textContent !== GALLERY_CSS) existing.textContent = GALLERY_CSS
        return
      }
      const s = document.createElement('style')
      s.id = GALLERY_STYLE_ID
      s.textContent = GALLERY_CSS
      document.head.appendChild(s)
    }

    function StudioIcon({ name, size = 15, filled = false }) {
      const p = {
        nodes: [h('rect', { x: 2.5, y: 3.5, width: 7, height: 6, rx: 1.5 }), h('rect', { x: 14.5, y: 3.5, width: 7, height: 6, rx: 1.5 }), h('rect', { x: 8.5, y: 14.5, width: 7, height: 6, rx: 1.5 }), h('path', { d: 'M9.5 6.5h5M6 9.5v2.5c0 1.4 1.1 2.5 2.5 2.5M18 9.5v2.5c0 1.4-1.1 2.5-2.5 2.5' })],
        grid: [h('rect', { x: 3, y: 3, width: 7.5, height: 7.5, rx: 1.5 }), h('rect', { x: 13.5, y: 3, width: 7.5, height: 7.5, rx: 1.5 }), h('rect', { x: 3, y: 13.5, width: 7.5, height: 7.5, rx: 1.5 }), h('rect', { x: 13.5, y: 13.5, width: 7.5, height: 7.5, rx: 1.5 })],
        sparkles: [h('path', { d: 'M12 3l1.7 4.3L18 9l-4.3 1.7L12 15l-1.7-4.3L6 9l4.3-1.7L12 3z' }), h('path', { d: 'M18.5 14.5l.8 2 2 .8-2 .8-.8 2-.8-2-2-.8 2-.8.8-2z' })],
        layers: [h('path', { d: 'M12 3l9 4.5-9 4.5-9-4.5L12 3z' }), h('path', { d: 'M3 12l9 4.5 9-4.5' }), h('path', { d: 'M3 16.5L12 21l9-4.5' })],
        film: [h('rect', { x: 3, y: 4, width: 18, height: 16, rx: 2 }), h('path', { d: 'M7 4v16M17 4v16M3 12h18' })],
        play: [h('polygon', { points: '6 4 20 12 6 20 6 4', fill: 'currentColor', stroke: 'none' })],
        plus: [h('path', { d: 'M12 5v14M5 12h14' })],
        minus: [h('path', { d: 'M5 12h14' })],
        fit: [h('path', { d: 'M4 9V4h5M20 9V4h-5M4 15v5h5M20 15v5h-5' })],
        star: [h('polygon', { points: '12 2.8 14.9 8.7 21.4 9.6 16.7 14.2 17.8 20.6 12 17.6 6.2 20.6 7.3 14.2 2.6 9.6 9.1 8.7 12 2.8', fill: filled ? '#fbbf24' : 'none', stroke: filled ? '#fbbf24' : 'currentColor' })],
        image: [h('rect', { x: 3, y: 4, width: 18, height: 16, rx: 2 }), h('circle', { cx: 8.5, cy: 9, r: 1.5 }), h('path', { d: 'M21 16l-5-5-9 9' })],
        video: [h('rect', { x: 2.5, y: 5.5, width: 13.5, height: 13, rx: 2 }), h('path', { d: 'M16 10l5.5-3.2v10.4L16 14' })],
        copy: [h('rect', { x: 9, y: 9, width: 11, height: 11, rx: 2 }), h('path', { d: 'M5 15H4a1.5 1.5 0 01-1.5-1.5V4.5A1.5 1.5 0 014 3h9a1.5 1.5 0 011.5 1.5V5.5' })],
        download: [h('path', { d: 'M12 4v11m0 0l-4-4m4 4l4-4M4 19.5h16' })],
        folder: [h('path', { d: 'M3 6.5A1.5 1.5 0 014.5 5h4.2l2 2h8.8A1.5 1.5 0 0121 8.5v9A1.5 1.5 0 0119.5 19h-15A1.5 1.5 0 013 17.5v-11z' })],
        trash: [h('path', { d: 'M4 6.5h16M9.5 6.5V4.2h5v2.3M7 6.5l1 13h8l1-13' })],
        close: [h('path', { d: 'M6 6l12 12M18 6L6 18' })],
        chevron: [h('path', { d: 'M6 9.5l6 5.5 6-5.5' })],
        check: [h('path', { d: 'M5 12.5l4.5 4.5L19 7' })],
        upload: [h('path', { d: 'M12 16V5m0 0l-4 4m4-4l4 4M4 19.5h16' })],
        refresh: [h('path', { d: 'M20 11a8 8 0 10-2.1 5.4M20 4.5V11h-6.5' })],
        eye: [h('path', { d: 'M2.5 12s3.5-6 9.5-6 9.5 6 9.5 6-3.5 6-9.5 6-9.5-6-9.5-6z' }), h('circle', { cx: 12, cy: 12, r: 2.5 })],
        eyeOff: [h('path', { d: 'M3 3l18 18M10.5 6.2A9.8 9.8 0 0121.5 12s-1.5 2.6-4.2 4.4M6.5 6.8C4.1 8.4 2.5 12 2.5 12s3.5 6 9.5 6c1.5 0 2.9-.3 4.1-.9' })],
        hand: [h('path', { d: 'M18 11V6a1.5 1.5 0 00-3 0v4M15 5.5a1.5 1.5 0 00-3 0V11M12 6.5a1.5 1.5 0 00-3 0V12M9 11a1.5 1.5 0 00-3 0v3.5C6 18.5 8.5 21 12.5 21s6.5-2.5 6.5-6.5V11' })],
        pointer: [h('path', { d: 'M5 3.5l13 8-5.8 1.6-2.4 5.9L5 3.5z' })],
        sidebar: [h('rect', { x: 3, y: 4, width: 18, height: 16, rx: 2 }), h('path', { d: 'M15 4v16' })],
        search: [h('circle', { cx: 11, cy: 11, r: 6.5 }), h('path', { d: 'M16 16l4.5 4.5' })],
        pin: [h('path', { d: 'M15 4.5l4.5 4.5-3.2 1.8-2.3 4.7-2.8-2.8-5.7 5.8M11.2 12.7L7.5 9l4.7-2.3L15 4.5' })],
        glass: [h('rect', { x: 3, y: 4, width: 18, height: 16, rx: 3 }), h('path', { d: 'M8 10l4-3m-3 7l6-4.5' })],
        lock: [h('rect', { x: 5, y: 11, width: 14, height: 9, rx: 2 }), h('path', { d: 'M8 11V7a4 4 0 018 0v4' })],
        unlock: [h('rect', { x: 5, y: 11, width: 14, height: 9, rx: 2 }), h('path', { d: 'M8 11V7a4 4 0 017.4-2' })],
        split: [h('rect', { x: 3, y: 4, width: 18, height: 16, rx: 2 }), h('path', { d: 'M12 3v18M8 10l-2 2 2 2M16 10l2 2-2 2' })],
        ban: [h('circle', { cx: 12, cy: 12, r: 8.5 }), h('path', { d: 'M6 6l12 12' })],
        note: [h('path', { d: 'M5 4h14v11l-4 5H5V4z' }), h('path', { d: 'M15 15v5M9 9h6M9 13h4' })],
        history: [h('path', { d: 'M3 12a9 9 0 103-6.7L3 8M3 3.5V8h4.5M12 7.5V12l3 2' })],
        layout: [h('rect', { x: 3, y: 3, width: 7, height: 8, rx: 1.5 }), h('rect', { x: 14, y: 3, width: 7, height: 5, rx: 1.5 }), h('rect', { x: 14, y: 12, width: 7, height: 9, rx: 1.5 }), h('rect', { x: 3, y: 15, width: 7, height: 6, rx: 1.5 })],
        swap: [h('path', { d: 'M7 8h13m0 0l-3-3m3 3l-3 3M17 16H4m0 0l3-3m-3 3l3 3' })],
        undo: [h('path', { d: 'M9 14L4 9l5-5' }), h('path', { d: 'M4 9h10.5a5.5 5.5 0 010 11H11' })],
        redo: [h('path', { d: 'M15 14l5-5-5-5' }), h('path', { d: 'M20 9H9.5a5.5 5.5 0 000 11H13' })],
        group: [h('rect', { x: 3, y: 4, width: 18, height: 16, rx: 2, strokeDasharray: '3 2' }), h('path', { d: 'M7 9h10M7 13h6' })],
        bolt: [h('polygon', { points: '13 2 4 14 11 14 10 22 20 10 13 10 13 2' })],
      }[name] ?? []
      return h('svg', { width: size, height: size, viewBox: '0 0 24 24', fill: 'none', stroke: 'currentColor', strokeWidth: 1.75, strokeLinecap: 'round', strokeLinejoin: 'round', style: { flexShrink: 0 } }, ...p)
    }

    function AspectBox({ ratio }) {
      const dims = { '16:9': [13, 8], '9:16': [8, 13], '1:1': [11, 11], '4:3': [12, 9], '3:4': [9, 12] }[ratio] ?? [11, 11]
      return h('span', { style: { width: dims[0], height: dims[1], border: '1.4px solid currentColor', borderRadius: 2, display: 'inline-block', opacity: 0.85, flexShrink: 0 } })
    }

    function StudioSelect({ value, options, onChange, prefix, align = 'left', style, title }) {
      const [open, setOpen] = react.useState(false)
      const wrapRef = react.useRef(null)
      const active = (options || []).find(o => o.value === value) ?? options?.[0]

      react.useEffect(() => {
        if (!open || typeof document === 'undefined' || typeof document.addEventListener !== 'function') return undefined
        const onDown = e => {
          if (wrapRef.current && !wrapRef.current.contains?.(e.target)) setOpen(false)
        }
        const onKey = e => { if (e.key === 'Escape') setOpen(false) }
        document.addEventListener('mousedown', onDown, true)
        document.addEventListener('keydown', onKey, true)
        return () => {
          document.removeEventListener('mousedown', onDown, true)
          document.removeEventListener('keydown', onKey, true)
        }
      }, [open])

      return h('div', { ref: wrapRef, className: 'dscf-sel-wrap', style, 'data-stop-drag': '1' },
        h('button', {
          type: 'button',
          title,
          className: `dscf-sel-btn${open ? ' is-open' : ''}`,
          style: style?.width ? { width: '100%' } : undefined,
          onClick: e => { e.stopPropagation(); setOpen(v => !v) },
        },
        h('span', { className: 'dscf-sel-label' },
          prefix ? h('span', { className: 'dscf-sel-prefix' }, prefix) : null,
          h('span', null, active?.label ?? String(value ?? ''))),
        h(StudioIcon, { name: 'chevron', size: 13 })),
        open ? h('div', {
          className: 'dscf-sel-pop',
          style: align === 'right' ? { right: 0 } : { left: 0 },
        },
        ...(options || []).map(opt => h('button', {
          key: String(opt.value),
          type: 'button',
          className: `dscf-sel-opt${opt.value === value ? ' is-sel' : ''}`,
          onClick: e => {
            e.stopPropagation()
            setOpen(false)
            if (opt.value !== value) onChange?.(opt.value)
          },
        },
        h('span', null, opt.label),
        opt.value === value ? h(StudioIcon, { name: 'check', size: 13 }) : null))) : null)
    }

    function galleryMediaUrl(entry) {
      const p = entry?.local_path || entry?.localPath || entry?.items?.[0]?.localPath || entry?.items?.[0]?.local_path
      if (p) return `${MEDIA_ROUTE_PATH}?path=${encodeURIComponent(p)}`
      const u = entry?.url || entry?.items?.[0]?.url || ''
      if (/^https?:\/\//i.test(u)) return u
      return ''
    }

    async function fetchGalleryJson(url, opts = {}) {
      const res = await fetch(url, {
        cache: 'no-store',
        credentials: 'same-origin',
        ...opts,
        headers: { ...(opts.body ? { 'content-type': 'application/json' } : {}), ...(opts.headers ?? {}) },
      })
      const data = await res.json().catch(() => ({}))
      if (!res.ok || data?.ok === false) {
        throw new Error(data?.error || `HTTP ${res.status}`)
      }
      return data
    }

    function GallerySidebarIcon({ size = 16 }) {
      return h(StudioIcon, { name: 'nodes', size })
    }

    function GalleryLightbox({ items, index, onClose, onStep, onMutate, onReveal, onUseAsRef, onRemixPrompt, onSaveAsset, onNotice, onError }) {
      const item = items[index]
      const [zoom, setZoom] = react.useState(1)
      const [pan, setPan] = react.useState({ x: 0, y: 0 })
      const dragRef = react.useRef(null)
      const [deleteFile, setDeleteFile] = react.useState(false)
      const [confirmDel, setConfirmDel] = react.useState(false)
      const [assetName, setAssetName] = react.useState('')

      react.useEffect(() => {
        setZoom(1)
        setPan({ x: 0, y: 0 })
        setConfirmDel(false)
      }, [index, item?.id])

      react.useEffect(() => {
        if (typeof document === 'undefined' || typeof document.addEventListener !== 'function') return undefined
        const onKey = e => {
          if (e.key === 'Escape') onClose()
          else if (e.key === 'ArrowRight' && index < items.length - 1) onStep(index + 1)
          else if (e.key === 'ArrowLeft' && index > 0) onStep(index - 1)
          else if (e.key === '+' || e.key === '=') setZoom(z => Math.min(6, +(z * 1.2).toFixed(2)))
          else if (e.key === '-' || e.key === '_') setZoom(z => Math.max(0.5, +(z / 1.2).toFixed(2)))
          else if (e.key === '0') { setZoom(1); setPan({ x: 0, y: 0 }) }
        }
        document.addEventListener('keydown', onKey, true)
        return () => document.removeEventListener('keydown', onKey, true)
      }, [index, items.length, onClose, onStep])

      if (!item) return null
      const src = galleryMediaUrl(item)
      const localPath = item.local_path || item.localPath || item.items?.[0]?.localPath || ''
      const isVid = item.kind === 'video'

      return h('div', {
        className: 'dsgal-lb',
        role: 'dialog',
        'aria-modal': 'true',
        onMouseDown: e => { if (e.target === e.currentTarget) onClose() },
      },
      h('div', { className: 'dsgal-lb-box' },
        h('div', {
          className: 'dsgal-lb-stage',
          onWheel: isVid ? undefined : e => {
            e.preventDefault?.()
            const factor = e.deltaY < 0 ? 1.15 : 0.87
            setZoom(z => Math.min(6, Math.max(0.5, +(z * factor).toFixed(2))))
          },
          onMouseDown: isVid ? undefined : e => {
            if (zoom <= 1) return
            dragRef.current = { x: e.clientX - pan.x, y: e.clientY - pan.y }
          },
          onMouseMove: isVid ? undefined : e => {
            if (!dragRef.current) return
            setPan({ x: e.clientX - dragRef.current.x, y: e.clientY - dragRef.current.y })
          },
          onMouseUp: () => { dragRef.current = null },
          onMouseLeave: () => { dragRef.current = null },
        },
        index > 0 ? h('button', {
          type: 'button',
          className: 'dsgal-ibtn',
          style: { position: 'absolute', left: 14, top: '50%', transform: 'translateY(-50%) rotate(90deg)', zIndex: 2, width: 34, height: 34 },
          onClick: () => onStep(index - 1),
        }, h(StudioIcon, { name: 'chevron', size: 16 })) : null,
        isVid
          ? h('video', { src, controls: true, autoPlay: true, loop: true, playsInline: true })
          : h('img', {
            src,
            alt: item.prompt || item.id,
            draggable: false,
            onDoubleClick: () => { setZoom(z => (z > 1 ? 1 : 2)); setPan({ x: 0, y: 0 }) },
            style: { transform: `translate(${pan.x}px, ${pan.y}px) scale(${zoom})`, cursor: zoom > 1 ? 'grab' : 'zoom-in', transition: dragRef.current ? 'none' : 'transform 120ms ease' },
          }),
        index < items.length - 1 ? h('button', {
          type: 'button',
          className: 'dsgal-ibtn',
          style: { position: 'absolute', right: 14, top: '50%', transform: 'translateY(-50%) rotate(-90deg)', zIndex: 2, width: 34, height: 34 },
          onClick: () => onStep(index + 1),
        }, h(StudioIcon, { name: 'chevron', size: 16 })) : null,
        !isVid ? h('div', { className: 'dsgal-zoombar' },
          h('button', { type: 'button', className: 'dsgal-btn dsgal-btn-sm', onClick: () => setZoom(z => Math.max(0.5, +(z / 1.2).toFixed(2))) }, h(StudioIcon, { name: 'minus', size: 12 })),
          h('span', { style: { minWidth: 44, textAlign: 'center', cursor: 'pointer' }, onClick: () => { setZoom(1); setPan({ x: 0, y: 0 }) } }, `${Math.round(zoom * 100)}%`),
          h('button', { type: 'button', className: 'dsgal-btn dsgal-btn-sm', onClick: () => setZoom(z => Math.min(6, +(z * 1.2).toFixed(2))) }, h(StudioIcon, { name: 'plus', size: 12 }))) : null),

        h('div', { className: 'dsgal-lb-side' },
          h('div', { className: 'dscf-row', style: { justifyContent: 'space-between' } },
            h('strong', { style: { fontSize: 13.5, display: 'inline-flex', alignItems: 'center', gap: 6 } },
              h(StudioIcon, { name: isVid ? 'video' : 'image', size: 15 }),
              `${item.model || (isVid ? 'video' : 'image')}`),
            h('button', { type: 'button', className: 'dsgal-btn dsgal-btn-sm', onClick: onClose }, h(StudioIcon, { name: 'close', size: 13 }), '关闭')),
          item.prompt ? h('div', { className: 'dsgal-prompt-pre' }, item.prompt) : null,
          h('div', { style: { fontSize: 11.5, color: 'var(--dscf-text-dim)', display: 'flex', flexDirection: 'column', gap: 4 } },
            localPath ? h('span', { title: localPath, style: { wordBreak: 'break-all' } }, `路径: ${localPath}`) : null,
            item.created_at ? h('span', null, `时间: ${new Date(item.created_at * 1000).toLocaleString()}`) : null),
          h('div', { className: 'dscf-row' },
            h('button', { type: 'button', className: 'dsgal-btn dsgal-btn-sm', onClick: () => onMutate(item.id, { favorite: !item.favorite }) },
              h(StudioIcon, { name: 'star', size: 13, filled: Boolean(item.favorite) }), item.favorite ? '已收藏' : '收藏'),
            item.prompt ? h('button', { type: 'button', className: 'dsgal-btn dsgal-btn-sm', onClick: () => { try { navigator?.clipboard?.writeText(item.prompt); onNotice('已复制 Prompt') } catch {} } },
              h(StudioIcon, { name: 'copy', size: 13 }), '复制') : null,
            src ? h('a', { className: 'dsgal-btn dsgal-btn-sm', href: src, download: true, style: { textDecoration: 'none' } },
              h(StudioIcon, { name: 'download', size: 13 }), '下载') : null,
            localPath ? h('button', { type: 'button', className: 'dsgal-btn dsgal-btn-sm', onClick: () => onReveal(localPath) },
              h(StudioIcon, { name: 'folder', size: 13 }), '目录') : null),
          h('div', { style: { borderTop: '1px solid var(--dscf-border)', paddingTop: 10, display: 'flex', flexDirection: 'column', gap: 6 } },
            h('strong', { style: { fontSize: 12, color: 'var(--dscf-text-dim)' } }, '工作流联动'),
            item.prompt ? h('button', { type: 'button', className: 'dsgal-btn dsgal-btn-pri', onClick: () => { onRemixPrompt(item.prompt, item.model); onClose() } },
              h(StudioIcon, { name: 'refresh', size: 13 }), '填回画布节点微调') : null,
            !isVid && localPath ? h('button', { type: 'button', className: 'dsgal-btn', onClick: () => { onUseAsRef(localPath, 'image', item.prompt); onClose() } },
              h(StudioIcon, { name: 'image', size: 13 }), '喂入 LoadImage 改图') : null,
            !isVid && localPath ? h('button', { type: 'button', className: 'dsgal-btn', onClick: () => { onUseAsRef(localPath, 'video', item.prompt); onClose() } },
              h(StudioIcon, { name: 'video', size: 13 }), '以此图为首帧生视频') : null,
            localPath ? h('div', { className: 'dscf-row', style: { marginTop: 4 } },
              h('input', { className: 'dsgal-input', style: { flex: 1 }, placeholder: '资产名称（如 主角A）', value: assetName, onChange: e => setAssetName(e.target.value) }),
              h('button', { type: 'button', className: 'dsgal-btn', onClick: async () => { try { await onSaveAsset({ name: assetName.trim() || item.prompt?.slice(0, 16) || '参考素材', path: localPath, jobId: item.id }); setAssetName(''); onNotice('已固定到参考资产板') } catch (e) { onError(e.message) } } },
                h(StudioIcon, { name: 'pin', size: 13 }), '存资产')) : null),
          h('div', { style: { marginTop: 'auto', borderTop: '1px solid var(--dscf-border)', paddingTop: 10, display: 'flex', flexDirection: 'column', gap: 6 } },
            localPath ? h('label', { style: { fontSize: 11.5, display: 'flex', alignItems: 'center', gap: 6, cursor: 'pointer', color: 'var(--dscf-text-dim)' } },
              h('input', { type: 'checkbox', checked: deleteFile, onChange: e => setDeleteFile(e.target.checked) }), '连带删除磁盘原文件') : null,
            h('button', {
              type: 'button',
              className: 'dsgal-btn dsgal-btn-danger',
              onClick: async () => {
                if (!confirmDel) { setConfirmDel(true); return }
                await onMutate(item.id, { delete: true, deleteFile })
                onClose()
              },
            }, h(StudioIcon, { name: 'trash', size: 13 }), confirmDel ? '确认删除（再次点击执行）' : '从画廊移除')))))
    }

    function WorkflowTemplatesModal({ open, currentId, onClose, onApply }) {
      const [cat, setCat] = react.useState('all')
      const [q, setQ] = react.useState('')
      const [fillStarter, setFillStarter] = react.useState(true)

      react.useEffect(() => {
        if (!open || typeof document === 'undefined' || typeof document.addEventListener !== 'function') return undefined
        const onKey = e => { if (e.key === 'Escape') onClose?.() }
        document.addEventListener('keydown', onKey, true)
        return () => document.removeEventListener('keydown', onKey, true)
      }, [open, onClose])

      if (!open) return null
      const needle = q.trim().toLowerCase()
      const list = WORKFLOW_TEMPLATES.filter(w => {
        if (cat !== 'all' && w.cat !== cat) return false
        if (!needle) return true
        return `${w.label} ${w.desc || ''} ${w.badge || ''} ${w.model}`.toLowerCase().includes(needle)
      })

      return h('div', {
        className: 'dsgal-lb',
        role: 'dialog',
        'aria-modal': 'true',
        onMouseDown: e => { if (e.target === e.currentTarget) onClose?.() },
      },
      h('div', { className: 'dscf-tpl-box' },
        h('div', { className: 'dscf-tpl-head' },
          h('div', { className: 'dscf-row' },
            h(StudioIcon, { name: 'nodes', size: 16 }),
            h('strong', { style: { fontSize: 14 } }, `ComfyUI 工作流模板库 (${WORKFLOW_TEMPLATES.length})`),
            h('span', { className: 'dsgal-chip' }, '官方模板复刻')),
          h('div', { className: 'dscf-row' },
            h('label', { style: { fontSize: 11.5, display: 'inline-flex', alignItems: 'center', gap: 5, cursor: 'pointer', color: 'var(--dscf-text-dim)' } },
              h('input', { type: 'checkbox', checked: fillStarter, onChange: e => setFillStarter(e.target.checked) }),
              '同时填入工作流示例提示词'),
            h('div', { style: { position: 'relative', display: 'inline-flex', alignItems: 'center' } },
              h('span', { style: { position: 'absolute', left: 9, color: 'var(--dscf-text-mute)', pointerEvents: 'none', display: 'inline-flex' } },
                h(StudioIcon, { name: 'search', size: 13 })),
              h('input', {
                className: 'dsgal-input',
                style: { width: 190, paddingLeft: 28, height: 28 },
                placeholder: '搜索模板（如 转面 / 抠图）…',
                value: q,
                onChange: e => setQ(e.target.value),
              })),
            h('button', { type: 'button', className: 'dsgal-btn dsgal-btn-sm', onClick: onClose },
              h(StudioIcon, { name: 'close', size: 12 }), '关闭'))),
        h('div', { style: { padding: '8px 16px', borderBottom: '1px solid var(--dscf-border)', display: 'flex', flexWrap: 'wrap', gap: 6, background: 'var(--dscf-surface-2)' } },
          COMFY_TEMPLATE_CATS.map(c => h('button', {
            key: c.id,
            type: 'button',
            className: `dsgal-chip dsgal-chip-btn${cat === c.id ? ' is-on' : ''}`,
            onClick: () => setCat(c.id),
          }, c.label))),
        h('div', { className: 'dscf-tpl-body' },
          list.length === 0
            ? h('div', { style: { textAlign: 'center', padding: 40, color: 'var(--dscf-text-mute)' } }, '没有匹配的 ComfyUI 工作流模板')
            : h('div', { className: 'dscf-tpl-grid' },
              list.map(w => h('div', { key: w.id, className: `dscf-tpl-card${currentId === w.id ? ' is-cur' : ''}` },
                h('div', { className: 'dscf-row', style: { justifyContent: 'space-between', alignItems: 'flex-start', flexWrap: 'nowrap' } },
                  h('strong', { style: { fontSize: 13, lineHeight: 1.35 } }, w.label),
                  h('span', { className: 'dscf-tpl-badge' }, w.badge || w.cat)),
                h('div', { style: { fontSize: 11.5, color: 'var(--dscf-text-dim)', lineHeight: 1.45, flex: 1 } }, w.desc),
                h('div', { className: 'dscf-style-row' },
                  h('span', { className: 'dsgal-chip', style: { height: 20, fontSize: 10.5, padding: '0 6px' } }, w.model),
                  w.aspect ? h('span', { className: 'dsgal-chip', style: { height: 20, fontSize: 10.5, padding: '0 6px' } }, w.aspect) : null,
                  w.useImage ? h('span', { className: 'dsgal-chip', style: { height: 20, fontSize: 10.5, padding: '0 6px', color: '#93c5fd' } }, '需参考图') : null,
                  w.useNegative ? h('span', { className: 'dsgal-chip', style: { height: 20, fontSize: 10.5, padding: '0 6px', color: '#fca5a5' } }, '负面约束') : null,
                  w.showCompare ? h('span', { className: 'dsgal-chip', style: { height: 20, fontSize: 10.5, padding: '0 6px', color: '#6ee7b7' } }, 'A/B对比') : null),
                h('button', {
                  type: 'button',
                  className: 'dsgal-btn dsgal-btn-pri dsgal-btn-sm',
                  style: { width: '100%', marginTop: 2 },
                  onClick: () => { onApply?.(w.id, { fillStarterPrompt: fillStarter }); onClose?.() },
                }, h(StudioIcon, { name: 'nodes', size: 12 }), '一键载入到画布')))))))
    }

    const MODEL_SELECT_OPTIONS = [
      { value: 'muse-image', label: 'Muse 生图 (muse-image)' },
      { value: 'muse-video', label: 'Muse 视频 (muse-video)' },
      { value: 'doubao-image', label: '豆包 Seedream (doubao-image)' },
      { value: 'doubao-video', label: '豆包 Seedance (doubao-video)' },
    ]

    function NodeCanvasWorkspace({
      graph, selectedNodeId, setSelectedNodeId,
      onUpdateGraph, onCommitSnapshot, onUndo, onRedo, canUndo, canRedo,
      onRunPipeline, onEnhanceNode, onSaveRecipeFromNode, onApplyRecipeNode, onCancelJob,
      onPickImageForNode, onDropImageFileForNode, onOpenImportJson, onImportWorkflowJson, onExportWorkflowJson, onOpenTemplates,
      onRemixJob, onRetryJob, onOpenLightboxByItem, onUseAsRef, onReveal, onSwitchTab, onShowNotice, onShowError,
      generating, activeJobs, jobs, renderableItems, previewEntry, setPreviewEntry, recipesData, slotDrafts, setSlotDrafts,
      assets, promptHistory, vpSyncSeq,
    }) {
      const viewportRef = react.useRef(null)
      const compareDragRef = react.useRef(null)
      const graphRef = react.useRef(graph)
      graphRef.current = graph

      const [vp, setVp] = react.useState(() => {
        try {
          const raw = localStorage.getItem(STUDIO_LAYOUT_KEY)
          const parsed = raw ? JSON.parse(raw) : null
          if (parsed?.vp && Number.isFinite(parsed.vp.zoom)) return parsed.vp
        } catch { /* ignore */ }
        return { x: 16, y: 12, zoom: 0.82 }
      })
      const vpRef = react.useRef(vp)
      vpRef.current = vp

      const [nodesLocked, setNodesLocked] = react.useState(false)
      const [showGroups, setShowGroups] = react.useState(true)
      const [showPalette, setShowPalette] = react.useState(false)
      const [toolMode, setToolMode] = react.useState('select')
      const [showRail, setShowRail] = react.useState(true)
      const [railTab, setRailTab] = react.useState('feed')
      const [selectedIds, setSelectedIds] = react.useState(() => new Set())
      const [selectedEdgeId, setSelectedEdgeId] = react.useState('')
      const [hoveredEdgeId, setHoveredEdgeId] = react.useState('')
      const [connecting, setConnecting] = react.useState(null)
      const [marquee, setMarquee] = react.useState(null)
      const [wireDropMenu, setWireDropMenu] = react.useState(null)
      const [canvasMenu, setCanvasMenu] = react.useState(null)
      const [editingNodeTitleId, setEditingNodeTitleId] = react.useState('')
      const [editingGroupId, setEditingGroupId] = react.useState('')
      const [historyMenuNodeId, setHistoryMenuNodeId] = react.useState('')

      const dragRef = react.useRef(null)
      const connRef = react.useRef(null)
      const marqueeRef = react.useRef(null)
      const rightDownRef = react.useRef(null)
      const lastCtxAtRef = react.useRef(0)
      const ctxTimerRef = react.useRef(null)
      const selectedIdsRef = react.useRef(selectedIds)
      selectedIdsRef.current = selectedIds

      const screenToWorld = (clientX, clientY) => {
        const rect = viewportRef.current?.getBoundingClientRect?.()
        const left = rect?.left ?? 0
        const top = rect?.top ?? 0
        const curVp = vpRef.current
        return {
          x: (clientX - left - curVp.x) / curVp.zoom,
          y: (clientY - top - curVp.y) / curVp.zoom,
          relX: clientX - left,
          relY: clientY - top,
        }
      }

      const fitCanvas = () => {
        const nodes = graphRef.current?.nodes || []
        const vw = viewportRef.current?.clientWidth || 980
        const vh = viewportRef.current?.clientHeight || 560
        if (!nodes.length) { setVp({ x: 20, y: 16, zoom: 0.85 }); return }
        let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity
        for (const n of nodes) {
          const w = Number(n.w) || NODE_DEFS[n.type]?.defaultW || 300
          const hgt = estimateNodeHeight(n)
          if (n.x < minX) minX = n.x
          if (n.y < minY) minY = n.y
          if (n.x + w > maxX) maxX = n.x + w
          if (n.y + hgt > maxY) maxY = n.y + hgt
        }
        const spanW = Math.max(240, maxX - minX + 80)
        const spanH = Math.max(200, maxY - minY + 90)
        const zoom = Math.min(1.05, Math.max(0.38, +Math.min((vw - 36) / spanW, (vh - 36) / spanH).toFixed(2)))
        setVp({
          x: Math.round((vw - spanW * zoom) / 2 - (minX - 40) * zoom),
          y: Math.round((vh - spanH * zoom) / 2 - (minY - 40) * zoom),
          zoom,
        })
      }

      react.useEffect(() => {
        try { localStorage.setItem(STUDIO_LAYOUT_KEY, JSON.stringify({ vp })) } catch { /* ignore */ }
      }, [vp])

      react.useEffect(() => {
        if (vpSyncSeq > 0) fitCanvas()
      }, [vpSyncSeq])

      const findSnapPort = (wx, wy, from) => {
        if (!from) return null
        const targetSide = from.side === 'out' ? 'in' : 'out'
        const thresh = Math.max(22, 26 / (vpRef.current.zoom || 1))
        let best = null
        let bestDist = Infinity
        for (const n of (graphRef.current?.nodes || [])) {
          if (n.id === from.nodeId) continue
          const def = NODE_DEFS[n.type]
          if (!def) continue
          const list = targetSide === 'in' ? def.inputs : def.outputs
          for (const slot of list) {
            const outType = from.side === 'out' ? from.type : slot.type
            const inType = from.side === 'out' ? slot.type : from.type
            if (!isPortCompatible(outType, inType)) continue
            const srcId = from.side === 'out' ? from.nodeId : n.id
            const dstId = from.side === 'out' ? n.id : from.nodeId
            if (wouldCreateCycle(graphRef.current?.edges, srcId, dstId)) continue
            const pos = getPortPosition(n, targetSide, slot.id)
            const dist = Math.hypot(wx - pos.x, wy - pos.y)
            if (dist <= thresh && dist < bestDist) {
              bestDist = dist
              best = { nodeId: n.id, slotId: slot.id, side: targetSide, type: slot.type, x: pos.x, y: pos.y }
            }
          }
        }
        return best
      }

      react.useEffect(() => {
        if (typeof window === 'undefined' || typeof window.addEventListener !== 'function') return undefined
        const onMove = e => {
          const d = dragRef.current
          if (d) {
            const curVp = vpRef.current
            if (d.type === 'pan') {
              setVp(cur => ({ ...cur, x: d.origX + (e.clientX - d.startX), y: d.origY + (e.clientY - d.startY) }))
            } else if (d.type === 'nodes') {
              const dx = Math.round((e.clientX - d.startX) / (curVp.zoom || 1))
              const dy = Math.round((e.clientY - d.startY) / (curVp.zoom || 1))
              onUpdateGraph(cur => ({
                ...cur,
                nodes: cur.nodes.map(n => (d.origins[n.id] ? { ...n, x: d.origins[n.id].x + dx, y: d.origins[n.id].y + dy } : n)),
              }), false)
            } else if (d.type === 'groupMove') {
              const dx = Math.round((e.clientX - d.startX) / (curVp.zoom || 1))
              const dy = Math.round((e.clientY - d.startY) / (curVp.zoom || 1))
              onUpdateGraph(cur => ({
                ...cur,
                groups: (cur.groups || []).map(g => (g.id === d.groupId ? { ...g, x: d.groupOrig.x + dx, y: d.groupOrig.y + dy } : g)),
                nodes: cur.nodes.map(n => (d.memberOrigins[n.id] ? { ...n, x: d.memberOrigins[n.id].x + dx, y: d.memberOrigins[n.id].y + dy } : n)),
              }), false)
            } else if (d.type === 'groupResize') {
              const dx = Math.round((e.clientX - d.startX) / (curVp.zoom || 1))
              const dy = Math.round((e.clientY - d.startY) / (curVp.zoom || 1))
              onUpdateGraph(cur => ({
                ...cur,
                groups: (cur.groups || []).map(g => (g.id === d.groupId ? { ...g, w: Math.max(220, d.origW + dx), h: Math.max(160, d.origH + dy) } : g)),
              }), false)
            } else if (d.type === 'compare' && compareDragRef.current?.el?.getBoundingClientRect) {
              const rect = compareDragRef.current.el.getBoundingClientRect()
              if (rect.width > 0) {
                const pct = Math.max(2, Math.min(98, Math.round(((e.clientX - rect.left) / rect.width) * 100)))
                const nid = compareDragRef.current.nodeId
                onUpdateGraph(cur => ({
                  ...cur,
                  nodes: cur.nodes.map(n => (n.id === nid ? { ...n, data: { ...n.data, split: pct } } : n)),
                }), false)
              }
            }
          }

          const c = connRef.current
          if (c) {
            const pt = screenToWorld(e.clientX, e.clientY)
            const snap = findSnapPort(pt.x, pt.y, c)
            const nextConn = { ...c, mouseWorld: { x: pt.x, y: pt.y }, snapTarget: snap }
            connRef.current = nextConn
            setConnecting(nextConn)
          }

          const m = marqueeRef.current
          if (m) {
            const pt = screenToWorld(e.clientX, e.clientY)
            const nextM = { ...m, endX: pt.relX, endY: pt.relY, endWX: pt.x, endWY: pt.y }
            marqueeRef.current = nextM
            setMarquee(nextM)
          }
        }

        const onUp = e => {
          dragRef.current = null
          compareDragRef.current = null

          const c = connRef.current
          if (c) {
            connRef.current = null
            setConnecting(null)
            if (c.snapTarget) {
              const res = connectGraphEdge(graphRef.current, c, c.snapTarget)
              if (res.ok) {
                onUpdateGraph(() => res.graph, true)
                setSelectedEdgeId(res.edge.id)
              } else if (res.reason) {
                onShowError?.(res.reason)
              }
            } else {
              const pt = screenToWorld(e.clientX, e.clientY)
              if (Math.hypot(pt.x - c.startPos.x, pt.y - c.startPos.y) > 24) {
                setWireDropMenu({ relX: pt.relX, relY: pt.relY, worldX: pt.x, worldY: pt.y, from: c })
              }
            }
          }

          const m = marqueeRef.current
          if (m) {
            marqueeRef.current = null
            setMarquee(null)
            const minX = Math.min(m.startWX, m.endWX)
            const maxX = Math.max(m.startWX, m.endWX)
            const minY = Math.min(m.startWY, m.endWY)
            const maxY = Math.max(m.startWY, m.endWY)
            if (maxX - minX > 8 || maxY - minY > 8) {
              const hits = (graphRef.current?.nodes || []).filter(n => {
                const nw = Number(n.w) || NODE_DEFS[n.type]?.defaultW || 280
                const nh = estimateNodeHeight(n)
                return !(n.x + nw < minX || n.x > maxX || n.y + nh < minY || n.y > maxY)
              }).map(n => n.id)
              setSelectedIds(new Set(hits))
              if (hits[0]) setSelectedNodeId(hits[0])
            }
          }

          if (e?.button === 2 && rightDownRef.current) {
            const rd = rightDownRef.current
            rightDownRef.current = null
            if (Math.hypot((e.clientX || 0) - rd.x, (e.clientY || 0) - rd.y) < 8 && (Date.now() - Number(lastCtxAtRef.current || 0)) > 60) {
              if (ctxTimerRef.current) clearTimeout(ctxTimerRef.current)
              const cx = e.clientX || 0
              const cy = e.clientY || 0
              const tgt = rd.target
              ctxTimerRef.current = setTimeout(() => {
                ctxTimerRef.current = null
                if ((Date.now() - Number(lastCtxAtRef.current || 0)) > 60) {
                  openCanvasMenu({ clientX: cx, clientY: cy, target: tgt })
                }
              }, 35)
            }
          }
        }

        window.addEventListener('mousemove', onMove)
        window.addEventListener('mouseup', onUp)
        return () => {
          window.removeEventListener('mousemove', onMove)
          window.removeEventListener('mouseup', onUp)
          if (ctxTimerRef.current) { clearTimeout(ctxTimerRef.current); ctxTimerRef.current = null }
        }
      }, [])

      const deleteSelection = () => {
        if (selectedEdgeId) {
          onUpdateGraph(cur => disconnectGraphEdge(cur, selectedEdgeId), true)
          setSelectedEdgeId('')
          return
        }
        const ids = selectedIdsRef.current
        if (ids.size > 0) {
          onUpdateGraph(cur => ({
            ...cur,
            nodes: cur.nodes.filter(n => !ids.has(n.id)),
            edges: cur.edges.filter(e => !ids.has(e.source) && !ids.has(e.target)),
          }), true)
          setSelectedIds(new Set())
        }
      }

      const duplicateNodes = targetList => {
        const ids = targetList?.length ? targetList : [...selectedIdsRef.current]
        if (!ids.length) return
        const idMap = new Map()
        onUpdateGraph(cur => {
          const added = []
          for (const n of cur.nodes) {
            if (!ids.includes(n.id)) continue
            const nid = genGraphId(n.type.slice(0, 3))
            idMap.set(n.id, nid)
            added.push({
              ...n,
              id: nid,
              x: n.x + 38,
              y: n.y + 38,
              title: n.title ? `${n.title} 副本` : '',
              data: n.type === 'sampler' ? { ...n.data, status: 'idle', progress: 0, lastJobId: '', lastResult: null, error: '' } : { ...n.data },
            })
          }
          const extraEdges = []
          for (const e of cur.edges) {
            if (idMap.has(e.source) && idMap.has(e.target)) {
              extraEdges.push({ ...e, id: genGraphId('e'), source: idMap.get(e.source), target: idMap.get(e.target) })
            }
          }
          return { ...cur, nodes: [...cur.nodes, ...added], edges: [...cur.edges, ...extraEdges] }
        }, true)
        const nextSel = new Set([...idMap.values()])
        setSelectedIds(nextSel)
        if (nextSel.size) setSelectedNodeId([...nextSel][0])
      }

      react.useEffect(() => {
        if (typeof document === 'undefined' || typeof document.addEventListener !== 'function') return undefined
        const onKey = e => {
          const inInput = ['INPUT', 'TEXTAREA', 'SELECT'].includes(e.target?.tagName)
          if ((e.ctrlKey || e.metaKey) && e.key === 'Enter') {
            e.preventDefault?.()
            if (!generating) void onRunPipeline?.(null)
            return
          }
          if (inInput) return
          if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'z') {
            e.preventDefault?.()
            if (e.shiftKey) onRedo?.()
            else onUndo?.()
          } else if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'y') {
            e.preventDefault?.()
            onRedo?.()
          } else if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'd') {
            e.preventDefault?.()
            duplicateNodes()
          } else if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'b') {
            e.preventDefault?.()
            const ids = selectedIdsRef.current
            if (ids.size) {
              onUpdateGraph(cur => ({
                ...cur,
                nodes: cur.nodes.map(n => (ids.has(n.id) ? { ...n, bypassed: !n.bypassed } : n)),
              }), true)
            }
          } else if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'l') {
            e.preventDefault?.()
            setNodesLocked(v => !v)
          } else if (e.key === 'Delete' || e.key === 'Backspace') {
            e.preventDefault?.()
            deleteSelection()
          } else if (e.key === 'Escape') {
            setShowPalette(false)
            setWireDropMenu(null)
            setCanvasMenu(null)
            setHistoryMenuNodeId('')
            setSelectedIds(new Set())
            setSelectedEdgeId('')
          }
        }
        document.addEventListener('keydown', onKey)
        return () => document.removeEventListener('keydown', onKey)
      }, [generating, selectedEdgeId, onRunPipeline, onUndo, onRedo])

      const spawnNode = (type, wx, wy, autoWireFrom = null) => {
        const def = NODE_DEFS[type]
        if (!def) return null
        const countSame = (graphRef.current?.nodes || []).filter(n => n.type === type).length
        const newNode = {
          id: genGraphId(type.slice(0, 3)),
          type,
          x: Math.round(wx ?? (120 + (countSame % 4) * 44)),
          y: Math.round(wy ?? (96 + (countSame % 4) * 44)),
          w: def.defaultW,
          title: countSame > 0 ? `${def.shortLabel} #${countSame + 1}` : '',
          collapsed: false,
          bypassed: false,
          locked: false,
          data: def.defaultData(),
        }
        onUpdateGraph(cur => {
          let nextGraph = { ...cur, nodes: [...cur.nodes, newNode] }
          if (autoWireFrom) {
            const targetList = autoWireFrom.side === 'out' ? def.inputs : def.outputs
            const outTypeNeeded = autoWireFrom.side === 'out' ? autoWireFrom.type : null
            const compat = targetList.find(s => (autoWireFrom.side === 'out' ? isPortCompatible(outTypeNeeded, s.type) : isPortCompatible(s.type, autoWireFrom.type)))
            if (compat) {
              const targetEnd = { nodeId: newNode.id, slotId: compat.id, side: autoWireFrom.side === 'out' ? 'in' : 'out' }
              const res = connectGraphEdge(nextGraph, autoWireFrom, targetEnd)
              if (res.ok) nextGraph = res.graph
            }
          }
          return nextGraph
        }, true)
        setSelectedIds(new Set([newNode.id]))
        setSelectedNodeId(newNode.id)
        setShowPalette(false)
        setWireDropMenu(null)
        setCanvasMenu(null)
        return newNode
      }

      const patchNode = (nodeId, updater, recordUndo = false) => {
        onUpdateGraph(cur => ({
          ...cur,
          nodes: cur.nodes.map(n => (n.id === nodeId ? (typeof updater === 'function' ? updater(n) : { ...n, ...updater }) : n)),
        }), recordUndo)
      }

      const patchNodeData = (nodeId, dataPatch, recordUndo = false) => {
        patchNode(nodeId, n => ({ ...n, data: { ...n.data, ...dataPatch } }), recordUndo)
      }

      const createGroupFromSelection = () => {
        const ids = selectedIds.size ? [...selectedIds] : (graph.nodes || []).slice(0, 3).map(n => n.id)
        const targets = (graph.nodes || []).filter(n => ids.includes(n.id))
        if (!targets.length) return
        const x1 = Math.min(...targets.map(n => n.x)) - 18
        const y1 = Math.min(...targets.map(n => n.y)) - 34
        const x2 = Math.max(...targets.map(n => n.x + (Number(n.w) || NODE_DEFS[n.type]?.defaultW || 300))) + 18
        const y2 = Math.max(...targets.map(n => n.y + estimateNodeHeight(n))) + 18
        const grp = {
          id: genGraphId('grp'),
          title: `分组 #${(graph.groups || []).length + 1}`,
          x: Math.round(x1),
          y: Math.round(y1),
          w: Math.max(240, Math.round(x2 - x1)),
          h: Math.max(180, Math.round(y2 - y1)),
          color: 'rgba(139,124,248,.10)',
          border: 'rgba(139,124,248,.32)',
        }
        onUpdateGraph(cur => ({ ...cur, groups: [...(cur.groups || []), grp] }), true)
        setShowGroups(true)
      }

      const startNodeDrag = (node, e) => {
        if (nodesLocked || node.locked || e.button !== 0 || e.target?.closest?.('button,input,textarea,.dscf-port,[data-stop-drag]')) return
        e.stopPropagation()
        setSelectedEdgeId('')
        let nextSel = new Set(selectedIds)
        if (e.shiftKey) {
          if (nextSel.has(node.id)) nextSel.delete(node.id)
          else nextSel.add(node.id)
        } else if (!nextSel.has(node.id)) {
          nextSel = new Set([node.id])
        }
        setSelectedIds(nextSel)
        setSelectedNodeId(node.id)
        onCommitSnapshot?.()
        const origins = {}
        for (const n of (graph.nodes || [])) {
          if (nextSel.has(n.id)) origins[n.id] = { x: n.x, y: n.y }
        }
        dragRef.current = { type: 'nodes', startX: e.clientX, startY: e.clientY, origins }
      }

      const startGroupDrag = (g, e) => {
        if (nodesLocked || e.button !== 0 || e.target?.closest?.('button,input,[data-stop-drag]')) return
        e.stopPropagation()
        onCommitSnapshot?.()
        const memberOrigins = {}
        for (const n of (graph.nodes || [])) {
          const nw = Number(n.w) || NODE_DEFS[n.type]?.defaultW || 300
          const nh = estimateNodeHeight(n)
          const cx = n.x + nw / 2
          const cy = n.y + nh / 2
          if (cx >= g.x && cx <= g.x + g.w && cy >= g.y && cy <= g.y + g.h) {
            memberOrigins[n.id] = { x: n.x, y: n.y }
          }
        }
        dragRef.current = { type: 'groupMove', groupId: g.id, startX: e.clientX, startY: e.clientY, groupOrig: { x: g.x, y: g.y }, memberOrigins }
      }

      const startPortWire = (node, side, slot, e) => {
        if (e.button !== 0) return
        e.stopPropagation()
        e.preventDefault?.()
        setShowPalette(false)
        setWireDropMenu(null)
        setCanvasMenu(null)

        // ComfyUI 风格：单输入端口若已有连线，按下时直接拔出原输出端重新拖线
        if (side === 'in' && !slot.multi) {
          const existing = (graph.edges || []).find(ed => ed.target === node.id && ed.targetHandle === slot.id)
          if (existing) {
            const srcNode = (graph.nodes || []).find(n => n.id === existing.source)
            const srcMeta = getSlotMeta(srcNode, 'out', existing.sourceHandle)
            if (srcNode && srcMeta) {
              onUpdateGraph(cur => disconnectGraphEdge(cur, existing.id), true)
              const startPos = getPortPosition(srcNode, 'out', srcMeta.id)
              const pt = screenToWorld(e.clientX, e.clientY)
              const c = {
                fromNodeId: srcNode.id,
                fromSlotId: srcMeta.id,
                side: 'out',
                type: srcMeta.type,
                startPos,
                mouseWorld: { x: pt.x, y: pt.y },
                snapTarget: null,
              }
              connRef.current = c
              setConnecting(c)
              return
            }
          }
        }

        const startPos = getPortPosition(node, side, slot.id)
        const c = {
          fromNodeId: node.id,
          fromSlotId: slot.id,
          nodeId: node.id,
          slotId: slot.id,
          side,
          type: slot.type,
          startPos,
          mouseWorld: startPos,
          snapTarget: null,
        }
        connRef.current = c
        setConnecting(c)
      }

      const clampMenuPos = (relX, relY, menuW = 248, menuH = 330) => {
        const vw = viewportRef.current?.clientWidth || 960
        const vh = viewportRef.current?.clientHeight || 560
        return {
          left: Math.max(12, Math.min(Math.round(relX ?? 16), Math.max(12, vw - menuW))),
          top: Math.max(54, Math.min(Math.round(relY ?? 60), Math.max(54, vh - menuH))),
        }
      }

      const openCanvasMenu = e => {
        const tgt = e?.target
        if (tgt?.closest?.('input,textarea,.dscf-quick-menu,.dscf-palette-pop,.dscf-sel-pop,.dscf-hud-br,.dscf-hud-bl,.dscf-canvas-tophud')) return
        e?.preventDefault?.()
        e?.stopPropagation?.()
        lastCtxAtRef.current = Date.now()
        if (ctxTimerRef.current) { clearTimeout(ctxTimerRef.current); ctxTimerRef.current = null }
        const pt = screenToWorld(e?.clientX ?? 200, e?.clientY ?? 180)
        const nodeEl = tgt?.closest?.('.dscf-node[data-node-id]')
        setShowPalette(false)
        setWireDropMenu(null)
        setHistoryMenuNodeId('')
        setCanvasMenu({
          relX: pt.relX,
          relY: pt.relY,
          worldX: pt.x,
          worldY: pt.y,
          nodeId: nodeEl?.getAttribute?.('data-node-id') || '',
        })
      }

      const startViewportDown = e => {
        const tgt = e.target
        if (tgt?.closest?.('.dscf-quick-menu,.dscf-palette-pop,.dscf-sel-pop')) return
        if (!tgt?.closest?.('[data-palette-toggle]')) setShowPalette(false)
        setWireDropMenu(null)
        setCanvasMenu(null)
        if (!tgt?.closest?.('[data-history-toggle]')) setHistoryMenuNodeId('')
        if (e.button === 2) {
          rightDownRef.current = { x: e.clientX || 0, y: e.clientY || 0, target: tgt }
          return
        }
        if (e.button === 1 || (e.button === 0 && (toolMode === 'pan' || e.altKey))) {
          if (tgt?.closest?.('.dscf-node,.dscf-hud-br,.dscf-hud-bl,.dscf-canvas-tophud,.dscf-palette-pop,.dscf-quick-menu')) return
          e.preventDefault?.()
          dragRef.current = { type: 'pan', startX: e.clientX, startY: e.clientY, origX: vp.x, origY: vp.y }
          return
        }
        if (e.button === 0 && !tgt?.closest?.('.dscf-node,.dscf-hud-br,.dscf-hud-bl,.dscf-canvas-tophud,.dscf-palette-pop,.dscf-quick-menu,.dscf-group-head,.dscf-group-resize,.dscf-edge-del')) {
          setSelectedIds(new Set())
          setSelectedEdgeId('')
          const pt = screenToWorld(e.clientX, e.clientY)
          const m = { startX: pt.relX, startY: pt.relY, endX: pt.relX, endY: pt.relY, startWX: pt.x, startWY: pt.y, endWX: pt.x, endWY: pt.y }
          marqueeRef.current = m
          setMarquee(m)
        }
      }

      const handleCanvasDrop = e => {
        const f = e.dataTransfer?.files?.[0]
        if (!f) return
        e.preventDefault?.()
        if (/\.json$/i.test(f.name || '') || f.type === 'application/json') {
          if (typeof FileReader !== 'undefined') {
            const reader = new FileReader()
            reader.onload = () => { if (typeof reader.result === 'string') onImportWorkflowJson?.(reader.result) }
            reader.readAsText(f)
          }
          return
        }
        if ((f.type || '').startsWith('image/') || /\.(png|jpe?g|webp|gif)$/i.test(f.name || '')) {
          const pt = screenToWorld(e.clientX, e.clientY)
          const node = spawnNode('loadImage', pt.x - 140, pt.y - 90)
          if (node) onDropImageFileForNode?.(node.id, f)
        }
      }

      const bezierPath = (a, b) => {
        const dx = Math.max(54, Math.abs(b.x - a.x) * 0.45)
        return `M ${a.x} ${a.y} C ${a.x + dx} ${a.y}, ${b.x - dx} ${b.y}, ${b.x} ${b.y}`
      }
      const bezierMid = (a, b) => {
        const dx = Math.max(54, Math.abs(b.x - a.x) * 0.45)
        const c1x = a.x + dx, c2x = b.x - dx
        return {
          x: 0.125 * a.x + 0.375 * c1x + 0.375 * c2x + 0.125 * b.x,
          y: 0.125 * a.y + 0.375 * a.y + 0.375 * b.y + 0.125 * b.y,
        }
      }

      const nodeMap = new Map((graph.nodes || []).map(n => [n.id, n]))
      const gridPitch = Math.max(12, Math.round(22 * vp.zoom))
      const mmScale = 0.085
      const cameraOpts = (recipesData.cameras || []).map(c => ({ value: c.id, label: c.label }))
      const lightOpts = (recipesData.lightings || []).map(l => ({ value: l.id, label: l.label }))
      const recipeOpts = (recipesData.recipes || []).map(r => ({ value: r.id, label: `${r.kind === 'video' ? '[视频]' : '[生图]'} ${r.title}` }))
      const imageRenderables = renderableItems.filter(it => it.kind !== 'video')

      const renderableEdges = (graph.edges || []).map(edge => {
        const src = nodeMap.get(edge.source)
        const dst = nodeMap.get(edge.target)
        if (!src || !dst) return null
        const from = getPortPosition(src, 'out', edge.sourceHandle)
        const to = getPortPosition(dst, 'in', edge.targetHandle)
        const vType = getEdgeVisualType(graph, edge)
        const color = PORT_TYPE_COLORS[vType] || PORT_COLORS.model
        const active = !src.bypassed && !dst.bypassed
        const flowing = generating && (src.data?.status === 'running' || dst.data?.status === 'running')
        return { ...edge, from, to, color, active, flowing, mid: bezierMid(from, to) }
      }).filter(Boolean)

      const paletteTypes = Object.keys(NODE_DEFS)
      const compatDropTypes = wireDropMenu
        ? paletteTypes.filter(t => {
            const def = NODE_DEFS[t]
            const targetList = wireDropMenu.from.side === 'out' ? def.inputs : def.outputs
            return targetList.some(s => (wireDropMenu.from.side === 'out'
              ? isPortCompatible(wireDropMenu.from.type, s.type)
              : isPortCompatible(s.type, wireDropMenu.from.type)))
          })
        : []

      return h('div', { className: 'dscf-canvas-wrap' },
        h('div', {
          ref: viewportRef,
          className: 'dscf-canvas-viewport',
          style: {
            cursor: connecting ? 'crosshair' : (toolMode === 'pan' ? 'grab' : 'default'),
            backgroundSize: `${gridPitch}px ${gridPitch}px`,
            backgroundPosition: `${vp.x % gridPitch}px ${vp.y % gridPitch}px`,
          },
          onMouseDown: startViewportDown,
          onContextMenu: openCanvasMenu,
          onDoubleClick: e => {
            if (!e.target?.closest?.('.dscf-node,.dscf-hud-br,.dscf-hud-bl,.dscf-canvas-tophud,.dscf-palette-pop,.dscf-quick-menu')) {
              const pt = screenToWorld(e.clientX, e.clientY)
              setCanvasMenu({ relX: pt.relX, relY: pt.relY, worldX: pt.x, worldY: pt.y, nodeId: '' })
            }
          },
          onDragOver: e => e.preventDefault?.(),
          onDrop: handleCanvasDrop,
          onWheel: e => {
            if (e.target?.closest?.('textarea,.dscf-sel-pop,.dscf-canvas-rail,.dscf-palette-pop,.dscf-quick-menu')) return
            e.preventDefault?.()
            const f = e.deltaY < 0 ? 1.08 : 0.92
            const rect = viewportRef.current?.getBoundingClientRect?.()
            const mx = (e.clientX || 0) - (rect?.left ?? 0)
            const my = (e.clientY || 0) - (rect?.top ?? 0)
            setVp(cur => {
              const nz = Math.min(1.85, Math.max(0.32, +(cur.zoom * f).toFixed(2)))
              const ratio = nz / cur.zoom
              return { x: Math.round(mx - (mx - cur.x) * ratio), y: Math.round(my - (my - cur.y) * ratio), zoom: nz }
            })
          },
        },

        // Top Canvas Action Bar
        h('div', { className: 'dscf-canvas-tophud', 'data-stop-drag': '1', onMouseDown: e => e.stopPropagation() },
          h('button', { type: 'button', className: 'dsgal-btn dsgal-btn-sm', title: '浏览 ComfyUI 官方工作流模板库', onClick: onOpenTemplates },
            h(StudioIcon, { name: 'nodes', size: 12 }), '模板库'),
          h('button', {
            type: 'button',
            'data-palette-toggle': '1',
            className: `dsgal-btn dsgal-btn-sm${showPalette ? ' dsgal-chip-btn is-on' : ''}`,
            title: '新增任意类型与数量节点（或在画布双击/右键）',
            onClick: () => setShowPalette(v => !v),
          }, h(StudioIcon, { name: 'plus', size: 12 }), '添加节点'),
          h('button', {
            type: 'button',
            className: 'dsgal-btn dsgal-btn-sm',
            title: '为当前选中节点创建分组框 (可拖拽整组移动)',
            onClick: createGroupFromSelection,
          }, h(StudioIcon, { name: 'group', size: 12 }), '框选建组'),
          h('button', {
            type: 'button',
            className: `dsgal-btn dsgal-btn-sm${showGroups ? ' dsgal-chip-btn is-on' : ''}`,
            title: '显示/隐藏分组框',
            onClick: () => setShowGroups(v => !v),
          }, h(StudioIcon, { name: 'layers', size: 12 }), '分组'),
          h('button', {
            type: 'button',
            className: 'dsgal-btn dsgal-btn-sm',
            title: '按拓扑流向自动排版全部节点',
            onClick: () => { onUpdateGraph(cur => autoLayoutGraph(cur), true); setTimeout(fitCanvas, 10) },
          }, h(StudioIcon, { name: 'layout', size: 12 }), '自动整理'),
          h('div', { className: 'dsgal-divider' }),
          h('button', { type: 'button', className: 'dsgal-btn dsgal-btn-sm', disabled: !canUndo, title: '撤销 (Ctrl+Z)', onClick: onUndo },
            h(StudioIcon, { name: 'undo', size: 12 })),
          h('button', { type: 'button', className: 'dsgal-btn dsgal-btn-sm', disabled: !canRedo, title: '重做 (Ctrl+Y)', onClick: onRedo },
            h(StudioIcon, { name: 'redo', size: 12 })),
          (selectedIds.size > 0 || selectedEdgeId) ? h('button', {
            type: 'button',
            className: 'dsgal-btn dsgal-btn-sm dsgal-btn-danger',
            title: '删除选中节点或连线 (Delete)',
            onClick: deleteSelection,
          }, h(StudioIcon, { name: 'trash', size: 12 }), selectedEdgeId ? '删线' : `删 (${selectedIds.size})`) : null,
          h('div', { className: 'dsgal-divider' }),
          h('button', { type: 'button', className: 'dsgal-btn dsgal-btn-sm', title: '导出完整多节点工作流 v2 JSON', onClick: onExportWorkflowJson },
            h(StudioIcon, { name: 'download', size: 12 }), '导出'),
          h('button', { type: 'button', className: 'dsgal-btn dsgal-btn-sm', title: '导入 ComfyUI / Studio JSON（支持拖进画布）', onClick: onOpenImportJson },
            h(StudioIcon, { name: 'upload', size: 12 }), '导入'),
          h('button', {
            type: 'button',
            className: `dsgal-btn dsgal-btn-sm${nodesLocked ? ' dsgal-chip-btn is-on' : ''}`,
            title: '锁定节点防误触 (Ctrl+L)',
            onClick: () => setNodesLocked(v => !v),
          }, h(StudioIcon, { name: nodesLocked ? 'lock' : 'unlock', size: 12 }))),

        // Add-Node Palette (Spawns Arbitrary Multiple Instances!)
        showPalette ? h('div', {
          className: 'dscf-palette-pop',
          style: { width: 274, maxHeight: '72vh', overflowY: 'auto' },
          'data-stop-drag': '1',
          onMouseDown: e => e.stopPropagation(),
          onContextMenu: e => { e.preventDefault?.(); e.stopPropagation?.() },
        },
        h('div', { className: 'dscf-row', style: { justifyContent: 'space-between', padding: '2px 4px 5px', borderBottom: '1px solid var(--dscf-border)' } },
          h('strong', { style: { fontSize: 11.5 } }, '添加可多开节点（ComfyUI Palette）'),
          h('button', { type: 'button', className: 'dsgal-btn dsgal-btn-sm', style: { height: 20, padding: '0 6px' }, onClick: () => setShowPalette(false) },
            h(StudioIcon, { name: 'close', size: 10 }))),
        ...paletteTypes.map(t => {
          const def = NODE_DEFS[t]
          const cnt = (graph.nodes || []).filter(n => n.type === t).length
          return h('button', {
            key: t,
            type: 'button',
            className: 'dscf-palette-item',
            onClick: () => spawnNode(t, Math.round((120 - vp.x) / vp.zoom + (cnt % 4) * 32), Math.round((90 - vp.y) / vp.zoom + (cnt % 4) * 32)),
          },
          h('div', { style: { display: 'flex', flexDirection: 'column', gap: 1, minWidth: 0 } },
            h('span', { style: { display: 'inline-flex', alignItems: 'center', gap: 6, fontWeight: 500 } },
              h('span', { className: 'dscf-node-dot', style: { background: def.color } }),
              def.shortLabel,
              cnt > 0 ? h('span', { className: 'dsgal-chip', style: { height: 16, fontSize: 10, padding: '0 5px' } }, `${cnt}`) : null),
            h('span', { style: { fontSize: 10, color: 'var(--dscf-text-mute)', paddingLeft: 14, lineHeight: 1.3 } }, def.desc)),
          h(StudioIcon, { name: 'plus', size: 12 }))
        })) : null,

        // Drop-wire-on-blank Compatible Node Search Popover (LiteGraph style!)
        wireDropMenu ? h('div', {
          className: 'dscf-quick-menu',
          style: clampMenuPos(wireDropMenu.relX, wireDropMenu.relY),
          'data-stop-drag': '1',
          onMouseDown: e => e.stopPropagation(),
          onContextMenu: e => { e.preventDefault?.(); e.stopPropagation?.() },
        },
        h('div', { className: 'dscf-row', style: { justifyContent: 'space-between', padding: '2px 4px 4px', borderBottom: '1px solid var(--dscf-border)' } },
          h('strong', { style: { fontSize: 11 } }, `接续新节点 (${wireDropMenu.from.type})`),
          h('button', { type: 'button', className: 'dsgal-btn dsgal-btn-sm', style: { height: 18, padding: '0 5px' }, onClick: () => setWireDropMenu(null) },
            h(StudioIcon, { name: 'close', size: 10 }))),
        ...compatDropTypes.map(t => {
          const def = NODE_DEFS[t]
          return h('button', {
            key: t,
            type: 'button',
            className: 'dscf-palette-item',
            onClick: () => spawnNode(t, wireDropMenu.worldX - (wireDropMenu.from.side === 'out' ? 0 : def.defaultW), wireDropMenu.worldY - 40, wireDropMenu.from),
          },
          h('span', { style: { display: 'inline-flex', alignItems: 'center', gap: 6, fontSize: 11.5 } },
            h('span', { className: 'dscf-node-dot', style: { background: def.color } }),
            def.shortLabel),
          h(StudioIcon, { name: 'plus', size: 11 }))
        })) : null,

        // Canvas Right-click / Double-click Context Quick Menu
        canvasMenu ? (() => {
          const ctxNode = canvasMenu.nodeId ? nodeMap.get(canvasMenu.nodeId) : null
          return h('div', {
            className: 'dscf-quick-menu',
            style: clampMenuPos(canvasMenu.relX, canvasMenu.relY, 248, ctxNode ? 360 : 330),
            'data-stop-drag': '1',
            onMouseDown: e => e.stopPropagation(),
            onContextMenu: e => { e.preventDefault?.(); e.stopPropagation?.() },
          },
          ctxNode ? h('div', { style: { display: 'flex', flexDirection: 'column', gap: 4, padding: '2px 2px 6px', marginBottom: 3, borderBottom: '1px solid var(--dscf-border)' } },
            h('div', { className: 'dscf-row', style: { justifyContent: 'space-between' } },
              h('strong', { style: { fontSize: 11, color: 'var(--dscf-text-dim)' } }, `节点: ${ctxNode.title || NODE_DEFS[ctxNode.type]?.shortLabel || ctxNode.type}`),
              h('button', { type: 'button', className: 'dsgal-btn dsgal-btn-sm', style: { height: 18, padding: '0 5px' }, onClick: () => setCanvasMenu(null) },
                h(StudioIcon, { name: 'close', size: 10 }))),
            h('div', { className: 'dscf-row', style: { gap: 4 } },
              h('button', { type: 'button', className: 'dsgal-btn dsgal-btn-sm', style: { flex: 1 }, onClick: () => { duplicateNodes([ctxNode.id]); setCanvasMenu(null) } }, '复制'),
              ctxNode.type !== 'note' ? h('button', { type: 'button', className: 'dsgal-btn dsgal-btn-sm', style: { flex: 1 }, onClick: () => { patchNode(ctxNode.id, { bypassed: !ctxNode.bypassed }, true); setCanvasMenu(null) } }, ctxNode.bypassed ? '恢复' : '旁路') : null,
              h('button', { type: 'button', className: 'dsgal-btn dsgal-btn-sm', style: { flex: 1 }, onClick: () => { onUpdateGraph(cur => ({ ...cur, edges: cur.edges.filter(ed => ed.source !== ctxNode.id && ed.target !== ctxNode.id) }), true); setCanvasMenu(null) } }, '断线'),
              h('button', { type: 'button', className: 'dsgal-btn dsgal-btn-sm dsgal-btn-danger', onClick: () => { onUpdateGraph(cur => ({ ...cur, nodes: cur.nodes.filter(x => x.id !== ctxNode.id), edges: cur.edges.filter(ed => ed.source !== ctxNode.id && ed.target !== ctxNode.id) }), true); setCanvasMenu(null) } }, '删'))) : null,
          h('div', { className: 'dscf-row', style: { justifyContent: 'space-between', padding: '2px 4px 4px', borderBottom: '1px solid var(--dscf-border)' } },
            h('strong', { style: { fontSize: 11 } }, '在此处新建节点'),
            !ctxNode ? h('button', { type: 'button', className: 'dsgal-btn dsgal-btn-sm', style: { height: 18, padding: '0 5px' }, onClick: () => setCanvasMenu(null) },
              h(StudioIcon, { name: 'close', size: 10 })) : null),
          ...paletteTypes.map(t => h('button', {
            key: t,
            type: 'button',
            className: 'dscf-palette-item',
            onClick: () => spawnNode(t, canvasMenu.worldX, canvasMenu.worldY),
          },
          h('span', { style: { display: 'inline-flex', alignItems: 'center', gap: 6, fontSize: 11.5 } },
            h('span', { className: 'dscf-node-dot', style: { background: NODE_DEFS[t].color } }),
            NODE_DEFS[t].shortLabel),
          h(StudioIcon, { name: 'plus', size: 11 }))))
        })() : null,

        // Box Selection Marquee Rectangle
        marquee ? h('div', {
          className: 'dscf-select-box',
          style: {
            left: Math.min(marquee.startX, marquee.endX),
            top: Math.min(marquee.startY, marquee.endY),
            width: Math.abs(marquee.endX - marquee.startX),
            height: Math.abs(marquee.endY - marquee.startY),
          },
        }) : null,

        // Scaled / Panned World
        h('div', { className: 'dscf-canvas-world', style: { transform: `translate(${vp.x}px, ${vp.y}px) scale(${vp.zoom})` } },
          // Editable Group Frames
          ...(showGroups ? (graph.groups || []).map(g => h('div', {
            key: g.id,
            className: 'dscf-group-box',
            style: { left: g.x, top: g.y, width: g.w, height: g.h, background: g.color, borderColor: g.border },
          },
          h('div', {
            className: 'dscf-group-head',
            onMouseDown: e => startGroupDrag(g, e),
            onDoubleClick: e => { e.stopPropagation(); setEditingGroupId(g.id) },
          },
          editingGroupId === g.id
            ? h('input', {
                className: 'dsgal-input',
                style: { height: 22, width: 160, fontSize: 11 },
                autoFocus: true,
                value: g.title,
                onChange: e => onUpdateGraph(cur => ({ ...cur, groups: cur.groups.map(x => (x.id === g.id ? { ...x, title: e.target.value } : x)) }), false),
                onBlur: () => setEditingGroupId(''),
                onKeyDown: e => { if (e.key === 'Enter' || e.key === 'Escape') setEditingGroupId('') },
              })
            : h('span', null, g.title),
          h('button', {
            type: 'button',
            className: 'dsgal-btn dsgal-btn-sm',
            style: { height: 18, width: 18, padding: 0, opacity: 0.72 },
            title: '删除分组框（保留内部节点）',
            onClick: e => { e.stopPropagation(); onUpdateGraph(cur => ({ ...cur, groups: cur.groups.filter(x => x.id !== g.id) }), true) },
          }, h(StudioIcon, { name: 'close', size: 10 }))),
          h('div', {
            className: 'dscf-group-resize',
            style: { color: g.border },
            onMouseDown: e => {
              e.stopPropagation()
              onCommitSnapshot?.()
              dragRef.current = { type: 'groupResize', groupId: g.id, startX: e.clientX, startY: e.clientY, origW: g.w, origH: g.h }
            },
          }))) : []),

          // Interactive SVG Wire Layer + Live Temp Wire Preview
          h('svg', { className: 'dscf-wire-svg', style: { left: 0, top: 0, width: 1, height: 1 } },
            ...renderableEdges.flatMap(edge => {
              const d = bezierPath(edge.from, edge.to)
              const isSel = selectedEdgeId === edge.id || hoveredEdgeId === edge.id
              const stroke = isSel ? '#ffffff' : (edge.active ? edge.color : '#484d5e')
              return [
                (edge.active || isSel) ? h('path', { key: `${edge.id}-g`, d, className: 'dscf-wire-glow', stroke: isSel ? edge.color : stroke, style: isSel ? { opacity: 0.42 } : undefined }) : null,
                h('path', { key: `${edge.id}-l`, d, className: 'dscf-wire-line', stroke: isSel ? edge.color : stroke, strokeWidth: isSel ? 3 : 2.1, strokeDasharray: edge.active ? undefined : '5 5', style: { opacity: edge.active || isSel ? 0.96 : 0.45 } }),
                edge.flowing ? h('path', { key: `${edge.id}-f`, d, className: 'dscf-wire-flow', stroke: '#ffffff', style: { opacity: 0.78 } }) : null,
                h('path', {
                  key: `${edge.id}-hit`,
                  d,
                  className: 'dscf-edge-hit',
                  onMouseEnter: () => setHoveredEdgeId(edge.id),
                  onMouseLeave: () => setHoveredEdgeId(cur => (cur === edge.id ? '' : cur)),
                  onClick: e => {
                    e.stopPropagation()
                    if (e.altKey) {
                      const pt = screenToWorld(e.clientX, e.clientY)
                      onUpdateGraph(cur => splitEdgeWithReroute(cur, edge.id, pt.x, pt.y), true)
                      return
                    }
                    setSelectedEdgeId(edge.id)
                  },
                  onDoubleClick: e => {
                    e.stopPropagation()
                    onUpdateGraph(cur => disconnectGraphEdge(cur, edge.id), true)
                    setSelectedEdgeId('')
                  },
                }),
              ]
            }),
            connecting ? (() => {
              const a = connecting.side === 'out' ? connecting.startPos : (connecting.snapTarget || connecting.mouseWorld)
              const b = connecting.side === 'out' ? (connecting.snapTarget || connecting.mouseWorld) : connecting.startPos
              const d = bezierPath(a, b)
              const color = PORT_TYPE_COLORS[connecting.type] || '#a78bfa'
              return [
                h('path', { key: 'tmp-g', d, className: 'dscf-wire-glow', stroke: color, style: { opacity: 0.35 } }),
                h('path', { key: 'tmp-l', d, className: 'dscf-wire-line', stroke: color, strokeDasharray: connecting.snapTarget ? undefined : '5 4' }),
              ]
            })() : null),

          // Midpoint Quick-Delete Button on Hovered or Selected Edge (DeletableEdge)
          ...renderableEdges
            .filter(edge => selectedEdgeId === edge.id || hoveredEdgeId === edge.id)
            .map(edge => h('button', {
              key: `ed-del-${edge.id}`,
              type: 'button',
              className: 'dscf-edge-del',
              style: { left: edge.mid.x, top: edge.mid.y },
              title: '断开连线（Alt+点线可插入 Reroute 转接点）',
              onMouseEnter: () => setHoveredEdgeId(edge.id),
              onClick: e => { e.stopPropagation(); onUpdateGraph(cur => disconnectGraphEdge(cur, edge.id), true); setSelectedEdgeId('') },
            }, '×')),

          // All Multi-Instance Nodes!
          ...(graph.nodes || []).map(node => {
            const def = NODE_DEFS[node.type] || NODE_DEFS.prompt
            const w = Number(node.w) || def.defaultW
            const isSel = selectedIds.has(node.id)
            const isRun = node.data?.status === 'running' || (node.type === 'sampler' && activeJobs.some(j => j.id === node.data?.lastJobId))
            const isFail = node.data?.status === 'failed'
            const isDone = node.data?.status === 'completed'
            const upstream = (node.type === 'sampler' || node.type === 'preview' || node.type === 'compare' || node.type === 'textConcat' || node.type === 'promptEnhance')
              ? resolveUpstreamInputs(node.id, graph, {})
              : null

            // Compact Reroute Pill Node
            if (node.type === 'reroute') {
              const incomingEdge = (graph.edges || []).find(e => e.target === node.id)
              const vType = incomingEdge ? getEdgeVisualType(graph, incomingEdge) : 'ANY'
              const rColor = PORT_TYPE_COLORS[vType] || def.color
              const inSnap = connecting?.snapTarget?.nodeId === node.id && connecting?.snapTarget?.slotId === 'in'
              const outSnap = connecting?.snapTarget?.nodeId === node.id && connecting?.snapTarget?.slotId === 'out'
              return h('div', {
                key: node.id,
                'data-node-id': node.id,
                className: `dscf-node is-reroute${isSel ? ' is-selected' : ''}`,
                style: { left: node.x, top: node.y, width: w, height: def.defaultH },
                onMouseDown: e => startNodeDrag(node, e),
              },
              h('div', { className: 'dscf-slot-row', style: { height: 40, padding: '0 12px', justifyContent: 'space-between', alignItems: 'center' } },
                h('span', {
                  className: `dscf-port dscf-port-in${inSnap ? ' is-snap-target' : ''}`,
                  style: { top: 14, background: rColor },
                  onMouseDown: e => startPortWire(node, 'in', def.inputs[0], e),
                }),
                h('span', { style: { fontSize: 10.5, fontWeight: 600, color: rColor } }, 'Reroute'),
                h('button', {
                  type: 'button',
                  className: 'dsgal-btn dsgal-btn-sm',
                  style: { height: 18, width: 18, padding: 0 },
                  onClick: e => { e.stopPropagation(); onUpdateGraph(cur => ({ ...cur, nodes: cur.nodes.filter(n => n.id !== node.id), edges: cur.edges.filter(ed => ed.source !== node.id && ed.target !== node.id) }), true) },
                }, h(StudioIcon, { name: 'close', size: 9 })),
                h('span', {
                  className: `dscf-port dscf-port-out${outSnap ? ' is-snap-target' : ''}`,
                  style: { top: 14, background: rColor },
                  onMouseDown: e => startPortWire(node, 'out', def.outputs[0], e),
                })))
            }

            const slotRows = Math.max(def.inputs.length, def.outputs.length)
            const displayTitle = node.title || def.label

            return h('div', {
              key: node.id,
              'data-node-id': node.id,
              className: `dscf-node${node.type === 'note' ? ' dscf-note-node' : ''}${node.bypassed ? ' is-bypassed' : ''}${isSel ? ' is-selected' : ''}${isRun ? ' is-running' : ''}`,
              style: { left: node.x, top: node.y, width: w, zIndex: isSel ? 8 : 2 },
            },
            // Header
            h('div', {
              className: 'dscf-node-head',
              style: { cursor: nodesLocked || node.locked ? 'default' : 'grab' },
              onMouseDown: e => startNodeDrag(node, e),
              onDoubleClick: e => { e.stopPropagation(); setEditingNodeTitleId(node.id) },
            },
            h('span', { className: 'dscf-node-title', style: { minWidth: 0, flex: 1 } },
              h('span', { className: 'dscf-node-dot', style: { background: isFail ? '#f87171' : (isDone ? '#34d399' : def.color) } }),
              editingNodeTitleId === node.id
                ? h('input', {
                    className: 'dsgal-input',
                    style: { height: 22, padding: '0 6px', fontSize: 11.5, width: '100%' },
                    autoFocus: true,
                    value: displayTitle,
                    onChange: e => patchNode(node.id, { title: e.target.value }, false),
                    onBlur: () => setEditingNodeTitleId(''),
                    onKeyDown: e => { if (e.key === 'Enter' || e.key === 'Escape') setEditingNodeTitleId('') },
                  })
                : h('span', { style: { overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }, title: '双击重命名节点' }, displayTitle)),
            h('div', { className: 'dscf-row', style: { flexWrap: 'nowrap', gap: 3 }, 'data-stop-drag': '1' },
              node.type === 'prompt' && promptHistory?.length ? h('button', {
                type: 'button',
                'data-history-toggle': '1',
                className: `dsgal-btn dsgal-btn-sm${historyMenuNodeId === node.id ? ' dsgal-chip-btn is-on' : ''}`,
                style: { width: 22, padding: 0 },
                title: '填入历史提示词',
                onClick: () => setHistoryMenuNodeId(cur => (cur === node.id ? '' : node.id)),
              }, h(StudioIcon, { name: 'history', size: 11 })) : null,
              node.type !== 'note' ? h('button', {
                type: 'button',
                className: 'dsgal-btn dsgal-btn-sm',
                style: { width: 22, padding: 0 },
                title: node.bypassed ? '取消旁路（恢复生效）' : '旁路跳过此节点 (Ctrl+B)',
                onClick: () => patchNode(node.id, { bypassed: !node.bypassed }, true),
              }, h(StudioIcon, { name: node.bypassed ? 'eyeOff' : 'eye', size: 11 })) : null,
              h('button', {
                type: 'button',
                className: 'dsgal-btn dsgal-btn-sm',
                style: { width: 22, padding: 0 },
                title: '复制一个相同节点 (Ctrl+D)',
                onClick: () => duplicateNodes([node.id]),
              }, h(StudioIcon, { name: 'copy', size: 10 })),
              h('button', {
                type: 'button',
                className: 'dsgal-btn dsgal-btn-sm',
                style: { width: 22, padding: 0 },
                title: node.collapsed ? '展开节点' : '折叠节点',
                onClick: () => patchNode(node.id, { collapsed: !node.collapsed }, false),
              }, h(StudioIcon, { name: node.collapsed ? 'plus' : 'minus', size: 11 })),
              h('button', {
                type: 'button',
                className: 'dsgal-btn dsgal-btn-sm',
                style: { width: 22, padding: 0 },
                title: '删除此节点',
                onClick: () => onUpdateGraph(cur => ({
                  ...cur,
                  nodes: cur.nodes.filter(x => x.id !== node.id),
                  edges: cur.edges.filter(ed => ed.source !== node.id && ed.target !== node.id),
                }), true),
              }, h(StudioIcon, { name: 'close', size: 10 })))),

            // Interactive Typed Port Rows (Always visible even when collapsed!)
            slotRows > 0 ? h('div', { className: 'dscf-slots', style: { paddingTop: 4 } },
              Array.from({ length: slotRows }).map((_, idx) => {
                const inSlot = def.inputs[idx]
                const outSlot = def.outputs[idx]
                const inWired = inSlot ? (graph.edges || []).some(e => e.target === node.id && e.targetHandle === inSlot.id) : false
                const outWired = outSlot ? (graph.edges || []).some(e => e.source === node.id && e.sourceHandle === outSlot.id) : false
                const inColor = inSlot ? (PORT_TYPE_COLORS[inSlot.type] || '#8b7cf8') : '#484d5e'
                const outColor = outSlot ? (PORT_TYPE_COLORS[outSlot.type] || '#8b7cf8') : '#484d5e'
                const inSnap = connecting?.snapTarget?.nodeId === node.id && connecting?.snapTarget?.slotId === inSlot?.id
                const outSnap = connecting?.snapTarget?.nodeId === node.id && connecting?.snapTarget?.slotId === outSlot?.id
                const inDim = connecting && inSlot && (connecting.side === 'in' || !isPortCompatible(connecting.type, inSlot.type))
                const outDim = connecting && outSlot && (connecting.side === 'out' || !isPortCompatible(outSlot.type, connecting.type))
                return h('div', { key: idx, className: 'dscf-slot-row' },
                  inSlot ? h('span', {
                    className: `dscf-port dscf-port-in${inSnap ? ' is-snap-target' : ''}${inDim ? ' is-dimmed' : ''}`,
                    style: { background: inWired ? inColor : '#2d3140', borderColor: inColor },
                    title: `输入 ${inSlot.label} [${inSlot.type}] · 拖入连线，已有单线可拖出改线`,
                    onMouseDown: e => startPortWire(node, 'in', inSlot, e),
                  }) : null,
                  h('span', { className: 'dscf-slot-in', style: inWired ? { color: 'var(--dscf-text)' } : undefined }, inSlot ? inSlot.label : ''),
                  h('span', { className: 'dscf-slot-out', style: outWired ? { color: 'var(--dscf-text)' } : undefined }, outSlot ? outSlot.label : ''),
                  outSlot ? h('span', {
                    className: `dscf-port dscf-port-out${outSnap ? ' is-snap-target' : ''}${outDim ? ' is-dimmed' : ''}`,
                    style: { background: outWired ? outColor : '#2d3140', borderColor: outColor },
                    title: `输出 ${outSlot.label} [${outSlot.type}] · 按住拖动到目标节点输入端`,
                    onMouseDown: e => startPortWire(node, 'out', outSlot, e),
                  }) : null)
              })) : null,

            // Node Body per Node Type
            !node.collapsed ? h('div', { className: 'dscf-node-body', style: { position: 'relative' } },
              node.type === 'prompt' ? [
                historyMenuNodeId === node.id && promptHistory?.length ? h('div', {
                  key: 'hist',
                  className: 'dscf-palette-pop',
                  style: { position: 'static', width: '100%', maxHeight: 140, overflowY: 'auto', boxShadow: 'none' },
                  'data-stop-drag': '1',
                  onMouseDown: e => e.stopPropagation(),
                }, promptHistory.map((item, hi) => h('button', {
                  key: `ph-${hi}`,
                  type: 'button',
                  className: 'dscf-palette-item',
                  onClick: () => { patchNodeData(node.id, { text: item.prompt || '', stylePreset: item.stylePreset || '' }, true); setHistoryMenuNodeId('') },
                }, h('span', { style: { overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', flex: 1 } }, item.prompt)))) : null,
                h('textarea', {
                  key: 'ta',
                  className: 'dsgal-textarea',
                  rows: 4,
                  placeholder: '输入画面描述/运镜动作，拖出右侧橙色圆点可连给任意采样器或拼接节点…',
                  value: node.data?.text || '',
                  onChange: e => patchNodeData(node.id, { text: e.target.value }, false),
                }),
                h('div', { key: 'st', className: 'dscf-style-row' },
                  STYLE_TAG_OPTIONS.map(st => h('button', {
                    key: st.label,
                    type: 'button',
                    className: `dscf-style-chip${(node.data?.stylePreset || '') === st.value ? ' is-on' : ''}`,
                    onClick: () => patchNodeData(node.id, { stylePreset: (node.data?.stylePreset || '') === st.value ? '' : st.value }, true),
                  }, st.label))),
                h('div', { key: 'ac', className: 'dscf-row', style: { justifyContent: 'space-between' } },
                  h('span', { style: { fontSize: 10.5, color: 'var(--dscf-text-mute)' } }, `${(node.data?.text || '').length} 字`),
                  h('div', { className: 'dscf-row' },
                    h('button', { type: 'button', className: 'dsgal-btn dsgal-btn-sm', onClick: () => void onSaveRecipeFromNode?.(node.data?.text || '') }, '存配方'),
                    node.data?.text ? h('button', { type: 'button', className: 'dsgal-btn dsgal-btn-sm', onClick: () => patchNodeData(node.id, { text: '' }, true) }, '清空') : null)),
              ] : null,

              node.type === 'negative' ? [
                h('div', { key: 'nt', className: 'dscf-style-row' },
                  NEGATIVE_PRESET_TAGS.map(tag => h('button', {
                    key: tag,
                    type: 'button',
                    className: `dscf-style-chip${String(node.data?.text || '').includes(tag) ? ' is-on' : ''}`,
                    onClick: () => {
                      const curList = String(node.data?.text || '').split(/[，,]/).map(s => s.trim()).filter(Boolean)
                      const nextList = curList.includes(tag) ? curList.filter(x => x !== tag) : [...curList, tag]
                      patchNodeData(node.id, { text: nextList.join('，') }, true)
                    },
                  }, `+ ${tag}`))),
                h('textarea', {
                  key: 'na',
                  className: 'dsgal-textarea',
                  rows: 2,
                  placeholder: '避坑词：路人、文字水印、畸变手指…',
                  value: node.data?.text || '',
                  onChange: e => patchNodeData(node.id, { text: e.target.value }, false),
                }),
              ] : null,

              node.type === 'loadImage' ? [
                h('div', {
                  key: 'dz',
                  className: 'dscf-dropzone',
                  onClick: () => onPickImageForNode?.(node.id),
                  onDragOver: e => e.preventDefault?.(),
                  onDrop: e => {
                    e.preventDefault?.()
                    e.stopPropagation?.()
                    const f = e.dataTransfer?.files?.[0]
                    if (f) onDropImageFileForNode?.(node.id, f)
                  },
                },
                node.data?.src
                  ? h('img', { src: node.data.src.startsWith('data:') ? node.data.src : `${MEDIA_ROUTE_PATH}?path=${encodeURIComponent(node.data.src)}`, alt: node.data?.name || '参考图' })
                  : h('div', { style: { textAlign: 'center', color: 'var(--dscf-text-mute)', display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 5 } },
                    h(StudioIcon, { name: 'upload', size: 18 }),
                    h('span', { style: { fontSize: 11 } }, node.data?.name ? `需上传: ${node.data.name}` : '点击/拖拽参考图 · 右端拖线可同时接多采样器'))),
                !(graph.edges || []).some(e => e.source === node.id) && node.data?.src
                  ? h('div', { key: 'uw', style: { fontSize: 10.5, color: '#fbbf24', padding: '3px 6px', borderRadius: 6, background: 'rgba(245,158,11,.14)' } },
                      '此图尚未连线：请拖右侧蓝色圆点连接到目标采样器 ref_images')
                  : null,
                h('div', { key: 'la', className: 'dscf-row', style: { justifyContent: 'space-between' } },
                  h('button', { type: 'button', className: 'dsgal-btn dsgal-btn-sm', onClick: () => onSwitchTab('assets') },
                    h(StudioIcon, { name: 'layers', size: 11 }), `资产 (${assets.length})`),
                  node.data?.src ? h('button', { type: 'button', className: 'dsgal-btn dsgal-btn-sm dsgal-btn-danger', onClick: () => patchNodeData(node.id, { src: '', name: '' }, true) }, '清空图') : null),
              ] : null,

              node.type === 'textConcat' ? [
                h('div', { key: 'dl', className: 'dscf-row', style: { justifyContent: 'space-between' } },
                  h('span', { style: { fontSize: 11, color: 'var(--dscf-text-dim)' } }, '分隔符'),
                  h('div', { className: 'dsgal-seg', style: { padding: 2 } },
                    ...[['，', '中文逗号'], [', ', '英文逗号'], ['\n', '换行']].map(([val, lbl]) => h('button', {
                      key: lbl,
                      type: 'button',
                      className: `dsgal-seg-btn${node.data?.delimiter === val ? ' is-on' : ''}`,
                      style: { height: 21, padding: '0 7px', fontSize: 10.5 },
                      onClick: () => patchNodeData(node.id, { delimiter: val }, true),
                    }, lbl)))),
                h('input', {
                  key: 'ex',
                  className: 'dsgal-input',
                  placeholder: '附加后缀文本（可选）…',
                  value: node.data?.extra || '',
                  onChange: e => patchNodeData(node.id, { extra: e.target.value }, false),
                }),
                h('div', { key: 'pv', style: { fontSize: 11, color: 'var(--dscf-text-dim)', padding: '5px 7px', borderRadius: 6, background: 'var(--dscf-input)', maxHeight: 54, overflow: 'hidden' } },
                  resolveNodeTextOutput(node, graph, new Set(), {}) || '等待接入 text_a / text_b…'),
              ] : null,

              node.type === 'promptEnhance' ? [
                h('div', { key: 'sel', className: 'dscf-row' },
                  cameraOpts.length ? h(StudioSelect, { prefix: '机位', value: node.data?.camera || '', options: cameraOpts, onChange: v => patchNodeData(node.id, { camera: v }, true), style: { flex: 1, minWidth: 110 } }) : null,
                  lightOpts.length ? h(StudioSelect, { prefix: '光影', value: node.data?.lighting || '', options: lightOpts, onChange: v => patchNodeData(node.id, { lighting: v }, true), style: { flex: 1, minWidth: 110 } }) : null),
                h('div', { key: 'epv', style: { fontSize: 11, color: 'var(--dscf-text-dim)', padding: '6px 8px', borderRadius: 6, background: 'var(--dscf-input)', maxHeight: 68, overflowY: 'auto' } },
                  node.data?.enhancedText || upstream?.prompt || '接上游 Prompt 后点击下方一键润色，或在流水线中自动执行'),
                h('button', {
                  key: 'eb',
                  type: 'button',
                  className: 'dsgal-btn dsgal-btn-sm',
                  onClick: () => void onEnhanceNode?.(node.id),
                }, h(StudioIcon, { name: 'sparkles', size: 11 }), '立即润色并输出'),
              ] : null,

              node.type === 'recipe' ? (() => {
                const selectedRecipe = (recipesData.recipes || []).find(r => r.id === node.data?.recipeId) || recipesData.recipes?.[0]
                return [
                  recipeOpts.length ? h(StudioSelect, {
                    key: 'rs',
                    value: selectedRecipe?.id || '',
                    options: recipeOpts,
                    style: { width: '100%' },
                    onChange: id => patchNodeData(node.id, { recipeId: id }, true),
                  }) : null,
                  selectedRecipe ? h('div', { key: 'sum', style: { fontSize: 11, color: 'var(--dscf-text-dim)', lineHeight: 1.35 } }, selectedRecipe.summary) : null,
                  ...(selectedRecipe?.slots || []).slice(0, 2).map(sl => h('input', {
                    key: sl.name,
                    className: 'dsgal-input',
                    placeholder: `${sl.label || sl.name}: ${sl.default || ''}`,
                    value: slotDrafts[selectedRecipe.id]?.[sl.name] ?? '',
                    onChange: e => setSlotDrafts(prev => ({ ...prev, [selectedRecipe.id]: { ...(prev[selectedRecipe.id] || {}), [sl.name]: e.target.value } })),
                  })),
                  selectedRecipe ? h('div', { key: 'ra', className: 'dscf-row', style: { justifyContent: 'space-between' } },
                    h('button', { type: 'button', className: 'dsgal-btn dsgal-btn-sm', onClick: () => void onApplyRecipeNode?.(node.id, selectedRecipe) },
                      h(StudioIcon, { name: 'sparkles', size: 11 }), '填充输出 STRING'),
                    h('button', { type: 'button', className: 'dsgal-btn dsgal-btn-sm', onClick: () => onSwitchTab('recipes') }, '配方库')) : null,
                ]
              })() : null,

              node.type === 'note' ? h('textarea', {
                className: 'dsgal-textarea',
                rows: 4,
                placeholder: '分镜说明、提示词草稿或流程备忘（随工作流 JSON 保存）…',
                value: node.data?.text || '',
                onChange: e => patchNodeData(node.id, { text: e.target.value }, false),
              }) : null,

              node.type === 'sampler' ? (() => {
                const sModel = node.data?.model || 'muse-image'
                const isVid = sModel.includes('video')
                const sAspect = node.data?.aspectRatio || '16:9'
                const sCount = Number(node.data?.count) || 1
                const sDur = Number(node.data?.duration) || 5
                const sBatch = Number(node.data?.batchRuns) || 1
                const liveJob = node.data?.lastJobId ? jobs.find(j => j.id === node.data.lastJobId) : null
                const progressVal = liveJob?.progress ?? node.data?.progress ?? 0
                const stageTxt = liveJob?.stage || node.data?.stage || ''
                const lastRes = (liveJob?.status === 'completed' ? liveJob : null) || node.data?.lastResult
                const refEntries = upstream?.refEntries || []

                return [
                  h(StudioSelect, {
                    key: 'ms',
                    value: sModel,
                    options: MODEL_SELECT_OPTIONS,
                    onChange: m => patchNodeData(node.id, { model: m }, true),
                    style: { width: '100%' },
                  }),
                  // 上游连线实况条：一眼看清当前喂进来的参考图缩略图与 Prompt 长度！
                  h('div', { key: 'upstrip', className: 'dscf-ref-strip' },
                    refEntries.length > 0
                      ? [
                          ...refEntries.slice(0, 4).map((re, ri) => h('img', {
                            key: `rt-${ri}`,
                            className: 'dscf-ref-thumb',
                            src: re.src.startsWith('data:') ? re.src : galleryMediaUrl(re),
                            title: re.label || `参考图 #${ri + 1}`,
                          })),
                          h('span', { key: 'rlbl', style: { color: '#93c5fd', fontWeight: 500 } }, `已接 ${refEntries.length} 张参考图${isVid ? ' (首帧)' : ''}`),
                        ]
                      : h('span', { style: { color: 'var(--dscf-text-mute)' } }, `Prompt: ${upstream?.prompt ? `${upstream.prompt.length} 字` : '未连线 (可直填)'} · 参考图: 0`),
                    upstream?.negPrompt ? h('span', { style: { marginLeft: 'auto', color: '#fca5a5', fontSize: 10 } }, '含负面约束') : null),
                  h('textarea', {
                    key: 'ip',
                    className: 'dsgal-textarea',
                    rows: upstream?.prompt ? 1 : 2,
                    placeholder: upstream?.prompt ? '追加微调指令（已自动继承上游 Prompt）…' : '未连 Prompt 节点时也可在此直接填写指令…',
                    value: node.data?.inlinePrompt || '',
                    onChange: e => patchNodeData(node.id, { inlinePrompt: e.target.value }, false),
                  }),
                  h('div', { key: 'rg', className: 'dscf-ratio-grid' },
                    ...['16:9', '9:16', '1:1', '4:3', '3:4'].map(r => h('button', {
                      key: r,
                      type: 'button',
                      className: `dscf-ratio-btn${sAspect === r ? ' is-on' : ''}`,
                      onClick: () => patchNodeData(node.id, { aspectRatio: r }, true),
                    }, h(AspectBox, { ratio: r }), r))),
                  h('div', { key: 'row1', className: 'dscf-row', style: { justifyContent: 'space-between' } },
                    h('span', { style: { fontSize: 11, color: 'var(--dscf-text-dim)' } }, isVid ? '时长' : '变体'),
                    h('div', { className: 'dsgal-seg' },
                      ...(isVid ? [5, 8, 10] : [1, 2, 4]).map(v => h('button', {
                        key: v,
                        type: 'button',
                        className: `dsgal-seg-btn${(isVid ? sDur : sCount) === v ? ' is-on' : ''}`,
                        onClick: () => patchNodeData(node.id, isVid ? { duration: v } : { count: v }, true),
                      }, isVid ? `${v}s` : `${v}x`)))),
                  h('div', { key: 'row2', className: 'dscf-row', style: { justifyContent: 'space-between' } },
                    h('span', { style: { fontSize: 11, color: 'var(--dscf-text-dim)' } }, '队列连跑'),
                    h('div', { className: 'dsgal-seg' },
                      ...[1, 2, 4].map(n => h('button', {
                        key: n,
                        type: 'button',
                        className: `dsgal-seg-btn${sBatch === n ? ' is-on' : ''}`,
                        onClick: () => patchNodeData(node.id, { batchRuns: n }, true),
                      }, n === 1 ? '单次' : `${n}x`)))),
                  isRun ? h('div', { key: 'prog', style: { display: 'flex', flexDirection: 'column', gap: 3 } },
                    h('div', { className: 'dscf-row', style: { justifyContent: 'space-between', fontSize: 10.5, color: 'var(--dscf-accent-hi)' } },
                      h('span', { style: { flex: 1, minWidth: 0, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' } }, `${stageTxt || '执行中'} · ${progressVal}%`),
                      node.data?.lastJobId ? h('button', {
                        type: 'button',
                        className: 'dsgal-btn dsgal-btn-sm dsgal-btn-danger',
                        style: { height: 18, padding: '0 6px', fontSize: 10 },
                        onClick: () => void onCancelJob?.(node.data.lastJobId),
                      }, '取消') : null),
                    h('div', { style: { height: 4, borderRadius: 4, background: 'var(--dscf-input)', overflow: 'hidden' } },
                      h('div', { style: { width: `${Math.max(8, progressVal)}%`, height: '100%', background: 'var(--dscf-accent)' } }))) : null,
                  node.data?.error ? h('div', { key: 'err', className: 'dscf-err-callout', style: { fontSize: 10.5 } },
                    String(node.data.error).slice(0, 110)) : null,
                  lastRes ? h('div', { key: 'mini', className: 'dscf-node-mini-res', style: { cursor: 'pointer' }, onClick: () => { setPreviewEntry(lastRes); onOpenLightboxByItem?.(lastRes) } },
                    lastRes.kind === 'video'
                      ? h('video', { src: galleryMediaUrl(lastRes), controls: true, loop: true, playsInline: true, onClick: e => e.stopPropagation() })
                      : h('img', { src: galleryMediaUrl(lastRes), alt: lastRes.prompt || '' })) : null,
                  h('button', {
                    key: 'runbtn',
                    type: 'button',
                    className: `dsgal-btn dsgal-btn-pri${isRun ? ' is-running' : ''}`,
                    disabled: generating,
                    style: { width: '100%', height: 30 },
                    onClick: () => void onRunPipeline?.([node.id]),
                  }, h(StudioIcon, { name: 'bolt', size: 12 }), isRun ? '此节点运行中…' : '运行此链路 (Run Node)'),
                ]
              })() : null,

              node.type === 'preview' ? (() => {
                const entry = upstream?.mediaEntry || previewEntry || renderableItems[0] || null
                const itemsList = entry?.items?.length > 1
                  ? entry.items.filter(it => it && (it.localPath || it.local_path || it.url))
                  : (entry ? [entry] : [])
                return [
                  h('div', { key: 'pb', className: 'dscf-preview-box' },
                    !entry
                      ? h('span', { style: { fontSize: 11.5, color: 'var(--dscf-text-mute)' } }, '将采样器 MEDIA 拖连至此预览')
                      : itemsList.length > 1
                        ? h('div', { className: 'dscf-preview-2x' },
                          itemsList.slice(0, 4).map((it, ii) => h('img', {
                            key: ii,
                            src: galleryMediaUrl({ local_path: it.localPath || it.local_path, url: it.url }),
                            onClick: () => onOpenLightboxByItem?.(entry),
                          })))
                        : entry.kind === 'video'
                          ? h('video', { src: galleryMediaUrl(entry), controls: true, loop: true, playsInline: true })
                          : h('img', { src: galleryMediaUrl(entry), alt: entry.prompt || '', style: { cursor: 'zoom-in' }, onClick: () => onOpenLightboxByItem?.(entry) })),
                  entry ? h('div', { key: 'pa', className: 'dscf-row', style: { justifyContent: 'space-between' } },
                    h('button', { type: 'button', className: 'dsgal-btn dsgal-btn-sm', onClick: () => onOpenLightboxByItem?.(entry) },
                      h(StudioIcon, { name: 'fit', size: 11 }), '灯箱'),
                    entry.kind !== 'video' && (entry.local_path || entry.localPath) ? h('button', { type: 'button', className: 'dsgal-btn dsgal-btn-sm', onClick: () => onUseAsRef?.(entry.local_path || entry.localPath, 'image', entry.prompt) },
                      h(StudioIcon, { name: 'image', size: 11 }), '建 LoadImage') : null,
                    entry.kind !== 'video' && (entry.local_path || entry.localPath) ? h('button', { type: 'button', className: 'dsgal-btn dsgal-btn-sm', onClick: () => onUseAsRef?.(entry.local_path || entry.localPath, 'video', entry.prompt) },
                      h(StudioIcon, { name: 'video', size: 11 }), '接力视频') : null,
                    (entry.local_path || entry.localPath) ? h('button', { type: 'button', className: 'dsgal-btn dsgal-btn-sm', onClick: () => onReveal?.(entry.local_path || entry.localPath) },
                      h(StudioIcon, { name: 'folder', size: 11 })) : null) : null,
                ]
              })() : null,

              node.type === 'compare' ? (() => {
                const split = Number(node.data?.split ?? 50)
                const itemA = upstream?.imageA || node.data?.manualA || imageRenderables[0] || null
                const itemB = upstream?.imageB || node.data?.manualB || imageRenderables[1] || imageRenderables[0] || null
                const srcA = itemA ? (itemA.src?.startsWith('data:') ? itemA.src : galleryMediaUrl(itemA)) : ''
                const srcB = itemB ? (itemB.src?.startsWith('data:') ? itemB.src : galleryMediaUrl(itemB)) : ''
                return [
                  h('div', {
                    key: 'cb',
                    className: 'dscf-compare-box',
                    onMouseDown: e => {
                      e.stopPropagation()
                      const el = e.currentTarget
                      compareDragRef.current = { nodeId: node.id, el }
                      const rect = el?.getBoundingClientRect?.()
                      if (rect && rect.width > 0) {
                        const pct = Math.max(2, Math.min(98, Math.round(((e.clientX - rect.left) / rect.width) * 100)))
                        patchNodeData(node.id, { split: pct }, false)
                      }
                    },
                  },
                  (!srcA || !srcB)
                    ? h('div', { style: { height: '100%', display: 'flex', alignItems: 'center', justifyContent: 'center', fontSize: 11, color: 'var(--dscf-text-mute)', padding: 10, textAlign: 'center' } }, '请拖线接两路图像至 image_a / image_b，或生成 2 张图后自动对比')
                    : [
                        h('img', { key: 'b', src: srcB, alt: 'B' }),
                        h('img', { key: 'a', src: srcA, alt: 'A', style: { clipPath: `inset(0 ${100 - split}% 0 0)` } }),
                        h('div', { key: 'line', className: 'dscf-compare-line', style: { left: `${split}%` } }),
                        h('div', { key: 'knob', className: 'dscf-compare-knob', style: { left: `${split}%` } }),
                        h('span', { key: 'ta', className: 'dscf-compare-tag', style: { left: 6 } }, `A · ${itemA?.label || itemA?.model || ''}`),
                        h('span', { key: 'tb', className: 'dscf-compare-tag', style: { right: 6 } }, `B · ${itemB?.label || itemB?.model || ''}`),
                      ]),
                  h('div', { key: 'ca', className: 'dscf-row', style: { justifyContent: 'space-between' } },
                    h('button', { type: 'button', className: 'dsgal-btn dsgal-btn-sm', disabled: imageRenderables.length < 2, onClick: () => patchNodeData(node.id, { manualA: imageRenderables[0] || null, manualB: imageRenderables[1] || null, split: 50 }, true) }, '填入最新2张'),
                    h('button', { type: 'button', className: 'dsgal-btn dsgal-btn-sm', onClick: () => patchNodeData(node.id, { manualA: itemB, manualB: itemA }, true) },
                      h(StudioIcon, { name: 'swap', size: 11 }), '互换 A/B')),
                ]
              })() : null) : null)
          })),

        // Bottom-Left Minimap of All Dynamic Nodes
        h('div', { className: 'dscf-hud-bl', title: '工作流缩略导航 (Minimap)' },
          h('svg', { width: 136, height: 76, style: { display: 'block' } },
            ...(graph.nodes || []).map(n => {
              const def = NODE_DEFS[n.type] || NODE_DEFS.prompt
              const nw = Number(n.w) || def.defaultW
              const nh = estimateNodeHeight(n)
              return h('rect', {
                key: n.id,
                x: 8 + Math.max(0, n.x) * mmScale,
                y: 8 + Math.max(0, n.y) * mmScale,
                width: Math.max(10, nw * mmScale),
                height: Math.max(8, nh * mmScale),
                rx: 2.5,
                fill: selectedIds.has(n.id) ? 'rgba(139,124,248,.38)' : '#222532',
                stroke: def.color,
                strokeWidth: selectedIds.has(n.id) ? 1.5 : 1,
              })
            }))),

        // Bottom-Right Viewport Controls
        h('div', { className: 'dscf-hud-br' },
          h('button', { type: 'button', className: `dsgal-btn dsgal-btn-sm${toolMode === 'select' ? ' dsgal-chip-btn is-on' : ''}`, title: '框选/拖拽工具', onClick: () => setToolMode('select') }, h(StudioIcon, { name: 'pointer', size: 12 })),
          h('button', { type: 'button', className: `dsgal-btn dsgal-btn-sm${toolMode === 'pan' ? ' dsgal-chip-btn is-on' : ''}`, title: '抓手平移画布 (或中键/Alt拖)', onClick: () => setToolMode('pan') }, h(StudioIcon, { name: 'hand', size: 12 })),
          h('div', { className: 'dsgal-divider' }),
          h('button', { type: 'button', className: 'dsgal-btn dsgal-btn-sm', onClick: () => setVp(cur => ({ ...cur, zoom: Math.max(0.32, +(cur.zoom - 0.1).toFixed(2)) })) }, h(StudioIcon, { name: 'minus', size: 12 })),
          h('span', { style: { minWidth: 38, textAlign: 'center', fontSize: 11.5, color: 'var(--dscf-text-dim)', cursor: 'pointer' }, onClick: () => setVp(cur => ({ ...cur, zoom: 1 })) }, `${Math.round(vp.zoom * 100)}%`),
          h('button', { type: 'button', className: 'dsgal-btn dsgal-btn-sm', onClick: () => setVp(cur => ({ ...cur, zoom: Math.min(1.85, +(cur.zoom + 0.1).toFixed(2)) })) }, h(StudioIcon, { name: 'plus', size: 12 })),
          h('button', { type: 'button', className: 'dsgal-btn dsgal-btn-sm', title: '自适应全部节点', onClick: fitCanvas }, h(StudioIcon, { name: 'fit', size: 12 })),
          h('button', { type: 'button', className: `dsgal-btn dsgal-btn-sm${showRail ? ' dsgal-chip-btn is-on' : ''}`, title: '收起/展开右侧产出与队列', onClick: () => setShowRail(v => !v) }, h(StudioIcon, { name: 'sidebar', size: 12 })))),

        // Right Output & Queue Rail
        showRail ? h('aside', { className: 'dscf-canvas-rail' },
          h('div', { className: 'dscf-rail-head' },
            h('div', { className: 'dsgal-seg', style: { padding: 2 } },
              h('button', { type: 'button', className: `dsgal-seg-btn${railTab === 'feed' ? ' is-on' : ''}`, style: { height: 22, padding: '0 8px', fontSize: 11 }, onClick: () => setRailTab('feed') }, `产出 (${renderableItems.length})`),
              h('button', { type: 'button', className: `dsgal-seg-btn${railTab === 'queue' ? ' is-on' : ''}`, style: { height: 22, padding: '0 8px', fontSize: 11 }, onClick: () => setRailTab('queue') }, `队列 (${jobs.length})`)),
            h('button', { type: 'button', className: 'dsgal-btn dsgal-btn-sm', style: { height: 22, padding: '0 6px', fontSize: 11 }, onClick: () => onSwitchTab('gallery') }, '画廊')),
          railTab === 'feed'
            ? h('div', { className: 'dscf-rail-list' },
              renderableItems.slice(0, 30).map(it => {
                const src = galleryMediaUrl(it)
                return h('div', {
                  key: it._key,
                  className: 'dscf-mini-card',
                  title: it.prompt || it.id,
                  onClick: () => setPreviewEntry(it),
                  onDoubleClick: () => onOpenLightboxByItem(it),
                },
                it.kind === 'video' ? h('video', { src, muted: true, preload: 'metadata' }) : h('img', { src, alt: '', loading: 'lazy' }),
                h('div', { className: 'dscf-mini-act', onClick: e => e.stopPropagation() },
                  it.kind !== 'video' ? h('button', { type: 'button', className: 'dsgal-ibtn', style: { width: 20, height: 20, fontSize: 10 }, title: '设为对比 A', onClick: () => onUseAsRef?.(it.local_path || it.url, 'compareA', it.prompt, it) }, 'A') : null,
                  it.kind !== 'video' ? h('button', { type: 'button', className: 'dsgal-ibtn', style: { width: 20, height: 20, fontSize: 10 }, title: '设为对比 B', onClick: () => onUseAsRef?.(it.local_path || it.url, 'compareB', it.prompt, it) }, 'B') : null,
                  it.local_path && it.kind !== 'video' ? h('button', { type: 'button', className: 'dsgal-ibtn', style: { width: 20, height: 20 }, title: '作为新 LoadImage 节点接入画布', onClick: () => onUseAsRef(it.local_path, 'image', it.prompt) },
                    h(StudioIcon, { name: 'pin', size: 10 })) : null))
              }))
            : h('div', { className: 'dscf-hist-list' },
              jobs.slice(0, 24).map(j => {
                const stColor = j.status === 'completed' ? '#34d399' : j.status === 'failed' ? '#f87171' : j.status === 'cancelled' ? '#9ca3b4' : 'var(--dscf-accent-hi)'
                const stText = j.status === 'completed' ? '已完成' : j.status === 'failed' ? '失败' : j.status === 'cancelled' ? '已取消' : `${j.progress ?? 0}%`
                return h('div', { key: `qh-${j.id}`, className: 'dscf-hist-row' },
                  h('div', { className: 'dscf-row', style: { justifyContent: 'space-between' } },
                    h('span', { style: { fontWeight: 600 } }, j.model || j.kind),
                    h('span', { style: { color: stColor, fontSize: 10.5 } }, stText)),
                  j.prompt ? h('span', { style: { color: 'var(--dscf-text-dim)', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }, title: j.prompt }, j.prompt) : null,
                  j.status === 'failed' && j.error ? h('span', { style: { color: '#fca5a5', fontSize: 10.5, wordBreak: 'break-word' } }, String(j.error).slice(0, 90)) : null,
                  h('div', { className: 'dscf-row', style: { justifyContent: 'flex-end' } },
                    (j.status === 'queued' || j.status === 'in_progress')
                      ? h('button', { type: 'button', className: 'dsgal-btn dsgal-btn-sm dsgal-btn-danger', style: { height: 20, padding: '0 6px', fontSize: 10.5 }, onClick: () => void onCancelJob?.(j.id) }, '取消')
                      : [
                          j.prompt ? h('button', { key: 'rm', type: 'button', className: 'dsgal-btn dsgal-btn-sm', style: { height: 20, padding: '0 6px', fontSize: 10.5 }, onClick: () => onRemixJob?.(j) }, '回填') : null,
                          j.prompt ? h('button', { key: 'rt', type: 'button', className: 'dsgal-btn dsgal-btn-sm', style: { height: 20, padding: '0 6px', fontSize: 10.5 }, onClick: () => void onRetryJob?.(j) }, '重跑') : null,
                        ]))
              }))) : null)
    }

    function GalleryWorkspacePanel() {
      const [subTab, setSubTab] = react.useState(() => {
        try {
          const raw = localStorage.getItem(STUDIO_VIEW_KEY)
          const p = raw ? JSON.parse(raw) : null
          if (p?.subTab && ['canvas', 'gallery', 'recipes', 'assets', 'montage'].includes(p.subTab)) return p.subTab
        } catch { /* ignore */ }
        return 'canvas'
      })
      const [glassMode, setGlassMode] = react.useState(() => {
        try {
          const raw = localStorage.getItem(STUDIO_VIEW_KEY)
          return Boolean(raw && JSON.parse(raw)?.glassMode)
        } catch { return false }
      })
      const [jobs, setJobs] = react.useState([])
      const [total, setTotal] = react.useState(0)
      const [dailyStats, setDailyStats] = react.useState(null)
      const [scanDirs, setScanDirs] = react.useState([])
      const [assets, setAssets] = react.useState([])
      const [loading, setLoading] = react.useState(false)

      const [kindFilter, setKindFilter] = react.useState('all')
      const [sourceFilter, setSourceFilter] = react.useState('all')
      const [favOnly, setFavOnly] = react.useState(false)
      const [searchQ, setSearchQ] = react.useState('')

      const [workflowId, setWorkflowId] = react.useState('txt2img')
      const [graph, setGraph] = react.useState(() => {
        try {
          const raw = localStorage.getItem(STUDIO_GRAPH_KEY)
          if (raw) {
            const p = JSON.parse(raw)
            if (Array.isArray(p?.nodes) && p.nodes.length) {
              return { nodes: p.nodes, edges: Array.isArray(p.edges) ? p.edges : [], groups: Array.isArray(p.groups) ? p.groups : [] }
            }
          }
        } catch { /* ignore */ }
        return createDefaultGraph()
      })
      const graphRef = react.useRef(graph)
      graphRef.current = graph
      const undoStackRef = react.useRef([])
      const redoStackRef = react.useRef([])
      const [histTick, setHistTick] = react.useState(0)
      const [selectedNodeId, setSelectedNodeId] = react.useState('')
      const [vpSyncSeq, setVpSyncSeq] = react.useState(0)

      const [promptHistory, setPromptHistory] = react.useState(() => {
        try {
          const raw = localStorage.getItem(STUDIO_HISTORY_KEY)
          const arr = raw ? JSON.parse(raw) : []
          return Array.isArray(arr) ? arr : []
        } catch { return [] }
      })
      const [generating, setGenerating] = react.useState(false)

      const [recipesData, setRecipesData] = react.useState({ categories: [], cameras: [], lightings: [], recipes: [] })
      const [recipeCat, setRecipeCat] = react.useState('all')
      const [slotDrafts, setSlotDrafts] = react.useState({})

      const [ffmpegInfo, setFfmpegInfo] = react.useState(null)
      const [timeline, setTimeline] = react.useState([])
      const [montageAspect, setMontageAspect] = react.useState('16:9')
      const [montageBusy, setMontageBusy] = react.useState(false)

      const [dirInput, setDirInput] = react.useState('')
      const [lightboxIdx, setLightboxIdx] = react.useState(-1)
      const [showTplBrowser, setShowTplBrowser] = react.useState(false)
      const [selectedKey, setSelectedKey] = react.useState('')
      const [previewEntry, setPreviewEntry] = react.useState(null)
      const [notice, setNotice] = react.useState('')
      const [errorMsg, setErrorMsg] = react.useState('')
      const fileRef = react.useRef(null)
      const targetImageNodeRef = react.useRef(null)
      const jsonFileRef = react.useRef(null)
      const trackedJobIdRef = react.useRef('')

      const showNotice = msg => { setErrorMsg(''); setNotice(msg) }
      const showError = msg => { setNotice(''); setErrorMsg(msg) }

      const commitSnapshot = () => {
        if (!Array.isArray(undoStackRef.current)) undoStackRef.current = []
        undoStackRef.current.push(cloneGraph(graphRef.current))
        if (undoStackRef.current.length > 35) undoStackRef.current.shift()
        redoStackRef.current = []
        setHistTick(t => t + 1)
      }

      const updateGraph = (updater, recordUndo = false) => {
        setGraph(cur => {
          if (recordUndo) {
            if (!Array.isArray(undoStackRef.current)) undoStackRef.current = []
            undoStackRef.current.push(cloneGraph(cur))
            if (undoStackRef.current.length > 35) undoStackRef.current.shift()
            redoStackRef.current = []
            setHistTick(t => t + 1)
          }
          const next = typeof updater === 'function' ? updater(cur) : updater
          graphRef.current = next
          try {
            const serial = {
              nodes: (next.nodes || []).map(n => (n.type === 'loadImage' && String(n.data?.src || '').startsWith('data:') && n.data.src.length > 300_000
                ? { ...n, data: { ...n.data, src: '' } }
                : n)),
              edges: next.edges || [],
              groups: next.groups || [],
            }
            localStorage.setItem(STUDIO_GRAPH_KEY, JSON.stringify(serial))
          } catch { /* ignore */ }
          return next
        })
      }

      const undoGraph = () => {
        const prev = Array.isArray(undoStackRef.current) ? undoStackRef.current.pop() : null
        if (!prev) return
        if (!Array.isArray(redoStackRef.current)) redoStackRef.current = []
        redoStackRef.current.push(cloneGraph(graphRef.current))
        updateGraph(() => prev, false)
        setHistTick(t => t + 1)
      }

      const redoGraph = () => {
        const next = Array.isArray(redoStackRef.current) ? redoStackRef.current.pop() : null
        if (!next) return
        if (!Array.isArray(undoStackRef.current)) undoStackRef.current = []
        undoStackRef.current.push(cloneGraph(graphRef.current))
        updateGraph(() => next, false)
        setHistTick(t => t + 1)
      }

      const activeSamplerNode = graph.nodes.find(n => n.id === selectedNodeId && n.type === 'sampler')
        || graph.nodes.find(n => n.type === 'sampler')
      const primaryModel = activeSamplerNode?.data?.model || 'muse-image'

      react.useEffect(() => {
        try { localStorage.setItem(STUDIO_VIEW_KEY, JSON.stringify({ subTab, glassMode })) } catch { /* ignore */ }
      }, [subTab, glassMode])

      const recordPromptHistory = (p, neg, m, ar, st) => {
        const cleanP = String(p || '').trim()
        if (!cleanP) return
        setPromptHistory(prev => {
          const filtered = prev.filter(x => x?.prompt !== cleanP)
          const next = [{ prompt: cleanP, negPrompt: neg || '', model: m, aspectRatio: ar, stylePreset: st || '' }, ...filtered].slice(0, 15)
          try { localStorage.setItem(STUDIO_HISTORY_KEY, JSON.stringify(next)) } catch { /* ignore */ }
          return next
        })
      }

      const loadGallery = async (forceRefresh = false) => {
        setLoading(true)
        try {
          const qs = new URLSearchParams()
          if (kindFilter !== 'all') qs.set('kind', kindFilter)
          if (sourceFilter !== 'all') qs.set('source', sourceFilter)
          if (favOnly) qs.set('favorite', '1')
          if (searchQ.trim()) qs.set('q', searchQ.trim())
          if (forceRefresh) qs.set('refresh', '1')
          qs.set('limit', '120')
          const data = await fetchGalleryJson(`${MEDIA_JOBS_PATH}?${qs.toString()}`)
          const freshJobs = Array.isArray(data.jobs) ? data.jobs : []
          setJobs(freshJobs)
          setTotal(Number(data.total ?? freshJobs.length ?? 0))
          if (data.daily?.stats) setDailyStats(data.daily.stats)
          if (Array.isArray(data.scanDirs)) setScanDirs(data.scanDirs)
          if (Array.isArray(data.assets)) setAssets(data.assets)

          if (trackedJobIdRef.current) {
            const tracked = freshJobs.find(j => j.id === trackedJobIdRef.current)
            if (tracked && tracked.status !== 'queued' && tracked.status !== 'in_progress') {
              trackedJobIdRef.current = ''
              if (tracked.status === 'completed') {
                setPreviewEntry(tracked)
                showNotice(`${tracked.kind === 'video' ? '视频' : '图片'}生成完成，已同步输出节点与画廊`)
              } else if (tracked.status === 'failed') {
                showError(tracked.error || tracked.summary || '异步任务执行失败')
              } else if (tracked.status === 'cancelled') {
                showNotice(tracked.summary || '任务已取消')
              }
            }
          }
        } catch (err) {
          showError(err.message)
        } finally {
          setLoading(false)
        }
      }

      const loadRecipes = async () => {
        try {
          const data = await fetchGalleryJson(MEDIA_RECIPES_PATH)
          const list = data.recipes ?? []
          setRecipesData({
            categories: data.categories ?? [],
            cameras: data.cameras ?? [],
            lightings: data.lightings ?? [],
            recipes: list,
          })
          if (!list.length) return
          updateGraph(cur => ({
            ...cur,
            nodes: cur.nodes.map(n => (n.type === 'recipe' && !n.data?.recipeId ? { ...n, data: { ...n.data, recipeId: list[0].id } } : n)),
          }), false)
        } catch { /* ignore */ }
      }

      const probeMontage = async () => {
        try {
          const res = await fetchGalleryJson(MEDIA_MONTAGE_PATH, { method: 'POST', body: JSON.stringify({ action: 'probe' }) })
          setFfmpegInfo(res)
        } catch (e) {
          setFfmpegInfo({ ok: false, message: e.message })
        }
      }

      react.useEffect(() => {
        ensureGalleryStyles()
        void loadGallery(true)
        void loadRecipes()
      }, [])

      react.useEffect(() => {
        void loadGallery(false)
      }, [kindFilter, sourceFilter, favOnly, searchQ])

      react.useEffect(() => {
        if (subTab === 'montage' && ffmpegInfo === null) void probeMontage()
      }, [subTab])

      const activeJobsList = react.useMemo(() => jobs.filter(j => j.status === 'queued' || j.status === 'in_progress'), [jobs])
      const hasActive = activeJobsList.length > 0
      react.useEffect(() => {
        if (!hasActive && !generating) return undefined
        const kick = generating && !hasActive ? setTimeout(() => void loadGallery(false), 180) : null
        const timer = setInterval(() => void loadGallery(false), 1600)
        return () => {
          if (kick) clearTimeout(kick)
          clearInterval(timer)
        }
      }, [hasActive, generating])

      const renderableItems = react.useMemo(() => {
        const list = []
        for (const j of jobs) {
          if (j.status !== 'completed') continue
          const entries = Array.isArray(j.items) && j.items.length
            ? j.items.filter(it => it && (it.localPath || it.local_path || /^https?:\/\//i.test(it.url || '')))
            : ((j.local_path || /^https?:\/\//i.test(j.url || '')) ? [{ kind: j.kind, localPath: j.local_path, url: j.url }] : [])
          entries.forEach((it, idx) => {
            list.push({
              ...j,
              _key: `${j.id}:${idx}`,
              kind: it.kind || j.kind,
              local_path: it.localPath || it.local_path || j.local_path,
              url: it.url || j.url,
            })
          })
        }
        return list
      }, [jobs])

      const selectedItem = renderableItems.find(x => x._key === selectedKey) ?? renderableItems[0] ?? null

      const getExistingRefs = () => (graphRef.current?.nodes || [])
        .filter(n => n.type === 'loadImage' && n.data?.src)
        .map(n => n.data.src)

      const applyWorkflowTemplate = (tplId, opts = {}) => {
        const tpl = WORKFLOW_TEMPLATES.find(w => w.id === tplId)
        if (!tpl) return
        const existingRefs = getExistingRefs()
        const firstPromptNode = (graphRef.current?.nodes || []).find(n => n.type === 'prompt')
        const curText = String(firstPromptNode?.data?.text || '').trim()
        const isStarter = !curText || WORKFLOW_TEMPLATES.some(w => w.starterPrompt === curText)
        const nextGraph = buildTemplateGraph(tpl, {
          existingRefs,
          keepPrompt: opts.fillStarterPrompt === false || (opts.fillStarterPrompt !== true && !isStarter),
          currentPrompt: curText,
        })
        setWorkflowId(tplId)
        updateGraph(() => nextGraph, true)
        setVpSyncSeq(s => s + 1)
        setSubTab('canvas')
        const refNote = existingRefs.length && !tpl.useImage
          ? `（已保留你当前的 ${existingRefs.length} 张参考图节点并连线）`
          : (tpl.useImage && !existingRefs.length ? '（请在 LoadImage 上传参考图）' : '')
        showNotice(`已载入工作流「${tpl.label}」（${nextGraph.nodes.length} 节点 / ${nextGraph.edges.length} 连线）${refNote}`)
      }

      const waitJobFinish = async jobId => {
        const started = Date.now()
        while (Date.now() - started < 620_000) {
          await new Promise(r => setTimeout(r, 1800))
          const data = await fetchGalleryJson(`${MEDIA_JOBS_PATH}?limit=40`).catch(() => null)
          const found = data?.jobs?.find(j => j.id === jobId)
          if (!found) continue
          updateGraph(cur => ({
            ...cur,
            nodes: cur.nodes.map(n => (n.data?.lastJobId === jobId ? { ...n, data: { ...n.data, progress: found.progress ?? n.data.progress, stage: found.stage || n.data.stage } } : n)),
          }), false)
          if (found.status === 'completed' || found.status === 'failed' || found.status === 'cancelled') return found
        }
        return null
      }

      const runGraphPipeline = async (targetNodeIds = null) => {
        const gSnap = graphRef.current
        const allSamplers = gSnap.nodes.filter(n => n.type === 'sampler' && !n.bypassed)
        const runTargets = targetNodeIds?.length
          ? targetNodeIds
          : allSamplers.map(n => n.id)
        if (!runTargets.length) {
          showError('画布上没有启用的采样器节点，请点「添加节点 -> 采样器」')
          return
        }
        const { waves, subset } = getTopologicalOrder(gSnap, runTargets)
        const execIds = [...subset].filter(id => {
          const n = gSnap.nodes.find(x => x.id === id)
          return n && !n.bypassed && (n.type === 'sampler' || n.type === 'promptEnhance')
        })
        if (!execIds.length) {
          showError('目标链路没有可执行节点')
          return
        }

        const runtimeResults = {}
        setGenerating(true)
        updateGraph(cur => ({
          ...cur,
          nodes: cur.nodes.map(n => (execIds.includes(n.id) ? { ...n, data: { ...n.data, status: 'queued', error: '', progress: 0 } } : n)),
        }), false)

        try {
          for (const wave of waves) {
            const activeWave = wave.filter(id => execIds.includes(id))
            if (!activeWave.length) continue

            const waveResults = await Promise.all(activeWave.map(async nid => {
              const latestGraph = graphRef.current
              const node = latestGraph.nodes.find(n => n.id === nid)
              if (!node) return { id: nid, ok: true }
              updateGraph(cur => ({
                ...cur,
                nodes: cur.nodes.map(x => (x.id === nid ? { ...x, data: { ...x.data, status: 'running', progress: 12, stage: '准备上游输入…' } } : x)),
              }), false)

              const resolved = resolveUpstreamInputs(nid, latestGraph, runtimeResults)

              if (node.type === 'promptEnhance') {
                if (!resolved.prompt) return { id: nid, ok: true }
                const res = await fetchGalleryJson(MEDIA_RECIPES_PATH, {
                  method: 'POST',
                  body: JSON.stringify({
                    action: 'enhance',
                    prompt: resolved.prompt,
                    kind: 'image',
                    camera: node.data?.camera || '',
                    lighting: node.data?.lighting || '',
                  }),
                })
                if (res.prompt) {
                  runtimeResults[nid] = { enhancedText: res.prompt }
                  updateGraph(cur => ({
                    ...cur,
                    nodes: cur.nodes.map(x => (x.id === nid ? { ...x, data: { ...x.data, status: 'completed', enhancedText: res.prompt } } : x)),
                  }), false)
                }
                return { id: nid, ok: true }
              }

              // Sampler Execution
              const runModel = node.data?.model || 'muse-image'
              const isVid = runModel.includes('video')
              const runAspect = node.data?.aspectRatio || '16:9'
              const runCount = Number(node.data?.count) || 1
              const runDuration = Number(node.data?.duration) || 5
              const loops = Math.max(1, Math.min(4, Number(node.data?.batchRuns) || 1))
              if (!resolved.prompt && !resolved.refImages.length) {
                throw new Error(`节点「${node.title || 'Sampler'}」既未接入 Prompt 也未连接 LoadImage 参考图`)
              }

              recordPromptHistory(resolved.prompt, resolved.negPrompt, runModel, runAspect, resolved.style)
              let lastJob = null

              for (let runIdx = 0; runIdx < loops; runIdx += 1) {
                showNotice(`[${node.title || runModel}] 执行中${loops > 1 ? ` (${runIdx + 1}/${loops})` : ''}${resolved.refImages.length ? ` · 已带入 ${resolved.refImages.length} 张参考图` : ''}…`)
                const data = await fetchGalleryJson(MEDIA_GENERATE_PATH, {
                  method: 'POST',
                  body: JSON.stringify({
                    kind: isVid ? 'video' : 'image',
                    model: runModel,
                    prompt: resolved.prompt,
                    aspectRatio: runAspect,
                    count: isVid ? 1 : runCount,
                    duration: isVid ? runDuration : undefined,
                    ...(resolved.style ? { style: resolved.style } : {}),
                    ...(resolved.negPrompt ? { negativePrompt: resolved.negPrompt } : {}),
                    ...(resolved.refImages.length ? { referenceImage: resolved.refImages[0], referenceImages: resolved.refImages } : {}),
                  }),
                })
                let jobRes = data.job
                if (!data.ok && !jobRes) throw new Error(data.error || '生成失败')
                if (jobRes?.id && (jobRes.status === 'queued' || jobRes.status === 'in_progress')) {
                  trackedJobIdRef.current = jobRes.id
                  updateGraph(cur => ({
                    ...cur,
                    nodes: cur.nodes.map(x => (x.id === nid ? { ...x, data: { ...x.data, lastJobId: jobRes.id, progress: 20, stage: isVid ? '云端渲染中' : '生成中' } } : x)),
                  }), false)
                  const awaited = await waitJobFinish(jobRes.id)
                  if (awaited) jobRes = awaited
                }
                if (jobRes?.status === 'failed') {
                  throw new Error(jobRes.error || jobRes.summary || data.error || '采样失败')
                }
                if (jobRes?.status === 'cancelled') {
                  throw new Error('任务已取消')
                }
                lastJob = jobRes
              }

              if (lastJob) {
                runtimeResults[nid] = lastJob
                setPreviewEntry(lastJob)
              }
              updateGraph(cur => ({
                ...cur,
                nodes: cur.nodes.map(x => (x.id === nid ? {
                  ...x,
                  data: { ...x.data, status: 'completed', progress: 100, stage: '完成', error: '', lastResult: lastJob || x.data.lastResult },
                } : x)),
              }), false)
              return { id: nid, ok: true }
            }))
            void waveResults
          }
          await loadGallery(true)
          showNotice('工作流链路全部执行完成')
        } catch (err) {
          const msg = err?.message || '流水线执行失败'
          updateGraph(cur => ({
            ...cur,
            nodes: cur.nodes.map(x => (x.data?.status === 'running' || x.data?.status === 'queued'
              ? { ...x, data: { ...x.data, status: /取消/.test(msg) ? 'idle' : 'failed', error: /取消/.test(msg) ? '' : msg } }
              : x)),
          }), false)
          if (/取消|cancelled/i.test(msg)) showNotice(msg)
          else showError(msg)
        } finally {
          setGenerating(false)
        }
      }

      const remixJob = job => {
        if (!job) return
        updateGraph(cur => {
          const pNode = cur.nodes.find(n => n.type === 'prompt')
          const sNode = cur.nodes.find(n => n.type === 'sampler')
          return {
            ...cur,
            nodes: cur.nodes.map(n => {
              if (pNode && n.id === pNode.id && job.prompt) return { ...n, data: { ...n.data, text: job.prompt } }
              if (sNode && n.id === sNode.id) {
                return {
                  ...n,
                  data: {
                    ...n.data,
                    ...( ['muse-image', 'muse-video', 'doubao-image', 'doubao-video'].includes(job.model) ? { model: job.model } : {}),
                    ...(job.aspectRatio ? { aspectRatio: job.aspectRatio } : {}),
                  },
                }
              }
              return n
            }),
          }
        }, true)
        setSubTab('canvas')
        showNotice('已将历史任务参数回填到工作流节点')
      }

      const retryJob = job => {
        if (!job) return
        remixJob(job)
        const firstSampler = graphRef.current?.nodes?.find(n => n.type === 'sampler')
        return runGraphPipeline(firstSampler ? [firstSampler.id] : null)
      }

      const exportWorkflowJson = () => {
        let vpState = { x: 16, y: 12, zoom: 0.82 }
        try {
          const raw = JSON.parse(localStorage.getItem(STUDIO_LAYOUT_KEY) || '{}')
          if (raw?.vp) vpState = raw.vp
        } catch { /* ignore */ }
        const payload = {
          schema: 'dsh-doubao-studio/workflow/v2',
          exportedAt: new Date().toISOString(),
          nodes: graphRef.current.nodes,
          edges: graphRef.current.edges,
          groups: graphRef.current.groups,
          vp: vpState,
        }
        const jsonText = JSON.stringify(payload, null, 2)
        try {
          if (typeof Blob !== 'undefined' && typeof URL !== 'undefined' && typeof URL.createObjectURL === 'function' && typeof document !== 'undefined') {
            const url = URL.createObjectURL(new Blob([jsonText], { type: 'application/json' }))
            const a = document.createElement('a')
            a.href = url
            a.download = `doubao-comfy-workflow-${Date.now()}.json`
            document.body.appendChild(a)
            a.click?.()
            a.remove()
            URL.revokeObjectURL?.(url)
            showNotice('已导出多节点工作流 JSON (v2)')
            return
          }
        } catch { /* fallback to clipboard */ }
        try { navigator?.clipboard?.writeText(jsonText); showNotice('已将工作流 JSON 复制到剪贴板') } catch { showError('导出失败') }
      }

      const importWorkflowJson = rawText => {
        try {
          const existingRefs = getExistingRefs()
          const res = parseComfyWorkflowJson(rawText, { currentModel: primaryModel, existingRefs, existingRef: existingRefs[0] || '' })
          if (!res?.ok || !res.graph) {
            showError(res?.error || '未能识别该工作流 JSON 格式')
            return
          }
          if (res.format === 'studio-v2' && existingRefs.length) {
            let idx = 0
            for (const n of res.graph.nodes) {
              if (n.type === 'loadImage' && !n.data?.src && existingRefs[idx]) {
                n.data = { ...n.data, src: existingRefs[idx] }
                idx += 1
              }
            }
          }
          updateGraph(() => res.graph, true)
          setVpSyncSeq(s => s + 1)
          setSubTab('canvas')
          if (res.format === 'studio-v2' || res.format === 'studio') {
            showNotice(`已还原多节点工作流（${res.graph.nodes.length} 节点 / ${res.graph.edges.length} 连线）`)
            return
          }
          const tags = [
            `${res.graph.nodes.length} 节点`,
            `${res.graph.edges.length} 条连线`,
            `模型 ${res.model}`,
            res.aspectRatio ? `比例 ${res.aspectRatio}` : '',
            res.needsImage ? (existingRefs.length ? '已保留当前参考图' : `需上传 LoadImage${res.refFileName ? ` (${res.refFileName})` : ''}`) : '',
          ].filter(Boolean)
          showNotice(`已导入 ComfyUI ${res.isApiFormat ? 'API' : '节点图'} JSON：${tags.join(' · ')}`)
        } catch {
          showError('工作流 JSON 解析失败，请检查文件内容')
        }
      }

      const handleImportJsonFile = e => {
        const f = e.target?.files?.[0]
        if (e.target) e.target.value = ''
        if (!f || typeof FileReader === 'undefined') return
        const reader = new FileReader()
        reader.onload = () => { if (typeof reader.result === 'string') importWorkflowJson(reader.result) }
        reader.readAsText(f)
      }

      const handleCancelJob = async id => {
        if (!id) return
        try {
          await fetchGalleryJson(`${MEDIA_CANCEL_PATH}?id=${encodeURIComponent(id)}`, { method: 'POST' })
          showNotice('已发送取消指令，正在终止任务…')
          await loadGallery(false)
        } catch (err) { showError(err.message) }
      }

      const enhanceNode = async nodeId => {
        const node = graphRef.current?.nodes?.find(n => n.id === nodeId)
        if (!node) return
        const resolved = resolveUpstreamInputs(nodeId, graphRef.current, {})
        if (!resolved.prompt) { showError('请先连入上游 Prompt 节点再润色'); return }
        try {
          const res = await fetchGalleryJson(MEDIA_RECIPES_PATH, {
            method: 'POST',
            body: JSON.stringify({
              action: 'enhance',
              prompt: resolved.prompt,
              kind: primaryModel.includes('video') ? 'video' : 'image',
              camera: node.data?.camera || '',
              lighting: node.data?.lighting || '',
            }),
          })
          if (res.prompt) {
            updateGraph(cur => ({
              ...cur,
              nodes: cur.nodes.map(n => (n.id === nodeId ? { ...n, data: { ...n.data, enhancedText: res.prompt, status: 'completed' } } : n)),
            }), true)
            showNotice('已完成润色并向下游节点输出')
          }
        } catch (err) { showError(err.message) }
      }

      const saveRecipeFromText = async text => {
        const clean = String(text || '').trim()
        if (!clean) { showError('请先填写 Prompt 再存为配方'); return }
        try {
          await fetchGalleryJson(MEDIA_RECIPES_PATH, {
            method: 'POST',
            body: JSON.stringify({ action: 'save', recipe: { title: clean.slice(0, 20), prompt: clean, kind: primaryModel.includes('video') ? 'video' : 'image', aspectRatio: activeSamplerNode?.data?.aspectRatio || '16:9' } }),
          })
          await loadRecipes()
          showNotice('已保存至「配方灵感」')
        } catch (e) { showError(e.message) }
      }

      const applyRecipeNode = async (nodeId, recipe) => {
        if (!recipe) return
        const vals = slotDrafts[recipe.id] || {}
        const res = await fetchGalleryJson(MEDIA_RECIPES_PATH, {
          method: 'POST',
          body: JSON.stringify({ action: 'fill', id: recipe.id, values: vals }),
        })
        if (res.prompt) {
          updateGraph(cur => ({
            ...cur,
            nodes: cur.nodes.map(n => (n.id === nodeId ? { ...n, data: { ...n.data, recipeId: recipe.id, resolvedText: res.prompt } } : n)),
          }), true)
          showNotice(`配方「${recipe.title}」已填入，可通过输出 port 连向任意采样器`)
        }
      }

      const handleMutate = async (id, patch) => {
        try {
          await fetchGalleryJson(MEDIA_MUTATE_PATH, { method: 'POST', body: JSON.stringify({ id, ...patch }) })
          await loadGallery(false)
        } catch (err) { showError(err.message) }
      }

      const handleReveal = async path => {
        try {
          await fetchGalleryJson(MEDIA_REVEAL_PATH, { method: 'POST', body: JSON.stringify({ path }) })
        } catch (err) { showError(err.message) }
      }

      const handleSaveAsset = async payload => {
        const res = await fetchGalleryJson(MEDIA_ASSETS_PATH, { method: 'POST', body: JSON.stringify({ action: 'saveAsset', asset: payload }) })
        if (Array.isArray(res.assets)) setAssets(res.assets)
      }

      const setImageSrcOnNode = (nodeId, src, filename = '') => {
        let autoWired = false
        updateGraph(cur => {
          const targetSampler = cur.nodes.find(n => n.id === selectedNodeId && n.type === 'sampler')
            || cur.nodes.find(n => n.type === 'sampler')
          let imgNode = cur.nodes.find(n => n.id === nodeId)
          let nextNodes = cur.nodes
          let nextEdges = cur.edges
          if (!imgNode) {
            const newImg = { id: nodeId || genGraphId('img'), type: 'loadImage', x: 32, y: 340, w: NODE_DEFS.loadImage.defaultW, title: filename || 'LoadImage', collapsed: false, bypassed: false, locked: false, data: { src, name: filename } }
            nextNodes = [...cur.nodes, newImg]
            imgNode = newImg
          } else {
            nextNodes = cur.nodes.map(n => (n.id === imgNode.id ? { ...n, bypassed: false, data: { ...n.data, src, name: filename || n.data?.name || '' } } : n))
          }
          const hasOut = nextEdges.some(e => e.source === imgNode.id)
          if (!hasOut && targetSampler) {
            const conn = connectGraphEdge({ nodes: nextNodes, edges: nextEdges, groups: cur.groups }, { nodeId: imgNode.id, slotId: 'image', side: 'out' }, { nodeId: targetSampler.id, slotId: 'ref_images', side: 'in' })
            if (conn.ok) { nextEdges = conn.graph.edges; autoWired = true }
          }
          return { ...cur, nodes: nextNodes, edges: nextEdges }
        }, true)
        showNotice(autoWired ? '参考图已加载并自动连线接入采样器' : '参考图已载入 LoadImage 节点')
      }

      const readImageFileForNode = (nodeId, f) => {
        if (!f || typeof FileReader === 'undefined') return
        const reader = new FileReader()
        reader.onload = () => {
          if (typeof reader.result === 'string') setImageSrcOnNode(nodeId, reader.result, f.name || '')
        }
        reader.readAsDataURL(f)
      }

      const handleUseLocalFile = e => {
        const f = e.target?.files?.[0]
        if (e.target) e.target.value = ''
        const tid = targetImageNodeRef.current || graphRef.current?.nodes?.find(n => n.type === 'loadImage' && !n.data?.src)?.id || graphRef.current?.nodes?.find(n => n.type === 'loadImage')?.id || genGraphId('img')
        targetImageNodeRef.current = null
        readImageFileForNode(tid, f)
      }

      const sendToRefNode = (path, targetKind = 'image', p, rawItem = null) => {
        if (targetKind === 'compareA' || targetKind === 'compareB') {
          updateGraph(cur => {
            let cmp = cur.nodes.find(n => n.type === 'compare')
            let nodes = cur.nodes
            if (!cmp) {
              cmp = { id: genGraphId('cmp'), type: 'compare', x: 764, y: 410, w: NODE_DEFS.compare.defaultW, title: 'A/B 对比', collapsed: false, bypassed: false, locked: false, data: { manualA: null, manualB: null, split: 50 } }
              nodes = [...cur.nodes, cmp]
            }
            const field = targetKind === 'compareA' ? 'manualA' : 'manualB'
            return { ...cur, nodes: nodes.map(n => (n.id === cmp.id ? { ...n, data: { ...n.data, [field]: rawItem || { local_path: path, prompt: p } } } : n)) }
          }, true)
          showNotice(`已填入对比槽位 ${targetKind === 'compareA' ? 'A' : 'B'}`)
          return
        }
        let targetId = ''
        updateGraph(cur => {
          const emptyImg = cur.nodes.find(n => n.type === 'loadImage' && !n.data?.src)
          let nodes = cur.nodes
          let edges = cur.edges
          if (emptyImg) {
            targetId = emptyImg.id
            nodes = nodes.map(n => (n.id === targetId ? { ...n, bypassed: false, data: { ...n.data, src: path } } : n))
          } else {
            targetId = genGraphId('img')
            const imgCount = cur.nodes.filter(n => n.type === 'loadImage').length
            const newNode = { id: targetId, type: 'loadImage', x: 32, y: 340 + imgCount * 265, w: NODE_DEFS.loadImage.defaultW, title: imgCount > 0 ? `LoadImage #${imgCount + 1}` : '参考图像 · LoadImage', collapsed: false, bypassed: false, locked: false, data: { src: path, name: '' } }
            nodes = [...nodes, newNode]
          }
          const sam = cur.nodes.find(n => n.id === selectedNodeId && n.type === 'sampler') || cur.nodes.find(n => n.type === 'sampler')
          if (sam) {
            const wantModel = targetKind === 'video' ? (sam.data?.model?.includes('doubao') ? 'doubao-video' : 'muse-video') : sam.data?.model
            nodes = nodes.map(n => (n.id === sam.id ? { ...n, data: { ...n.data, ...(wantModel ? { model: wantModel } : {}) } } : n))
            const conn = connectGraphEdge({ nodes, edges, groups: cur.groups }, { nodeId: targetId, slotId: 'image', side: 'out' }, { nodeId: sam.id, slotId: 'ref_images', side: 'in' })
            if (conn.ok) edges = conn.graph.edges
          }
          if (p) {
            const pNode = cur.nodes.find(n => n.type === 'prompt' && !n.data?.text)
            if (pNode) nodes = nodes.map(n => (n.id === pNode.id ? { ...n, data: { ...n.data, text: p } } : n))
          }
          return { ...cur, nodes, edges }
        }, true)
        setSubTab('canvas')
        showNotice(targetKind === 'video' ? '已接入 LoadImage 并连线至首帧视频采样器' : '已作为参考图节点连入采样器')
      }

      const applyRecipe = async (recipe, stayInCanvas = false) => {
        const vals = slotDrafts[recipe.id] || {}
        const res = await fetchGalleryJson(MEDIA_RECIPES_PATH, {
          method: 'POST',
          body: JSON.stringify({ action: 'fill', id: recipe.id, values: vals }),
        })
        updateGraph(cur => {
          const pNode = cur.nodes.find(n => n.type === 'prompt')
          const sam = cur.nodes.find(n => n.type === 'sampler')
          let nodes = cur.nodes.map(n => {
            if (pNode && n.id === pNode.id && res.prompt) return { ...n, data: { ...n.data, text: res.prompt } }
            if (sam && n.id === sam.id) {
              const curM = n.data?.model || 'muse-image'
              const nextM = recipe.kind === 'video' ? (curM.includes('doubao') ? 'doubao-video' : 'muse-video') : (curM.includes('doubao') ? 'doubao-image' : 'muse-image')
              return { ...n, data: { ...n.data, model: nextM, ...(recipe.aspectRatio ? { aspectRatio: recipe.aspectRatio } : {}), ...(recipe.duration ? { duration: recipe.duration } : {}) } }
            }
            return n
          })
          let edges = cur.edges
          if (recipe.needsReference && !nodes.some(n => n.type === 'loadImage')) {
            const imgN = { id: genGraphId('img'), type: 'loadImage', x: 32, y: 340, w: NODE_DEFS.loadImage.defaultW, title: 'LoadImage', collapsed: false, bypassed: false, locked: false, data: { src: '', name: '' } }
            nodes = [...nodes, imgN]
            if (sam) {
              const c = connectGraphEdge({ nodes, edges, groups: cur.groups }, { nodeId: imgN.id, slotId: 'image', side: 'out' }, { nodeId: sam.id, slotId: 'ref_images', side: 'in' })
              if (c.ok) edges = c.graph.edges
            }
          }
          return { ...cur, nodes, edges }
        }, true)
        if (!stayInCanvas) setSubTab('canvas')
        showNotice(`已套用配方「${recipe.title}」到画布${recipe.needsReference ? '（请在 LoadImage 上传参考图）' : ''}`)
      }

      const openLightboxByItem = target => {
        const idx = renderableItems.findIndex(x => x._key === target?._key || x.id === target?.id)
        if (idx >= 0) setLightboxIdx(idx)
      }

      const navItems = [
        ['canvas', '画布', '节点工作流画布', 'nodes'],
        ['gallery', '画廊', `作品画廊 (${renderableItems.length})`, 'grid'],
        ['recipes', '配方', `配方灵感 (${recipesData.recipes.length})`, 'sparkles'],
        ['assets', '资产', `参考资产 (${assets.length})`, 'layers'],
        ['montage', '拼接', `短片拼接 (${timeline.length})`, 'film'],
      ]

      return h('div', { className: `dsgal-root${glassMode ? ' dsgal-glass' : ''}` },
        h('input', { ref: fileRef, type: 'file', accept: 'image/*', style: { display: 'none' }, onChange: handleUseLocalFile }),
        h('input', { ref: jsonFileRef, type: 'file', accept: '.json,application/json', style: { display: 'none' }, onChange: handleImportJsonFile }),

        // ComfyUI Linear Top Bar
        h('header', { className: 'dsgal-topbar' },
          h('div', { className: 'dsgal-top-left' },
            h('span', { className: 'dsgal-brand' },
              h('span', { className: 'dsgal-brand-mark' }, h(StudioIcon, { name: 'nodes', size: 14 })),
              'Studio'),
            h('div', { className: 'dsgal-divider' }),
            h(StudioSelect, {
              prefix: '工作流',
              value: workflowId,
              options: WORKFLOW_TEMPLATES.map(w => ({ value: w.id, label: w.label })),
              onChange: applyWorkflowTemplate,
            }),
            h('button', {
              type: 'button',
              className: 'dsgal-btn dsgal-btn-sm',
              title: '浏览 ComfyUI 分类工作流模板库',
              onClick: () => setShowTplBrowser(true),
            }, h(StudioIcon, { name: 'grid', size: 12 }), `模板库 (${WORKFLOW_TEMPLATES.length})`),
            h('div', { className: 'dsgal-seg' },
              ...navItems.map(([id, shortLabel, fullLabel, icon]) => h('button', {
                key: id,
                type: 'button',
                title: fullLabel,
                className: `dsgal-seg-btn${subTab === id ? ' is-on' : ''}`,
                onClick: () => setSubTab(id),
              }, h(StudioIcon, { name: icon, size: 13 }), shortLabel)))),
          h('div', { className: 'dsgal-top-right' },
            dailyStats ? h('span', { className: 'dsgal-chip' }, `图${dailyStats.images ?? 0} · 影${dailyStats.videos ?? 0} · 库${total}`) : null,
            h('button', {
              type: 'button',
              className: `dsgal-btn dsgal-btn-sm${glassMode ? ' dsgal-chip-btn is-on' : ''}`,
              title: '切换壁纸透视玻璃 / 专注暗黑基底',
              onClick: () => setGlassMode(v => !v),
            }, h(StudioIcon, { name: 'glass', size: 13 })),
            h('button', {
              type: 'button',
              className: `dsgal-btn dsgal-btn-pri${generating || hasActive ? ' is-running' : ''}`,
              disabled: generating,
              onClick: () => void runGraphPipeline(null),
            }, h(StudioIcon, { name: 'play', size: 12 }), generating ? '运行中…' : hasActive ? `队列 ${activeJobsList.length}` : '运行 Queue'))),

        // Floating Non-intrusive Toast Notice / Error
        (notice || errorMsg) ? h('div', { className: `dsgal-toast${errorMsg ? ' is-err' : ''}` },
          h('span', null, errorMsg || notice),
          h('button', { type: 'button', className: 'dsgal-btn dsgal-btn-sm', style: { height: 20, padding: '0 6px' }, onClick: () => { setNotice(''); setErrorMsg('') } },
            h(StudioIcon, { name: 'close', size: 11 }))) : null,

        // ComfyUI Shell Body: Left Rail + Active Stage
        h('div', { className: 'dsgal-shell' },
          h('nav', { className: 'dsgal-rail', 'aria-label': '创作视图导航' },
            ...navItems.map(([id, _shortLabel, fullLabel, icon]) => h('button', {
              key: id,
              type: 'button',
              title: fullLabel,
              className: `dsgal-rail-btn${subTab === id ? ' is-on' : ''}`,
              onClick: () => setSubTab(id),
            }, h(StudioIcon, { name: icon, size: 16 }))),
            h('div', { className: 'dsgal-rail-sp' }),
            h('button', {
              type: 'button',
              title: '扫描刷新本机画廊',
              className: 'dsgal-rail-btn',
              onClick: () => void loadGallery(true),
            }, h(StudioIcon, { name: 'refresh', size: 15 }))),

          h('main', { className: 'dsgal-stage' },
            subTab === 'canvas' ? h(NodeCanvasWorkspace, {
              graph, selectedNodeId, setSelectedNodeId,
              onUpdateGraph: updateGraph, onCommitSnapshot: commitSnapshot,
              onUndo: undoGraph, onRedo: redoGraph,
              canUndo: histTick >= 0 && (undoStackRef.current?.length ?? 0) > 0,
              canRedo: histTick >= 0 && (redoStackRef.current?.length ?? 0) > 0,
              onRunPipeline: runGraphPipeline, onEnhanceNode: enhanceNode,
              onSaveRecipeFromNode: saveRecipeFromText, onApplyRecipeNode: applyRecipeNode, onCancelJob: handleCancelJob,
              onPickImageForNode: nid => { targetImageNodeRef.current = nid; fileRef.current?.click() },
              onDropImageFileForNode: readImageFileForNode,
              onOpenImportJson: () => jsonFileRef.current?.click(), onImportWorkflowJson: importWorkflowJson, onExportWorkflowJson: exportWorkflowJson,
              onOpenTemplates: () => setShowTplBrowser(true),
              onRemixJob: remixJob, onRetryJob: retryJob, onOpenLightboxByItem: openLightboxByItem,
              onUseAsRef: sendToRefNode, onReveal: handleReveal, onSwitchTab: setSubTab, onShowNotice: showNotice, onShowError: showError,
              generating, activeJobs: activeJobsList, jobs, renderableItems, previewEntry, setPreviewEntry,
              recipesData, slotDrafts, setSlotDrafts, assets, promptHistory, vpSyncSeq,
            }) : null,

            subTab === 'gallery' ? h('div', { className: 'dsgal-pane' },
              h('div', { className: 'dsgal-pane-main' },
                h('div', { className: 'dsgal-toolbar' },
                  h('div', { className: 'dscf-row' },
                    h('div', { className: 'dsgal-seg' },
                      ...[['all', '全部'], ['image', '图片'], ['video', '视频']].map(([id, lbl]) =>
                        h('button', { key: id, type: 'button', className: `dsgal-seg-btn${kindFilter === id ? ' is-on' : ''}`, onClick: () => setKindFilter(id) }, lbl))),
                    h('button', {
                      type: 'button',
                      className: `dsgal-chip dsgal-chip-btn${favOnly ? ' is-on' : ''}`,
                      style: { height: 30 },
                      onClick: () => setFavOnly(v => !v),
                    }, h(StudioIcon, { name: 'star', size: 13, filled: favOnly }), '仅看收藏'),
                    h(StudioSelect, {
                      prefix: '来源',
                      value: sourceFilter,
                      options: [
                        { value: 'all', label: '全部引擎与磁盘' },
                        { value: 'muse', label: 'Muse 引擎' },
                        { value: 'doubao', label: '豆包引擎' },
                        { value: 'disk', label: '本地磁盘收录' },
                      ],
                      onChange: setSourceFilter,
                    })),
                  h('div', { className: 'dscf-row' },
                    h('div', { style: { position: 'relative', display: 'inline-flex', alignItems: 'center' } },
                      h('span', { style: { position: 'absolute', left: 9, color: 'var(--dscf-text-mute)', pointerEvents: 'none', display: 'inline-flex' } },
                        h(StudioIcon, { name: 'search', size: 13 })),
                      h('input', {
                        className: 'dsgal-input',
                        style: { width: 210, paddingLeft: 28 },
                        placeholder: '搜索 Prompt / 文件名 / 模型…',
                        value: searchQ,
                        onChange: e => setSearchQ(e.target.value),
                      })),
                    h('button', { type: 'button', className: 'dsgal-btn', disabled: loading, onClick: () => void loadGallery(true) },
                      h(StudioIcon, { name: 'refresh', size: 13 }), loading ? '扫描中' : '扫描刷新'))),

                activeJobsList.map(j => h('div', { key: `act-${j.id}`, className: 'dsgal-card-box', style: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' } },
                  h('span', { style: { fontSize: 12 } }, `${j.model} · ${j.stage || j.status} (${j.progress ?? 0}%) — ${String(j.prompt ?? '').slice(0, 72)}`),
                  h('div', { className: 'dscf-row' },
                    j.conversation_id ? h('button', { type: 'button', className: 'dsgal-btn dsgal-btn-sm', onClick: () => fetchGalleryJson(`${MEDIA_RESUME_PATH}?id=${encodeURIComponent(j.id)}`, { method: 'POST' }).then(() => loadGallery(false)) }, '续查') : null,
                    h('button', { type: 'button', className: 'dsgal-btn dsgal-btn-sm dsgal-btn-danger', onClick: () => void handleCancelJob(j.id) }, '取消')))),

                renderableItems.length === 0
                  ? h('div', { className: 'dsgal-card-box', style: { alignItems: 'center', textAlign: 'center', padding: 48 } },
                    h(StudioIcon, { name: 'image', size: 28 }),
                    h('strong', { style: { fontSize: 14 } }, '暂无符合条件的图片或视频'),
                    h('span', { style: { color: 'var(--dscf-text-dim)' } }, '前往「节点画布」执行生成，或点击右上角扫描收录本机文件夹。'),
                    h('button', { type: 'button', className: 'dsgal-btn dsgal-btn-pri', onClick: () => setSubTab('canvas') }, '回到节点画布'))
                  : h('div', { className: 'dsgal-grid' },
                    renderableItems.map((item, idx) => {
                      const src = galleryMediaUrl(item)
                      const lp = item.local_path || ''
                      const isSel = selectedItem?._key === item._key
                      return h('div', {
                        key: item._key,
                        className: `dsgal-card${isSel ? ' is-sel' : ''}`,
                        onClick: () => setSelectedKey(item._key),
                        onDoubleClick: () => setLightboxIdx(idx),
                      },
                      h('div', { className: 'dsgal-thumb' },
                        item.kind === 'video'
                          ? h('video', {
                            src,
                            muted: true,
                            loop: true,
                            playsInline: true,
                            preload: 'metadata',
                            onMouseEnter: e => { try { void e.currentTarget.play()?.catch?.(() => {}) } catch {} },
                            onMouseLeave: e => { try { e.currentTarget.pause(); e.currentTarget.currentTime = 0 } catch {} },
                          })
                          : h('img', { src, alt: item.prompt || '', loading: 'lazy' }),
                        h('span', { className: 'dsgal-badge' },
                          h(StudioIcon, { name: item.kind === 'video' ? 'video' : 'image', size: 11 }),
                          item.model || item.kind),
                        h('div', { className: `dsgal-card-top${item.favorite ? ' dsgal-fav-active' : ''}`, onClick: e => e.stopPropagation() },
                          h('button', { type: 'button', className: 'dsgal-ibtn', title: '收藏', onClick: () => void handleMutate(item.id, { favorite: !item.favorite }) },
                            h(StudioIcon, { name: 'star', size: 12, filled: Boolean(item.favorite) })),
                          lp && item.kind !== 'video' ? h('button', { type: 'button', className: 'dsgal-ibtn', title: '送到画布 LoadImage', onClick: () => sendToRefNode(lp, 'image', item.prompt) },
                            h(StudioIcon, { name: 'pin', size: 12 })) : null,
                          lp ? h('button', { type: 'button', className: 'dsgal-ibtn', title: '加入短片拼接', onClick: () => { setTimeline(tl => [...tl, { path: lp, kind: item.kind, seconds: 3, prompt: item.prompt }]); showNotice('已加入短片拼接时间轴') } },
                            h(StudioIcon, { name: 'film', size: 12 })) : null,
                          h('button', { type: 'button', className: 'dsgal-ibtn', title: '移除', onClick: () => void handleMutate(item.id, { delete: true }) },
                            h(StudioIcon, { name: 'close', size: 12 })))),
                      h('div', { className: 'dsgal-cap', title: item.prompt }, item.prompt || item.id))
                    }))),

              // ComfyUI Workflow Studio style Right Inspector
              selectedItem ? h('aside', { className: 'dsgal-inspector' },
                h('div', { className: 'dscf-row', style: { justifyContent: 'space-between' } },
                  h('strong', { style: { fontSize: 12.5 } }, '作品检查器 Inspector'),
                  h('button', { type: 'button', className: 'dsgal-btn dsgal-btn-sm', onClick: () => openLightboxByItem(selectedItem) },
                    h(StudioIcon, { name: 'fit', size: 12 }), '全屏灯箱')),
                h('div', { className: 'dsgal-insp-media', onClick: () => openLightboxByItem(selectedItem), style: { cursor: 'zoom-in' } },
                  selectedItem.kind === 'video'
                    ? h('video', { src: galleryMediaUrl(selectedItem), controls: true, loop: true, playsInline: true })
                    : h('img', { src: galleryMediaUrl(selectedItem), alt: selectedItem.prompt || '' })),
                selectedItem.prompt ? h('div', { className: 'dsgal-prompt-pre' }, selectedItem.prompt) : null,
                h('div', { style: { fontSize: 11, color: 'var(--dscf-text-mute)', display: 'flex', flexDirection: 'column', gap: 3 } },
                  h('span', null, `模型: ${selectedItem.model || selectedItem.kind}`),
                  selectedItem.created_at ? h('span', null, `时间: ${new Date(selectedItem.created_at * 1000).toLocaleString()}`) : null,
                  selectedItem.local_path ? h('span', { style: { wordBreak: 'break-all' } }, `路径: ${selectedItem.local_path}`) : null),
                h('div', { className: 'dscf-row' },
                  h('button', { type: 'button', className: 'dsgal-btn dsgal-btn-sm', onClick: () => void handleMutate(selectedItem.id, { favorite: !selectedItem.favorite }) },
                    h(StudioIcon, { name: 'star', size: 12, filled: Boolean(selectedItem.favorite) }), selectedItem.favorite ? '已收藏' : '收藏'),
                  selectedItem.prompt ? h('button', { type: 'button', className: 'dsgal-btn dsgal-btn-sm', onClick: () => { try { navigator?.clipboard?.writeText(selectedItem.prompt); showNotice('已复制 Prompt') } catch {} } },
                    h(StudioIcon, { name: 'copy', size: 12 }), '复制') : null,
                  selectedItem.local_path ? h('button', { type: 'button', className: 'dsgal-btn dsgal-btn-sm', onClick: () => void handleReveal(selectedItem.local_path) },
                    h(StudioIcon, { name: 'folder', size: 12 }), '目录') : null),
                h('div', { style: { borderTop: '1px solid var(--dscf-border)', paddingTop: 9, display: 'flex', flexDirection: 'column', gap: 6 } },
                  selectedItem.prompt ? h('button', {
                    type: 'button',
                    className: 'dsgal-btn dsgal-btn-pri',
                    onClick: () => {
                      remixJob({ prompt: selectedItem.prompt, model: selectedItem.model })
                    },
                  }, h(StudioIcon, { name: 'refresh', size: 12 }), '填回画布微调') : null,
                  selectedItem.kind !== 'video' && selectedItem.local_path ? h('button', { type: 'button', className: 'dsgal-btn', onClick: () => sendToRefNode(selectedItem.local_path, 'image', selectedItem.prompt) },
                    h(StudioIcon, { name: 'image', size: 12 }), '送到 LoadImage 图生图') : null,
                  selectedItem.kind !== 'video' && selectedItem.local_path ? h('button', { type: 'button', className: 'dsgal-btn', onClick: () => sendToRefNode(selectedItem.local_path, 'video', selectedItem.prompt) },
                    h(StudioIcon, { name: 'video', size: 12 }), '以此图为首帧生视频') : null,
                  selectedItem.local_path ? h('button', {
                    type: 'button',
                    className: 'dsgal-btn',
                    onClick: async () => {
                      try {
                        await handleSaveAsset({ name: selectedItem.prompt?.slice(0, 16) || '参考素材', path: selectedItem.local_path, jobId: selectedItem.id })
                        showNotice('已固定到参考资产板')
                      } catch (e) { showError(e.message) }
                    },
                  }, h(StudioIcon, { name: 'pin', size: 12 }), '存为固定参考资产') : null)) : null) : null,

            subTab === 'recipes' ? h('div', { className: 'dsgal-pane-main' },
              h('div', { className: 'dsgal-toolbar' },
                h('div', { className: 'dscf-row' },
                  recipesData.categories.map(c =>
                    h('button', { key: c.id, type: 'button', className: `dsgal-chip dsgal-chip-btn${recipeCat === c.id ? ' is-on' : ''}`, onClick: () => setRecipeCat(c.id) }, c.label)))),
              h('div', { className: 'dsgal-grid', style: { gridTemplateColumns: 'repeat(auto-fill,minmax(290px,1fr))' } },
                recipesData.recipes
                  .filter(r => recipeCat === 'all' || r.category === recipeCat)
                  .map(r => h('div', { key: r.id, className: 'dsgal-card-box' },
                    h('div', { className: 'dscf-row', style: { justifyContent: 'space-between' } },
                      h('strong', { style: { fontSize: 13.5, display: 'inline-flex', alignItems: 'center', gap: 6 } },
                        h(StudioIcon, { name: r.kind === 'video' ? 'video' : 'image', size: 14 }),
                        r.title),
                      h('span', { className: 'dsgal-chip' }, r.builtin ? (r.aspectRatio || r.kind) : '自定义')),
                    h('div', { style: { fontSize: 12, color: 'var(--dscf-text-dim)', lineHeight: 1.45 } }, r.summary),
                    ...(r.slots || []).map(sl => h('div', { key: sl.name, style: { display: 'flex', flexDirection: 'column', gap: 4 } },
                      h('span', { style: { fontSize: 11, color: 'var(--dscf-text-mute)' } }, sl.label || sl.name),
                      h('input', {
                        className: 'dsgal-input',
                        placeholder: sl.default || '',
                        value: slotDrafts[r.id]?.[sl.name] ?? '',
                        onChange: e => setSlotDrafts(prev => ({ ...prev, [r.id]: { ...(prev[r.id] || {}), [sl.name]: e.target.value } })),
                      }))),
                    h('div', { className: 'dscf-row', style: { marginTop: 'auto', paddingTop: 4 } },
                      h('button', { type: 'button', className: 'dsgal-btn dsgal-btn-pri', style: { flex: 1 }, onClick: () => void applyRecipe(r, false) },
                        h(StudioIcon, { name: 'nodes', size: 13 }), '载入节点画布'),
                      !r.builtin ? h('button', { type: 'button', className: 'dsgal-btn dsgal-btn-danger', onClick: () => fetchGalleryJson(MEDIA_RECIPES_PATH, { method: 'POST', body: JSON.stringify({ action: 'delete', id: r.id }) }).then(loadRecipes) },
                        h(StudioIcon, { name: 'trash', size: 13 })) : null))))) : null,

            subTab === 'assets' ? h('div', { className: 'dsgal-pane-main' },
              h('div', { className: 'dsgal-card-box' },
                h('div', { className: 'dscf-row', style: { justifyContent: 'space-between' } },
                  h('strong', { style: { display: 'inline-flex', alignItems: 'center', gap: 6 } }, h(StudioIcon, { name: 'layers', size: 15 }), '固定参考资产板（图生图 / 漫剧首帧复用）'),
                  h('button', { type: 'button', className: 'dsgal-btn dsgal-btn-sm', onClick: () => fileRef.current?.click() }, h(StudioIcon, { name: 'upload', size: 12 }), '临时上传参考图')),
                h('span', { style: { fontSize: 12, color: 'var(--dscf-text-dim)' } }, '在「作品画廊」点击任意作品即可固定到此处，点击下方卡片会直接接入画布 LoadImage 节点。'),
                assets.length === 0
                  ? h('span', { style: { fontSize: 12, color: 'var(--dscf-text-mute)' } }, '还没有固定参考资产。')
                  : h('div', { className: 'dsgal-grid' },
                    assets.map(a => h('div', { key: a.id, className: 'dsgal-card', onClick: () => sendToRefNode(a.path, primaryModel.includes('video') ? 'video' : 'image') },
                      h('div', { className: 'dsgal-thumb' }, h('img', { src: `${MEDIA_ROUTE_PATH}?path=${encodeURIComponent(a.path)}`, alt: a.name }),
                        h('div', { className: 'dsgal-card-top dsgal-fav-active', onClick: e => e.stopPropagation() },
                          h('button', { type: 'button', className: 'dsgal-ibtn', onClick: () => fetchGalleryJson(MEDIA_ASSETS_PATH, { method: 'POST', body: JSON.stringify({ action: 'deleteAsset', id: a.id }) }).then(d => setAssets(d.assets || [])) },
                            h(StudioIcon, { name: 'close', size: 12 })))),
                      h('div', { className: 'dsgal-cap' }, a.name))))),
              h('div', { className: 'dsgal-card-box' },
                h('strong', { style: { display: 'inline-flex', alignItems: 'center', gap: 6 } }, h(StudioIcon, { name: 'folder', size: 15 }), '本机画廊聚合扫描目录'),
                h('span', { style: { fontSize: 12, color: 'var(--dscf-text-dim)' } }, '除默认保存目录外，可附加本机其他 AI 作品或素材文件夹路径：'),
                scanDirs.map((d, i) => h('div', { key: d, className: 'dscf-row', style: { justifyContent: 'space-between', padding: '4px 8px', borderRadius: 6, background: 'var(--dscf-input)' } },
                  h('code', { style: { fontSize: 11.5 } }, d),
                  i > 0 ? h('button', { type: 'button', className: 'dsgal-btn dsgal-btn-sm dsgal-btn-danger', onClick: () => fetchGalleryJson(MEDIA_ASSETS_PATH, { method: 'POST', body: JSON.stringify({ action: 'setDirs', dirs: scanDirs.filter(x => x !== d) }) }).then(() => loadGallery(true)) }, '移除') : h('span', { className: 'dsgal-chip' }, '默认目录'))),
                h('div', { className: 'dscf-row' },
                  h('input', { className: 'dsgal-input', style: { flex: 1 }, placeholder: '输入文件夹绝对路径（例如 D:\\AI作品集）', value: dirInput, onChange: e => setDirInput(e.target.value) }),
                  h('button', {
                    type: 'button',
                    className: 'dsgal-btn dsgal-btn-pri',
                    onClick: async () => {
                      if (!dirInput.trim()) return
                      try {
                        await fetchGalleryJson(MEDIA_ASSETS_PATH, { method: 'POST', body: JSON.stringify({ action: 'setDirs', dirs: [...scanDirs.slice(1), dirInput.trim()] }) })
                        setDirInput('')
                        await loadGallery(true)
                        showNotice('已添加目录并完成扫描')
                      } catch (e) { showError(e.message) }
                    },
                  }, '添加并扫描')))) : null,

            subTab === 'montage' ? h('div', { className: 'dsgal-pane-main' },
              h('div', { className: 'dsgal-card-box' },
                h('div', { className: 'dscf-row', style: { justifyContent: 'space-between' } },
                  h('strong', { style: { display: 'inline-flex', alignItems: 'center', gap: 6 } }, h(StudioIcon, { name: 'film', size: 15 }), '画廊多图/多片段混剪拼接 (ffmpeg)'),
                  h('span', { className: 'dsgal-chip' }, ffmpegInfo?.ok ? `已就绪: ${ffmpegInfo.version?.slice(0, 48)}` : (ffmpegInfo?.message || '正在探测 ffmpeg…'))),
                h('span', { style: { fontSize: 12, color: 'var(--dscf-text-dim)' } }, '在「作品画廊」卡片悬停点胶片图标加入片段，可将静图与视频标准化为统一画幅并合成为 MP4。'),
                timeline.map((seg, i) => h('div', { key: `${seg.path}-${i}`, className: 'dscf-row', style: { padding: '6px 8px', borderRadius: 7, background: 'var(--dscf-input)', border: '1px solid var(--dscf-border)' } },
                  h('span', { className: 'dsgal-chip' }, `${i + 1}. ${seg.kind === 'video' ? '视频' : '图片'}`),
                  h('span', { style: { flex: 1, fontSize: 12, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' } }, seg.prompt || seg.path),
                  seg.kind === 'image' ? h('input', {
                    type: 'number',
                    min: 1,
                    max: 30,
                    className: 'dsgal-input',
                    style: { width: 64 },
                    value: seg.seconds ?? 3,
                    onChange: e => setTimeline(tl => tl.map((x, idx) => (idx === i ? { ...x, seconds: Number(e.target.value) || 3 } : x))),
                  }) : null,
                  i > 0 ? h('button', { type: 'button', className: 'dsgal-btn dsgal-btn-sm', onClick: () => setTimeline(tl => { const n = [...tl]; [n[i - 1], n[i]] = [n[i], n[i - 1]]; return n }) }, '上移') : null,
                  i < timeline.length - 1 ? h('button', { type: 'button', className: 'dsgal-btn dsgal-btn-sm', onClick: () => setTimeline(tl => { const n = [...tl]; [n[i], n[i + 1]] = [n[i + 1], n[i]]; return n }) }, '下移') : null,
                  h('button', { type: 'button', className: 'dsgal-btn dsgal-btn-sm dsgal-btn-danger', onClick: () => setTimeline(tl => tl.filter((_, idx) => idx !== i)) }, '移除'))),
                h('div', { className: 'dscf-row' },
                  h(StudioSelect, {
                    prefix: '成片比例',
                    value: montageAspect,
                    options: [
                      { value: '16:9', label: '16:9 横屏 (1920x1080)' },
                      { value: '9:16', label: '9:16 竖屏 (1080x1920)' },
                      { value: '1:1', label: '1:1 方形 (1080x1080)' },
                    ],
                    onChange: setMontageAspect,
                  }),
                  h('button', {
                    type: 'button',
                    className: 'dsgal-btn dsgal-btn-pri',
                    disabled: montageBusy || timeline.length < 2 || ffmpegInfo?.ok === false,
                    onClick: async () => {
                      setMontageBusy(true)
                      try {
                        await fetchGalleryJson(MEDIA_MONTAGE_PATH, { method: 'POST', body: JSON.stringify({ segments: timeline, aspectRatio: montageAspect }) })
                        showNotice('短片拼接完成，已添加到作品画廊')
                        setSubTab('gallery')
                        await loadGallery(true)
                      } catch (e) { showError(e.message) }
                      finally { setMontageBusy(false) }
                    },
                  }, h(StudioIcon, { name: 'play', size: 12 }), montageBusy ? '正在合成 MP4…' : '开始拼接成片')))) : null)),

        h(WorkflowTemplatesModal, {
          open: showTplBrowser,
          currentId: workflowId,
          onClose: () => setShowTplBrowser(false),
          onApply: applyWorkflowTemplate,
        }),

        lightboxIdx >= 0 ? h(GalleryLightbox, {
          items: renderableItems,
          index: lightboxIdx,
          onClose: () => setLightboxIdx(-1),
          onStep: idx => setLightboxIdx(idx),
          onMutate: handleMutate,
          onReveal: handleReveal,
          onUseAsRef: sendToRefNode,
          onRemixPrompt: (p, m) => {
            remixJob({ prompt: p, model: m })
          },
          onSaveAsset: handleSaveAsset,
          onNotice: showNotice,
          onError: showError,
        }) : null)
    }

    function apply(ctx) {
      try {
        ensureMediaStyles()
        ctx.effect(() => ctx.locale.register(LOCALE_NAMESPACE, COPY), 'dsh-doubao-signin: settings copy')
        const t = ctx.locale.bind(LOCALE_NAMESPACE)
        let settingsScope
        let liveDisposers = []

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

        const registerGalleryPanel = () => {
          try {
            if (typeof ctx.get === 'function') {
              const l = ctx.get('layout')
              if (l) hostLayoutRef = l
            }
            if (!hostLayoutRef && typeof ctx.inject === 'function') {
              ctx.inject(['layout'], scope => {
                hostLayoutRef = scope?.layout ?? scope?.get?.('layout') ?? hostLayoutRef
              })
            }
          } catch { /* ignore */ }
          try {
            ctx.slots.inject('main', () => ctx.slots.register({ name: 'main', key: GALLERY_PANEL_ID, locale: LOCALE_NAMESPACE }, GalleryWorkspacePanel))
            ctx.slots.inject('sidebar.panellist', () => ctx.slots.register({
              name: 'sidebar.panellist',
              id: GALLERY_PANEL_ID,
              order: 28,
              label: () => '创作画廊',
              locale: LOCALE_NAMESPACE,
            }, iconProps => GallerySidebarIcon(iconProps)))
          } catch { /* 旧版宿主不含 sidebar.panellist 时不影响主设置卡 */ }
        }
        registerGalleryPanel()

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
          for (const dispose of liveDisposers) try { dispose() } catch {}
          liveDisposers = registerSlots()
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

    if (typeof window !== 'undefined') {
      window.__dshDoubaoHelpers = {
        parseComfyWorkflowJson,
        graphHelpers: {
          NODE_DEFS,
          createDefaultGraph,
          buildTemplateGraph,
          isPortCompatible,
          wouldCreateCycle,
          connectGraphEdge,
          disconnectGraphEdge,
          splitEdgeWithReroute,
          getTopologicalOrder,
          resolveUpstreamInputs,
          autoLayoutGraph,
        },
      }
    }
    const exports = { name: 'dsh-doubao-signin-client', inject: ['slots', 'locale'], apply }
    return exports
  },
})
