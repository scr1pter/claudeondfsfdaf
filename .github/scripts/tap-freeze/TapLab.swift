import ApplicationServices
import Darwin
import Foundation
#if canImport(notify)
import notify
#endif

// Three small programs in one file, for a disposable GitHub Mac only. `hold` keeps an active event tap while its
// Accessibility right is taken away, which can take the keyboard and the mouse of the whole Mac. `meter` posts events
// and measures how long each one needs. `launch` starts a program that answers for its own rights, as the helper does.

func milliseconds() -> Double { Double(DispatchTime.now().uptimeNanoseconds) / 1_000_000 }

/** Ends this process whatever its run loop does: first by its own queue, then by the kernel's alarm. */
func hardStop(after seconds: Int) {
    DispatchQueue(label: "hard-stop", qos: .userInteractive).asyncAfter(deadline: .now() + .seconds(seconds)) { Darwin._exit(0) }
    _ = alarm(UInt32(seconds + 5))
}

final class Log {
    private let lock = NSLock()
    private let handle: FileHandle

    init(_ path: String) {
        _ = FileManager.default.createFile(atPath: path, contents: nil)
        guard let handle = FileHandle(forWritingAtPath: path) else {
            FileHandle.standardError.write(Data("cannot write \(path)\n".utf8))
            Darwin.exit(2)
        }
        self.handle = handle
    }

    func write(_ fields: [String: Any]) {
        var line = fields
        line["at"] = Date().timeIntervalSince1970 * 1000
        guard JSONSerialization.isValidJSONObject(line),
              var data = try? JSONSerialization.data(withJSONObject: line, options: [.sortedKeys]) else { return }
        data.append(10)
        lock.lock(); handle.write(data); lock.unlock()
    }
}

/// The two notices of macOS about its list of rights: which one comes, when, and whether by itself.
let privacyNotice = "com.apple.tcc.access.changed"
let accessibilityNotice = "com.apple.accessibility.api"

/** Hears both on a queue of its own, so a held main thread cannot hide them. */
final class Notices {
    private var token: Int32 = 0
    private let queue = DispatchQueue(label: "notices", qos: .userInteractive)

    init(log: Log, heard: @escaping (String) -> Void = { _ in }) {
        let tell: (String) -> Void = { name in
            let trusted = AXIsProcessTrusted()
            log.write(["event": "notice", "name": name, "trusted": trusted])
            heard(name)
        }
        #if canImport(notify)
        let status = notify_register_dispatch(privacyNotice, &token, queue) { _ in tell(privacyNotice) }
        log.write(["event": "listening", "by": "module", "ok": status == 0])
        #else
        typealias Register = @convention(c) (UnsafePointer<CChar>, UnsafeMutablePointer<Int32>, DispatchQueue,
            @escaping @convention(block) (Int32) -> Void) -> UInt32
        guard let symbol = dlsym(UnsafeMutableRawPointer(bitPattern: -2), "notify_register_dispatch") else {
            log.write(["event": "listening", "by": "symbol", "ok": false])
            return
        }
        let status = unsafeBitCast(symbol, to: Register.self)(privacyNotice, &token, queue) { _ in tell(privacyNotice) }
        log.write(["event": "listening", "by": "symbol", "ok": status == 0])
        #endif
        let deliver = OperationQueue()
        deliver.underlyingQueue = queue
        DistributedNotificationCenter.default().addObserver(forName: Notification.Name(accessibilityNotice), object: nil,
            queue: deliver) { _ in tell(accessibilityNotice) }
    }
}

/**
 * The owner of a tap.
 * helper:  as EventTap.swift and Watchdog.swift do it in 1.0.19: active, switched on again by its own callback, and looked
 *          after every 250 ms. The loss of the right removes nothing.
 * bare:    active, never touched again. Shows whether leaving out the switching on is enough.
 * listen:  the same place, but only listening.
 * guarded: active, and given back at the first sign that the right is gone. Never switched on again by the callback.
 * notice:  active, made only when a task begins (SIGUSR2), and given back on macOS's notice without asking anything.
 *          The next SIGUSR2 tries again, as a person does who presses Resume after the loss.
 * stuck:   as notice, but a second after the begin its callback stands still for four seconds. Another thread notices
 *          that after half a second and gives the tap back while the callback still stands.
 */
