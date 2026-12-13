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
const overlay = registered.find((entry) => entry.name === 'shell.overlay')
const view = registered.find((entry) => entry.name === 'conversation.view')
if (!overlay) failures.push('缺少 shell.overlay 槽位')
if (!view) failures.push('缺少 conversation.view 槽位')
if (overlay?.id !== 'dsh-lan-chat') failures.push(`overlay 槽位 id 应为 dsh-lan-chat，实际 ${overlay?.id}`)
if (view?.id !== 'lan-service') failures.push(`view 槽位 id 应为 lan-service，实际 ${view?.id}`)
if (view?.order !== 50) failures.push(`view 槽位 order 应为 50，实际 ${view?.order}`)
if (typeof view?.label !== 'function') failures.push('view 槽位缺少 label thunk')
if (styleTags.length !== 1) failures.push(`应注入 1 个 style，实际 ${styleTags.length}`)
if (!styleTags[0]?.textContent?.includes('.dlan-panel')) failures.push('样式里缺少 .dlan-panel')
if (localeRegistrations[0]?.namespace !== 'dsh-lan-chat') failures.push('locale 命名空间不对')
if (!localeRegistrations[0]?.dicts?.zh?.title) failures.push('缺少中文文案')
if (!localeRegistrations[0]?.dicts?.en?.title) failures.push('缺少英文文案')

if (failures.length > 0) {
  console.error('client harness FAILED:')
  for (const failure of failures) console.error(`  ✗ ${failure}`)
  process.exitCode = 1
} else {
  console.log('client harness ok: shell.overlay(dsh-lan-chat) + conversation.view(lan-service) + styles + locale(zh/en)')
}
