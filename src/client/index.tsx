// DSH Client entry (generated into root client.js by scripts/build-client.mjs).
// React comes from the host module table via factory(require). The LAN chat
// service is a left-sidebar panel (`sidebar.panellist` + its `main` page),
// not a conversation View tab.
import { h } from './lib/react'
import baseCss from './styles/base.css'
import serviceCss from './styles/service.css'
import formsCss from './styles/forms.css'
import remoteCss from './styles/remote.css'
import responsiveCss from './styles/responsive.css'
import { NS, dictionaries, isZh, readLocale } from './i18n'
import { LanApp } from './LanApp'
import { SidebarServiceIcon } from './LanIcons'

const CSS = [baseCss, serviceCss, formsCss, remoteCss, responsiveCss].join('\n')

/** Identity shared by the sidebar entry and the keyed main page it selects. */
export const PANEL_ID = 'lan-service'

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

export const inject = ['slots', 'locale', 'layout']

export function apply(ctx: any) {
  ctx.effect(() => installStyles(), 'lan: styles')
  ctx.effect(() => ctx.locale.register(NS, dictionaries), 'lan: locale')
  const tSlot = typeof ctx.locale.bind === 'function' ? ctx.locale.bind(NS) : null
  const label = () => (tSlot ? tSlot('sidebarLabel') : (isZh(readLocale(ctx)) ? dictionaries.zh.sidebarLabel : dictionaries.en.sidebarLabel))
  // One id ties the global left-sidebar entry to the page it selects.
  // order 20 lands after 代码评审 (forge) and beside the other order-20
  // community entries; 游戏厅 uses order 21.
  ctx.slots.inject('main', () =>
    ctx.slots.register({
      name: 'main',
      key: PANEL_ID,
      locale: NS,
      inject: () => ({}),
    }, function LanConversationPage() {
      return h(LanApp, { ctx })
    }),
  )
  ctx.slots.inject('sidebar.panellist', () =>
    ctx.slots.register({
      name: 'sidebar.panellist',
      id: PANEL_ID,
      order: 20,
      locale: NS,
      label,
    }, SidebarServiceIcon),
  )
}
