// GitHub's Macs compile, start and test it. No person has pressed fn or used a camera with it yet. See MAC_TEST.md.
//
// The Mac twin of keys.cs: keyboard shortcut, target app, typing. Build with: npm run build:helper
// Start: keys win|space <process id of Signstroke> [test]. "win" means double fn here. "test": accept injected keys (tests only).
//        keys check: a test by itself. It shows the permissions and whether fn arrives, then ends.
// in:  mode win|space | begin | listen | idle | hold | retarget <id> | insert <id> <b64 utf8> | return <id> <b64 utf8> | front <number> [force]
// out: ready | error <why> | start <id> <number> <app> normal | stop | cancel | busy | target <id> <number> <app> normal
//      listening <id> | front ok|shown | inserted <id> ok|moved|gone|stale|password|modifier|blocked|error|partial:<UTF-16 units sent>
// The meaning of each line is in the top comment of keys.cs. What is different on a Mac:
// - <number> is our own number for a window, never 0. 0 means: no target. There is nothing like "elevated".
// - The keyboard is only listened to, never changed. So the second Space, or Esc, also reaches the app in front.
// - ok means that macOS took the keys. If the text field can count its characters and the count did not change, the answer is partial:0. The same when the app is stuck and the field gives no answer until 4.5 s have passed.
// - In doubt nothing is typed: no permission, no focused text field, another field or app in front, a password field, or secure input is on.
// Error output: fixed words only. Never text, window titles, app names or keys.
import AppKit
import ApplicationServices
import Carbon.HIToolbox

let mine: Int64 = 0x53494E                                   // marks the keys that we send
let fnKey: Int64 = 63, globeKey: Int64 = 179, spaceKey: Int64 = 49, escKey: Int64 = 53
let modifiers: CGEventFlags = [.maskShift, .maskControl, .maskAlternate, .maskCommand]

let output = DispatchQueue(label: "signstroke.output")       // one writer keeps the order
func say(_ line: String) { output.async { FileHandle.standardOutput.write(Data((line + "\n").utf8)) } } // not buffered
var lastNote = "", lastNoteAt = 0                            // used on the queue "output" only
func note(_ words: String) {                                 // the same words again within 2 s are left out
  output.async {
    if words == lastNote && now() - lastNoteAt < 2000 { return }
    lastNote = words; lastNoteAt = now(); FileHandle.standardError.write(Data(("helper: " + words + "\n").utf8))
  }
}
/// Milliseconds since the Mac started.
func now() -> Int { return Int(DispatchTime.now().uptimeNanoseconds / 1_000_000) }

// ---------- Accessibility ----------

func ask(_ e: AXUIElement, _ name: String) -> (error: AXError, value: CFTypeRef?) {
  var value: CFTypeRef?
  let error = AXUIElementCopyAttributeValue(e, name as CFString, &value)
  return (error, value)
}
func element(_ e: AXUIElement, _ name: String) -> AXUIElement? {
  guard let v = ask(e, name).value, CFGetTypeID(v) == AXUIElementGetTypeID() else { return nil }
  return (v as! AXUIElement)
}
func same(_ a: AXUIElement?, _ b: AXUIElement?) -> Bool {
  guard let a = a, let b = b else { return a == nil && b == nil }
  return CFEqual(a, b)
}
/// How many characters the field holds. The number only, never the text.
func count(_ field: AXUIElement) -> Int? { return (ask(field, kAXNumberOfCharactersAttribute).value as? NSNumber)?.intValue }

/// Why this field may not be typed into, or nil.
func refuse(_ field: AXUIElement) -> String? {
  let role = ask(field, kAXRoleAttribute), sub = ask(field, kAXSubroleAttribute)
  guard role.error == .success, let r = role.value as? String else { note("the field does not say what it is"); return "blocked" }
  guard sub.error == .success || sub.error == .noValue || sub.error == .attributeUnsupported else { note("the field does not say if it is a password field"); return "blocked" }
  if r == "AXSecureTextField" || (sub.value as? String) == "AXSecureTextField" { return "password" }
  if ["AXTextField", "AXTextArea", "AXComboBox", "AXSearchField"].contains(r) { return nil }
  if r != "AXWebArea" && ask(field, kAXSelectedTextRangeAttribute).error == .success { return nil } // an editor with a cursor of its own kind
  note("the focus is not in a text field"); return "blocked"
}

