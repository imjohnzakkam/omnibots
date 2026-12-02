// omnibots-input: tiny native helper for omnibots's computer-use tool.
// Posts mouse and keyboard events with Core Graphics and reports permission status.
// Coordinates are global display points (origin at the top-left of the main display).
//
//   omnibots-input status                      -> JSON: permissions + main display size
//   omnibots-input request                     -> ask macOS for Accessibility + Screen Recording
//   omnibots-input cursor                      -> JSON: current pointer position
//   omnibots-input move X Y
//   omnibots-input click X Y [left|right|middle] [count]
//   omnibots-input drag X1 Y1 X2 Y2
//   omnibots-input scroll X Y DX DY            (pixels; positive DY scrolls content down)
//   omnibots-input key COMBO                   e.g. "cmd+c", "return", "shift+tab", "cmd+shift+4"
//   omnibots-input type TEXT
import ApplicationServices
import CoreGraphics
import Foundation

func out(_ obj: [String: Any]) {
  let data = try! JSONSerialization.data(withJSONObject: obj, options: [.sortedKeys])
  FileHandle.standardOutput.write(data)
  FileHandle.standardOutput.write("\n".data(using: .utf8)!)
}

func fail(_ msg: String) -> Never {
  FileHandle.standardError.write((msg + "\n").data(using: .utf8)!)
  exit(1)
}

func num(_ s: String) -> Double {
  guard let v = Double(s) else { fail("not a number: \(s)") }
  return v
}

let src = CGEventSource(stateID: .hidSystemState)

func post(_ e: CGEvent?) {
  e?.post(tap: .cghidEventTap)
}

func pause(_ ms: UInt32) { usleep(ms * 1000) }

func mouse(_ type: CGEventType, _ p: CGPoint, _ button: CGMouseButton = .left, clicks: Int64 = 1) {
  let e = CGEvent(mouseEventSource: src, mouseType: type, mouseCursorPosition: p, mouseButton: button)
  e?.setIntegerValueField(.mouseEventClickState, value: clicks)
  post(e)
}

// US virtual key codes for named keys and characters.
let keyCodes: [String: CGKeyCode] = [
  "a": 0, "s": 1, "d": 2, "f": 3, "h": 4, "g": 5, "z": 6, "x": 7, "c": 8, "v": 9, "b": 11, "q": 12,
  "w": 13, "e": 14, "r": 15, "y": 16, "t": 17, "1": 18, "2": 19, "3": 20, "4": 21, "6": 22, "5": 23,
  "=": 24, "9": 25, "7": 26, "-": 27, "8": 28, "0": 29, "]": 30, "o": 31, "u": 32, "[": 33, "i": 34,
  "p": 35, "l": 37, "j": 38, "'": 39, "k": 40, ";": 41, "\\": 42, ",": 43, "/": 44, "n": 45, "m": 46,
  ".": 47, "`": 50,
  "return": 36, "enter": 36, "tab": 48, "space": 49, "delete": 51, "backspace": 51, "escape": 53, "esc": 53,
  "forwarddelete": 117, "home": 115, "end": 119, "pageup": 116, "pagedown": 121,
  "left": 123, "right": 124, "down": 125, "up": 126,
  "f1": 122, "f2": 120, "f3": 99, "f4": 118, "f5": 96, "f6": 97, "f7": 98, "f8": 100, "f9": 101,
  "f10": 109, "f11": 103, "f12": 111,
]

let modifierFlags: [String: CGEventFlags] = [
  "cmd": .maskCommand, "command": .maskCommand, "shift": .maskShift, "alt": .maskAlternate,
  "option": .maskAlternate, "opt": .maskAlternate, "ctrl": .maskControl, "control": .maskControl,
  "fn": .maskSecondaryFn,
]

func pressCombo(_ combo: String) {
  let parts = combo.lowercased().split(separator: "+").map { String($0).trimmingCharacters(in: .whitespaces) }
  guard let keyName = parts.last, let code = keyCodes[keyName] else { fail("unknown key in \(combo)") }
  var flags = CGEventFlags()
  for m in parts.dropLast() {
    guard let f = modifierFlags[m] else { fail("unknown modifier \(m)") }
    flags.insert(f)
  }
  let down = CGEvent(keyboardEventSource: src, virtualKey: code, keyDown: true)
  let up = CGEvent(keyboardEventSource: src, virtualKey: code, keyDown: false)
  down?.flags = flags
  up?.flags = flags
  post(down)
  pause(15)
  post(up)
}