final class Holder {
    private let mode: String
    private let log: Log
    private let lock = NSLock()
    private var tap: CFMachPort?
    private var source: CFRunLoopSource?
    private var seen = 0
    private var refused = false
    private var installedAt = Double.infinity
    private var heldSince: Double?
    private var stood = false
    private var facts = ""
    private var timers: [DispatchSourceTimer] = []
    private var notices: Notices?
    private var begin: DispatchSourceSignal?

    init(mode: String, log: Log) { self.mode = mode; self.log = log }

    private static let events: CGEventMask = {
        let types: [CGEventType] = [.keyDown, .keyUp, .flagsChanged, .mouseMoved, .leftMouseDragged, .rightMouseDragged,
            .otherMouseDragged, .leftMouseDown, .leftMouseUp, .rightMouseDown, .rightMouseUp, .otherMouseDown,
            .otherMouseUp, .scrollWheel]
        return types.reduce(CGEventMask(0)) { $0 | (CGEventMask(1) << $1.rawValue) }
    }()

    private static let receive: CGEventTapCallBack = { _, type, event, context in
        if let context { Unmanaged<Holder>.fromOpaque(context).takeUnretainedValue().received(type) }
        return Unmanaged.passUnretained(event)
    }

    func run() {
        log.write(["event": "start", "mode": mode, "pid": Int(getpid())])
        notices = Notices(log: log) { [weak self] name in
            guard let self else { return }
            if self.mode == "guarded" { self.check() }
            if self.waits, name == privacyNotice { self.retire("notice") }
        }
        // The other modes only must not die of it.
        signal(SIGUSR2, SIG_IGN)
        let source = DispatchSource.makeSignalSource(signal: SIGUSR2, queue: .main)
        source.setEventHandler { [weak self] in
            guard let self else { return }
            self.log.write(["event": "begin", "trusted": AXIsProcessTrusted(), "post": CGPreflightPostEventAccess()])
            if self.waits, self.current() == nil { self.install() }
        }
        source.resume()
        begin = source
        repeating(100, on: "facts") { [weak self] in self?.observe() }
        if mode == "guarded" { repeating(100, on: "guard") { [weak self] in self?.check() } }
        if mode == "stuck" { repeating(100, on: "guard") { [weak self] in self?.release() } }
        // Installing belongs to the thread whose run loop serves the tap.
        let keeper = Timer(timeInterval: 0.25, repeats: true) { [weak self] _ in self?.keep() }
        RunLoop.main.add(keeper, forMode: .common)
        CFRunLoopRun()
    }

    private func repeating(_ interval: Int, on label: String, _ body: @escaping () -> Void) {
        let timer = DispatchSource.makeTimerSource(queue: DispatchQueue(label: label, qos: .userInteractive))
        timer.schedule(deadline: .now(), repeating: .milliseconds(interval))
        timer.setEventHandler(handler: body)
        timer.resume()
        timers.append(timer)
    }

    private var waits: Bool { mode == "notice" || mode == "stuck" }

    private func current() -> CFMachPort? { lock.lock(); defer { lock.unlock() }; return tap }

    private func keep() {
        guard let port = current() else { if !waits { install() }; return }
        // Watchdog.accept asks for this every 250 ms while the tap is off or the right is missing.
        if mode == "helper", !AXIsProcessTrusted() || !CGEvent.tapIsEnabled(tap: port) { enable(port) }
    }