// ---------- Apps ----------

/// Known by their fixed id, so a renamed or translated app still opens the review. The words must stand in src/gate/rules.ts.
let knownApps: [String: String] = [
  "com.apple.Terminal": "Terminal", "com.googlecode.iterm2": "iTerm2", "dev.warp.Warp-Stable": "Warp", "com.mitchellh.ghostty": "Ghostty",
  "net.kovidgoyal.kitty": "kitty", "org.alacritty": "Alacritty", "com.github.wez.wezterm": "WezTerm", "co.zeit.hyper": "Hyper",
  "com.apple.ScriptEditor2": "Script_Editor", "com.apple.Automator": "Automator", "com.apple.systempreferences": "System_Settings",
  "com.apple.keychainaccess": "Keychain_Access", "com.apple.Passwords": "Passwords",
]
/// Parts of macOS that come to the front for a moment and are never a target.
let systemParts: Set<String> = ["com.apple.dock", "com.apple.loginwindow", "com.apple.systemuiserver", "com.apple.controlcenter", "com.apple.notificationcenterui"]

/// One word: a space would break the line for src/main/helper.ts.
func word(_ app: NSRunningApplication) -> String {
  if let id = app.bundleIdentifier, let known = knownApps[id] { return known }
  let name = app.bundleURL?.deletingPathExtension().lastPathComponent ?? app.localizedName ?? ""
  let one = name.components(separatedBy: CharacterSet.whitespacesAndNewlines.union(.controlCharacters)).filter { !$0.isEmpty }.joined(separator: "_")
  return one.isEmpty ? "unknown" : one
}

struct Target { let pid: pid_t; var window: AXUIElement?; var field: AXUIElement?; let number: Int; let app: String }

// ---------- The helper. Everything in Keys is used on the queue "work" only, except tap and checking ----------

let work = DispatchQueue(label: "signstroke.work", qos: .userInteractive)

final class Keys {
  static var tap: CFMachPort?                                // main thread
  static var checking = false                                // set once, before anything starts
  static var fnWasDown = false                               // main thread only
  static var appPid: pid_t = 0, test = false, mode = "win"
  static var rec = false, busy = false, clean = false
  static var tapAt = 0, downAt = 0, lastDown = 0, startAt = 0, quietAt = 0, id = 0
  static var candidate: Target?, target: Target?, lastPid: pid_t = 0
  static var windows: [(pid: pid_t, window: AXUIElement?, number: Int)] = [], lastNumber = 0
  static var began = 0, limit = 0, given = -1                // one insert: its start, its deadline in ms, and what was sent so far (-1: nothing)

