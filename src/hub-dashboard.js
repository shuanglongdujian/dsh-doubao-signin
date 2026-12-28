/**
 * 独立网关内置零依赖 Web 控制台（`GET /ui`）。
 *
 * 让不安装 DSH、仅运行 `npm run gateway` 的 ComfyUI / Claude Code / Cursor / Toonflow 用户，
 * 也能在浏览器打开 `http://127.0.0.1:8793/ui` 一站式完成：
 * - 扫码登录豆包（持久化到 `~/.dsh/doubao-signin/`）；
 * - 查看额度、任务与累计里程碑奖励并一键领取；
 * - 一键隐身无头浏览器免客户端每日签到与清除今日风控计数；
 * - 在线试跑 Seedream / Muse 生图（支持本地垫图 Base64 上传）与 Seedance / Muse 生视频；
 * - 一键复制 Claude Code / Cursor / ComfyUI / Cherry Studio 接入配置。
 *
 * @module src/hub-dashboard.js
 */

/**
 * 渲染独立网关 Web 控制台 HTML。
 * @param {object} [opts] - `{ version, port, authRequired }`。
 * @returns {string} 完整 HTML 文档。
 */
import pluginPackage from '../package.json' with { type: 'json' }
export function renderHubDashboardHtml({ version = pluginPackage.version, port = 8793, authRequired = false } = {}) {
  const safeVer = String(version || pluginPackage.version).replace(/[<>&"]/g, '')
  const safePort = Number(port) || 8793
  return `<!doctype html>
<html lang="zh-CN">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width,initial-scale=1" />
  <title>Doubao + Muse Free Media Hub v${safeVer}</title>
  <style>
    :root{color-scheme:dark;--bg:#0b0f17;--card:#121826;--line:#233049;--fg:#e6edf7;--muted:#8ea0bd;--acc:#4f8cff;--ok:#22c55e;--warn:#f59e0b;--err:#ef4444}
    *{box-sizing:border-box}
    body{margin:0;font-family:system-ui,-apple-system,"Segoe UI",Roboto,sans-serif;background:var(--bg);color:var(--fg);line-height:1.5}
    .wrap{max-width:1080px;margin:0 auto;padding:24px 18px 48px}
    header{display:flex;flex-wrap:wrap;gap:12px;justify-content:space-between;align-items:center;margin-bottom:20px;padding-bottom:16px;border-bottom:1px solid var(--line)}
    h1{margin:0;font-size:20px;font-weight:700;letter-spacing:.2px}
    .sub{color:var(--muted);font-size:13px;margin-top:4px}
    .pills{display:flex;flex-wrap:wrap;gap:8px;align-items:center}
    .pill{font-size:12px;padding:4px 10px;border-radius:999px;border:1px solid var(--line);background:#162033;color:var(--fg)}
    .pill.ok{border-color:#1f6f43;background:#0f2a1d;color:#6ee7b7}
    .pill.warn{border-color:#784d12;background:#2a1d0c;color:#fcd34d}
    .grid{display:grid;grid-template-columns:repeat(auto-fit,minmax(320px,1fr));gap:16px}
    .card{background:var(--card);border:1px solid var(--line);border-radius:14px;padding:16px;display:flex;flex-direction:column;gap:12px}
    .card h2{margin:0;font-size:15px;font-weight:600;display:flex;justify-content:space-between;align-items:center}
    .row{display:flex;flex-wrap:wrap;gap:8px;align-items:center}
    button{cursor:pointer;border:1px solid var(--line);background:#1b263b;color:var(--fg);padding:7px 12px;border-radius:8px;font-size:13px;font-weight:500}
    button:hover{border-color:var(--acc)}
    button.primary{background:var(--acc);border-color:var(--acc);color:#fff}
    button:disabled{opacity:.5;cursor:not-allowed}
    input,select,textarea{width:100%;background:#0d1320;color:var(--fg);border:1px solid var(--line);border-radius:8px;padding:8px 10px;font-size:13px;font-family:inherit}
    textarea{min-height:74px;resize:vertical}
    pre{margin:0;background:#0a0f1a;border:1px solid var(--line);border-radius:8px;padding:10px;font-size:12px;overflow:auto;max-height:220px;white-space:pre-wrap;word-break:break-all}
    .muted{color:var(--muted);font-size:12px}
    .ok-txt{color:#6ee7b7}.err-txt{color:#fca5a5}.warn-txt{color:#fcd34d}
    .list{display:flex;flex-direction:column;gap:8px}
    .item{display:flex;justify-content:space-between;align-items:center;gap:8px;padding:8px 10px;border:1px solid var(--line);border-radius:8px;background:#0e1524;font-size:13px}
    .media-out img,.media-out video{max-width:100%;border-radius:10px;border:1px solid var(--line);margin-top:8px}
    .ab-grid{display:grid;grid-template-columns:repeat(auto-fit,minmax(200px,1fr));gap:10px;margin-top:8px}
    .ab-cell{border:1px solid var(--line);border-radius:10px;padding:8px;background:#0e1524}
    .ab-cell img{margin-top:6px}
    .dropzone{border:1px dashed var(--line);border-radius:10px;padding:12px;text-align:center;color:var(--muted);font-size:12px;background:#0d1320}
    .dropzone.active{border-color:var(--acc);color:var(--fg)}
    .keybar{display:${authRequired ? 'flex' : 'none'};gap:8px;margin-bottom:14px;align-items:center}
  </style>
</head>
<body>
  <div class="wrap">
    <header>
      <div>
        <h1>Doubao + Muse Free Media Hub <span class="muted">v${safeVer}</span></h1>
        <div class="sub">零 API Key 免费多模态算力中台 · ComfyUI / Claude Code / Cursor / Toonflow / DSH</div>
      </div>
      <div class="pills">
        <span id="p-status" class="pill">连接中…</span>
        <span id="p-models" class="pill">模型: —</span>
        <span id="p-quota" class="pill">额度: —</span>
        <button id="btn-doctor">一键体检</button>
        <button id="btn-refresh">刷新</button>
      </div>
    </header>

    <div id="doctor-box" class="card" style="display:none;margin-bottom:16px">
      <h2>一键体检结果（Doctor） <span class="row"><button id="btn-doctor-copy" style="display:none">复制脱敏报告</button><span id="doctor-badge" class="pill">—</span></span></h2>
      <div id="doctor-summary" class="muted"></div>
      <div id="doctor-list" class="list"></div>
    </div>

    <div class="keybar" id="keybar">
      <input id="api-key" type="password" placeholder="当前网关开启了 API Key，请输入 Bearer Key 后点击保存" />
      <button class="primary" id="btn-save-key">保存 Key</button>
    </div>

    <div class="grid">
      <section class="card">
        <h2>1. 账号登录与免客户端签到 <span id="ck-badge" class="pill">未查询</span></h2>
        <div class="row">
          <button class="primary" id="btn-login">扫码登录豆包</button>
          <button id="btn-login-cancel" style="display:none">取消扫码</button>
          <button class="primary" id="btn-checkin">一键隐身签到</button>
          <button id="btn-ck-status">查今日状态</button>
          <button id="btn-ck-reset">清风控计数</button>
        </div>
        <div id="login-msg" class="muted">扫码后 Cookie 仅保存在本机 ~/.dsh/doubao-signin/，无需安装豆包桌面软件。</div>
        <div id="ck-msg" class="muted">点击「一键隐身签到」将通过无头 Edge/Chrome 官方 bdms.js 真签名自动完成签到（平日 +200 / 周一 +400）。</div>
      </section>

      <section class="card">
        <h2>2. 任务与累计里程碑领奖 <span class="row"><button class="primary" id="btn-claim-all">一键领完</button><button id="btn-tasks">刷新</button></span></h2>
        <div id="tasks-msg" class="muted">点击刷新查看每日签到、工作领域与累计额度里程碑（500 / 2000 / 5000 点）可领奖励。</div>
        <div id="tasks-list" class="list"></div>
      </section>

      <section class="card">
        <h2>3. 在线多模态试跑（生图 / A/B 对比 / 首尾帧生视频）</h2>
        <div class="row">
          <select id="pg-model" style="flex:1">
            <option value="doubao-image">doubao-image (Seedream 免费生图)</option>
            <option value="muse-image">muse-image (Muse 免费生图)</option>
            <option value="gpt-image">gpt-image (第三生图引擎 / GPT Image)</option>
            <option value="compare">Seedream vs Muse (+GPT) 多引擎同屏对比</option>
            <option value="doubao-video">doubao-video (Seedance 免费生视频)</option>
            <option value="muse-video">muse-video (Muse 免费生视频)</option>
          </select>
          <select id="pg-ratio" style="width:96px">
            <option value="1:1">1:1</option>
            <option value="16:9">16:9</option>
            <option value="9:16">9:16</option>
            <option value="3:4">3:4</option>
            <option value="4:3">4:3</option>
          </select>
          <select id="pg-count" style="width:76px" title="批量生图张数">
            <option value="1">1 张</option>
            <option value="2">2 张</option>
            <option value="4">4 张</option>
          </select>
        </div>
        <textarea id="pg-prompt" placeholder="输入画面描述，例如：赛博朋克雨夜东京街头，电影质感，高细节"></textarea>
        <div class="row">
          <input id="pg-ref" type="file" accept="image/*" style="flex:1" title="可选参考图 / 视频首帧" />
          <input id="pg-ref-end" type="file" accept="image/*" style="flex:1" title="可选视频尾帧（首尾帧转场）" />
          <button id="btn-enhance" title="零成本用豆包无痕扩写为专业分镜提示词">✨ AI 扩写</button>
          <button class="primary" id="btn-gen">立即生成</button>
        </div>
        <div id="pg-msg" class="muted">支持 Ctrl+Enter 快速生成；点「✨ AI 扩写」可把简短想法免费扩写为电影级提示词。</div>
        <div id="pg-out" class="media-out"></div>
        <div id="pg-history" class="ab-grid" style="margin-top:6px"></div>
      </section>

      <section class="card">
        <h2>4. 豆包之眼 · 免费识图 / OCR / 报错诊断 / 反推提示词 <span id="vis-badge" class="pill">SHA-256 缓存</span></h2>
        <div class="row">
          <select id="vis-mode" style="flex:1">
            <option value="general">通用识图</option>
            <option value="ocr">OCR 高精度文字与表格提取</option>
            <option value="ui">UI 界面与布局审查</option>
            <option value="debug">报错截图 / 终端日志诊断</option>
            <option value="reverse_prompt">反推中文生图提示词（可直接二创）</option>
            <option value="translate">图片文字精准翻译（保留排版）</option>
            <option value="extract_json">结构化提取 JSON（表格/票据/配置）</option>
          </select>
          <select id="vis-model" style="width:128px">
            <option value="doubao">豆包视觉</option>
            <option value="muse-spark">Muse 视觉</option>
          </select>
        </div>
        <div id="vis-drop" class="dropzone">选择图片、拖入图片到此框，或按 <b>Ctrl+V</b> 粘贴截图</div>
        <input id="vis-file" type="file" accept="image/*" />
        <input id="vis-prompt" placeholder="可选补充问题（如：帮我提取图里的 JSON 或找出报错根因）" />
        <div class="row">
          <button class="primary" id="btn-vis">开始免费识图</button>
          <button id="btn-vis-to-gen" style="display:none">填入生图框</button>
        </div>
        <div id="vis-msg" class="muted">零 API Key、默认无痕，同图二次分析毫秒命中本地 SHA-256 缓存。</div>
        <pre id="vis-out" style="display:none"></pre>
      </section>

      <section class="card">
        <h2>5. 生态客户端一键接入配置</h2>
        <div class="muted">OpenAI / Toonflow / Cherry Studio Base URL：</div>
        <pre id="cfg-openai">http://127.0.0.1:${safePort}/v1</pre>
        <div class="muted">Claude Code / Cursor 标准 stdio MCP（或 HTTP MCP: <code>http://127.0.0.1:${safePort}/mcp</code>）：</div>
        <pre id="cfg-mcp">{
  "mcpServers": {
    "doubao-muse-hub": {
      "command": "npx",
      "args": ["-y", "-p", "dsh-doubao-signin", "doubao-muse-mcp"]
    }
  }
}</pre>
        <div class="muted">ComfyUI 零依赖节点一键安装：</div>
        <pre id="cfg-comfy">npm run install:comfyui -- --comfyui "你的ComfyUI目录"</pre>
        <div class="row">
          <button data-copy="cfg-openai">复制 Base URL</button>
          <button data-copy="cfg-mcp">复制 MCP JSON</button>
          <button data-copy="cfg-comfy">复制 ComfyUI 命令</button>
        </div>
      </section>

      <section class="card">
        <h2>6. 第三生图引擎（gpt-image，可选） <span id="gpt-badge" class="pill">未配置</span></h2>
        <div class="row">
          <select id="gpt-mode" style="width:160px">
            <option value="api">OpenAI 兼容 API（推荐）</option>
            <option value="browser">本机已登录浏览器 CDP</option>
          </select>
          <input id="gpt-model" placeholder="模型名（如 gpt-image-1）" value="gpt-image-1" style="flex:1" />
        </div>
        <input id="gpt-url" placeholder="Base URL（如 https://api.openai.com/v1 或本机 Flux/SD 网关）" />
        <div class="row">
          <input id="gpt-key" type="password" placeholder="API Key（已保存时留空保持不变）" style="flex:1" />
          <input id="gpt-cdp" type="number" value="9222" style="width:92px" title="浏览器模式 CDP 端口" />
          <button class="primary" id="btn-gpt-save">保存配置</button>
        </div>
        <div id="gpt-msg" class="muted">与 DSH 设置页共用本机 ~/.dsh/doubao-signin/gpt-image.json；浏览器模式遇人机验证需在原窗口手动完成。</div>
      </section>
    </div>
  </div>

  <script>
    const $ = id => document.getElementById(id)
    const escHtml = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]))
    const safeMediaSrc = u => {
      const s = String(u ?? '').trim()
      if (/^(?:https?:\\/\\/|\\/v1\\/media\\/|data:image\\/[a-z0-9.+-]+;base64,)/i.test(s)) return s
      return ''
    }
    let apiKey = sessionStorage.getItem('doubao_hub_key') || ''
    if (apiKey && $('api-key')) $('api-key').value = apiKey
    const authHeaders = (json = false) => ({
      ...(json ? { 'content-type': 'application/json' } : {}),
      ...(apiKey ? { authorization: 'Bearer ' + apiKey } : {}),
    })
    async function api(path, opts = {}) {
      const r = await fetch(path, { ...opts, headers: { ...authHeaders(Boolean(opts.body)), ...(opts.headers || {}) } })
      const data = await r.json().catch(() => ({}))
      if (r.status === 401) {
        $('keybar').style.display = 'flex'
        throw new Error(data?.error?.message || '需要网关 API Key')
      }
      return { ok: r.ok, status: r.status, data }
    }
    async function loadAll() {
      try {
        const s = await api('/v1/hub/status')
        $('p-status').textContent = '网关在线'
        $('p-status').className = 'pill ok'
        $('p-models').textContent = '模型: ' + (s.data.totalModels ?? '—')
        const host = location.origin
        $('cfg-openai').textContent = host + '/v1'
      } catch (e) {
        $('p-status').textContent = e.message
        $('p-status').className = 'pill warn'
      }
      try {
        const q = await api('/v1/hub/quota')
        if (q.data?.ok) {
          $('p-quota').textContent = '额度: ' + Number(q.data.total || 0).toLocaleString('zh-CN')
          $('p-quota').className = 'pill ok'
        } else {
          $('p-quota').textContent = '额度: ' + (q.data?.summary || '未登录')
        }
      } catch {}
    }
    async function checkStatus() {
      $('ck-msg').textContent = '查询中…'
      try {
        const r = await api('/v1/hub/checkin/status')
        $('ck-badge').textContent = r.data.state || (r.data.ok ? 'ok' : 'err')
        $('ck-badge').className = 'pill ' + (r.data.ok ? 'ok' : 'warn')
        $('ck-msg').textContent = r.data.message || JSON.stringify(r.data)
      } catch (e) { $('ck-msg').textContent = e.message }
    }
    async function runCheckin() {
      $('btn-checkin').disabled = true
      $('ck-msg').textContent = '正在通过隐身无头浏览器执行官方签名签到（约 6~10 秒）…'
      try {
        const r = await api('/v1/hub/checkin', { method: 'POST', body: '{}' })
        $('ck-badge').textContent = r.data.state || (r.data.ok ? 'signed' : 'failed')
        $('ck-badge').className = 'pill ' + (r.data.ok ? 'ok' : 'warn')
        $('ck-msg').textContent = r.data.message || JSON.stringify(r.data)
        if (r.data.ok) { loadAll(); loadTasks() }
      } catch (e) { $('ck-msg').textContent = e.message }
      finally { $('btn-checkin').disabled = false }
    }
    async function resetRisk() {
      try {
        const r = await api('/v1/hub/checkin/reset-risk', { method: 'POST', body: '{}' })
        $('ck-msg').textContent = r.data.message || '已清除今日风控计数'
      } catch (e) { $('ck-msg').textContent = e.message }
    }
    let loginTimer = null
    async function startLogin() {
      $('login-msg').textContent = '正在拉起扫码浏览器窗口…'
      $('btn-login-cancel').style.display = 'inline-block'
      try {
        const r = await api('/v1/hub/login/start', { method: 'POST', body: '{}' })
        $('login-msg').textContent = r.data.message || '请在弹出的浏览器窗口扫码登录'
        clearInterval(loginTimer)
        loginTimer = setInterval(async () => {
          try {
            const p = await api('/v1/hub/login/poll')
            $('login-msg').textContent = p.data.message || p.data.phase
            if (p.data.phase === 'done' || p.data.phase === 'success' || p.data.phase === 'error' || p.data.phase === 'idle') {
              clearInterval(loginTimer)
              $('btn-login-cancel').style.display = 'none'
              if (p.data.phase === 'done' || p.data.phase === 'success') { loadAll(); checkStatus(); loadTasks() }
            }
          } catch { clearInterval(loginTimer) }
        }, 1500)
      } catch (e) { $('login-msg').textContent = e.message }
    }
    async function cancelLogin() {
      clearInterval(loginTimer)
      $('btn-login-cancel').style.display = 'none'
      await api('/v1/hub/login/cancel', { method: 'POST', body: '{}' }).catch(() => {})
      $('login-msg').textContent = '已取消扫码登录。'
    }
    async function loadTasks() {
      $('tasks-msg').textContent = '加载任务与里程碑中…'
      try {
        const r = await api('/v1/hub/tasks')
        const list = $('tasks-list')
        list.innerHTML = ''
        if (!r.data.ok) { $('tasks-msg').textContent = r.data.message || '读取失败'; return }
        const pts = r.data.progress?.total_amount ?? 0
        $('tasks-msg').textContent = (r.data.message || '') + (pts ? ' · 当前累计 ' + pts + ' 点' : '')
        const allItems = [
          ...(r.data.tasks || []).map(t => ({ ...t, _kind: 'task' })),
          ...(r.data.milestones || []).map(m => ({ ...m, _kind: 'milestone' })),
        ]
        for (const it of allItems) {
          const row = document.createElement('div')
          row.className = 'item'
          const done = it.checked || it.claimed || it.status === 3
          const can = !done && (it.claimable || it.status === 2 || (it.code === 'daily_signin' && it.status === 1))
          row.innerHTML = '<div><b>' + escHtml(it.title || it.code) + '</b><div class="muted">' + escHtml(it.subtitle || '') + (it.reward ? ' (+' + escHtml(it.reward) + ')' : '') + '</div></div>'
          const right = document.createElement('div')
          right.className = 'row'
          if (done) {
            right.innerHTML = '<span class="pill ok">已完成</span>'
          } else if (it.externalOnly || it.code === 'c2b_guide') {
            right.innerHTML = '<span class="pill">企业认证引导</span>'
          } else if (can) {
            const b = document.createElement('button')
            b.className = 'primary'
            b.textContent = it.code === 'daily_signin' ? '签到' : '领取'
            b.onclick = async () => {
              b.disabled = true
              try {
                const cr = await api('/v1/hub/tasks/claim', { method: 'POST', body: JSON.stringify({ taskCode: it.code, taskId: it.taskId || '' }) })
                $('tasks-msg').textContent = cr.data.message || JSON.stringify(cr.data)
                loadAll(); loadTasks()
              } catch (e) { $('tasks-msg').textContent = e.message }
              finally { b.disabled = false }
            }
            right.appendChild(b)
          } else {
            right.innerHTML = '<span class="pill">进行中</span>'
          }
          row.appendChild(right)
          list.appendChild(row)
        }
      } catch (e) { $('tasks-msg').textContent = e.message }
    }
    async function fileToDataUrl(file) {
      return new Promise((resolve, reject) => {
        const rd = new FileReader()
        rd.onload = () => resolve(String(rd.result || ''))
        rd.onerror = () => reject(new Error('读取参考图失败'))
        rd.readAsDataURL(file)
      })
    }
    async function claimAllTasks() {
      $('btn-claim-all').disabled = true
      $('tasks-msg').textContent = '正在一键执行签到与全部可领任务/里程碑…'
      try {
        const r = await api('/v1/hub/tasks/claim', { method: 'POST', body: JSON.stringify({ taskCode: 'all' }) })
        $('tasks-msg').textContent = r.data.message || JSON.stringify(r.data)
        loadAll(); loadTasks(); checkStatus()
      } catch (e) { $('tasks-msg').textContent = e.message }
      finally { $('btn-claim-all').disabled = false }
    }
    let pastedVisionDataUrl = ''
    async function runVision() {
      const f = $('vis-file').files?.[0]
      const dataUrl = f ? await fileToDataUrl(f) : pastedVisionDataUrl
      if (!dataUrl) { $('vis-msg').textContent = '请先选择图片或按 Ctrl+V 粘贴截图'; return }
      $('btn-vis').disabled = true
      $('vis-msg').textContent = '豆包之眼分析中…'
      try {
        const r = await api('/v1/vision/analyze', {
          method: 'POST',
          body: JSON.stringify({
            image: dataUrl,
            mode: $('vis-mode').value,
            model: $('vis-model').value,
            prompt: $('vis-prompt').value.trim(),
          }),
        })
        const txt = r.data?.text || r.data?.summary || r.data?.error?.message || ''
        $('vis-out').style.display = 'block'
        $('vis-out').textContent = txt
        $('vis-badge').textContent = r.data?.cached ? '命中缓存 ✓' : (r.data?.via || '实时分析')
        $('vis-badge').className = 'pill ' + (r.data?.ok ? 'ok' : 'warn')
        $('vis-msg').textContent = r.data?.ok ? '分析完成（' + (r.data.cached ? '毫秒命中 SHA-256 缓存' : '无痕直出') + '）' : ('失败：' + txt)
        $('btn-vis-to-gen').style.display = r.data?.ok && txt ? 'inline-block' : 'none'
      } catch (e) { $('vis-msg').textContent = '识图失败：' + e.message }
      finally { $('btn-vis').disabled = false }
    }
    document.addEventListener('paste', async ev => {
      const item = [...(ev.clipboardData?.items || [])].find(i => i.type && i.type.startsWith('image/'))
      if (!item) return
      const file = item.getAsFile()
      if (!file) return
      pastedVisionDataUrl = await fileToDataUrl(file)
      $('vis-drop').textContent = '已粘贴剪贴板截图（' + Math.round(file.size / 1024) + ' KB），点击「开始免费识图」即可'
      $('vis-drop').className = 'dropzone active'
    })
    async function runGen() {
      const model = $('pg-model').value
      const prompt = $('pg-prompt').value.trim()
      const ratio = $('pg-ratio').value
      const count = Number($('pg-count').value) || 1
      if (!prompt) { $('pg-msg').textContent = '请先输入画面描述'; return }
      $('btn-gen').disabled = true
      $('pg-out').innerHTML = ''
      $('pg-msg').textContent = model === 'compare' ? '双引擎并发对比生成中（Seedream vs Muse）…' : '生成中，请稍候…'
      try {
        const f = $('pg-ref').files?.[0]
        const fEnd = $('pg-ref-end').files?.[0]
        const dataUrl = f ? await fileToDataUrl(f) : ''
        const endDataUrl = fEnd ? await fileToDataUrl(fEnd) : ''
        if (model.includes('video')) {
          const r = await api('/v1/videos', {
            method: 'POST',
            body: JSON.stringify({
              model,
              prompt,
              aspect_ratio: ratio,
              ...(dataUrl ? { image_base64: dataUrl } : {}),
              ...(endDataUrl ? { end_image_base64: endDataUrl } : {}),
            }),
          })
          const v = r.data
          const safeVid = safeMediaSrc(v?.url)
          if (safeVid) {
            $('pg-msg').textContent = '视频生成完成'
            $('pg-out').innerHTML = '<video controls src="' + escHtml(safeVid) + '"></video>'
          } else {
            $('pg-msg').textContent = '任务已提交：' + JSON.stringify(v)
          }
        } else if (model === 'compare') {
          const r = await api('/v1/images/generations', {
            method: 'POST',
            body: JSON.stringify({ model: 'compare', compare: true, prompt, aspect_ratio: ratio, ...(dataUrl ? { images_base64: [dataUrl] } : {}) }),
          })
          const items = r.data?.data || []
          if (!items.length) throw new Error(r.data?.error?.message || '双引擎均未返回图片')
          $('pg-msg').textContent = '双引擎 A/B 对比完成，共 ' + items.length + ' 组结果'
          $('pg-out').innerHTML = '<div class="ab-grid">' + items.map(it => {
            const src = safeMediaSrc(it.url || (it.b64_json ? ('data:image/png;base64,' + it.b64_json) : ''))
            return '<div class="ab-cell"><div class="muted"><b>' + escHtml(it.engine || it.model || 'engine') + '</b></div>' + (src ? '<img src="' + escHtml(src) + '" />' : '<div class="muted">无有效图片地址</div>') + '</div>'
          }).join('') + '</div>'
        } else {
          const r = await api('/v1/images/generations', {
            method: 'POST',
            body: JSON.stringify({ model, prompt, aspect_ratio: ratio, n: count, ...(dataUrl ? { images_base64: [dataUrl] } : {}) }),
          })
          const items = r.data?.data || []
          if (!items.length) throw new Error(r.data?.error?.message || '未返回图片')
          $('pg-msg').textContent = '生成完成，共 ' + items.length + ' 张'
          $('pg-out').innerHTML = '<div class="ab-grid">' + items.map(it => {
            const src = safeMediaSrc(it.url || (it.b64_json ? ('data:image/png;base64,' + it.b64_json) : ''))
            return '<div class="ab-cell">' + (src ? '<img src="' + escHtml(src) + '" />' : '<div class="muted">无有效图片地址</div>') + '</div>'
          }).join('') + '</div>'
        }
        loadHistory()
      } catch (e) { $('pg-msg').textContent = '失败：' + e.message }
      finally { $('btn-gen').disabled = false }
    }
    let lastDoctorMarkdown = ''
    async function runDoctorUi() {
      $('btn-doctor').disabled = true
      $('doctor-box').style.display = 'flex'
      $('doctor-summary').textContent = '正在执行只读健康体检…'
      try {
        const r = await api('/v1/hub/doctor')
        lastDoctorMarkdown = r.data?.markdown || ''
        $('btn-doctor-copy').style.display = lastDoctorMarkdown ? 'inline-block' : 'none'
        $('doctor-badge').textContent = r.data?.ok ? '健康' : '发现异常'
        $('doctor-badge').className = 'pill ' + (r.data?.ok ? 'ok' : 'warn')
        $('doctor-summary').textContent = r.data?.summary || ''
        $('doctor-list').innerHTML = (r.data?.checks || []).map(c =>
          '<div class="item"><div><b>' + escHtml(c.title || c.id) + '</b><div class="muted">' + escHtml(c.detail || '') + '</div></div><span class="pill ' + (c.status === 'ok' ? 'ok' : (c.status === 'fail' || c.status === 'warn' ? 'warn' : '')) + '">' + escHtml(c.summary || c.status) + '</span></div>'
        ).join('')
      } catch (e) { $('doctor-summary').textContent = '体检失败：' + e.message }
      finally { $('btn-doctor').disabled = false }
    }
    async function loadHistory() {
      try {
        const r = await api('/v1/hub/history')
        const rows = (r.data?.data || []).filter(x => safeMediaSrc(x.url)).slice(0, 6)
        if (!rows.length) { $('pg-history').innerHTML = ''; return }
        $('pg-history').innerHTML = rows.map(it => {
          const src = safeMediaSrc(it.url)
          const media = it.kind === 'video'
            ? '<video controls preload="metadata" src="' + escHtml(src) + '"></video>'
            : '<img loading="lazy" src="' + escHtml(src) + '" />'
          return '<div class="ab-cell"><div class="muted"><b>' + escHtml(it.model || it.kind) + '</b> · ' + escHtml(String(it.prompt || '').slice(0, 26)) + '</div>' + media + '</div>'
        }).join('')
      } catch {}
    }
    async function enhancePrompt() {
      const prompt = $('pg-prompt').value.trim()
      if (!prompt) { $('pg-msg').textContent = '请先输入简短想法再点 AI 扩写'; return }
      $('btn-enhance').disabled = true
      $('pg-msg').textContent = '正在调用零成本无痕豆包扩写电影级提示词…'
      try {
        const model = $('pg-model').value
        const r = await api('/v1/prompt/enhance', {
          method: 'POST',
          body: JSON.stringify({ prompt, kind: model.includes('video') ? 'video' : 'image', aspect_ratio: $('pg-ratio').value }),
        })
        if (r.data?.enhanced) {
          $('pg-prompt').value = r.data.enhanced
          $('pg-msg').textContent = '提示词已扩写完成，可直接按 Ctrl+Enter 生成'
        } else {
          $('pg-msg').textContent = r.data?.error?.message || '扩写未返回结果'
        }
      } catch (e) { $('pg-msg').textContent = '扩写失败：' + e.message }
      finally { $('btn-enhance').disabled = false }
    }
    const dropEl = $('vis-drop')
    if (dropEl) {
      dropEl.addEventListener('dragover', e => { e.preventDefault(); dropEl.className = 'dropzone active' })
      dropEl.addEventListener('dragleave', () => { dropEl.className = 'dropzone' })
      dropEl.addEventListener('drop', async e => {
        e.preventDefault()
        const file = [...(e.dataTransfer?.files || [])].find(f => f.type && f.type.startsWith('image/'))
        if (!file) { dropEl.className = 'dropzone'; return }
        pastedVisionDataUrl = await fileToDataUrl(file)
        dropEl.textContent = '已拖入图片：' + file.name + '（' + Math.round(file.size / 1024) + ' KB），点击「开始免费识图」即可'
        dropEl.className = 'dropzone active'
      })
    }
    async function loadGptConfig() {
      try {
        const r = await api('/v1/hub/gpt/config')
        const d = r.data || {}
        $('gpt-badge').textContent = d.ready ? '已就绪 (' + (d.mode || 'api') + ')' : '未配置'
        $('gpt-badge').className = 'pill ' + (d.ready ? 'ok' : '')
        if (d.mode) $('gpt-mode').value = d.mode
        if (d.baseUrl !== undefined) $('gpt-url').value = d.baseUrl || ''
        if (d.model) $('gpt-model').value = d.model
        if (d.cdpPort) $('gpt-cdp').value = d.cdpPort
        $('gpt-key').placeholder = d.hasApiKey ? '已保存（留空保持不变）' : 'API Key（可选）'
      } catch {}
    }
    async function saveGptConfig() {
      $('btn-gpt-save').disabled = true
      $('gpt-msg').textContent = '保存中…'
      try {
        const keyVal = $('gpt-key').value.trim()
        const r = await api('/v1/hub/gpt/config', {
          method: 'POST',
          body: JSON.stringify({
            mode: $('gpt-mode').value,
            baseUrl: $('gpt-url').value.trim(),
            model: $('gpt-model').value.trim() || 'gpt-image-1',
            cdpPort: Number($('gpt-cdp').value) || 9222,
            ...(keyVal ? { apiKey: keyVal } : {}),
          }),
        })
        $('gpt-key').value = ''
        $('gpt-msg').textContent = r.data?.ready ? '已保存并就绪，可直接用于 gpt-image 与三引擎对比。' : '已保存（填写 Base URL 或切换浏览器模式后生效）。'
        loadGptConfig()
      } catch (e) { $('gpt-msg').textContent = '保存失败：' + e.message }
      finally { $('btn-gpt-save').disabled = false }
    }
    $('btn-save-key').onclick = () => { apiKey = $('api-key').value.trim(); sessionStorage.setItem('doubao_hub_key', apiKey); loadAll(); checkStatus(); loadTasks(); loadGptConfig(); loadHistory() }
    $('btn-doctor').onclick = runDoctorUi
    $('btn-doctor-copy').onclick = () => navigator.clipboard?.writeText(lastDoctorMarkdown).then(() => { const b = $('btn-doctor-copy'); const old = b.textContent; b.textContent = '已复制 ✓'; setTimeout(() => b.textContent = old, 1200) })
    $('btn-enhance').onclick = enhancePrompt
    $('btn-refresh').onclick = () => { loadAll(); checkStatus(); loadTasks(); loadGptConfig(); loadHistory() }
    $('btn-gpt-save').onclick = saveGptConfig
    $('pg-prompt').addEventListener('keydown', e => { if ((e.ctrlKey || e.metaKey) && e.key === 'Enter') { e.preventDefault(); runGen() } })
    $('btn-ck-status').onclick = checkStatus
    $('btn-checkin').onclick = runCheckin
    $('btn-ck-reset').onclick = resetRisk
    $('btn-login').onclick = startLogin
    $('btn-login-cancel').onclick = cancelLogin
    $('btn-tasks').onclick = loadTasks
    $('btn-claim-all').onclick = claimAllTasks
    $('btn-gen').onclick = runGen
    $('btn-vis').onclick = runVision
    $('btn-vis-to-gen').onclick = () => { $('pg-prompt').value = $('vis-out').textContent; $('pg-prompt').focus() }
    document.querySelectorAll('[data-copy]').forEach(b => {
      b.onclick = () => navigator.clipboard?.writeText($(b.dataset.copy).textContent).then(() => { const old = b.textContent; b.textContent = '已复制 ✓'; setTimeout(() => b.textContent = old, 1200) })
    })
    loadAll(); checkStatus(); loadTasks(); loadGptConfig(); loadHistory()
  </script>
</body>
</html>
`
}
