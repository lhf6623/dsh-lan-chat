// Client 半边的装配自测：用桩 React / 桩 document 跑一遍 client.js 的 load + apply，
// 确认模块 id、槽位注册、样式注入、locale 注册都发生在正确的位置。
//
// 它不验证渲染出来的界面长什么样（那要在真页面里看），但能挡住"装上后整块白掉"这类错误。
//
//   node scripts/client-harness.mjs
import fs from 'node:fs'
import vm from 'node:vm'

const source = fs.readFileSync(new URL('../client.js', import.meta.url), 'utf8')

const registered = []
const styleTags = []
const localeRegistrations = []

const React = {
  Fragment: Symbol('Fragment'),
  createElement: (...args) => ({ args }),
  useState: (initial) => [typeof initial === 'function' ? initial() : initial, () => {}],
  useEffect: () => {},
  useRef: (value) => ({ current: value }),
  useCallback: (fn) => fn,
}

const documentStub = {
  querySelector: () => null,
  createElement: () => ({ dataset: {}, textContent: '', remove() {} }),
  head: {
    appendChild: (tag) => styleTags.push(tag),
  },
}

let captured = null
const windowStub = {
  __ModuleLoader__: {
    load: (definition) => {
      captured = definition
    },
  },
}

const context = vm.createContext({ window: windowStub, document: documentStub, console, JSON, Date, Promise, Symbol })
vm.runInContext(source, context, { filename: 'client.js' })

if (!captured) throw new Error('client.js 没有调用 __ModuleLoader__.load')
if (captured.id !== 'dsh-lan-chat') throw new Error(`模块 id 应为 dsh-lan-chat，实际 ${captured.id}`)

const module = captured.factory((specifier) => {
  if (specifier === 'react') return React
  throw new Error(`unexpected require(${specifier})`)
})
if (typeof module.apply !== 'function') throw new Error('client 模块缺少 apply')

const ctx = {
  effect: (callback) => {
    const dispose = callback()
    return typeof dispose === 'function' ? dispose : () => {}
  },
  locale: {
    register: (namespace, dicts) => {
      localeRegistrations.push({ namespace, dicts })
      return () => {}
    },
    bind: (namespace) => (key) => {
      const dict = (localeRegistrations.find((entry) => entry.namespace === namespace) || {}).dicts || {}
      return (dict.zh && dict.zh[key]) || (dict.en && dict.en[key]) || key
    },
    getSnapshot: () => ({ active: 'zh' }),
    subscribe: () => () => {},
  },
  slots: {
    inject: (key, callback) => {
      callback()
      return () => {}
    },
    register: (options) => {
      registered.push(options)
      return () => {}
    },
  },
}

module.apply(ctx)

const failures = []
const view = registered.find((entry) => entry.name === 'conversation.view')
if (registered.some((entry) => entry.name === 'shell.overlay')) failures.push('不应再注册 shell.overlay（右下角胶囊已移除）')
if (!view) failures.push('缺少 conversation.view 槽位')
if (view?.id !== 'lan-service') failures.push(`view 槽位 id 应为 lan-service，实际 ${view?.id}`)
if (view?.order !== 50) failures.push(`view 槽位 order 应为 50，实际 ${view?.order}`)
if (typeof view?.label !== 'function') failures.push('view 槽位缺少 label thunk')
if (view?.label?.() !== '局域网聊天服务') failures.push(`view 标签应为「局域网聊天服务」，实际 ${view?.label?.()}`)
if (styleTags.length !== 1) failures.push(`应注入 1 个 style，实际 ${styleTags.length}`)
if (!styleTags[0]?.textContent?.includes('.dlan-panel')) failures.push('样式里缺少 .dlan-panel')
if (localeRegistrations[0]?.namespace !== 'dsh-lan-chat') failures.push('locale 命名空间不对')
if (!localeRegistrations[0]?.dicts?.zh?.title) failures.push('缺少中文文案')
if (!localeRegistrations[0]?.dicts?.en?.title) failures.push('缺少英文文案')

const zhDict = localeRegistrations[0]?.dicts?.zh || {}
const enDict = localeRegistrations[0]?.dicts?.en || {}
for (const [lang, dict] of [['zh', zhDict], ['en', enDict]]) {
  let jsonUi = null
  try {
    jsonUi = JSON.parse(fs.readFileSync(new URL(`../locale/${lang}.json`, import.meta.url), 'utf8')).ui
  } catch (error) {
    failures.push(`读取 locale/${lang}.json 失败: ${error.message}`)
  }
  if (jsonUi && typeof jsonUi === 'object') {
    const inlineKeys = Object.keys(dict).sort()
    const jsonKeys = Object.keys(jsonUi).sort()
    if (JSON.stringify(inlineKeys) !== JSON.stringify(jsonKeys)) {
      failures.push(`locale/${lang}.json 的 ui 键必须与内联 ${lang} 字典一致`)
    } else {
      for (const key of inlineKeys) {
        if (dict[key] !== jsonUi[key]) {
          failures.push(`locale/${lang}.json 的 ${key} 文案必须与内联 ${lang} 字典一致`)
          break
        }
      }
    }
  }
}

const remoteKeys = [
  'remoteTitle', 'remoteAllowSwitch', 'remoteIntro', 'remotePermScreen', 'remotePermAccessibility',
  'remotePermGranted', 'remotePermDenied', 'remotePermUnchecked', 'remotePermGrantHint',
  'remotePendingTitle', 'remotePendingPrompt', 'remoteApproveControl', 'remoteApproveView', 'remoteDeny',
  'remoteSessions', 'remoteControlling', 'remoteViewing', 'remoteStartedAt', 'remoteActiveWarning',
  'remoteStop', 'remoteErrorLabel', 'remoteActionFailed', 'remoteErrServiceStopped',
  'remoteErrNotFound', 'remoteErrBusy', 'remoteErrBadAction', 'remoteWorking', 'remoteStopping',
]
for (const key of remoteKeys) {
  if (typeof zhDict[key] !== 'string' || !zhDict[key]) failures.push(`缺少中文远程控制文案 ${key}`)
  if (typeof enDict[key] !== 'string' || !enDict[key]) failures.push(`缺少英文远程控制文案 ${key}`)
}
if (zhDict.remoteTitle !== '远程控制 · 本机（macOS）') failures.push(`远程控制标题不对：${zhDict.remoteTitle}`)
if (zhDict.remoteAllowSwitch !== '允许远程控制请求') failures.push(`远程控制开关文案不对：${zhDict.remoteAllowSwitch}`)
if (source.includes('dangerouslySetInnerHTML')) failures.push('client.js 不应使用 dangerouslySetInnerHTML')
if (!source.includes('/api/lan/remote')) failures.push('client.js 缺少远程控制操作接口 /api/lan/remote')
if (!styleTags[0]?.textContent?.includes('.dlan-remote-alert')) failures.push('样式里缺少 .dlan-remote-alert')

if (failures.length > 0) {
  console.error('client harness FAILED:')
  for (const failure of failures) console.error(`  ✗ ${failure}`)
  process.exitCode = 1
} else {
  console.log('client harness ok: conversation.view(lan-service, 局域网聊天服务) + styles + locale(zh/en); no shell.overlay')
}