  // ----- which app -----
  static func external(_ a: NSRunningApplication) -> Bool {
    return a.processIdentifier != appPid && a.processIdentifier != getpid() && !systemParts.contains(a.bundleIdentifier ?? "")
  }
  static func front() -> NSRunningApplication? { return NSWorkspace.shared.frontmostApplication }
  static func number(_ pid: pid_t, _ window: AXUIElement?) -> Int {
    if let w = windows.first(where: { $0.pid == pid && same($0.window, window) }) { return w.number }
    lastNumber += 1; windows.append((pid: pid, window: window, number: lastNumber))
    if windows.count > 200 { windows.removeFirst() }
    return lastNumber
  }
  /// The app in front. When that is Signstroke itself: the one before it.
  static func capture() -> Target? {
    var app = front()
    if app == nil || !external(app!) { app = lastPid == 0 ? nil : NSRunningApplication(processIdentifier: lastPid) }
    guard let a = app, !a.isTerminated, external(a) else { return nil }
    let pid = a.processIdentifier, ax = AXUIElementCreateApplication(pid), window = element(ax, kAXFocusedWindowAttribute)
    return Target(pid: pid, window: window, field: element(ax, kAXFocusedUIElementAttribute), number: number(pid, window), app: word(a))
  }
  static func tell(_ what: String) { say("\(what) \(id) \(target?.number ?? 0) \(target?.app ?? "unknown") normal") }
  /// Some apps name their text field only after somebody asked once. So ask again soon, but only while the same window is in front.
  static func askAgain() {
    let mineId = id
    if let t = target {                                      // Chrome, and apps built on Electron, wake up from these two
      let ax = AXUIElementCreateApplication(t.pid)
      _ = ask(ax, kAXRoleAttribute); _ = AXUIElementSetAttributeValue(ax, "AXManualAccessibility" as CFString, kCFBooleanTrue)
    }
    for ms in [300, 700, 1200, 1800, 2500, 4000] { // Safari can need some seconds for its first page
      work.asyncAfter(deadline: .now() + .milliseconds(ms)) {
        guard mineId == id, rec || busy, let t = target, front()?.processIdentifier == t.pid else { return }
        if let f = t.field, refuse(f) != "blocked" { return } // known already
        learn(mayName: ms <= 2500)
      }
    }
  }
  /// Asks for the field of the window he started in. Safari can hide its window as well at first: then the one in front soon after the start is his (mayName). Later it could be another one.
  static func learn(mayName: Bool) {
    guard let t = target, front()?.processIdentifier == t.pid else { return }
    let ax = AXUIElementCreateApplication(t.pid), window = element(ax, kAXFocusedWindowAttribute)
    if t.window == nil, mayName, let w = window {
      target?.window = w
      if let i = windows.firstIndex(where: { $0.number == t.number }) { windows[i].window = w }
    } else if !same(window, t.window) { return }
    if let f = element(ax, kAXFocusedUIElementAttribute) { target?.field = f }
  }

  // ----- the shortcut. The times are those of keys.cs -----
  static func start(_ at: Int) {
    if busy { say("busy"); return }
    target = candidate; rec = true; startAt = at; id += 1; tell("start"); askAgain()
  }
  static func fire(_ at: Int) {
    if !rec { start(at); return }
    if at - startAt < 600 { return }                         // a third tap is not a stop
    rec = false; busy = true; quietAt = at; say("stop")
  }
  static func fn(down: Bool, alone: Bool, at: Int) {
    guard mode == "win" else { return }
    if down {
      clean = alone; downAt = at
      if tapAt != 0 && at - tapAt > 400 { tapAt = 0 }         // an old single tap: he can be in another app by now, so look again
      if tapAt == 0 && !rec { candidate = capture() }
      return
    }
    if !clean || at - downAt > 250 { tapAt = 0; return }      // fn with another key, or a long hold
    if rec { tapAt = 0; fire(at) }
    else if quietAt != 0 && at - quietAt < 1500 { tapAt = 0 } // stop tapped twice
    else if tapAt != 0 && at - tapAt <= 650 { tapAt = 0; fire(at) }
    else { tapAt = at }
  }
  static func key(_ code: Int64, alone: Bool, at: Int) {
    let before = lastDown; lastDown = at; clean = false
    if rec && code == escKey && alone { rec = false; quietAt = at; tapAt = 0; say("cancel"); return }
    guard mode == "space", code == spaceKey, alone, !busy else { tapAt = 0; return }
    if rec { tapAt = 0; fire(at) }
    else if tapAt != 0 && at - tapAt <= 300 { tapAt = 0; fire(at) }
    else if at - before >= 400 { tapAt = at; candidate = capture() }
    else { tapAt = 0 }
  }
  static func reset() { tapAt = 0; clean = false; if rec { rec = false; say("cancel") } }