    private func install() {
        guard AXIsProcessTrusted(), mode != "guarded" || Self.allowed() else { return }
        guard let port = CGEvent.tapCreate(tap: .cghidEventTap, place: .headInsertEventTap,
            options: mode == "listen" ? .listenOnly : .defaultTap, eventsOfInterest: Self.events, callback: Self.receive,
            userInfo: Unmanaged.passUnretained(self).toOpaque()) else {
            if !refused || waits { refused = true; log.write(["event": "create-refused"]) }
            return
        }
        guard let added = CFMachPortCreateRunLoopSource(kCFAllocatorDefault, port, 0) else { CFMachPortInvalidate(port); return }
        lock.lock(); tap = port; source = added; lock.unlock()
        CFRunLoopAddSource(CFRunLoopGetMain(), added, .commonModes)
        CGEvent.tapEnable(tap: port, enable: true)
        installedAt = milliseconds()
        log.write(["event": "installed"])
    }

    /** What EventTap.enable does: with the right it switches on, without the right it leaves the tap as it is. */
    private func enable(_ port: CFMachPort) {
        let trusted = AXIsProcessTrusted()
        if trusted { CGEvent.tapEnable(tap: port, enable: true) }
        log.write(["event": trusted ? "switched-on-again" : "left-as-it-is", "enabled": CGEvent.tapIsEnabled(tap: port)])
    }

    private func received(_ type: CGEventType) {
        guard type == .tapDisabledByTimeout || type == .tapDisabledByUserInput else { seen += 1; stand(); return }
        log.write(["event": type == .tapDisabledByTimeout ? "disabled-by-timeout" : "disabled-by-user-input",
            "trusted": AXIsProcessTrusted(), "seen": seen])
        if mode == "helper", let port = current() { enable(port) }
        if mode == "guarded" { retire("disabled") }
    }

    private func stand() {
        guard mode == "stuck", !stood, milliseconds() - installedAt > 1000 else { return }
        stood = true
        lock.lock(); heldSince = milliseconds(); lock.unlock()
        log.write(["event": "stands"])
        usleep(4_000_000)
        lock.lock(); heldSince = nil; lock.unlock()
        log.write(["event": "goes-on"])
    }

    private func release() {
        lock.lock(); let since = heldSince; lock.unlock()
        if let since, milliseconds() - since > 500 { retire("held-too-long") }
    }

    private func check() {
        guard current() != nil else { return }
        if !AXIsProcessTrusted() { retire("not-trusted"); return }
        if !Self.allowed() { retire("create-refused") }
    }

    /**
     * An active tap can be made only while the right is there; AXIsProcessTrusted can go on saying yes after the entry
     * was removed. This one waits for a tablet event that nothing sends, so no input passes through it.
     */
    private static func allowed() -> Bool {
        guard let port = CGEvent.tapCreate(tap: .cgSessionEventTap, place: .tailAppendEventTap, options: .defaultTap,
            eventsOfInterest: CGEventMask(1) << CGEventType.tabletProximity.rawValue,
            callback: { _, _, event, _ in Unmanaged.passUnretained(event) }, userInfo: nil) else { return false }
        CFMachPortInvalidate(port)
        return true
    }

    private func retire(_ reason: String) {
        lock.lock(); let port = tap; let added = source; tap = nil; source = nil; lock.unlock()
        guard let port else { return }
        let begin = milliseconds()
        CGEvent.tapEnable(tap: port, enable: false)
        if let added { CFRunLoopRemoveSource(CFRunLoopGetMain(), added, .commonModes) }
        CFMachPortInvalidate(port)
        log.write(["event": "given-back", "reason": reason, "ms": milliseconds() - begin])
    }

    private func observe() {
        let port = current()
        var now: [String: Any] = ["trusted": AXIsProcessTrusted(), "post": CGPreflightPostEventAccess(),
            "listen": CGPreflightListenEventAccess(), "installed": port != nil]
        if let port { now["enabled"] = CGEvent.tapIsEnabled(tap: port); now["valid"] = CFMachPortIsValid(port) }
        let text = now.keys.sorted().map { "\($0)=\(now[$0]!)" }.joined(separator: " ")
        guard text != facts else { return }
        facts = text; now["event"] = "facts"; now["seen"] = seen
        log.write(now)
    }
}

