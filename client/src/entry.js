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