  // ----- typing -----
  static func spent() -> Int { return now() - began }
  /// Is the user still in the same field? nil: yes. Asked before every burst.
  static func elsewhere(_ t: Target) -> String? {
    if front()?.processIdentifier != t.pid { return "moved" }
    if let k = element(AXUIElementCreateSystemWide(), kAXFocusedApplicationAttribute) { // a floating panel, such as Spotlight, can have the cursor while the app stays in front
      var pid: pid_t = 0
      if AXUIElementGetPid(k, &pid) == .success && pid != t.pid { return "moved" }
    }
    guard let field = t.field else { note("the app does not say which text field is focused"); return "blocked" }
    let ax = AXUIElementCreateApplication(t.pid)
    guard let focused = element(ax, kAXFocusedUIElementAttribute) else { note("the focused field is not known any more"); return "blocked" }
    let window = ask(ax, kAXFocusedWindowAttribute)
    if window.error == .cannotComplete { note("the app does not answer"); return "blocked" } // stuck, not moved
    if !CFEqual(focused, field) || !same(element(ax, kAXFocusedWindowAttribute), t.window) { return "moved" }
    if IsSecureEventInputEnabled() { note("secure input is on"); return "password" }
    return nil
  }
  static func ended(_ why: String) -> String { return given < 0 ? why : "partial:\(given)" } // why is only true while nothing was sent
  static func insert(_ n: Int, _ text: String, back: Bool) -> String {
    guard n == id else { return "stale" }
    if target?.field == nil { learn(mayName: false) }        // one last time. What the field is, is checked below as always
    guard let t = target, let app = NSRunningApplication(processIdentifier: t.pid), !app.isTerminated else { return "gone" }
    if let w = t.window, ask(w, kAXRoleAttribute).error == .invalidUIElement { return "gone" }
    guard AXIsProcessTrusted() else { note("no Accessibility permission, so nothing was typed"); return "blocked" } // without it the keys would vanish and nobody would know
    if back {
      let held = spent()                                     // Type it pressed with Enter: a key that is still down would go on in the other app
      while CGEventSource.keyState(.combinedSessionState, key: 36) || CGEventSource.keyState(.combinedSessionState, key: 76) { if spent() - held > 1500 { return "modifier" }; usleep(20_000) }
      let from = spent(); limit += from - held
      raise(t); while spent() - from < 1200 && elsewhere(t) != nil { usleep(30_000) }
    }
    if let why = elsewhere(t) { return why }
    guard let field = t.field else { return "blocked" }
    if let why = refuse(field) { return why }

    let units: [UniChar] = text.utf16.map { (u: UInt16) -> UInt16 in // no Enter, no Tab
      if u < 0x20 || u == 0x2028 || u == 0x2029 { return 0x20 }
      if u >= 0x7F && u <= 0x9F { return 0x20 }
      return u
    }
    if units.isEmpty { return "ok" }
    guard let source = CGEventSource(stateID: .privateState) else { note("no key source"); return "blocked" }
    let before = count(field)
    limit += 20 * units.count
    var i = 0
    while i < units.count {
      let from = spent()
      while !CGEventSource.flagsState(.combinedSessionState).intersection(modifiers).isEmpty { // he holds Shift, Control, Option or Command
        if spent() - from > 1000 { return ended("modifier") }
        usleep(20_000)
      }
      var why = elsewhere(t)
      while given >= 0 && why == "blocked" && spent() < limit { usleep(50_000); why = elsewhere(t) } // the app is stuck in the middle of our text: wait, else he gets half a sentence
      if let w = why { return ended(w) }
      if spent() >= limit { return ended("blocked") }
      var n = min(16, units.count - i)
      if i + n < units.count && UTF16.isLeadSurrogate(units[i + n - 1]) { n -= 1 } // an emoji is never cut in half
      let part = Array(units[i..<(i + n)])
      guard let down = CGEvent(keyboardEventSource: source, virtualKey: 0, keyDown: true), let up = CGEvent(keyboardEventSource: source, virtualKey: 0, keyDown: false) else { return ended("blocked") }
      for e in [down, up] {
        e.keyboardSetUnicodeString(stringLength: part.count, unicodeString: part)
        e.flags = []; e.setIntegerValueField(.eventSourceUserData, value: mine)
        e.postToPid(t.pid)                                   // to this app only: the text cannot land in another one
      }
      i += n; given = i
      usleep(10_000)
    }
    if let b = before {
      var from = spent()
      while true {
        let (error, value) = ask(field, kAXNumberOfCharactersAttribute)
        if let c = (value as? NSNumber)?.intValue, c != b { break }
        // The app is stuck: the keys wait there and arrive when it goes on, so the 0.7 s begin then. src/main/helper.ts gives up at 5 s plus 40 ms a character.
        let stuck = error == .cannotComplete
        if stuck { from = spent() }
        if spent() - from > 700 || spent() > 4500 + 20 * units.count {
          note(stuck ? "macOS took the keys, but the app does not answer, so nobody knows if they arrived" : "macOS took the keys, but the field did not change")
          return "partial:0"
        }
        usleep(50_000)
      }
    } else { note("this field cannot confirm that the text arrived") }
    return "ok"
  }
  /// Brings the target forward again, after the review.
  static func raise(_ t: Target) {
    bring(t.pid)
    if let w = t.window { _ = AXUIElementPerformAction(w, kAXRaiseAction as CFString) }
  }
  static func bring(_ pid: pid_t) {
    if front()?.processIdentifier == pid { return }
    _ = AXUIElementSetAttributeValue(AXUIElementCreateApplication(pid), kAXFrontmostAttribute as CFString, kCFBooleanTrue)
    if let app = NSRunningApplication(processIdentifier: pid) { _ = app.activate(options: []) }
  }

