// Client 半边的装配自测：用桩 React / 桩 document 跑一遍 client.js 的 load + apply，
// 确认模块 id、槽位注册、样式注入、locale 注册都发生在正确的位置。
//
// 除了装配检查，还会用桩 React 对中英文槽位组件做一次浅层虚拟渲染，确认关键文案和结构不会被构建打包弄坏。
// 真实页面外观仍需在 DSH 里点开确认。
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

let activeLocale = 'zh'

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
    getSnapshot: () => ({ active: activeLocale }),
    subscribe: () => () => {},
  },
  slots: {
    inject: (key, callback) => {
      callback()
      return () => {}
    },
    register: (options, component) => {
      registered.push({ ...options, component })
      return () => {}
    },
  },
}

module.apply(ctx)

const failures = []
if (source.includes('react/jsx-runtime')) failures.push('client.js 不应 require react/jsx-runtime（React 只能走宿主）')
const main = registered.find((entry) => entry.name === 'main')
const sidebar = registered.find((entry) => entry.name === 'sidebar.panellist')
if (registered.some((entry) => entry.name === 'shell.overlay')) failures.push('不应再注册 shell.overlay（右下角胶囊已移除）')
if (registered.some((entry) => entry.name === 'conversation.view')) failures.push('不应再注册 conversation.view（已迁到左侧栏）')
if (!main) failures.push('缺少 main 主页面槽位')
if (main?.key !== 'lan-service') failures.push(`main 槽位 key 应为 lan-service，实际 ${main?.key}`)
if (!sidebar) failures.push('缺少 sidebar.panellist 左侧栏入口')
if (sidebar?.id !== 'lan-service') failures.push(`sidebar.panellist id 应为 lan-service，实际 ${sidebar?.id}`)
if (sidebar?.order !== 20) failures.push(`sidebar.panellist order 应为 20（代码评审所在分组），实际 ${sidebar?.order}`)
if (typeof sidebar?.label !== 'function') failures.push('sidebar.panellist 缺少 label thunk')
if (sidebar?.label?.() !== '局域网聊天服务') failures.push(`侧栏标签应为「局域网聊天服务」，实际 ${sidebar?.label?.()}`)
if (styleTags.length !== 1) failures.push(`应注入 1 个 style，实际 ${styleTags.length}`)
if (!styleTags[0]?.textContent?.includes('.dlan-page')) failures.push('样式里缺少 .dlan-page')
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
  'remotePasswordTitle', 'remotePasswordSet', 'remotePasswordNotSet', 'remotePasswordLabel',
  'remotePasswordPlaceholderSet', 'remotePasswordPlaceholderEmpty', 'remotePasswordSave',
  'remotePasswordSaving', 'remotePasswordSaved', 'remotePasswordHint', 'remotePasswordRequired',
  'remotePasswordTooShort', 'remotePasswordTooLong', 'remotePasswordSaveFailed',
  'remoteSessions', 'remoteControlling', 'remoteViewing', 'remoteStartedAt', 'remoteActiveWarning',
  'remoteStop', 'remoteErrorLabel', 'remoteActionFailed', 'remoteErrServiceStopped',
  'remoteErrNotFound', 'remoteErrBusy', 'remoteErrBadAction', 'remoteWorking', 'remoteStopping',
  'remoteScreen',
]
for (const key of remoteKeys) {
  if (typeof zhDict[key] !== 'string' || !zhDict[key]) failures.push(`缺少中文远程控制文案 ${key}`)
  if (typeof enDict[key] !== 'string' || !enDict[key]) failures.push(`缺少英文远程控制文案 ${key}`)
}
if (zhDict.remoteTitle !== '远程控制 · 本机（macOS）') failures.push(`远程控制标题不对：${zhDict.remoteTitle}`)
if (zhDict.remoteAllowSwitch !== '允许远程控制') failures.push(`远程控制开关文案不对：${zhDict.remoteAllowSwitch}`)
if (source.includes('dangerouslySetInnerHTML')) failures.push('client.js 不应使用 dangerouslySetInnerHTML')
if (!source.includes('/api/lan/remote')) failures.push('client.js 缺少远程控制操作接口 /api/lan/remote')
if (!styleTags[0]?.textContent?.includes('.dlan-remote-alert')) failures.push('样式里缺少 .dlan-remote-alert')
if (!styleTags[0]?.textContent?.includes('.dlan-remote-password-form')) failures.push('样式里缺少 .dlan-remote-password-form')
if (source.includes('remotePasswordHash') || source.includes('remotePasswordSalt')) failures.push('client 不应引用服务端密码哈希字段')
for (const selector of ['.dlan-masthead', '.dlan-status-strip', '.dlan-status-sense', '.dlan-dash-grid', '.dlan-activity-card', '.dlan-tab-count', '.dlan-perm-grid']) {
  if (!styleTags[0]?.textContent?.includes(selector)) failures.push('样式里缺少 ' + selector)
}

