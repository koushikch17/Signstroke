// Small tool for test/mac/zip.mjs: looks at the screen of GitHub's Mac and presses keys and buttons there. Needs the Accessibility permission.
// desk front | text [<bundle id>, else the app in front] | shortcut | dialogs | press <button> | windows <process id> | quit <bundle id>
import AppKit
import ApplicationServices

func get(_ e: AXUIElement, _ name: String) -> CFTypeRef? { var v: CFTypeRef?; AXUIElementCopyAttributeValue(e, name as CFString, &v); return v }
func string(_ e: AXUIElement, _ name: String) -> String { return (get(e, name) as? String) ?? "" }
func children(_ e: AXUIElement) -> [AXUIElement] { return (get(e, kAXChildrenAttribute) as? [AXUIElement]) ?? [] }
func all(_ e: AXUIElement, _ depth: Int = 0) -> [AXUIElement] { return depth > 12 ? [] : [e] + children(e).flatMap { all($0, depth + 1) } }
/// The questions of macOS come from these programs, not from our app.
let askers: Set<String> = ["com.apple.coreservices.uiagent", "com.apple.UserNotificationCenter", "com.apple.accessibility.universalAccessAuthWarn", "com.apple.SecurityAgent"]
func dialogs() -> [(app: String, window: AXUIElement)] {
  return NSWorkspace.shared.runningApplications.filter { askers.contains($0.bundleIdentifier ?? "") }.flatMap { a -> [(app: String, window: AXUIElement)] in
    let windows = (get(AXUIElementCreateApplication(a.processIdentifier), kAXWindowsAttribute) as? [AXUIElement]) ?? []
    return windows.map { (app: a.bundleIdentifier ?? "", window: $0) }
  }
}
func answer(_ v: Any) { if let d = try? JSONSerialization.data(withJSONObject: v, options: [.fragmentsAllowed, .sortedKeys]) { print(String(decoding: d, as: UTF8.self)) } }

let a = Array(CommandLine.arguments.dropFirst())
AXUIElementSetMessagingTimeout(AXUIElementCreateSystemWide(), 2)
switch a.first ?? "" {
case "front": answer(NSWorkspace.shared.frontmostApplication?.bundleIdentifier ?? "")
case "text":
  let app = a.count > 1 ? NSRunningApplication.runningApplications(withBundleIdentifier: a[1]).first : NSWorkspace.shared.frontmostApplication
  guard let f = app, let v = get(AXUIElementCreateApplication(f.processIdentifier), kAXFocusedUIElementAttribute), CFGetTypeID(v) == AXUIElementGetTypeID() else { answer(NSNull()); break }
  let field = v as! AXUIElement
  answer(["role": string(field, kAXRoleAttribute), "text": string(field, kAXValueAttribute)])
case "shortcut":                                             // Control+Option+S
  for down in [true, false] {
    guard let e = CGEvent(keyboardEventSource: CGEventSource(stateID: .hidSystemState), virtualKey: 1, keyDown: down) else { exit(1) }
    e.flags = [.maskControl, .maskAlternate]; e.post(tap: .cghidEventTap); usleep(60_000)
  }
  // The flags of the letter can stay behind as "held", and then our app waits for them
  if let e = CGEvent(source: CGEventSource(stateID: .hidSystemState)) { e.type = .flagsChanged; e.flags = []; e.post(tap: .cghidEventTap) }
case "dialogs":
  answer(dialogs().map { d -> [String: Any] in
    let parts = all(d.window)
    return ["app": d.app, "says": parts.filter { string($0, kAXRoleAttribute) == kAXStaticTextRole as String }.map { string($0, kAXValueAttribute) }.filter { !$0.isEmpty },
            "buttons": parts.filter { string($0, kAXRoleAttribute) == kAXButtonRole as String }.map { string($0, kAXTitleAttribute) }.filter { !$0.isEmpty }]
  })
case "press":
  let hit = dialogs().flatMap { all($0.window) }.first { string($0, kAXRoleAttribute) == kAXButtonRole as String && a.count > 1 && string($0, kAXTitleAttribute) == a[1] }
  answer(hit.map { AXUIElementPerformAction($0, kAXPressAction as CFString) == .success } ?? false)
case "windows":
  let list = (CGWindowListCopyWindowInfo([.optionOnScreenOnly], kCGNullWindowID) as? [[String: Any]]) ?? []
  answer(list.filter { ($0[kCGWindowOwnerPID as String] as? Int) == Int(a.count > 1 ? a[1] : "") }.map { ($0[kCGWindowBounds as String] as? [String: Any]) ?? [:] })
case "quit": answer(NSRunningApplication.runningApplications(withBundleIdentifier: a.count > 1 ? a[1] : "").map { $0.terminate() })
default: print("I do not know that"); exit(1)
}