  // ----- lines from the app -----
  static func command(_ line: String) {
    let p = line.split(separator: " ").map(String.init)
    guard let what = p.first else { return }
    switch what {
    case "mode": if p.count > 1 { mode = p[1]; tapAt = 0; clean = false }
    case "idle", "hold": if rec { quietAt = now() }; rec = false; busy = what == "hold"
    case "begin": if !rec { candidate = capture(); start(now()) }; if rec, let t = target { raise(t) } // Control+Option+S and the menu
    case "listen": if !rec { target = nil; tapAt = 0; busy = false; rec = true; startAt = now(); id += 1; say("listening \(id)") } // our practice box
    case "retarget": if p.count > 1, Int(p[1]) == id { target = capture(); tell("target"); askAgain() }
    case "front": // our review takes the focus only if he is still where he started, or pressed for it
      let f = front()
      if p.count > 2 || f == nil || f!.processIdentifier == target?.pid || !external(f!) {
        bring(appPid); let from = now()
        while front()?.processIdentifier != appPid && now() - from < 450 { usleep(20_000) }
      }
      say(front()?.processIdentifier == appPid ? "front ok" : "front shown")
    case "insert", "return":
      guard p.count > 1, let n = Int(p[1]) else { say("error input"); return }
      began = now(); limit = 3000; given = -1
      guard let data = Data(base64Encoded: p.count > 2 ? p[2] : "") else { say("inserted \(n) error"); return }
      say("inserted \(n) \(insert(n, String(decoding: data, as: UTF8.self), back: what == "return"))")
    default: say("error input")
    }
  }
}

// ---------- The keyboard ----------