func typeText(_ text: String) {
  // Unicode events type any character regardless of keyboard layout.
  for ch in text {
    if ch == "\n" { pressCombo("return"); pause(8); continue }
    if ch == "\t" { pressCombo("tab"); pause(8); continue }
    var units = Array(String(ch).utf16)
    let down = CGEvent(keyboardEventSource: src, virtualKey: 0, keyDown: true)
    let up = CGEvent(keyboardEventSource: src, virtualKey: 0, keyDown: false)
    down?.keyboardSetUnicodeString(stringLength: units.count, unicodeString: &units)
    up?.keyboardSetUnicodeString(stringLength: units.count, unicodeString: &units)
    post(down)
    post(up)
    pause(8)
  }
}

let args = Array(CommandLine.arguments.dropFirst())
guard let cmd = args.first else { fail("usage: omnibots-input <command> …") }
let a = Array(args.dropFirst())

switch cmd {
case "status":
  let bounds = CGDisplayBounds(CGMainDisplayID())
  // The login window / lock screen: nothing can be done there without the user's password.
  let session = CGSessionCopyCurrentDictionary() as? [String: Any] ?? [:]
  let locked = (session["CGSSessionScreenIsLocked"] as? Bool) ?? false
  out([
    "locked": locked,
    "accessibility": AXIsProcessTrusted(),
    "screenRecording": CGPreflightScreenCaptureAccess(),
    "width": Int(bounds.width), "height": Int(bounds.height),
    "pixelWidth": CGDisplayPixelsWide(CGMainDisplayID()), "pixelHeight": CGDisplayPixelsHigh(CGMainDisplayID()),
  ])

case "request":
  let opts = [kAXTrustedCheckOptionPrompt.takeUnretainedValue() as String: true] as CFDictionary
  let ax = AXIsProcessTrustedWithOptions(opts)
  let sr = CGRequestScreenCaptureAccess()
  out(["accessibility": ax, "screenRecording": sr])

case "cursor":
  let p = CGEvent(source: nil)?.location ?? .zero
  out(["x": Int(p.x), "y": Int(p.y)])

case "move":
  guard a.count >= 2 else { fail("move X Y") }
  mouse(.mouseMoved, CGPoint(x: num(a[0]), y: num(a[1])))

case "click":
  guard a.count >= 2 else { fail("click X Y [button] [count]") }
  let p = CGPoint(x: num(a[0]), y: num(a[1]))
  let which = a.count > 2 ? a[2] : "left"
  let count = a.count > 3 ? max(1, min(3, Int(num(a[3])))) : 1
  let (button, downT, upT): (CGMouseButton, CGEventType, CGEventType) =
    which == "right" ? (.right, .rightMouseDown, .rightMouseUp)
    : which == "middle" ? (.center, .otherMouseDown, .otherMouseUp)
    : (.left, .leftMouseDown, .leftMouseUp)
  mouse(.mouseMoved, p)
  pause(30)
  for i in 1...count {
    mouse(downT, p, button, clicks: Int64(i))
    pause(20)
    mouse(upT, p, button, clicks: Int64(i))
    pause(60)
  }

case "drag":
  guard a.count >= 4 else { fail("drag X1 Y1 X2 Y2") }
  let from = CGPoint(x: num(a[0]), y: num(a[1]))
  let to = CGPoint(x: num(a[2]), y: num(a[3]))
  mouse(.mouseMoved, from)
  pause(40)
  mouse(.leftMouseDown, from)
  let steps = 20
  for i in 1...steps {
    let t = Double(i) / Double(steps)
    mouse(.leftMouseDragged, CGPoint(x: from.x + (to.x - from.x) * t, y: from.y + (to.y - from.y) * t))
    pause(12)
  }
  mouse(.leftMouseUp, to)

case "scroll":
  guard a.count >= 4 else { fail("scroll X Y DX DY") }
  mouse(.mouseMoved, CGPoint(x: num(a[0]), y: num(a[1])))
  pause(30)
  // Positive DY means "scroll down" (content moves up), which is a negative wheel delta.
  let dy = Int32(-num(a[3])), dx = Int32(-num(a[2]))
  let e = CGEvent(scrollWheelEvent2Source: src, units: .pixel, wheelCount: 2, wheel1: dy, wheel2: dx, wheel3: 0)
  post(e)

case "key":
  guard let combo = a.first else { fail("key COMBO") }
  pressCombo(combo)

case "type":
  guard let text = a.first else { fail("type TEXT") }
  typeText(text)

default:
  fail("unknown command \(cmd)")
}
