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