/// Runs on the main thread for every key. It must be quick: it only passes the news on.
func onKey(proxy: CGEventTapProxy, type: CGEventType, event: CGEvent, info: UnsafeMutableRawPointer?) -> Unmanaged<CGEvent>? {
  let pass = Unmanaged.passUnretained(event)
  if type == .tapDisabledByTimeout || type == .tapDisabledByUserInput {
    if let t = Keys.tap { CGEvent.tapEnable(tap: t, enable: true) }
    Keys.fnWasDown = false                                        // we may have missed the way up
    work.async { Keys.reset() }
    return pass
  }
  if event.getIntegerValueField(.eventSourceUserData) == mine { return pass }
  if Keys.checking && event.getIntegerValueField(.eventSourceUnixProcessID) != 0 { print("  a key made by a program: ignored in normal use") }
  if event.getIntegerValueField(.eventSourceUnixProcessID) != 0 && !Keys.test { return pass } // made by a program, not by a finger
  let code = event.getIntegerValueField(.keyboardEventKeycode), flags = event.flags, at = now(), alone = flags.intersection(modifiers).isEmpty
  if Keys.checking { checkKey(type, code, flags, at); return pass }
  if code == globeKey { return pass }                        // some Macs send this one as well as fn
  if type == .flagsChanged {
    if code == fnKey { let down = fnDown(flags); work.async { Keys.fn(down: down, alone: alone, at: at) } } // by its code: arrow and F keys set the same flag
    else if !alone { work.async { Keys.clean = false; Keys.tapAt = 0 } }
  } else if type == .keyDown && event.getIntegerValueField(.keyboardEventAutorepeat) == 0 {
    work.async { Keys.key(code, alone: alone, at: at) }
  }
  return pass
}
func openTap() -> Bool {
  let mask = CGEventMask(1 << CGEventType.keyDown.rawValue) | CGEventMask(1 << CGEventType.flagsChanged.rawValue)
  guard let t = CGEvent.tapCreate(tap: .cgSessionEventTap, place: .headInsertEventTap, options: .listenOnly, eventsOfInterest: mask, callback: onKey, userInfo: nil) else { return false }
  Keys.tap = t
  CFRunLoopAddSource(CFRunLoopGetMain(), CFMachPortCreateRunLoopSource(kCFAllocatorDefault, t, 0), .commonModes)
  CGEvent.tapEnable(tap: t, enable: true)
  return true
}
func askForPermissions() {
  _ = AXIsProcessTrustedWithOptions(["AXTrustedCheckOptionPrompt": true] as CFDictionary)
  if !CGPreflightListenEventAccess() { _ = CGRequestListenEventAccess() }
  if since273 && !AXIsProcessTrusted() { _ = CGRequestPostEventAccess() } // 27.3 shows no question, but then lists the app where a person can add it
}
/// From macOS 27.3 a person can allow an app for chosen apps only. Then AXIsProcessTrusted says yes, but no keys arrive.
/// Written as text, because older systems do not have these names. "*" is what other tools use; Apple's pages do not explain it.
let since273 = ProcessInfo.processInfo.isOperatingSystemAtLeast(OperatingSystemVersion(majorVersion: 27, minorVersion: 3, patchVersion: 0))
func fullAccess() -> Bool {
  if !AXIsProcessTrusted() { return false }
  return !since273 || AXIsProcessTrustedWithOptions(["AXTrustedCheckOptionTargetBundleIdentifier": "*"] as CFDictionary)
}
func mayListen() -> Bool { return CGPreflightListenEventAccess() || fullAccess() }
/// Is this fn event a press? The flag says so. One Mac with macOS 27 sent the key without its flag: then a key that was up before is asked itself.
/// Never on the way up, because the key's own state may still say "down" at that moment.
func fnDown(_ flags: CGEventFlags) -> Bool {
  Keys.fnWasDown = flags.contains(.maskSecondaryFn) || (!Keys.fnWasDown && CGEventSource.keyState(.hidSystemState, key: 63))
  return Keys.fnWasDown
}

// ---------- keys check ----------