/** Posts harmless keys and clicks at the hardware end and waits for each of them behind every tap at that end. */
final class Meter {
    private struct Sent { let kind: String; let at: Double; let wall: Double }
    private static let mark: Int64 = 0x5441_5000_0000
    private let log: Log
    private let lock = NSLock()
    private var waiting: [Int64: Sent] = [:]
    private var next: Int64 = 0
    private var beat = 0
    private var list = ""
    private var looked = false
    private var tap: CFMachPort?
    private var timers: [DispatchSourceTimer] = []
    private var notices: Notices?

    init(log: Log) { self.log = log }

    private static let receive: CGEventTapCallBack = { _, _, event, context in
        if let context {
            Unmanaged<Meter>.fromOpaque(context).takeUnretainedValue().arrived(event.getIntegerValueField(.eventSourceUserData))
        }
        return Unmanaged.passUnretained(event)
    }

    func run() -> Int32 {
        log.write(["event": "start", "post": CGPreflightPostEventAccess(), "listen": CGPreflightListenEventAccess(),
            "trusted": AXIsProcessTrusted(), "pid": Int(getpid())])
        let types: [CGEventType] = [.keyDown, .keyUp, .mouseMoved, .leftMouseDown, .leftMouseUp]
        // The session end lies behind the hardware end, and a listener never holds an event back.
        guard let port = CGEvent.tapCreate(tap: .cgSessionEventTap, place: .tailAppendEventTap, options: .listenOnly,
            eventsOfInterest: types.reduce(CGEventMask(0)) { $0 | (CGEventMask(1) << $1.rawValue) }, callback: Self.receive,
            userInfo: Unmanaged.passUnretained(self).toOpaque()),
            let source = CFMachPortCreateRunLoopSource(kCFAllocatorDefault, port, 0) else {
            log.write(["event": "no-meter"])
            return 3
        }
        tap = port
        CFRunLoopAddSource(CFRunLoopGetMain(), source, .commonModes)
        CGEvent.tapEnable(tap: port, enable: true)
        notices = Notices(log: log)
        repeating(100, on: "post") { [weak self] in self?.post() }
        repeating(250, on: "sweep") { [weak self] in self?.sweep() }
        repeating(25, on: "taps") { [weak self] in self?.look() }
        CFRunLoopRun()
        return 0
    }

    private func repeating(_ interval: Int, on label: String, _ body: @escaping () -> Void) {
        let timer = DispatchSource.makeTimerSource(queue: DispatchQueue(label: label, qos: .userInteractive))
        timer.schedule(deadline: .now(), repeating: .milliseconds(interval))
        timer.setEventHandler(handler: body)
        timer.resume()
        timers.append(timer)
    }

    private func post() {
        beat += 1
        let source = CGEventSource(stateID: .hidSystemState)
        // F19 types nothing. The desktop below the pointer is empty on a runner.
        let point = CGPoint(x: beat % 2 == 0 ? 300 : 340, y: 300)
        if beat % 2 == 0 {
            send("click", CGEvent(mouseEventSource: source, mouseType: .leftMouseDown, mouseCursorPosition: point, mouseButton: .left))
            send("click", CGEvent(mouseEventSource: source, mouseType: .leftMouseUp, mouseCursorPosition: point, mouseButton: .left))
            return
        }
        send("key", CGEvent(keyboardEventSource: source, virtualKey: 80, keyDown: true))
        send("key", CGEvent(keyboardEventSource: source, virtualKey: 80, keyDown: false))
        // macOS drops and joins moves on its own, so they are written down and never judged.
        if beat % 4 == 1 {
            send("move", CGEvent(mouseEventSource: source, mouseType: .mouseMoved, mouseCursorPosition: point, mouseButton: .left))
        }
    }

