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
if (registered.length !== 1) failures.push(`应注册 1 个槽位，实际 ${registered.length}`)
if (registered[0]?.name !== 'shell.overlay') failures.push(`槽位应为 shell.overlay，实际 ${registered[0]?.name}`)
if (registered[0]?.id !== 'dsh-lan-chat') failures.push(`槽位 id 应为 dsh-lan-chat，实际 ${registered[0]?.id}`)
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
  console.log('client harness ok: shell.overlay(dsh-lan-chat) + styles + locale(zh/en)')
}
