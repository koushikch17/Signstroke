// Types for real on a Mac, in windows that this test opens: TextEdit, Terminal (nothing is typed there), and a window of its own with a password box.
// It presses fn by program, so it does not prove a finger on the key. It needs the Accessibility permission. Do not touch the keyboard while it runs.
// swiftc -swift-version 5 test/mac/typing.swift -o native/bin/typing && ./native/bin/typing [path of keys]
import AppKit
import ApplicationServices
import Carbon.HIToolbox

var bad = 0
func check(_ name: String, _ ok: Bool, _ got: String = "") { if !ok { bad += 1 }; print("\(ok ? "ok  " : "FAIL") \(name)\(got.isEmpty ? "" : ": " + got)") }

var hang = 0.0                                               // our own window freezes for this long when the next key arrives, as a busy app does
/// Lets our own window live while we wait.
@MainActor func wait(_ seconds: Double, until done: () -> Bool = { false }) {
  let end = Date().addingTimeInterval(seconds)
  let application = NSApplication.shared
  while Date() < end && !done() {
    if let e = application.nextEvent(matching: .any, until: Date().addingTimeInterval(0.03), inMode: .default, dequeue: true) {
      if hang > 0 && e.type == .keyDown { let s = hang; hang = 0; Thread.sleep(forTimeInterval: s) }
      application.sendEvent(e)
    }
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

/// How long our own two presses took. The helper wants each one shorter than 250 ms and the second within 650 ms, so on a slow machine our presses can be too slow.
var began = Date(), took: [Int] = []
func mark() { took.append(Int(Date().timeIntervalSince(began) * 1000)); began = Date() }
fn(); mark(); wait(0.15); mark(); fn(); mark()
var first = next(3)
if first == "nothing" { // a person presses again too. Said in a line of its own, so that it does not pass in silence
  print("NOTE fn twice: nothing started at the first try. Press, pause, press in ms: \(took)"); wait(1)
  took = []; began = Date(); fn(); mark(); wait(0.15); mark(); fn(); mark(); first = next()
}
check("fn twice starts, for TextEdit", app(first) == "TextEdit", "\(first == "nothing" ? "nothing, " : "")press, pause, press in ms: \(took)")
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
// Type it pressed with Enter: the text waits until the key is up, else a held Enter goes into the other app
func enter(_ down: Bool) { CGEvent(keyboardEventSource: CGEventSource(stateID: .hidSystemState), virtualKey: 36, keyDown: down)?.post(tap: .cghidEventTap) }
open(["-a", "Finder"]); wait(8, until: { isFront("com.apple.finder") }); wait(0.5)
enter(true); wait(0.1); send("return 1 \(Data(" Enter.".utf8).base64EncodedString())"); let early = next(0.8); enter(false)
got = early == "nothing" ? next(15) : early
check("Enter still held: it waits, and then types", early == "nothing" && got == "inserted 1 ok", "\(early), \(got)"); wait(0.5)
check("TextEdit holds that once, with no empty line", text(field) == short + long + "Back again. Enter.", "\(text(field).count) characters")
open(["-a", "Finder"]); wait(8, until: { isFront("com.apple.finder") }); wait(0.5)
enter(true); wait(0.1); got = insert("return", 1, "WRONG"); enter(false)
check("Enter held for too long: nothing is typed", got == "inserted 1 modifier" && text(field) == short + long + "Back again. Enter.", got)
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
// The same with an app that is stuck when the keys arrive. Probably the "partial:0" of 31 December: the times in that log fit a window that was stuck for about 1.2 s, and the helper waited only 0.7 s.
plain.stringValue = ""; send("idle"); send("begin"); _ = next(); wait(0.5); hang = 1.5
got = insert("insert", 5, "Hello."); wait(0.5)
check("an app that is stuck for 1.5 s: the text is there once, and the helper knows it", got == "inserted 5 ok" && plain.stringValue == "Hello.", "\(got), \(plain.stringValue.count) of 6 characters")
let two = "This one is longer than one piece of sixteen."
plain.stringValue = ""; send("idle"); send("begin"); _ = next(); wait(0.5); hang = 1.5
got = insert("insert", 6, two); wait(0.5)
check("stuck in the middle of a longer text: all of it is there, once", got == "inserted 6 ok" && plain.stringValue == two, "\(got), \(plain.stringValue.count) of \(two.count) characters")
plain.stringValue = ""; send("idle"); send("begin"); _ = next(); wait(0.5); hang = 7
got = insert("insert", 7, "Hello."); wait(1)
check("stuck for 7 s: the helper says that nobody knows, and sends it only once", got == "inserted 7 partial:0" && plain.stringValue == "Hello.", "\(got), \(plain.stringValue.count) of 6 characters")
send("idle"); send("begin"); _ = next(); window.makeFirstResponder(secret); wait(0.5)
got = insert("insert", 8, "WRONG"); check("the focus moved to the password box: nothing is typed", got != "inserted 8 ok" && !got.contains("partial") && secret.stringValue.isEmpty, got)

toHelper.fileHandleForWriting.closeFile(); wait(5, until: { !helper.isRunning }); check("the helper ends with us", !helper.isRunning)
if helper.isRunning { helper.terminate() }
print(bad == 0 ? "typing: all ok" : "typing: \(bad) FAILED"); exit(bad == 0 ? 0 : 1)
}

setbuf(stdout, nil)
MainActor.assumeIsolated { test() }