    private func send(_ kind: String, _ event: CGEvent?) {
        guard let event else { log.write(["event": "not-made", "kind": kind]); return }
        lock.lock()
        next += 1
        let id = Self.mark + next
        waiting[id] = Sent(kind: kind, at: milliseconds(), wall: Date().timeIntervalSince1970 * 1000)
        lock.unlock()
        event.setIntegerValueField(.eventSourceUserData, value: id)
        event.post(tap: .cghidEventTap)
    }

    private func arrived(_ id: Int64) {
        lock.lock(); let sent = waiting.removeValue(forKey: id); lock.unlock()
        guard let sent else { return }
        log.write(["event": "sample", "kind": sent.kind, "sent": sent.wall, "ms": milliseconds() - sent.at])
    }

    private func sweep() {
        let limit = milliseconds() - 3000
        lock.lock()
        let lost = waiting.filter { $0.value.at < limit }
        lost.keys.forEach { waiting[$0] = nil }
        lock.unlock()
        for sent in lost.values { log.write(["event": "sample", "kind": sent.kind, "sent": sent.wall, "lost": true]) }
        // Independent of every tap: what WindowServer itself has counted at the hardware end and in the session.
        log.write(["event": "counted",
            "hardware": Int(CGEventSource.counterForEventType(.hidSystemState, eventType: .keyDown)),
            "session": Int(CGEventSource.counterForEventType(.combinedSessionState, eventType: .keyDown))])
    }

    private func look() {
        let taps = Self.taps()
        let text = taps.map { "\($0["pid"] ?? 0) \($0["place"] ?? 0) \($0["enabled"] ?? false)" }.joined(separator: ",")
        guard text != list || !looked else { return }
        looked = true; list = text
        log.write(["event": "taps", "taps": taps])
    }

    /** Every active tap of this Mac, asked of WindowServer. Needs no right. */
    static func taps() -> [[String: Any]] {
        var count: UInt32 = 0
        guard CGGetEventTapList(0, nil, &count) == .success, count > 0 else { return [] }
        let capacity = count + 8
        let found = UnsafeMutablePointer<CGEventTapInformation>.allocate(capacity: Int(capacity))
        defer { found.deallocate() }
        guard CGGetEventTapList(capacity, found, &count) == .success else { return [] }
        return (0..<Int(min(count, capacity))).compactMap { index -> [String: Any]? in
            let info = found[index]
            guard info.options == .defaultTap else { return nil }
            var name = [CChar](repeating: 0, count: 256)
            _ = proc_name(info.tappingProcess, &name, 256)
            return ["pid": Int(info.tappingProcess), "name": String(cString: name), "enabled": info.enabled,
                "place": Int(info.tapPoint.rawValue)]
        }
    }
}

final class Seen { var kinds: [String] = [] }

