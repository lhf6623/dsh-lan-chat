// dsh-lan-chat —— Client 半边（浏览器）。
//
// 单文件、无构建：React 由宿主模块表提供，宿主槽位通过 ctx.slots 注册。
// 数据全部走同源 /api/lan/*（Host 半边注册的路由），实时推送走 SSE。
window.__ModuleLoader__.load({
  id: 'dsh-lan-chat',
  factory(require) {
    const React = require('react')
    const h = React.createElement
    const NS = 'dsh-lan-chat'

    const ZH = {
      title: '局域网聊天',
      open: '打开局域网聊天面板',
      close: '关闭',
      online: '在线',
      offline: '离线',
      peers: '同事',
      noPeers: '还没有发现同事。让对方也打开 DSH 并启用本插件；若公司网络禁止广播，可在设置里手动填对方的 IP:端口。',
      empty: '还没有消息。说点什么吧。',
      placeholder: '说点什么…（Enter 发送，Shift+Enter 换行）',
      send: '发送',
      settings: '设置',
      chat: '聊天',
      name: '显示名',
      port: '监听端口',
      roomSecret: '房间口令（留空则不校验）',
      seeds: '手动添加（IP:端口，逗号分隔）',
      save: '保存',
      saved: '已保存。',
      restart: '端口改动需要重启 DSH 才生效。',
      myAddress: '同事可以手动添加这个地址',
      toAll: '发给全体',
      sendFailed: '发送失败',
      loadFailed: '读取状态失败',
      sendTo: '单独发给',
      all: '全体',
      retry: '重试',
      you: '我',
      adding: '添加',
      add: '添加同事',
      host: 'IP',
      portLabel: '端口',
    }

    const EN = {
      title: 'LAN Chat',
      open: 'Open the LAN chat panel',
      close: 'Close',
      online: 'online',
      offline: 'offline',
      peers: 'Peers',
      noPeers: 'No peers yet. Ask a colleague to enable this plugin too; if broadcast is blocked, add their IP:port in Settings.',
      empty: 'No messages yet. Say something.',
      placeholder: 'Message… (Enter to send, Shift+Enter for a new line)',
      send: 'Send',
      settings: 'Settings',
      chat: 'Chat',
      name: 'Display name',
      port: 'Listen port',
      roomSecret: 'Room secret (empty = unchecked)',
      seeds: 'Manual peers (IP:port, comma separated)',
      save: 'Save',
      saved: 'Saved.',
      restart: 'A port change applies after DSH restarts.',
      myAddress: 'A colleague can add this address manually',
      toAll: 'To everyone',
      sendFailed: 'Send failed',
      loadFailed: 'Failed to load state',
      sendTo: 'Send only to',
      all: 'Everyone',
      retry: 'Retry',
      you: 'Me',
      adding: 'Adding',
      add: 'Add peer',
      host: 'IP',
      portLabel: 'Port',
    }

    const CSS = `
.dlan-launcher{position:fixed;right:20px;bottom:20px;z-index:60;display:flex;align-items:center;gap:8px;
  height:38px;padding:0 14px;border-radius:19px;border:1px solid var(--dsw-alias-border-l2);
  background:var(--dsw-alias-bg-overlay);color:var(--dsw-alias-label-primary);cursor:pointer;
  font-size:13px;font-family:inherit;box-shadow:0 6px 20px rgba(0,0,0,.16)}
.dlan-launcher:hover{border-color:var(--dsw-alias-brand-primary)}
.dlan-dot{width:8px;height:8px;border-radius:50%;background:var(--dsw-alias-state-idle-primary)}
.dlan-dot[data-online="true"]{background:var(--dsw-alias-state-success-primary)}
.dlan-badge{min-width:18px;height:18px;padding:0 5px;border-radius:9px;font-size:11px;line-height:18px;
  text-align:center;background:var(--dsw-alias-brand-primary);color:var(--dsw-alias-bg-base)}
.dlan-panel{position:fixed;right:20px;bottom:68px;z-index:61;width:380px;max-width:calc(100vw - 40px);
  height:min(70vh,560px);display:flex;flex-direction:column;border-radius:14px;overflow:hidden;
  border:1px solid var(--dsw-alias-border-l2);background:var(--dsw-alias-bg-layer-1);
  color:var(--dsw-alias-label-primary);box-shadow:0 18px 48px rgba(0,0,0,.28);font-size:13px}
.dlan-head{display:flex;align-items:center;gap:8px;padding:10px 12px;border-bottom:1px solid var(--dsw-alias-border-l1);background:var(--dsw-alias-bg-layer-2)}
.dlan-head-title{font-weight:600}
.dlan-head-sub{color:var(--dsw-alias-label-secondary);font-size:12px}
.dlan-tabs{margin-left:auto;display:flex;gap:4px}
.dlan-tab{border:0;background:transparent;color:var(--dsw-alias-label-secondary);font:inherit;font-size:12px;
  padding:4px 8px;border-radius:6px;cursor:pointer}
.dlan-tab[data-active="true"]{color:var(--dsw-alias-label-primary);background:var(--dsw-alias-bg-layer-1)}
.dlan-icon-btn{border:0;background:transparent;color:var(--dsw-alias-label-secondary);font-size:16px;line-height:1;
  cursor:pointer;padding:4px 6px;border-radius:6px}
.dlan-icon-btn:hover{color:var(--dsw-alias-label-primary);background:var(--dsw-alias-bg-layer-1)}
.dlan-peers{display:flex;gap:6px;padding:8px 12px;overflow-x:auto;border-bottom:1px solid var(--dsw-alias-border-l1);flex:0 0 auto}
.dlan-chip{display:flex;align-items:center;gap:6px;padding:4px 9px;border-radius:14px;cursor:pointer;
  border:1px solid var(--dsw-alias-border-l1);background:var(--dsw-alias-bg-layer-2);white-space:nowrap;font-size:12px}
.dlan-chip[data-active="true"]{border-color:var(--dsw-alias-brand-primary);color:var(--dsw-alias-brand-primary)}
.dlan-chip[data-online="false"]{opacity:.5}
.dlan-list{flex:1 1 auto;overflow-y:auto;padding:12px;display:flex;flex-direction:column;gap:8px;min-height:0}
.dlan-empty{margin:auto;max-width:280px;text-align:center;color:var(--dsw-alias-label-secondary);font-size:12px;line-height:1.6}
.dlan-msg{max-width:80%;padding:7px 10px;border-radius:10px;background:var(--dsw-alias-bg-layer-2);
  border:1px solid var(--dsw-alias-border-l1);word-break:break-word;white-space:pre-wrap}
.dlan-msg[data-mine="true"]{align-self:flex-end;background:color-mix(in srgb, var(--dsw-alias-brand-primary) 14%, transparent);
  border-color:color-mix(in srgb, var(--dsw-alias-brand-primary) 34%, transparent)}
.dlan-msg-meta{font-size:11px;color:var(--dsw-alias-label-secondary);margin-bottom:2px}
.dlan-compose{display:flex;gap:8px;padding:10px 12px;border-top:1px solid var(--dsw-alias-border-l1);background:var(--dsw-alias-bg-layer-2)}
.dlan-input{width:100%;resize:none;min-height:34px;max-height:96px;padding:7px 10px;border-radius:8px;font:inherit;font-size:13px;
  color:var(--dsw-alias-label-primary);background:var(--dsw-alias-bg-layer-1);border:1px solid var(--dsw-alias-border-l2)}
.dlan-input:focus{outline:2px solid color-mix(in srgb, var(--dsw-alias-brand-primary) 45%, transparent);outline-offset:-1px}
.dlan-btn{flex:0 0 auto;align-self:flex-end;height:34px;padding:0 14px;border-radius:8px;cursor:pointer;font:inherit;font-size:13px;
  color:var(--dsw-alias-bg-base);background:var(--dsw-alias-brand-primary);border:1px solid transparent}
.dlan-btn[disabled]{opacity:.5;cursor:default}
.dlan-settings{padding:12px;overflow-y:auto;display:flex;flex-direction:column;gap:10px}
.dlan-field{display:flex;flex-direction:column;gap:4px}
.dlan-field label{font-size:12px;color:var(--dsw-alias-label-secondary)}
.dlan-note{font-size:12px;color:var(--dsw-alias-label-secondary);line-height:1.6}
.dlan-err{color:var(--dsw-alias-state-error-primary);font-size:12px}
.dlan-addr{font-family:ui-monospace,SFMono-Regular,Menlo,monospace;font-size:12px;
  background:var(--dsw-alias-bg-layer-2);border:1px solid var(--dsw-alias-border-l1);border-radius:8px;padding:8px 10px;word-break:break-all}
`

    function installStyles() {
      const existing = document.querySelector('style[data-plugin-css="' + NS + '/panel.css"]')
      if (existing) return () => {}
      const tag = document.createElement('style')
      tag.dataset.plugin = NS
      tag.dataset.pluginCss = NS + '/panel.css'
      tag.textContent = CSS
      document.head.appendChild(tag)
      return () => tag.remove()
    }

    function clockOf(at) {
      try {
        return new Date(at).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })
      } catch {
        return ''
      }
    }

    function LanApp(props) {
      const { ctx } = props
      const [active, setActive] = React.useState(() => {
        try {
          return String(ctx.locale.getSnapshot().active || 'zh')
        } catch {
          return 'zh'
        }
      })
      React.useEffect(() => {
        try {
          return ctx.locale.subscribe(() => setActive(String(ctx.locale.getSnapshot().active || 'zh')))
        } catch {
          return undefined
        }
      }, [ctx])
      const t = React.useCallback((key) => (String(active).toLowerCase().startsWith('zh') ? ZH : EN)[key] ?? key, [active])

      const [open, setOpen] = React.useState(false)
      const [tab, setTab] = React.useState('chat')
      const [state, setState] = React.useState(null)
      const [error, setError] = React.useState(null)
      const [draft, setDraft] = React.useState('')
      const [target, setTarget] = React.useState(null)
      const [unread, setUnread] = React.useState(0)
      const [saving, setSaving] = React.useState(false)
      const [savedNote, setSavedNote] = React.useState('')
      const openRef = React.useRef(false)
      const listRef = React.useRef(null)

      React.useEffect(() => {
        openRef.current = open
      }, [open])

      const load = React.useCallback(() => {
        fetch('/api/lan/state', { cache: 'no-store' })
          .then((response) => response.json())
          .then((payload) => {
            if (payload && payload.ok) {
              setState(payload.state)
              setError(null)
            } else setError(t('loadFailed'))
          })
          .catch(() => setError(t('loadFailed')))
      }, [t])

      React.useEffect(() => {
        load()
        let source = null
        try {
          source = new EventSource('/api/lan/events')
          source.onmessage = (event) => {
            let payload = null
            try {
              payload = JSON.parse(event.data)
            } catch {
              return
            }
            if (!payload) return
            if (payload.type === 'ready') setState(payload.state)
            else if (payload.type === 'self') setState(payload.state)
            else if (payload.type === 'peers') setState((prev) => (prev ? { ...prev, peers: payload.peers } : prev))
            else if (payload.type === 'message') {
              setState((prev) => (prev ? { ...prev, messages: [...prev.messages, payload.message].slice(-400) } : prev))
              if (!openRef.current) setUnread((count) => count + 1)
            } else if (payload.type === 'error') setError(payload.message)
          }
        } catch {
          /* 老浏览器没有 EventSource，退化为手动刷新 */
        }
        return () => {
          if (source) source.close()
        }
      }, [load])

      const messages = state?.messages ?? []
      React.useEffect(() => {
        const node = listRef.current
        if (node) node.scrollTop = node.scrollHeight
      }, [messages.length, open, tab])

      const toggle = React.useCallback(() => {
        setOpen((value) => {
          if (!value) setUnread(0)
          return !value
        })
      }, [])

      const send = React.useCallback(async () => {
        const text = draft.trim()
        if (!text) return
        setDraft('')
        try {
          const response = await fetch('/api/lan/send', {
            method: 'POST',
            headers: { 'content-type': 'application/json' },
            body: JSON.stringify(target ? { text, to: target } : { text }),
          })
          const payload = await response.json()
          if (!payload?.ok) setError(t('sendFailed'))
        } catch {
          setError(t('sendFailed'))
        }
      }, [draft, target, t])

      const saveSettings = React.useCallback(
        async (patch) => {
          setSaving(true)
          setSavedNote('')
          try {
            const response = await fetch('/api/lan/settings', {
              method: 'POST',
              headers: { 'content-type': 'application/json' },
              body: JSON.stringify(patch),
            })
            const payload = await response.json()
            if (!payload?.ok) {
              setError(payload?.error || t('sendFailed'))
            } else {
              setSavedNote(payload.restartRequired ? t('saved') + ' ' + t('restart') : t('saved'))
              if (payload.settings) setState((prev) => (prev ? { ...prev, settings: payload.settings } : prev))
              if (payload.name) setState((prev) => (prev ? { ...prev, self: { ...prev.self, name: payload.name } } : prev))
            }
          } catch {
            setError(t('sendFailed'))
          } finally {
            setSaving(false)
          }
        },
        [t],
      )

      const onlineCount = (state?.peers ?? []).filter((peer) => peer.online).length
      const addresses = state?.addresses ?? []
      const shownAddress = addresses.length > 0 ? `${addresses[0].address}:${state?.self?.port ?? ''}` : `:${state?.self?.port ?? ''}`

      return h(
        React.Fragment,
        null,
        h(
          'button',
          {
            className: 'dlan-launcher',
            type: 'button',
            title: t('open'),
            'aria-label': t('open'),
            'aria-expanded': open ? 'true' : 'false',
            onClick: toggle,
          },
          h('span', { className: 'dlan-dot', 'data-online': onlineCount > 0 ? 'true' : 'false' }),
          h('span', null, t('title')),
          unread > 0 ? h('span', { className: 'dlan-badge' }, unread > 99 ? '99+' : String(unread)) : null,
        ),
        open
          ? h(
              'section',
              { className: 'dlan-panel', role: 'dialog', 'aria-label': t('title') },
              h(
                'div',
                { className: 'dlan-head' },
                h('span', { className: 'dlan-head-title' }, t('title')),
                h('span', { className: 'dlan-head-sub' }, `${onlineCount} ${t('online')} · ${(state?.peers ?? []).length} ${t('peers')}`),
                h(
                  'div',
                  { className: 'dlan-tabs' },
                  h('button', { className: 'dlan-tab', type: 'button', 'data-active': tab === 'chat' ? 'true' : 'false', onClick: () => setTab('chat') }, t('chat')),
                  h('button', { className: 'dlan-tab', type: 'button', 'data-active': tab === 'settings' ? 'true' : 'false', onClick: () => setTab('settings') }, t('settings')),
                  h('button', { className: 'dlan-icon-btn', type: 'button', title: t('close'), 'aria-label': t('close'), onClick: () => setOpen(false) }, '×'),
                ),
              ),
              error ? h('div', { className: 'dlan-err', style: { padding: '6px 12px' } }, error) : null,
              tab === 'chat'
                ? h(
                    React.Fragment,
                    null,
                    h(
                      'div',
                      { className: 'dlan-peers' },
                      h(
                        'button',
                        { type: 'button', className: 'dlan-chip', 'data-active': target === null ? 'true' : 'false', onClick: () => setTarget(null) },
                        t('all'),
                      ),
                      (state?.peers ?? []).map((peer) =>
                        h(
                          'button',
                          {
                            key: peer.id,
                            type: 'button',
                            className: 'dlan-chip',
                            'data-online': peer.online ? 'true' : 'false',
                            'data-active': target === peer.id ? 'true' : 'false',
                            title: `${peer.name} · ${peer.host}:${peer.port}`,
                            onClick: () => setTarget(target === peer.id ? null : peer.id),
                          },
                          h('span', { className: 'dlan-dot', 'data-online': peer.online ? 'true' : 'false' }),
                          peer.name,
                        ),
                      ),
                    ),
                    h(
                      'div',
                      { className: 'dlan-list', ref: listRef },
                      messages.length === 0
                        ? h('div', { className: 'dlan-empty' }, (state?.peers ?? []).length === 0 ? t('noPeers') : t('empty'))
                        : messages.map((message) => {
                            const mine = state?.self?.id === message.from?.id
                            return h(
                              'div',
                              { key: message.id, className: 'dlan-msg', 'data-mine': mine ? 'true' : 'false' },
                              h('div', { className: 'dlan-msg-meta' }, `${mine ? t('you') : message.from?.name ?? '?'} · ${clockOf(message.at)}`),
                              message.text,
                            )
                          }),
                    ),
                    h(
                      'div',
                      { className: 'dlan-compose' },
                      h('textarea', {
                        className: 'dlan-input',
                        value: draft,
                        placeholder: target ? `${t('sendTo')} ${(state?.peers ?? []).find((peer) => peer.id === target)?.name ?? ''}` : t('placeholder'),
                        onChange: (event) => setDraft(event.target.value),
                        onKeyDown: (event) => {
                          if (event.key === 'Enter' && !event.shiftKey) {
                            event.preventDefault()
                            send()
                          }
                        },
                        rows: 1,
                      }),
                      h('button', { className: 'dlan-btn', type: 'button', disabled: !draft.trim(), onClick: send }, t('send')),
                    ),
                  )
                : h(
                    'div',
                    { className: 'dlan-settings' },
                    h(
                      'div',
                      { className: 'dlan-field' },
                      h('label', { htmlFor: 'dlan-name' }, t('name')),
                      h('input', {
                        id: 'dlan-name',
                        className: 'dlan-input',
                        defaultValue: state?.self?.name ?? '',
                        key: `name-${state?.self?.name ?? ''}`,
                        onBlur: (event) => {
                          const value = event.target.value.trim()
                          if (value && value !== state?.self?.name) saveSettings({ displayName: value })
                        },
                      }),
                    ),
                    h(
                      'div',
                      { className: 'dlan-field' },
                      h('label', { htmlFor: 'dlan-port' }, t('port')),
                      h('input', {
                        id: 'dlan-port',
                        className: 'dlan-input',
                        type: 'number',
                        defaultValue: state?.self?.port ?? '',
                        key: `port-${state?.self?.port ?? ''}`,
                        onBlur: (event) => {
                          const value = Number.parseInt(event.target.value, 10)
                          if (Number.isInteger(value) && value > 0 && value !== state?.self?.port) saveSettings({ port: value })
                        },
                      }),
                    ),
                    h(
                      'div',
                      { className: 'dlan-field' },
                      h('label', { htmlFor: 'dlan-secret' }, t('roomSecret')),
                      h('input', {
                        id: 'dlan-secret',
                        className: 'dlan-input',
                        type: 'password',
                        defaultValue: '',
                        placeholder: state?.settings?.hasRoomSecret ? '••••••' : '',
                        onBlur: (event) => {
                          const value = event.target.value
                          if (value) {
                            saveSettings({ roomSecret: value })
                            event.target.value = ''
                          }
                        },
                      }),
                    ),
                    h(
                      'div',
                      { className: 'dlan-field' },
                      h('label', { htmlFor: 'dlan-seeds' }, t('seeds')),
                      h('input', {
                        id: 'dlan-seeds',
                        className: 'dlan-input',
                        defaultValue: (state?.settings?.seeds ?? []).map((seed) => `${seed.host}:${seed.port}`).join(', '),
                        key: `seeds-${JSON.stringify(state?.settings?.seeds ?? [])}`,
                        onBlur: (event) => {
                          const seeds = event.target.value
                            .split(',')
                            .map((item) => item.trim())
                            .filter(Boolean)
                          saveSettings({ seeds })
                        },
                      }),
                    ),
                    h('div', { className: 'dlan-note' }, t('myAddress')),
                    h('div', { className: 'dlan-addr' }, shownAddress),
                    saving ? h('div', { className: 'dlan-note' }, '…') : null,
                    savedNote ? h('div', { className: 'dlan-note' }, savedNote) : null,
                  ),
            )
          : null,
      )
    }

    return {
      inject: ['slots', 'locale'],
      apply(ctx) {
        ctx.effect(() => installStyles(), 'lan: styles')
        ctx.effect(() => ctx.locale.register(NS, { zh: ZH, en: EN }), 'lan: locale')
        ctx.slots.inject('shell.overlay', () =>
          ctx.slots.register({ name: 'shell.overlay', id: 'dsh-lan-chat', order: 60 }, function LanPanelEntry() {
            return h(LanApp, { ctx })
          }),
        )
      },
    }
  },
})
