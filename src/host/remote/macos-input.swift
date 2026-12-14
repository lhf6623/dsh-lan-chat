// dsh-lan-chat 远程控制的本机键鼠注入助手（macOS / CoreGraphics）。
// 由 Host 进程按需编译、按会话启动；stdin 逐行接收白名单 JSON 操作，不读文件、不联网。
// --check 只回报屏幕录制 / 辅助功能权限状态，不注入任何事件。
import Foundation
import AppKit
import CoreGraphics
import ApplicationServices

if CommandLine.arguments.contains("--displays") {
  var items: [[String: Any]] = []
  let mainId = CGMainDisplayID()
  for (index, screen) in NSScreen.screens.enumerated() {
    guard let number = screen.deviceDescription[NSDeviceDescriptionKey("NSScreenNumber")] as? NSNumber else { continue }
    let displayId = CGDirectDisplayID(number.uint32Value)
    let bounds = CGDisplayBounds(displayId)
    items.append([
      "index": index + 1,
      "nativeId": Int(displayId),
      "label": screen.localizedName,
      "width": Int(bounds.width.rounded()),
      "height": Int(bounds.height.rounded()),
      "pixelWidth": Int(CGDisplayPixelsWide(displayId)),
      "pixelHeight": Int(CGDisplayPixelsHigh(displayId)),
      "x": Double(bounds.origin.x),
      "y": Double(bounds.origin.y),
      "primary": displayId == mainId,
    ])
  }
  let data = try JSONSerialization.data(withJSONObject: items, options: [.sortedKeys])
  FileHandle.standardOutput.write(data)
  FileHandle.standardOutput.write(Data([10]))
  exit(0)
}

if CommandLine.arguments.contains("--check") {
  let result: [String: Any] = [
    "screen": CGPreflightScreenCaptureAccess(),
    "accessibility": AXIsProcessTrusted(),
  ]
  let data = try JSONSerialization.data(withJSONObject: result, options: [.sortedKeys])
  FileHandle.standardOutput.write(data)
  FileHandle.standardOutput.write(Data([10]))
  exit(0)
}

let source = CGEventSource(stateID: .hidSystemState)
var pressedKeys = Set<Int>()
var leftDown = false
var rightDown = false

func number(_ value: Any?) -> Double {
  if let n = value as? NSNumber { return n.doubleValue }
  return 0
}

func displayBounds(_ object: [String: Any]) -> CGRect {
  if let raw = object["displayId"] as? NSNumber {
    let bounds = CGDisplayBounds(CGDirectDisplayID(raw.uint32Value))
    if bounds.width > 1 && bounds.height > 1 { return bounds }
  }
  return CGDisplayBounds(CGMainDisplayID())
}

func normalizedPoint(_ object: [String: Any]) -> CGPoint {
  let nx = min(1.0, max(0.0, number(object["x"])))
  let ny = min(1.0, max(0.0, number(object["y"])))
  let bounds = displayBounds(object)
  let w = max(1.0, Double(bounds.width) - 1.0)
  let h = max(1.0, Double(bounds.height) - 1.0)
  return CGPoint(x: Double(bounds.minX) + nx * w, y: Double(bounds.minY) + ny * h)
}

func flags(from value: Any?) -> CGEventFlags {
  var result: CGEventFlags = []
  guard let names = value as? [String] else { return result }
  for name in names {
    switch name {
    case "shift": result.insert(.maskShift)
    case "control": result.insert(.maskControl)
    case "alt": result.insert(.maskAlternate)
    case "meta": result.insert(.maskCommand)
    case "capslock": result.insert(.maskAlphaShift)
    default: break
    }
  }
  return result
}

func postMouse(_ type: CGEventType, _ point: CGPoint, _ button: CGMouseButton, _ clickState: Int) {
  guard let event = CGEvent(mouseEventSource: source, mouseType: type, mouseCursorPosition: point, mouseButton: button) else { return }
  if clickState > 0 { event.setIntegerValueField(.mouseEventClickState, value: Int64(clickState)) }
  event.post(tap: .cghidEventTap)
}

func move(_ point: CGPoint) {
  if leftDown { postMouse(.leftMouseDragged, point, .left, 1) }
  else if rightDown { postMouse(.rightMouseDragged, point, .right, 1) }
  else { postMouse(.mouseMoved, point, .left, 0) }
}

func pressKey(_ keyCode: Int, _ down: Bool, _ flags: CGEventFlags) {
  guard let event = CGEvent(keyboardEventSource: source, virtualKey: CGKeyCode(keyCode), keyDown: down) else { return }
  event.flags = flags
  event.post(tap: .cghidEventTap)
  if down { pressedKeys.insert(keyCode) } else { pressedKeys.remove(keyCode) }
}

func typeText(_ text: String) {
  let units = Array(text.utf16)
  guard !units.isEmpty else { return }
  for down in [true, false] {
    guard let event = CGEvent(keyboardEventSource: source, virtualKey: 0, keyDown: down) else { continue }
    units.withUnsafeBufferPointer { buffer in
      if let base = buffer.baseAddress {
        event.keyboardSetUnicodeString(stringLength: units.count, unicodeString: base)
      }
    }
    event.post(tap: .cghidEventTap)
  }
}

func releaseAll() {
  for keyCode in pressedKeys {
    if let event = CGEvent(keyboardEventSource: source, virtualKey: CGKeyCode(keyCode), keyDown: false) {
      event.flags = []
      event.post(tap: .cghidEventTap)
    }
  }
  pressedKeys.removeAll()
  let here = CGEvent(source: nil)?.location ?? .zero
  if leftDown { postMouse(.leftMouseUp, here, .left, 1); leftDown = false }
  if rightDown { postMouse(.rightMouseUp, here, .right, 1); rightDown = false }
}

print("READY")
fflush(stdout)

while let line = readLine(strippingNewline: true) {
  if line.isEmpty { continue }
  guard let data = line.data(using: .utf8),
        let raw = try? JSONSerialization.jsonObject(with: data),
        let object = raw as? [String: Any],
        let op = object["op"] as? String else { continue }
  switch op {
  case "mouseMove": move(normalizedPoint(object))
  case "mouseDown":
    let button = object["button"] as? String == "right" ? "right" : "left"
    let point = normalizedPoint(object)
    let count = max(1, (object["count"] as? NSNumber)?.intValue ?? 1)
    if button == "right" { rightDown = true; postMouse(.rightMouseDown, point, .right, count) }
    else { leftDown = true; postMouse(.leftMouseDown, point, .left, count) }
  case "mouseUp":
    let button = object["button"] as? String == "right" ? "right" : "left"
    let point = normalizedPoint(object)
    if button == "right" { rightDown = false; postMouse(.rightMouseUp, point, .right, 1) }
    else { leftDown = false; postMouse(.leftMouseUp, point, .left, 1) }
  case "wheel":
    let point = normalizedPoint(object)
    let dx = number(object["dx"])
    let dy = number(object["dy"])
    postMouse(.mouseMoved, point, .left, 0)
    if let event = CGEvent(scrollWheelEvent2Source: source, units: .pixel, wheelCount: 1, wheel1: Int32(-dy), wheel2: Int32(-dx), wheel3: 0) {
      event.location = point
      event.post(tap: .cghidEventTap)
    }
  case "key":
    if let keyCode = (object["keyCode"] as? NSNumber)?.intValue,
       let down = object["down"] as? Bool {
      pressKey(keyCode, down, flags(from: object["flags"]))
    }
  case "text":
    if let text = object["text"] as? String { typeText(text) }
  case "releaseAll": releaseAll()
  default: break
  }
}
releaseAll()