/** One act of a person's hand, posted by another process than the helper, and whether it reached the apps. */
func press(_ what: String) -> Int32 {
    let source = CGEventSource(stateID: .hidSystemState)
    let here = CGEvent(source: nil)?.location ?? .zero
    func key(_ code: CGKeyCode, _ flags: CGEventFlags = []) -> [CGEvent?] {
        [true, false].map { down in
            let event = CGEvent(keyboardEventSource: source, virtualKey: code, keyDown: down)
            event?.flags = flags
            return event
        }
    }
    func move(_ way: CGFloat) -> [CGEvent?] {
        [CGEvent(mouseEventSource: source, mouseType: .mouseMoved, mouseCursorPosition: CGPoint(x: here.x + way, y: here.y), mouseButton: .left)]
    }
    let events: [CGEvent?]
    switch what {
    case "escape": events = key(53)
    case "chord": events = key(53, [.maskControl, .maskAlternate, .maskShift])
    case "key": events = key(80)
    case "nudge": events = move(3)
    case "push": events = move(12)
    default: return 2
    }
    let seen = Seen()
    let mark: Int64 = 0x5441_5100_0000
    let types: [CGEventType] = [.keyDown, .keyUp, .mouseMoved]
    guard let port = CGEvent.tapCreate(tap: .cgSessionEventTap, place: .tailAppendEventTap, options: .listenOnly,
        eventsOfInterest: types.reduce(CGEventMask(0)) { $0 | (CGEventMask(1) << $1.rawValue) }, callback: { _, type, event, context in
            if let context, event.getIntegerValueField(.eventSourceUserData) == 0x5441_5100_0000 {
                Unmanaged<Seen>.fromOpaque(context).takeUnretainedValue().kinds.append(type == .keyDown ? "down" : type == .keyUp ? "up" : "move")
            }
            return Unmanaged.passUnretained(event)
        }, userInfo: Unmanaged.passUnretained(seen).toOpaque()),
        let loop = CFMachPortCreateRunLoopSource(kCFAllocatorDefault, port, 0) else { return 3 }
    CFRunLoopAddSource(CFRunLoopGetMain(), loop, .commonModes)
    for event in events {
        event?.setIntegerValueField(.eventSourceUserData, value: mark)
        event?.post(tap: .cghidEventTap)
        CFRunLoopRunInMode(.defaultMode, 0.05, false)
    }
    CFRunLoopRunInMode(.defaultMode, 0.5, false)
    print(withExtendedLifetime(seen) { seen.kinds.joined(separator: " ") })
    return 0
}

/** Becomes the given program, answering for its own rights. The process id stays. */
func launch(_ arguments: [String]) -> Int32 {
    typealias Disclaim = @convention(c) (UnsafeMutableRawPointer?, Int32) -> Int32
    var attributes: posix_spawnattr_t?
    guard let library = dlopen("/usr/lib/system/libquarantine.dylib", RTLD_NOW),
          let symbol = dlsym(library, "responsibility_spawnattrs_setdisclaim"),
          posix_spawnattr_init(&attributes) == 0,
          posix_spawnattr_setflags(&attributes, Int16(POSIX_SPAWN_SETEXEC)) == 0 else { return 1 }
    let disclaim = unsafeBitCast(symbol, to: Disclaim.self)
    guard disclaim(&attributes, 1) == 0 else { return 1 }
    let words = arguments.map { strdup($0) }
    let variables = ProcessInfo.processInfo.environment.map { strdup("\($0.key)=\($0.value)") }
    var argv = words + [nil]
    var envp = variables + [nil]
    var child: pid_t = 0
    return posix_spawn(&child, arguments[0], nil, &attributes, &argv, &envp)
}

let arguments = Array(CommandLine.arguments.dropFirst())
let environment = ProcessInfo.processInfo.environment
guard environment["GITHUB_ACTIONS"] == "true", environment["RUNNER_ENVIRONMENT"] == "github-hosted" else {
    FileHandle.standardError.write(Data("This takes the keyboard and the mouse away. It runs only on a disposable GitHub Mac.\n".utf8))
    Darwin.exit(2)
}
switch arguments.first ?? "" {
case "hold" where arguments.count == 4 && ["helper", "bare", "listen", "guarded", "notice", "stuck"].contains(arguments[1]):
    hardStop(after: Int(arguments[2]) ?? 60)
    let holder = Holder(mode: arguments[1], log: Log(arguments[3]))
    withExtendedLifetime(holder) { holder.run() }
case "meter" where arguments.count == 3:
    hardStop(after: Int(arguments[1]) ?? 60)
    let meter = Meter(log: Log(arguments[2]))
    Darwin.exit(withExtendedLifetime(meter) { meter.run() })
case "press" where arguments.count == 2:
    hardStop(after: 10)
    Darwin.exit(press(arguments[1]))
case "launch" where arguments.count > 1:
    Darwin.exit(launch(Array(arguments.dropFirst())))
default:
    Darwin.exit(2)
}
