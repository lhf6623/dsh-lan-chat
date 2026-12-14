// DSH Client entry (generated into root client.js by scripts/build-client.mjs).
// React comes from the host module table via factory(require); only this
// conversation.view tab is registered (no shell.overlay launcher).
import { h } from './lib/react.js'
import baseCss from './styles/base.css'
import serviceCss from './styles/service.css'
import formsCss from './styles/forms.css'
import remoteCss from './styles/remote.css'
import responsiveCss from './styles/responsive.css'
import { NS, dictionaries, isZh, readLocale } from './i18n.js'
import { LanApp } from './LanApp.jsx'

const CSS = [baseCss, serviceCss, formsCss, remoteCss, responsiveCss].join('\n')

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

export const inject = ['slots', 'locale']

export function apply(ctx) {
  ctx.effect(() => installStyles(), 'lan: styles')
  ctx.effect(() => ctx.locale.register(NS, dictionaries), 'lan: locale')
  const tSlot = typeof ctx.locale.bind === 'function' ? ctx.locale.bind(NS) : null
  // Top-bar View tab: after Conversation / Trace / Stats.
  // Registering conversation.view is enough to mount the embedded LanApp panel.
  ctx.slots.inject('conversation.view', () =>
    ctx.slots.register({
      name: 'conversation.view',
      id: 'lan-service',
      order: 50,
      locale: NS,
      label: () => (tSlot ? tSlot('viewTab') : (isZh(readLocale(ctx)) ? dictionaries.zh.viewTab : dictionaries.en.viewTab)),
      inject: () => ({}),
    }, function LanConversationView() {
      return h(LanApp, { ctx, embedded: true })
    }),
  )
}
