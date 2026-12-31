// Types for real on a Mac, in windows that this test opens: TextEdit, Terminal (nothing is typed there), and a window of its own with a password box.
// It presses fn by program, so it does not prove a finger on the key. It needs the Accessibility permission. Do not touch the keyboard while it runs.
// swiftc -swift-version 5 test/mac/typing.swift -o native/bin/typing && ./native/bin/typing [path of keys]
import AppKit
import ApplicationServices
import Carbon.HIToolbox

var bad = 0
func check(_ name: String, _ ok: Bool, _ got: String = "") { if !ok { bad += 1 }; print("\(ok ? "ok  " : "FAIL") \(name)\(got.isEmpty ? "" : ": " + got)") }

/// Lets our own window live while we wait.
@MainActor func wait(_ seconds: Double, until done: () -> Bool = { false }) {
  let end = Date().addingTimeInterval(seconds)
  let application = NSApplication.shared
  while Date() < end && !done() {
    if let e = application.nextEvent(matching: .any, until: Date().addingTimeInterval(0.03), inMode: .default, dequeue: true) { application.sendEvent(e) }
  }
}

// ----- the helper -----
let helper = Process(), toHelper = Pipe(), fromHelper = Pipe(), lock = NSLock()
var lines: [String] = [], rest = ""
helper.executableURL = URL(fileURLWithPath: CommandLine.arguments.count > 1 ? CommandLine.arguments[1] : "native/bin/keys")
helper.arguments = ["win", "0", "test"]                      // test: it accepts keys that a program presses
helper.standardInput = toHelper; helper.standardOutput = fromHelper
fromHelper.fileHandleForReading.readabilityHandler = { h in
  let text = String(decoding: h.availableData, as: UTF8.self)
  lock.lock(); rest += text
  var parts = rest.components(separatedBy: "\n"); rest = parts.removeLast(); lines += parts
  lock.unlock()
}
func send(_ line: String) { toHelper.fileHandleForWriting.write(Data((line + "\n").utf8)) }
@MainActor func next(_ seconds: Double = 8) -> String {
  var got: String? = nil
  wait(seconds, until: { lock.lock(); defer { lock.unlock() }; if got == nil && !lines.isEmpty { got = lines.removeFirst() }; return got != nil })
  return got ?? "nothing"
}
@MainActor func insert(_ what: String, _ id: Int, _ text: String) -> String { send("\(what) \(id) \(Data(text.utf8).base64EncodedString())"); return next(15) }

// ----- other apps -----
func open(_ arguments: [String]) { let p = Process(); p.executableURL = URL(fileURLWithPath: "/usr/bin/open"); p.arguments = arguments; try? p.run(); p.waitUntilExit() }
func isFront(_ id: String) -> Bool { return NSWorkspace.shared.frontmostApplication?.bundleIdentifier == id }
func focused() -> AXUIElement? {
  guard let a = NSWorkspace.shared.frontmostApplication else { return nil }
  var v: CFTypeRef?
  AXUIElementCopyAttributeValue(AXUIElementCreateApplication(a.processIdentifier), kAXFocusedUIElementAttribute as CFString, &v)
  guard let f = v, CFGetTypeID(f) == AXUIElementGetTypeID() else { return nil }
  return (f as! AXUIElement)
}
func text(_ e: AXUIElement?) -> String {
  guard let e = e else { return "no field" }
  var v: CFTypeRef?
  AXUIElementCopyAttributeValue(e, kAXValueAttribute as CFString, &v)
  return (v as? String) ?? "no text"
}
@MainActor func fn() {
  for down in [true, false] {
    guard let e = CGEvent(keyboardEventSource: nil, virtualKey: 63, keyDown: down) else { return }
    e.type = .flagsChanged; e.flags = down ? .maskSecondaryFn : []
    e.post(tap: .cghidEventTap); wait(0.06)
  }
}
/// start 3 7 TextEdit normal -> TextEdit
func app(_ line: String) -> String { let p = line.components(separatedBy: " "); return p.count == 5 && p[0] == "start" ? p[3] : "not started: \(line)" }

