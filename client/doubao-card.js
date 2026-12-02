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
    const LOGIN_START_PATH = '/plugins/dsh-doubao-signin/login/start'
    const LOGIN_POLL_PATH = '/plugins/dsh-doubao-signin/login/poll'
    const LOGIN_CANCEL_PATH = '/plugins/dsh-doubao-signin/login/cancel'
    const CIRCUIT_RESET_PATH = '/plugins/dsh-doubao-signin/circuit/reset'
    const MEDIA_ROUTE_PATH = '/plugins/dsh-doubao-signin/media'
    const MEDIA_JOBS_PATH = '/plugins/dsh-doubao-signin/media/jobs'
    const MEDIA_RESUME_PATH = '/plugins/dsh-doubao-signin/media/resume'
    const MEDIA_CANCEL_PATH = '/plugins/dsh-doubao-signin/media/cancel'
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
    ]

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
        'circuit.banner': '当前处于风控熔断冷却中（为防继续被拦截，插件暂停自动发请求）。若你已完成扫码或在网页端过完滑块验证，点右侧按钮即可立即恢复。',
        'circuit.cleared': '已解除风控冷却，可立即发送测试对话。',
        'tab.overview': '额度',
        'tab.localGateway': '反代网关',
        'tab.studio': '创作',
        'tab.gateway': '登录',
        'tab.models': '签到',
        'tab.catalog': '模型',
        'group.credits': '账号额度',
        'group.studio': '今日创作统计与近期画廊',
        'group.creativeModels': '生图 / 生视频直达模型（2 个）',
        'group.login': '浏览器扫码登录（可脱离桌面端）',
        'group.checkin': '每日签到（仅桌面客户端可用）',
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
        'action.save': '保存设置',
        'action.saved': '已保存',
        'hint.saveUnsaved': '有未保存的更改',
        'hint.credits': '每 30 秒自动刷新；读取失败会明确提示，不会静默显示 0。',
        'hint.login': '扫码后 Cookie 与网页指纹保存在本机 ~/.dsh/doubao-signin/，可脱离豆包桌面客户端直接生图/对话/生视频。',
        'hint.checkin': '实测验证：即使伪装桌面端参数，网页端仍显示“该活动仅支持在豆包电脑版参与”，因此每日领取仍需桌面客户端；仅查状态可脱离客户端。',
        'hint.gateway': '支持 Cursor、Cherry Studio、Cline、Roo Code、Claude Code 等外部软件接入（含 /v1/chat/completions、/v1/messages、/v1/images/generations 与 /v1/videos，无需装豆包桌面端）。',
        'gw.openai': 'OpenAI 兼容地址（Base URL）',
        'gw.anthropic': 'Anthropic 兼容地址（ANTHROPIC_BASE_URL）',
        'gw.mcp': '创作工具 MCP 地址（Claude Code / Cursor / Magpie）',
        'gw.cli': '不依赖 DSH 独立启动命令',
        'gw.keyTip': 'API Key：默认回环免密（随便填即可）；模型名支持 doubao-image（生图）、doubao-video（生视频）及下方 15 个模型 ID。',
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
        'circuit.banner': 'Risk-control cooldown is active to prevent repeated challenges. After completing QR login or web slider verification, click to resume immediately.',
        'circuit.cleared': 'Cooldown cleared — you can retry immediately.',
        'tab.overview': 'Credits',
        'tab.localGateway': 'Gateway',
        'tab.studio': 'Studio',
        'tab.gateway': 'Sign in',
        'tab.models': 'Check-in',
        'tab.catalog': 'Models',
        'group.credits': 'Credit breakdown',
        'group.studio': 'Today’s Media Usage & Gallery',
        'group.creativeModels': 'Creative Image / Video Models (2)',
        'group.login': 'Browser QR Sign-in (Client-optional)',
        'group.checkin': 'Daily Check-in (Desktop UI only)',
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
        'action.save': 'Save settings',
        'action.saved': 'Saved',
        'hint.saveUnsaved': 'Unsaved changes',
        'hint.credits': 'Auto-refreshes every 30s. Failed reads show unavailable instead of 0.',
        'hint.login': 'QR credentials & web fingerprint persist in ~/.dsh/doubao-signin/, so chat/gateway/media work even without the desktop app.',
        'hint.checkin': 'Verified: Doubao blocks web/headless check-in ("Desktop app only"), so claiming requires the desktop app while read-only status works without it.',
        'hint.gateway': 'Connect Cherry Studio, Cursor, Cline, or Claude Code (/v1/chat/completions, /v1/messages, /v1/images/generations, /v1/videos) without the Doubao desktop app.',
        'gw.openai': 'OpenAI Base URL',
        'gw.anthropic': 'Anthropic Base URL (ANTHROPIC_BASE_URL)',
        'gw.mcp': 'Media MCP Endpoint (Claude Code / Cursor / Magpie)',
        'gw.cli': 'Standalone CLI command',
        'gw.keyTip': 'API Key: any placeholder on localhost; supports doubao-image, doubao-video, and the 15 model IDs below.',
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
      const [tab, setTab] = react.useState('credits')
      const [login, setLogin] = react.useState({ phase: 'idle' })
      const [checkinResult, setCheckinResult] = react.useState(null)
      const [copiedKey, setCopiedKey] = react.useState('')
      const [resettingCircuit, setResettingCircuit] = react.useState(false)
      const [circuitNotice, setCircuitNotice] = react.useState('')
      const [mediaJobs, setMediaJobs] = react.useState([])
      const [mediaDaily, setMediaDaily] = react.useState(null)
      const [loadingJobs, setLoadingJobs] = react.useState(false)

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

      react.useEffect(() => {
        quotaMounted.current = true
        void refreshStatus()
        void refreshPluginStatus()
        void refreshMediaJobs()
        const timer = setInterval(() => {
          void refreshStatus()
          void refreshPluginStatus()
          void refreshMediaJobs()
        }, QUOTA_REFRESH_INTERVAL_MS)
        return () => {
          quotaMounted.current = false
          clearInterval(timer)
          if (loginPollTimer.current !== null) clearTimeout(loginPollTimer.current)
          quotaRequest.current?.abort()
          quotaRequest.current = null
        }
      }, [refreshStatus, refreshPluginStatus, refreshMediaJobs, savedAt])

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
          if (response.ok && data?.ok === true) void refreshStatus(true)
        } catch (error) {
          setCheckinResult({ ok: false, state: 'error', message: String(error?.message ?? error) })
        } finally {
          setCheckingIn(false)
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
            copyRow('openai', t('gw.openai'), openAiUrl),
            copyRow('anthropic', t('gw.anthropic'), anthropicUrl),
            copyRow('mcp', t('gw.mcp'), mcpUrl),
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
        if (phase === 'idle') {
          items.push(h('p', { key: 'login-idle', className: 'dsm-doubao-signin-hint' }, t('signedOut')))
          items.push(h('div', { key: 'login-bar', className: 'dsm-doubao-signin-bar' },
            button('login-start', t('action.login'), startLogin, 'primary')))
        } else if (phase === 'starting' || phase === 'waiting') {
          items.push(h('div', { key: 'login-wait', className: 'dsm-doubao-signin-bar' },
            h('span', { className: 'dsm-doubao-signin-badge' }, phase === 'starting' ? t('action.starting') : t('action.waiting')),
            h('div', { className: 'dsm-doubao-signin-bar-actions' },
              button('login-cancel', t('action.cancel'), cancelLogin, 'outline'))))
          items.push(h('p', { key: 'login-msg', className: 'dsm-doubao-signin-hint' }, login?.message ?? ''))
        } else if (phase === 'success') {
          items.push(h('div', { key: 'login-ok', className: 'dsm-doubao-signin-bar' },
            h('span', { className: 'dsm-doubao-signin-badge dsm-doubao-signin-badge-ok' }, t('action.loginOk'))))
          items.push(h('p', { key: 'login-msg', className: 'dsm-doubao-signin-hint' }, login?.message ?? ''))
        } else {
          items.push(h('p', { key: 'login-err', className: 'dsm-doubao-signin-error' }, login?.message ?? t('unavailable')))
          items.push(h('div', { key: 'login-bar', className: 'dsm-doubao-signin-bar' },
            button('login-retry', t('action.login'), startLogin, 'primary')))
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
          button('checkin-run', checkingIn ? t('action.checking') : t('action.checkin'), runCheckinAction, 'primary', checkingIn || checkingStatus)))
        items.push(h('p', { key: 'checkin-note', className: 'dsm-doubao-signin-hint' }, t('hint.checkin')))
        return items
      })())))

      const todayStats = mediaDaily?.stats ?? { images: 0, videos: 0, fallbacks: 0, failures: 0 }
      const studioPanel = []
      studioPanel.push(group(
        'g-studio',
        t('group.studio'),
        (() => {
          const items = []
          items.push(h('div', { key: 'studio-bar', className: 'dsm-doubao-signin-bar' },
            h('span', { className: 'dsm-doubao-signin-badge dsm-doubao-signin-badge-ok' }, `今日生图 ${todayStats.images ?? 0}`),
            h('span', { className: 'dsm-doubao-signin-badge dsm-doubao-signin-badge-ok' }, `今日视频 ${todayStats.videos ?? 0}`),
            (todayStats.fallbacks ?? 0) > 0 ? h('span', { className: 'dsm-doubao-signin-badge' }, `备用降级 ${todayStats.fallbacks}`) : null,
            (todayStats.failures ?? 0) > 0 ? h('span', { className: 'dsm-doubao-signin-badge dsm-doubao-signin-badge-warn' }, `失败 ${todayStats.failures}`) : null,
            h('div', { className: 'dsm-doubao-signin-bar-actions' },
              button('studio-refresh', loadingJobs ? t('action.checking') : t('studio.refresh'), refreshMediaJobs, 'outline', loadingJobs))))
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
        h('span', { className: 'dsm-doubao-signin-badge dsm-doubao-signin-badge-ok' }, '2 个创作模型'),
      ))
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
            ...MODEL_CATALOG.map(m => h('div', { key: 'row-' + m.id, className: 'dsm-doubao-signin-table-row' },
              h('span', { key: 'n', className: 'dsm-doubao-signin-table-name', title: m.id },
                m.name, h('span', { className: 'dsm-doubao-signin-table-name-id' }, m.id)),
              h('span', { key: 'm', className: 'dsm-doubao-signin-table-meta' },
                m.work ? t('catalog.mode.work') : t('catalog.mode.chat')),
              h('span', { key: 'c', className: 'dsm-doubao-signin-table-meta' }, ctxLabel(m.ctx)),
              h('span', { key: 'l', className: 'dsm-doubao-signin-table-meta' }, m.levels)))))
          return items
        })(),
        h('span', { className: 'dsm-doubao-signin-badge dsm-doubao-signin-badge-ok' }, `${MODEL_CATALOG.length} ${t('catalog.count')}`),
      ))

      const tabs = [
        ['credits', t('tab.overview')],
        ['studio', t('tab.studio')],
        ['gateway', t('tab.localGateway')],
        ['login', t('tab.gateway')],
        ['checkin', t('tab.models')],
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
        panel('gateway', gatewayPanel),
        panel('login', loginPanel),
        panel('checkin', checkinPanel),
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
        try { list.push(new URL(`${MEDIA_ROUTE_PATH.replace(/^\//, '')}?path=${encodeURIComponent(p)}`, base).href) } catch {}
        try { list.push(new URL(`api/file?path=${encodeURIComponent(p)}`, base).href) } catch {}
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
          for (const p of paths) {
            const kind = mediaKindOf(p)
            // 图片通常已由 Markdown 内联渲染，仅对视频/音频或未内联图片附加播放器卡片
            if (!kind || (kind === 'image' && text.includes('!['))) continue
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

    const exports = { name: 'dsh-doubao-signin-client', inject: ['slots', 'locale'], apply }
    return exports
  },
})