// 浅层虚拟渲染：桩 React 的 createElement 返回 { args }，这里展开函数组件并取文本。
// 没有 effect / 真实 DOM，只够覆盖初始加载态，但能确认打包后的 JSX、文案与组件链可执行。
function nodeText(node) {
  if (node == null || typeof node === 'boolean') return ''
  if (typeof node === 'string' || typeof node === 'number') return String(node)
  if (Array.isArray(node)) return node.map(nodeText).join(' ')
  if (node && node.args) {
    const args = node.args
    const type = args[0]
    const props = args[1] || {}
    if (type === React.Fragment) return args.slice(2).map(nodeText).join(' ')
    if (typeof type === 'function') {
      const childNodes = args.slice(2)
      const withChildren = childNodes.length === 0
        ? props
        : Object.assign({}, props, { children: childNodes.length === 1 ? childNodes[0] : childNodes })
      return nodeText(type(withChildren))
    }
    if (args.length > 2) return args.slice(2).map(nodeText).join(' ')
    return nodeText(props.children)
  }
  return ''
}

try {
  if (typeof main?.component !== 'function') {
    failures.push('main 槽位缺少可渲染组件')
  } else {
    activeLocale = 'zh'
    const zhText = nodeText(main.component())
    if (!zhText.includes('局域网服务')) failures.push('中文虚拟渲染缺少面板标题')
    if (!zhText.includes('服务设置')) failures.push('中文虚拟渲染缺少服务设置区域')
    if (!zhText.includes('房间名') || !zhText.includes('最大客户端数')) failures.push('中文虚拟渲染缺少服务设置字段')
    if (!zhText.includes('正在读取服务状态…')) failures.push('中文虚拟渲染缺少初始加载文案')
    if (!zhText.includes('返回会话')) failures.push('中文虚拟渲染缺少返回会话入口')
    activeLocale = 'en'
    const enText = nodeText(main.component())
    if (!enText.includes('LAN service')) failures.push('英文虚拟渲染缺少面板标题')
    if (!enText.includes('Service settings')) failures.push('英文虚拟渲染缺少服务设置区域')
    if (!enText.includes('Room name') || !enText.includes('Maximum clients')) failures.push('英文虚拟渲染缺少服务设置字段')
    if (!enText.includes('Loading service status…')) failures.push('英文虚拟渲染缺少初始加载文案')
  }
} catch (error) {
  failures.push('虚拟渲染抛出错误: ' + (error && error.message ? error.message : String(error)))
} finally {
  activeLocale = 'zh'
}

if (source.includes('-tab-service') || source.includes('-tab-settings')) {
  failures.push('服务与设置已合并为一页，不应保留顶部 tab 切换')
}

if (failures.length > 0) {
  console.error('client harness FAILED:')
  for (const failure of failures) console.error(`  ✗ ${failure}`)
  process.exitCode = 1
} else {
  console.log('client harness ok: sidebar.panellist + main(lan-service, 局域网聊天服务) + styles + locale(zh/en); no conversation.view/shell.overlay')
}