// ----- the test. All of it on the main thread, as windows need -----
@MainActor func test() {
let application = NSApplication.shared
application.setActivationPolicy(.regular)
application.finishLaunching()
guard AXIsProcessTrusted() else { print("SKIPPED: no Accessibility permission here, so nothing was tested"); exit(2) }
do { try helper.run() } catch { print("FAIL the helper did not start"); exit(1) }
check("the helper is ready", next(15) == "ready")

let page = FileManager.default.temporaryDirectory.appendingPathComponent("signstroke-test-\(getpid()).txt")
try? Data().write(to: page)
open(["-a", "TextEdit", page.path]); wait(20, until: { isFront("com.apple.TextEdit") && focused() != nil }); wait(1)
check("TextEdit is in front, with a text field", isFront("com.apple.TextEdit") && text(focused()) == "")
let field = focused()

fn(); wait(0.15); fn()
check("fn twice starts, for TextEdit", app(next()) == "TextEdit")
wait(0.8); fn()
let stop = next(); check("fn once stops", stop == "stop", stop)
let short = "See you at lunch. Café 👋 "
var got = insert("insert", 1, short)
check("the text is typed", got == "inserted 1 ok", got); wait(0.5)
check("TextEdit holds exactly that, once", text(field) == short, "\(text(field).count) of \(short.count) characters")
let long = String(repeating: "The meeting is at noon, bring the blue folder. ", count: 14)
got = insert("insert", 1, long)
check("a long text is typed", got == "inserted 1 ok", got); wait(1)
check("TextEdit holds all of it, in order", text(field) == short + long, "\(text(field).count) of \((short + long).count) characters")

open(["-a", "Finder"]); wait(8, until: { isFront("com.apple.finder") }); wait(0.5)
got = insert("insert", 1, "WRONG"); check("another app in front: nothing is typed", got == "inserted 1 moved" && text(field) == short + long, got)
got = insert("return", 1, "Back again."); check("after a review: TextEdit comes back and gets the text", got == "inserted 1 ok", got); wait(0.5)
check("TextEdit holds it once", text(field) == short + long + "Back again." && isFront("com.apple.TextEdit"))
send("idle")

open(["-a", "Terminal"]); wait(15, until: { isFront("com.apple.Terminal") && focused() != nil }); wait(1)
send("begin"); let terminal = app(next()); check("Terminal is named, so the gate opens a review", terminal == "Terminal", terminal)
send("idle")

let window = NSWindow(contentRect: NSRect(x: 200, y: 200, width: 360, height: 120), styleMask: [.titled], backing: .buffered, defer: false)
let secret = NSSecureTextField(frame: NSRect(x: 20, y: 60, width: 300, height: 24)), plain = NSTextField(frame: NSRect(x: 20, y: 20, width: 300, height: 24))
window.contentView?.addSubview(secret); window.contentView?.addSubview(plain)
window.makeKeyAndOrderFront(nil); application.activate(ignoringOtherApps: true); wait(8, until: { application.isActive && window.isKeyWindow })
window.makeFirstResponder(secret); wait(1)
send("begin"); let own = next(); wait(0.5)
got = insert("insert", 3, "WRONG"); check("a password box: nothing is typed", got == "inserted 3 password" && secret.stringValue.isEmpty, "\(own.hasPrefix("start 3") ? "" : own + ", ")\(got)")
send("idle"); window.makeFirstResponder(plain); wait(0.5)
send("begin"); _ = next(); wait(0.5)
// Late, lost, or twice? The helper's answer alone does not say, so look at the box itself.
let sent = Date()
got = insert("insert", 4, "Hello.")
let answeredMs = Int(Date().timeIntervalSince(sent) * 1000)
wait(4, until: { plain.stringValue == "Hello." })
let seenMs = Int(Date().timeIntervalSince(sent) * 1000), arrived = plain.stringValue == "Hello."
wait(0.8)
let held = plain.stringValue.count, secure = IsSecureEventInputEnabled()
let story = got + ", answer after " + String(answeredMs) + " ms, text there: " + (arrived ? "yes" : "no") + " after " + String(seenMs) + " ms, at the end " + String(held) + " of 6 characters, secure input " + (secure ? "on" : "off")
check("an ordinary box in the same window gets the text, once", got == "inserted 4 ok" && plain.stringValue == "Hello.", story)
send("idle"); send("begin"); _ = next(); window.makeFirstResponder(secret); wait(0.5)
got = insert("insert", 5, "WRONG"); check("the focus moved to the password box: nothing is typed", got != "inserted 5 ok" && !got.contains("partial") && secret.stringValue.isEmpty, got)

toHelper.fileHandleForWriting.closeFile(); wait(5, until: { !helper.isRunning }); check("the helper ends with us", !helper.isRunning)
if helper.isRunning { helper.terminate() }
print(bad == 0 ? "typing: all ok" : "typing: \(bad) FAILED"); exit(bad == 0 ? 0 : 1)
}

setbuf(stdout, nil)
MainActor.assumeIsolated { test() }
