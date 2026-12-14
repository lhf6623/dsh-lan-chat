// 浏览器 KeyboardEvent.code -> macOS 虚拟键码（美式布局）。
// 输入来自局域网内已获本机批准的观看端，仍按白名单逐项解析，不接受任意键码或命令。
export const MAC_KEYCODES = Object.freeze({
  KeyA: 0, KeyS: 1, KeyD: 2, KeyF: 3, KeyH: 4, KeyG: 5, KeyZ: 6, KeyX: 7, KeyC: 8, KeyV: 9,
  IntlBackslash: 10, KeyB: 11, KeyQ: 12, KeyW: 13, KeyE: 14, KeyR: 15, KeyY: 16, KeyT: 17,
  Digit1: 18, Digit2: 19, Digit3: 20, Digit4: 21, Digit6: 22, Digit5: 23, Equal: 24,
  Digit9: 25, Digit7: 26, Minus: 27, Digit8: 28, Digit0: 29, BracketRight: 30,
  KeyO: 31, KeyU: 32, BracketLeft: 33, KeyI: 34, KeyP: 35, Enter: 36,
  KeyL: 37, KeyJ: 38, Quote: 39, KeyK: 40, Semicolon: 41, Backslash: 42,
  Comma: 43, Slash: 44, KeyN: 45, KeyM: 46, Period: 47, Tab: 48, Space: 49, Backquote: 50,
  Backspace: 51, Escape: 53, MetaLeft: 55, ShiftLeft: 56, CapsLock: 57, AltLeft: 58,
  ControlLeft: 59, ShiftRight: 60, AltRight: 61, ControlRight: 62, Fn: 63, F17: 64,
  NumpadDecimal: 65, NumpadMultiply: 67, NumpadAdd: 69, NumpadClear: 71, VolumeUp: 72,
  VolumeDown: 73, VolumeMute: 74, NumpadDivide: 75, NumpadEnter: 76, NumpadSubtract: 78,
  F18: 79, F19: 80, NumpadEqual: 81, Numpad0: 82, Numpad1: 83, Numpad2: 84, Numpad3: 85,
  Numpad4: 86, Numpad5: 87, Numpad6: 88, Numpad7: 89, F20: 90, Numpad8: 91, Numpad9: 92,
  F5: 96, F6: 97, F7: 98, F3: 99, F8: 100, F9: 101, F11: 103, F13: 105, F16: 106,
  F14: 107, F10: 109, F12: 111, F15: 113, Insert: 114, Home: 115, PageUp: 116, Delete: 117,
  F4: 118, End: 119, F2: 120, PageDown: 121, F1: 122, ArrowLeft: 123, ArrowRight: 124,
  ArrowDown: 125, ArrowUp: 126,
})

const MODIFIERS = new Set(['shift', 'control', 'alt', 'meta', 'capslock'])
const BUTTONS = new Set(['left', 'right'])
const MAX_EVENTS = 64
const MAX_TEXT = 1024

function badInput(message = 'bad-input') {
  return Object.assign(new Error(message), { code: 'bad-input' })
}

function point(event) {
  const x = Number(event.x)
  const y = Number(event.y)
  if (!Number.isFinite(x) || !Number.isFinite(y)) throw badInput()
  return { x: Math.min(1, Math.max(0, x)), y: Math.min(1, Math.max(0, y)) }
}

function finiteClamp(value, min, max) {
  const number = Number(value)
  if (!Number.isFinite(number)) throw badInput()
  return Math.min(max, Math.max(min, number))
}

/** 把浏览器事件白名单化成给本机注入助手的操作；非法输入抛 code='bad-input'。 */
export function normalizeInputEvents(events) {
  if (!Array.isArray(events) || events.length < 1 || events.length > MAX_EVENTS) throw badInput()
  const ops = []
  for (const event of events) {
    if (!event || typeof event !== 'object' || Array.isArray(event)) throw badInput()
    const t = event.t
    if (t === 'm') {
      ops.push({ op: 'mouseMove', ...point(event) })
      continue
    }
    if (t === 'd' || t === 'u') {
      if (!BUTTONS.has(event.b)) throw badInput()
      const button = event.b
      const p = point(event)
      if (t === 'd') {
        const count = Number.isInteger(event.n) ? Math.min(3, Math.max(1, event.n)) : 1
        ops.push({ op: 'mouseDown', button, ...p, count })
      } else {
        ops.push({ op: 'mouseUp', button, ...p })
      }
      continue
    }
    if (t === 'w') {
      const p = point(event)
      ops.push({
        op: 'wheel',
        ...p,
        dx: finiteClamp(event.dx ?? 0, -2_000, 2_000),
        dy: finiteClamp(event.dy ?? 0, -2_000, 2_000),
      })
      continue
    }
    if (t === 'k') {
      if (typeof event.down !== 'boolean') throw badInput()
      const keyCode = MAC_KEYCODES[event.code]
      if (keyCode === undefined) continue // 不认识的键忽略，不把整批鼠标/文字事件判坏
      const flags = []
      if (event.flags !== undefined) {
        if (!Array.isArray(event.flags) || event.flags.length > 8) throw badInput()
        for (const flag of event.flags) if (MODIFIERS.has(flag) && !flags.includes(flag)) flags.push(flag)
      }
      ops.push({ op: 'key', keyCode, down: event.down, flags })
      continue
    }
    if (t === 'x') {
      if (typeof event.text !== 'string') throw badInput()
      const text = event.text.replace(/\u0000/g, '')
      if (!text || text.length > MAX_TEXT) throw badInput()
      ops.push({ op: 'text', text })
      continue
    }
    if (t === 'r') {
      ops.push({ op: 'releaseAll' })
      continue
    }
    throw badInput()
  }
  return ops
}