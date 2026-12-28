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