var fnSeen = 0, globeSeen = 0, othersSeen = 0, fnUpAt = 0, doubleSeen = false
func checkKey(_ type: CGEventType, _ code: Int64, _ flags: CGEventFlags, _ at: Int) {
  if type == .flagsChanged && code == fnKey {
    let down = fnDown(flags)
    if down { fnSeen += 1 } else { if fnUpAt != 0 && at - fnUpAt <= 650 { doubleSeen = true }; fnUpAt = at }
    print(down ? "  fn down" : "  fn up")
  } else if code == globeKey { globeSeen += 1; print("  globe key") }
  else { othersSeen += 1; print("  another key") }           // never which one
}
func check() {
  func yes(_ b: Bool) -> String { return b ? "yes" : "NO" }
  Keys.checking = true; setbuf(stdout, nil)
  let v = ProcessInfo.processInfo.operatingSystemVersion
  print("macOS \(v.majorVersion).\(v.minorVersion).\(v.patchVersion)")
  askForPermissions()
  print("Accessibility allowed: \(yes(AXIsProcessTrusted()))")
  print("Allowed for all apps, not only for chosen ones: \(yes(fullAccess()))")
  print("Input Monitoring allowed: \(yes(CGPreflightListenEventAccess()))")
  print("Sending keys allowed: \(yes(CGPreflightPostEventAccess()))")
  print("Secure input is on: \(IsSecureEventInputEnabled() ? "YES, close password windows first" : "no")")
  let setting = CFPreferencesCopyAppValue("AppleFnUsageType" as CFString, "com.apple.HIToolbox" as CFString) as? NSNumber
  print("fn key setting: \(setting.map { $0.stringValue } ?? "not set") (0 should mean Do Nothing)")
  let open = openTap()
  print("Keyboard can be heard: \(yes(open))")
  if !open { print("Allow your terminal app under Accessibility and Input Monitoring, quit it with Cmd+Q, open it again, and repeat this check."); exit(1) }
  print("\nNow press fn twice, quickly. Then press Space once. You have 15 seconds.")
  Timer.scheduledTimer(withTimeInterval: 15, repeats: false) { _ in
    print("\nfn arrived: \(yes(fnSeen > 0))")
    print("Double fn arrived: \(yes(doubleSeen))")
    print("Globe key arrived: \(globeSeen > 0 ? "yes" : "no")")
    print("Other keys arrived: \(yes(othersSeen > 0))")
    if let f = NSWorkspace.shared.frontmostApplication {
      print("Text field in front found: \(yes(element(AXUIElementCreateApplication(f.processIdentifier), kAXFocusedUIElementAttribute) != nil))")
    }
    exit(0)
  }
}

// ---------- Start ----------

let arguments = Array(CommandLine.arguments.dropFirst())
AXUIElementSetMessagingTimeout(AXUIElementCreateSystemWide(), 0.3) // an app that hangs costs us this long, not longer

if arguments.first == "check" { check() } else {
  if let m = arguments.first { Keys.mode = m }
  if arguments.count > 1 { Keys.appPid = pid_t(arguments[1]) ?? 0 }
  Keys.test = arguments.count > 2 && arguments[2] == "test"
  if let f = NSWorkspace.shared.frontmostApplication, Keys.external(f) { Keys.lastPid = f.processIdentifier }

  let news = NSWorkspace.shared.notificationCenter
  news.addObserver(forName: NSWorkspace.didActivateApplicationNotification, object: nil, queue: nil) { n in
    guard let a = n.userInfo?[NSWorkspace.applicationUserInfoKey] as? NSRunningApplication else { return }
    work.async { if Keys.external(a) { Keys.lastPid = a.processIdentifier } }
  }
  for name in [NSWorkspace.willSleepNotification, NSWorkspace.sessionDidResignActiveNotification] {
    news.addObserver(forName: name, object: nil, queue: .main) { _ in Keys.fnWasDown = false; work.async { Keys.reset() } }
  }
  DistributedNotificationCenter.default().addObserver(forName: Notification.Name("com.apple.screenIsLocked"), object: nil, queue: .main) { _ in Keys.fnWasDown = false; work.async { Keys.reset() } }

  askForPermissions()
  // Both are needed: without Accessibility we could hear the keys, record, and then type nothing.
  if AXIsProcessTrusted() && mayListen() && openTap() { note("keyboard on"); say("ready") } else {
    note("no permission yet"); say("error access")
    Timer.scheduledTimer(withTimeInterval: 3, repeats: true) { t in
      if AXIsProcessTrusted() && mayListen() && openTap() { t.invalidate(); note("keyboard on"); say("ready") }
    }
  }
  let input = Thread {
    while let line = readLine(strippingNewline: true) { work.async { Keys.command(line) } }
    exit(0)                                                  // Signstroke has ended, so we end too
  }
  input.start()
}
RunLoop.main.run()
