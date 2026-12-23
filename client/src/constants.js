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
