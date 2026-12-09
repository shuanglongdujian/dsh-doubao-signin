/**
 * 视觉提示词配方库（融合 dsh-images 配方槽位设计与 Seedance 运镜/光影配方规范）：
 * - 内置经过实测的高质量生图/生视频配方（含封面图标/标签/可填参数槽位）；
 * - 支持将简短描述按结构化摄影与运镜规则可选润色扩展；
 * - 支持用户自定义配方持久化到 `<DSH_HOME>/doubao-signin/recipes.json`。
 *
 * @module src/recipes.js
 */
import { randomUUID } from 'node:crypto'
import { existsSync, mkdirSync, readFileSync, renameSync, unlinkSync, writeFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { dirname, join } from 'node:path'

export const RECIPE_CATEGORIES = Object.freeze([
  { id: 'all', label: '全部' },
  { id: 'photo', label: '摄影/电影' },
  { id: 'anime', label: '动漫/插画' },
  { id: 'edit', label: '修图/转面/工具' },
  { id: '3d', label: '3D/手办' },
  { id: 'product', label: '产品/电商' },
  { id: 'infographic', label: '图解/蓝图' },
  { id: 'comic', label: '分镜/连环画' },
  { id: 'video-motion', label: '视频运镜' },
])

export const CAMERA_PRESETS = Object.freeze([
  { id: '', label: '默认机位' },
  { id: 'close-up portrait, 85mm f/1.4 shallow depth of field', label: '85mm 人像特写' },
  { id: 'wide angle 24mm cinematic establishing shot', label: '24mm 电影广角' },
  { id: 'top-down flat lay overhead view', label: '俯拍平铺视角' },
  { id: 'low angle heroic perspective looking up', label: '低机位仰拍张力' },
  { id: 'isometric 3D diorama cutaway angle', label: '等距微缩立体视角' },
  { id: 'slow steady dolly-in push toward subject', label: '慢速推进镜头 (Dolly In)' },
  { id: 'smooth 180-degree orbit camera around subject', label: '平滑环绕运镜 (Orbit)' },
  { id: 'dynamic tracking shot following movement at eye level', label: '动态跟随镜头 (Tracking)' },
])

export const LIGHTING_PRESETS = Object.freeze([
  { id: '', label: '默认光影' },
  { id: 'golden hour warm rim sunlight, soft volumetric rays', label: '黄金时刻逆光' },
  { id: 'soft diffused commercial studio softbox lighting, clean highlights', label: '影棚柔光高定' },
  { id: 'moody cyberpunk neon rim light, wet reflective glow', label: '赛博霓虹雨夜光' },
  { id: 'dramatic chiaroscuro studio key light, deep shadows', label: '强对比戏剧明暗光' },
  { id: 'bright overcast natural daylight, crisp true-to-life colors', label: '自然柔和日光' },
])

export const BUILTIN_RECIPES = Object.freeze([
  {
    id: 'desk-figurine',
    kind: 'image',
    category: '3d',
    title: '桌面手办化',
    summary: '把照片或角色变成亚克力底座PVC手办，背后配彩盒与3D建模屏幕（支持参考图）',
    aspectRatio: '16:9',
    needsReference: true,
    tags: ['手办', '3D', '参考图'],
    slots: [
      { name: 'scene', label: '摆放桌面场景', default: '阳光照进的整洁书桌木质桌面，浅景深背景' },
    ],
    prompt: '根据上传的参考图片主体制作精致写实风格的桌面PVC手办立于透明圆形亚克力底座上；手办后方摆放印有该角色插画的收藏包装彩盒，斜后方电脑显示器正展示该角色的3D线框与贴图建模界面；场景设定在{{scene}}，柔和自然光影，微距摄影质感，无多余文字水印',
  },
  {
    id: 'blind-box-chibi',
    kind: 'image',
    category: '3d',
    title: '盲盒 Q 版潮玩',
    summary: 'Pop Mart 式细腻磨砂树脂 3D Q 版造型，干净棚拍质感',
    aspectRatio: '1:1',
    needsReference: false,
    tags: ['Q版', '盲盒', '3D渲染'],
    slots: [
      { name: 'subject', label: '角色描述', default: '戴着飞行员护目镜的橘色小柴犬' },
    ],
    prompt: '{{subject}}，盲盒潮玩风格 Q 版 3D 角色，圆润可爱比例，细腻磨砂树脂与局部高光涂装材质，柔和的三点影棚布光，极简浅色渐变背景，C4D Octane 渲染质感，8K 高清无多余水印',
  },
  {
    id: 'anime-backlight-hero',
    kind: 'image',
    category: 'anime',
    title: '电影感动漫逆光',
    summary: '新海诚/京阿尼通透光影，风吹发丝、丁达尔丁束光与氛围感',
    aspectRatio: '16:9',
    needsReference: false,
    tags: ['动漫', '逆光', '壁纸'],
    slots: [
      { name: 'subject', label: '画面主体与动作', default: '站在海滨车站月台眺望落日列车的少女' },
    ],
    prompt: '{{subject}}，高质量剧场版动画电影静帧，黄昏温暖逆光穿过云层形成细腻丁达尔光束，微风吹动发丝与衣摆，画面色彩清透高饱和，背景云霞层叠、铁轨反光细腻，高细节赛璐璐平涂与水彩氛围融合，无文字水印',
  },
  {
    id: 'sketchnote-explainer',
    kind: 'image',
    category: 'infographic',
    title: '手绘马卡龙图解',
    summary: '暖奶油纸底 + 黑墨水手绘边框 + 马卡龙色块的一页知识海报',
    aspectRatio: '16:9',
    needsReference: false,
    tags: ['图解', '信息图', '手绘'],
    slots: [
      { name: 'topic', label: '要梳理的主题', default: '高效专注工作的 4 个习惯' },
    ],
    prompt: '一页清晰友好的手绘风信息图解海报，主题为「{{topic}}」。暖奶油色纹理纸底，略带随性手绘感的黑色钢笔线条与箭头连接，3 到 5 个圆角信息色块分别使用浅蓝、薄荷绿、浅紫、杏桃色等马卡龙柔和填充，配简洁手绘小图标与少量重点文字标题（简体中文），留白充足、版式平衡、极简好懂，不要逼真照片元素也不要印出色号标签',
  },
  {
    id: 'blueprint-cutaway',
    kind: 'image',
    category: 'infographic',
    title: '机械/建筑剖面蓝图',
    summary: '等距三维爆炸拆解或工程透视剖面，清晰展现内部结构',
    aspectRatio: '16:9',
    needsReference: false,
    tags: ['蓝图', '剖面', '科技'],
    slots: [
      { name: 'object', label: '要拆解的对象', default: '复古机械相机与内部精密齿轮光学组件' },
    ],
    prompt: '{{object}}的精密等距三维透视剖面与局部爆炸拆解图，结合工业设计蓝图线稿与写实金属/玻璃材质呈现，简洁细线标注指示结构层次，深海蓝灰工程背景配温暖局部照明，极致锐利工程美学，无杂乱乱码文字',
  },
  {
    id: 'cinematic-film-35mm',
    kind: 'image',
    category: 'photo',
    title: 'Kodak 35mm 胶片电影',
    summary: '温暖胶片颗粒、浅景深叙事感与自然光影人像/街景',
    aspectRatio: '16:9',
    needsReference: false,
    tags: ['摄影', '胶片', '电影感'],
    slots: [
      { name: 'scene', label: '人物与场景描写', default: '雨夜东京窄巷暖黄灯笼下撑透明伞的年轻旅人' },
    ],
    prompt: '{{scene}}，35mm Kodak Portra 400 胶片电影质感抓拍，50mm f/1.4 大光圈浅景深，温暖真实肤色与自然高光溢出，湿润地面映出细腻暖光倒影，微弱自然胶片颗粒，构图克制有故事感，无文字与Logo',
  },
  {
    id: 'studio-product-hero',
    kind: 'image',
    category: 'product',
    title: '高定产品影棚大片',
    summary: '悬浮构图或岩石/玻璃台面静物布光，适合商品展示与参考图重拍',
    aspectRatio: '1:1',
    needsReference: false,
    tags: ['电商', '静物', '广告'],
    slots: [
      { name: 'product', label: '产品外观描述', default: '磨砂陶瓷无线降噪耳机置于浅灰纹理天然石材台面' },
    ],
    prompt: '{{product}}，高端商业广告产品摄影，细腻轮廓边缘光勾勒材质质感，柔和漫反射立体阴影，极简高级灰米色影棚背景，微水珠或光影折射点缀，中画幅 Hasselblad 极致清晰质感，无任何广告字与水印',
  },
  {
    id: 'storyboard-9grid',
    kind: 'image',
    category: 'comic',
    title: '九宫格漫剧分镜稿',
    summary: '统一角色设定的 3×3 剧情九宫格分镜，便于再单张放大或转视频',
    aspectRatio: '1:1',
    needsReference: false,
    tags: ['分镜', '漫剧', '连贯'],
    slots: [
      { name: 'story', label: '角色与连贯剧情', default: '戴红围巾的小狐狸侦探在雪夜森林发现发光怀表的 9 格冒险分镜' },
    ],
    prompt: '3×3 清晰等分格子的漫画/动画分镜故事板，展现「{{story}}」。所有九格严格保持主角外观、服装配色与画风高度一致，依次包含远景建立镜头、中景行动、面部特写与反转定格，细腻电影级赛璐璐上色与自然光影，格子间有干净白边框分隔，不要乱码对白文字',
  },
  {
    id: 'video-slow-dolly',
    kind: 'video',
    category: 'video-motion',
    title: '电影级慢推进特写',
    summary: '镜头稳步向主体推进（Dolly In），配微风与眼神光细微变化',
    aspectRatio: '16:9',
    duration: 5,
    needsReference: false,
    tags: ['运镜', '电影', '特写'],
    slots: [
      { name: 'subject', label: '镜头主体与微动作', default: '立于清晨花海中的白衣少女缓缓转头微笑，裙摆与发丝轻扬' },
    ],
    prompt: '稳定平滑的电影推进镜头（slow steady dolly in），{{subject}}，背景景深随推进自然虚化，温暖晨光洒落发丝与面部，动作连续舒缓、物理规律自然、无果冻畸变',
  },
  {
    id: 'video-orbit-showcase',
    kind: 'video',
    category: 'video-motion',
    title: '180° 环绕展示运镜',
    summary: '摄影机平滑围绕主体或产品弧线运动，适合潮玩手办与场景大片',
    aspectRatio: '16:9',
    duration: 5,
    needsReference: false,
    tags: ['环绕', 'Orbit', '产品/角色'],
    slots: [
      { name: 'subject', label: '环绕拍摄对象', default: '书桌中央的机甲模型与周围全息蓝光粒子' },
    ],
    prompt: '摄影机以主体为中心平滑执行 180 度弧线环绕追踪镜头（smooth orbital camera movement），{{subject}}，主体结构与光照保持严格一致，多角度展现材质反光与景深层次变化，丝滑 24fps 电影运动质感',
  },
  {
    id: 'video-img2vid-alive',
    kind: 'video',
    category: 'video-motion',
    title: '静态画面自然呼吸动起来',
    summary: '专为图生视频设计：保持首帧构图不变，赋予微风、光影与生动神态',
    aspectRatio: '16:9',
    duration: 5,
    needsReference: true,
    tags: ['图生视频', '首帧延续', '微动效'],
    slots: [
      { name: 'motion', label: '希望动起来的细节', default: '人物轻眨眼并微扬嘴角，微风拂动发丝和衣角，背景光斑柔和闪烁流动' },
    ],
    prompt: '严格延续参考首帧画面的角色特征、画风与机位构图，轻微手持呼吸感推进；{{motion}}，保持背景元素稳固不融化变形，整体节奏流畅自然',
  },
  {
    id: 'video-cyber-tracking',
    kind: 'video',
    category: 'video-motion',
    title: '赛博霓虹跟随动态',
    summary: '动态跟踪镜头 + 雨滴霓虹地面倒影，冲击力与速度感极强',
    aspectRatio: '9:16',
    duration: 5,
    needsReference: false,
    tags: ['竖屏', '追踪', '赛博'],
    slots: [
      { name: 'action', label: '高速运动主体与动作', default: '身穿机能外套的机车手穿梭在雨夜霓虹街道，轮胎溅起水花' },
    ],
    prompt: '低机位高速跟拍镜头（dynamic low-angle tracking shot），{{action}}，霓虹灯牌在湿漉积水路面映出流动彩色倒影，空气中有细雨与水雾飞溅，动态模糊自然真实，极具临场感',
  },
  {
    id: 'comfy-character-sheet-360',
    kind: 'image',
    category: 'edit',
    title: '角色 360° 全身四视图转面',
    summary: '复刻 ComfyUI character_sheet 工作流：纯白底保持角色面部/服饰完全一致的正/半侧/侧/背四视图',
    aspectRatio: '16:9',
    needsReference: true,
    tags: ['ComfyUI', '三视图', '角色设定'],
    slots: [
      { name: 'extra', label: '补充服装或细节说明', default: '全身立绘展示，头部、服饰配色与配饰四视角严格统一' },
    ],
    prompt: '严格保持参考图像主角的五官特征、发型发色与服装款式完全一致，制作角色 360 度标准设计转面设定图（A 360 turnaround full body view of the subject, straight in 4 different angles: front view, half turn, side profile, back view），{{extra}}，纯净纯白无杂物背景，均等柔和棚拍照明，无乱码文字与水印',
  },
  {
    id: 'comfy-portrait-relight',
    kind: 'image',
    category: 'edit',
    title: '人物肖像电影级重打光',
    summary: '复刻 ComfyUI portrait_relighting 工作流：锁定人物五官身份，切换双侧硬轮廓逆光或黄金暖光',
    aspectRatio: '3:4',
    needsReference: true,
    tags: ['ComfyUI', '重打光', '人像'],
    slots: [
      { name: 'lightStyle', label: '目标布光方案', default: '双侧冷暖硬轮廓逆光（dual rim backlight），压暗正面主光，人物边缘发出通透亮线勾勒，电影暗调摄影质感' },
    ],
    prompt: '严格保留参考图片人物的面部五官、表情、发型与身份特征不变，重新改造环境与人物阴影布光风格：{{lightStyle}}，肤质纹理真实自然，高级感暗房色调分级，无多余水印文字',
  },
  {
    id: 'comfy-3x3-contact-sheet',
    kind: 'image',
    category: 'photo',
    title: '3×3 电影接触表多机位拼图',
    summary: '复刻 ComfyUI 3x3_contact_sheet 工作流：同一场戏生成 9 种不同机位、焦段与构图的电影接触表',
    aspectRatio: '16:9',
    needsReference: false,
    tags: ['ComfyUI', '接触表', '分镜灵感'],
    slots: [
      { name: 'scene', label: '核心剧情与人物场景', default: '奢华酒店晚宴厅内身着黑色西装的神秘卧底特工，水晶吊灯、香槟与大理石反光' },
    ],
    prompt: '一张包含 3×3 九宫格等分画面的电影导演机位接触表（3x3 cinematic contact sheet grid），9 格围绕同一场景展开「{{scene}}」，角色造型与色调高度统一，依次呈现极远景建立、过肩中景、50mm 半身特写、低仰拍、侧逆光面部特写等 9 种镜头变化，胶片电影质感，细白边分格，不要印出数字编号与水印',
  },
  {
    id: 'comfy-product-relight',
    kind: 'image',
    category: 'product',
    title: '产品场景合成与环境重打光',
    summary: '复刻 ComfyUI product_scene_relight：保留上传产品外观与Logo，融进自然反光场景与高级布光',
    aspectRatio: '1:1',
    needsReference: true,
    tags: ['ComfyUI', '电商合成', 'Seedream'],
    slots: [
      { name: 'env', label: '目标展示台面与环境', default: '清晨阳光斜射进来的浅色天然洞石展示台，旁边点缀几片新鲜绿叶与细腻水珠反光' },
    ],
    prompt: '提取并严格保持参考图中的核心产品外轮廓、材质细节与商标文字不变，将其自然融入全新拍摄场景：产品静置于{{env}}，画面遵循真实物理透视、环境漫反射倒影与柔和投影关系，8K 商业广告静物摄影质感，无多余杂字与水印',
  },
  {
    id: 'comfy-seedream-precision-edit',
    kind: 'image',
    category: 'edit',
    title: 'Seedream 局部精确改图 / 线稿转真',
    summary: '复刻 Seedream image_edit 工作流：保留其余区域光照纹理完全一致，仅精准修改指定区域',
    aspectRatio: '16:9',
    needsReference: true,
    tags: ['ComfyUI', '精准修图', '线稿转写真'],
    slots: [
      { name: 'instruction', label: '要精确修改/保留的区域指令', default: '保留主体结构与整体构图光照不变，将背景草图或普通环境升级为阳光明媚、摆满绿植的现代温馨客厅实景' },
    ],
    prompt: '基于上传的参考图片执行高保真视觉编辑：{{instruction}}。严格保持未涉及部位的透视比例、光照方向与质感连续自然，无缝融合无拼接痕迹，高清成图无水印',
  },
  {
    id: 'comfy-upscale-skin-4k',
    kind: 'image',
    category: 'edit',
    title: '高清细节重建 + 肤质纹理精修',
    summary: '复刻 ComfyUI facegen_skindetail_upscale：修复模糊压缩图，强化发丝、布料织纹与真实肌理',
    aspectRatio: '3:4',
    needsReference: true,
    tags: ['ComfyUI', '高清修复', '皮肤精修'],
    slots: [
      { name: 'focus', label: '重点增强细节部位', default: '五官眼神光、细腻真实的自然毛孔与皮肤纹理、根根分明的发丝及衣物纤维质感' },
    ],
    prompt: '对参考图像进行极致高清画质重建与超分辨率细节增强，完全忠实保留原构图、人物相貌、色彩与光线不变，彻底消除马赛克与模糊噪点，重点刻画{{focus}}，中画幅极清锐利质感',
  },
  {
    id: 'comfy-rmbg-isolated',
    kind: 'image',
    category: 'edit',
    title: '发丝级智能抠图 · 纯白影棚底',
    summary: '复刻 ComfyUI RMBG 工作流：保留发丝、薄纱与玻璃半透明细节，孤立主体于纯净纯白底',
    aspectRatio: '1:1',
    needsReference: true,
    tags: ['ComfyUI', '去背景', '抠图素材'],
    slots: [
      { name: 'subject', label: '需要完整保留的主体名称', default: '图中的人物/产品核心主体' },
    ],
    prompt: '精确提取并完全保留参考图中的{{subject}}，完整细腻地保留发丝边缘、蕾丝薄纱及玻璃器皿的自然半透明细节，移除全部原始杂乱背景与投影，将主体干净放置在纯平无杂质的 #FFFFFF 纯白摄影棚背景中央，不改变主体自身颜色与比例',
  },
  {
    id: 'comfy-product-360-video',
    kind: 'video',
    category: 'video-motion',
    title: '电商产品 360° 炫酷广告大片',
    summary: '复刻 ComfyUI photo_to_product_vid：从产品首帧图生成 360° 环绕、流光扫射的高定短视频',
    aspectRatio: '16:9',
    duration: 5,
    needsReference: true,
    tags: ['ComfyUI', '产品视频', '360环绕'],
    slots: [
      { name: 'effect', label: '镜头运动与光效描述', default: '柔和电影聚光灯随 360 度平滑环绕扫过产品表面金属与玻璃高光，空气中悬浮金色微尘粒子' },
    ],
    prompt: '商业产品广告视频，以参考图产品作为绝对核心主体（strictly keep product appearance and branding identical），{{effect}}，镜头稳步流畅无缝旋转展示产品质感与细节纹理，浅景深极简高端棚拍背景，24fps 电影级丝滑运动',
  },
  {
    id: 'seedance-ecommerce-douyin',
    kind: 'video',
    category: 'seedance-pro',
    title: 'Seedance 2.0 · 抖音/TikTok 爆款带货分镜',
    summary: '电商带货五段节奏：3 秒强钩子特写 + 卖点演示 + 细节微距 + 场景氛围，适合 9:16 竖屏',
    aspectRatio: '9:16',
    duration: 5,
    needsReference: true,
    tags: ['Seedance 2.0', '电商带货', '竖屏分镜'],
    slots: [
      { name: 'product', label: '核心卖点与展示动作', default: '一只手自然拿起参考图商品轻轻转动，阳光打在材质纹理上泛出精致光泽，紧接着展示核心使用场景与瞬间效果对比' },
      { name: 'hook', label: '开头黄金 1 秒视觉钩子', default: '极近微距推进特写后迅速拉远到桌面全景，节奏利落有呼吸感' },
    ],
    prompt: 'Seedance 2.0 竖屏电商带货分镜视频：严格保持参考图商品外观、配色与标识完全一致。镜头 1（0-1.5s）：{{hook}}；镜头 2（1.5-3.5s）：{{product}}；镜头 3（3.5-5s）：缓慢推近定格在干净高级的陈列画面，自然柔光布光，浅景深电影级色彩，无画面字幕与水印',
  },
  {
    id: 'seedance-tvc-brand',
    kind: 'video',
    category: 'seedance-pro',
    title: 'Seedance 2.0 · TVC 品牌质感广告大片',
    summary: '商业 TVC 三幕式叙事：空间建立 → 质感慢动作 → 情绪升华定格，电影级打光与运镜',
    aspectRatio: '16:9',
    duration: 5,
    needsReference: false,
    tags: ['Seedance 2.0', 'TVC广告', '商业大片'],
    slots: [
      { name: 'brandScene', label: '品牌主体与核心意象', default: '晨雾缭绕的极简建筑水景中央，一瓶琥珀色玻璃香水在金色斜射日光中缓缓凝结晶莹水珠' },
      { name: 'camera', label: '电影机运镜轨迹', default: 'ARRI Alexa 电影机滑轨低角度缓慢推进，焦平面从前景水面涟漪平滑移焦至主体细节' },
    ],
    prompt: '高端商业 TVC 品牌广告短片，{{brandScene}}。运镜设计：{{camera}}。光影采用冷暖对比的体积丁达尔光束，微距质感锐利，物理流体与反射真实自然，24fps 电影胶片宽容度与调色，无文字水印',
  },
  {
    id: 'seedance-fight-choreo',
    kind: 'video',
    category: 'seedance-pro',
    title: 'Seedance 2.0 · 硬核动作打戏导演分镜',
    summary: '动作戏轨迹与打击感配方：清晰交代初始站位、起手招式、受力反馈与跟拍运镜',
    aspectRatio: '16:9',
    duration: 5,
    needsReference: false,
    tags: ['Seedance 2.0', '打戏设计', '动作分镜'],
    slots: [
      { name: 'fighters', label: '角色造型与初始站位', default: '雨夜青石板古巷中，左侧黑衣剑客持长剑侧身戒备，右侧银甲武士双手握刀蓄势前冲' },
      { name: 'choreo', label: '动作招式与轨迹拆解', default: '黑衣剑客垫步闪身躲过劈砍，剑锋顺势格挡擦出一串耀眼火星，紧接着低身旋踢震起漫天水花' },
    ],
    prompt: '电影级写实动作打戏长镜头：{{fighters}}。核心动作拆解：{{choreo}}。镜头采用贴身手持跟拍配合瞬间升格慢动作强调碰撞打击感，衣袂翻飞与雨滴飞溅严格遵循惯性物理，人物脸部与武器结构稳定不变形，电影级暗调高对比光影',
  },
  {
    id: 'seedance-realperson-vlog',
    kind: 'video',
    category: 'seedance-pro',
    title: 'Seedance 2.0 · 真人感种草/探店实拍',
    summary: '去 AI 塑料感配方：自然微表情、手持轻微呼吸晃动、真实环境光，适合口播/探店/生活方式',
    aspectRatio: '9:16',
    duration: 5,
    needsReference: false,
    tags: ['Seedance 2.0', '真人实拍', 'Vlog种草'],
    slots: [
      { name: 'person', label: '人物状态与互动动作', default: '靠窗咖啡馆里一位穿浅杏色针织衫的年轻女生微笑着端起拿铁轻抿一口，随后自然转头看向镜头轻点头分享' },
      { name: 'atmosphere', label: '环境光与镜头质感', default: '午后窗边自然散射日光，iPhone 实拍轻微手持呼吸感，背景隐约有虚化行人流动与温暖木质装饰' },
    ],
    prompt: '高真实感日常 Vlog 实拍短视频：{{person}}。画面质感：{{atmosphere}}。人物皮肤保留真实细腻质感与自然眨眼微表情，手指关节与杯具接触准确无穿模，自然肤色还原，无过度磨皮与虚假塑料反光',
  },
  {
    id: 'seedance-first-last-morph',
    kind: 'video',
    category: 'seedance-pro',
    title: 'Seedance 2.0 · 首尾帧丝滑时空转场',
    summary: '配合首帧（imagePath）+ 尾帧（endImagePath）使用，实现精准可控的起止画面无缝过渡',
    aspectRatio: '16:9',
    duration: 5,
    needsReference: true,
    tags: ['Seedance 2.0', '首尾帧', '时空转场'],
    slots: [
      { name: 'transition', label: '首帧到尾帧的过渡动态', default: '镜头缓慢向前推进的同时天色由清晨薄雾自然过渡至华灯初上的金色暮色，画面主体连贯演变直至精准衔接尾帧构图' },
    ],
    prompt: '首尾帧可控过渡电影视频：以第一张参考图作为视频起始首帧，以第二张参考图作为结束尾帧，中间过程平滑自然演化：{{transition}}。严格保持主体身份、空间透视与光影渐变连贯一致，无闪烁跳帧与画面撕裂',
  },
])

function readJsonSafe(filePath, fallback) {
  if (!filePath || !existsSync(filePath)) return fallback
  try {
    return JSON.parse(readFileSync(filePath, 'utf8'))
  } catch {
    return fallback
  }
}

function writeAtomicJson(filePath, value) {
  const dir = dirname(filePath)
  mkdirSync(dir, { recursive: true })
  const tmp = join(dir, `.recipes-tmp-${process.pid}-${Date.now()}-${Math.random().toString(16).slice(2)}.json`)
  try {
    writeFileSync(tmp, JSON.stringify(value, null, 2), 'utf8')
    renameSync(tmp, filePath)
  } finally {
    if (existsSync(tmp)) {
      try { unlinkSync(tmp) } catch { /* ignore */ }
    }
  }
}

export function defaultRecipesPath() {
  return join(process.env.DSH_HOME ?? join(homedir(), '.dsh'), 'doubao-signin', 'recipes.json')
}

/**
 * 将配方模板里的 `{{slot}}` 占位符替换为用户输入或默认值。
 * @param {object} recipe - 配方对象。
 * @param {Record<string, string>} [values] - 槽位覆盖值。
 * @returns {string} 填充后的 Prompt。
 */
export function fillRecipePrompt(recipe, values = {}) {
  const tpl = String(recipe?.prompt ?? '')
  const defaults = {}
  for (const s of recipe?.slots ?? []) {
    if (s?.name) defaults[s.name] = String(s.default ?? '')
  }
  return tpl.replace(/\{\{\s*([A-Za-z][A-Za-z0-9_]{0,31})\s*\}\}/g, (_, key) => {
    const picked = values?.[key]
    if (picked !== undefined && String(picked).trim() !== '') return String(picked).trim()
    return defaults[key] ?? ''
  }).trim()
}

/**
 * 可选的结构化创作增强：仅在用户显式点击「润色」或选中机位/布光预设时调用，保持原意不篡改主题。
 * @param {object} opts - `{ prompt, kind, camera, lighting, aspectRatio, qualityTag }`。
 * @returns {string} 增强后的 Prompt。
 */
export function enhanceMediaPrompt({ prompt = '', kind = 'image', camera = '', lighting = '', aspectRatio = '', qualityTag = true } = {}) {
  const base = String(prompt ?? '').trim()
  if (!base) return ''
  const parts = [base]
  const cam = CAMERA_PRESETS.find(c => c.id === camera || c.label === camera)?.id || String(camera || '').trim()
  const lit = LIGHTING_PRESETS.find(l => l.id === lighting || l.label === lighting)?.id || String(lighting || '').trim()
  if (cam) parts.push(cam)
  if (lit) parts.push(lit)
  if (aspectRatio) parts.push(`composition tailored for ${aspectRatio} frame`)
  if (qualityTag !== false) {
    parts.push(kind === 'video'
      ? 'coherent motion continuity, realistic physics, crisp detail, smooth cinematic frame rate'
      : 'ultra detailed textures, balanced composition, crisp focus, clean image with no watermark or extra text')
  }
  return parts.join(', ')
}

/**
 * 创建内置 + 用户自定义配方仓库。
 * @param {string} [filePath] - 持久化路径。
 * @returns {object} 配方管理方法。
 */
export function createRecipeStore(filePath = defaultRecipesPath()) {
  const loadCustom = () => {
    const raw = readJsonSafe(filePath, [])
    return Array.isArray(raw) ? raw.filter(r => r && typeof r === 'object' && r.prompt) : []
  }

  function listRecipes({ kind, category, q } = {}) {
    const custom = loadCustom().map(r => ({ ...r, builtin: false }))
    const builtin = BUILTIN_RECIPES.map(r => ({ ...r, builtin: true }))
    let all = [...custom, ...builtin]
    if (kind === 'image' || kind === 'video') {
      all = all.filter(r => !r.kind || r.kind === kind || r.kind === 'both')
    }
    if (category && category !== 'all') {
      all = all.filter(r => r.category === category)
    }
    const needle = String(q ?? '').trim().toLowerCase()
    if (needle) {
      all = all.filter(r => `${r.title} ${r.summary} ${r.prompt} ${(r.tags || []).join(' ')}`.toLowerCase().includes(needle))
    }
    return {
      categories: RECIPE_CATEGORIES,
      cameras: CAMERA_PRESETS,
      lightings: LIGHTING_PRESETS,
      recipes: all,
    }
  }

  function saveCustomRecipe(input = {}) {
    const title = String(input.title ?? '').trim().slice(0, 60)
    const prompt = String(input.prompt ?? '').trim().slice(0, 8000)
    if (!title || !prompt) throw new Error('保存配方需要标题与 Prompt 内容')
    const list = loadCustom()
    const entry = {
      id: `custom-${randomUUID().replaceAll('-', '').slice(0, 10)}`,
      kind: input.kind === 'video' ? 'video' : 'image',
      category: String(input.category || 'photo'),
      title,
      summary: String(input.summary ?? prompt).trim().slice(0, 180),
      aspectRatio: String(input.aspectRatio || ''),
      duration: Number.isFinite(Number(input.duration)) ? Number(input.duration) : undefined,
      tags: Array.isArray(input.tags) ? input.tags.map(String).slice(0, 6) : ['自定义'],
      slots: Array.isArray(input.slots) ? input.slots : [],
      prompt,
      createdAt: Date.now(),
    }
    list.unshift(entry)
    writeAtomicJson(filePath, list.slice(0, 200))
    return entry
  }

  function deleteCustomRecipe(id) {
    const target = String(id ?? '').trim()
    if (!target) return false
    const list = loadCustom()
    const next = list.filter(r => r.id !== target)
    if (next.length === list.length) return false
    writeAtomicJson(filePath, next)
    return true
  }

  return {
    listRecipes,
    saveCustomRecipe,
    deleteCustomRecipe,
    fillRecipePrompt,
    enhanceMediaPrompt,
  }
}
