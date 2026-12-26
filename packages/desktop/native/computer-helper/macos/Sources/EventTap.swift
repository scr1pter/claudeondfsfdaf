import ApplicationServices
import CoreGraphics
import Darwin
import Dispatch
import Foundation
import notify

struct EventTapStatus: Equatable {
    let generation: UInt64
    let installed: Bool
    let enabled: Bool
    var challenge: UInt64? = nil
    var bindingReady = true
    var bindingEpoch: UUID? = nil
}

enum EventTapKind: Equatable { case keyDown, keyUp, flagsChanged, pointer, click, scroll }

/// Private callback facts. Key codes and source markers never become protocol fields.
struct EventTapSample {
    let kind: EventTapKind
    var sourcePID: pid_t = 0
    var tag: Int64 = 0
    var targetPID: pid_t? = nil
    var keyCode: UInt16? = nil
    var flags: UInt64 = 0
    var point: CGPoint? = nil
    var repeated = false
}

struct EventTapChord: Equatable {
    let code: UInt16
    let flags: UInt64
    let layout: String
    var layoutDependent = false

    static let modifierMask = CGEventFlags.maskCommand.rawValue | CGEventFlags.maskControl.rawValue |
        CGEventFlags.maskAlternate.rawValue | CGEventFlags.maskShift.rawValue

    /// Observing a portable stop chord does not register it, reserve it, or consume its ordinary key.
    static func parse(_ raw: String, layout: String, code: (String) -> UInt16?,
                      resolve: ((String, UInt64) -> (code: UInt16, flags: UInt64)?)? = nil) -> EventTapChord? {
        guard !raw.isEmpty, raw.utf8.count <= 64, raw.utf8.allSatisfy({ (32...126).contains($0) }),
              !layout.isEmpty else { return nil }
        let parts = raw.split(separator: "+", omittingEmptySubsequences: false).map {
            $0.trimmingCharacters(in: .whitespaces).lowercased()
        }
        guard (3...5).contains(parts.count), parts.allSatisfy({ !$0.isEmpty }) else { return nil }
        var flags: UInt64 = 0
        var key: String?
        var modifiers = 0
        for part in parts {
            let flag: UInt64?
            switch part {
            case "command", "cmd", "meta", "super", "commandorcontrol", "cmdorctrl", "commandorctrl", "cmdorcontrol": flag = CGEventFlags.maskCommand.rawValue
            case "control", "ctrl", "ctl": flag = CGEventFlags.maskControl.rawValue
            case "alt", "option", "opt": flag = CGEventFlags.maskAlternate.rawValue
            case "shift": flag = CGEventFlags.maskShift.rawValue
            default: flag = nil
            }
            if let flag {
                guard flags & flag == 0 else { return nil }
                flags |= flag; modifiers += 1
            } else {
                guard key == nil else { return nil }
                if part.utf8.count == 1, let byte = part.utf8.first, (97...122).contains(byte) { key = "Key" + part.uppercased() }
                else if part.utf8.count == 1, let byte = part.utf8.first, (48...57).contains(byte) { key = "Digit" + part }
                else if part == "plus" || part == "minus" || part == "-" { key = part == "plus" ? "+" : "-" }
                else {
                    let names = ["esc": "Escape", "escape": "Escape", "space": "Space", "spacebar": "Space",
                        "enter": "Enter", "return": "Enter", "tab": "Tab", "backspace": "Backspace",
                        "delete": "ForwardDelete", "del": "ForwardDelete", "insert": "Insert", "ins": "Insert",
                        "up": "ArrowUp", "arrowup": "ArrowUp", "down": "ArrowDown", "arrowdown": "ArrowDown",
                        "left": "ArrowLeft", "arrowleft": "ArrowLeft", "right": "ArrowRight", "arrowright": "ArrowRight",
                        "home": "Home", "end": "End", "pageup": "PageUp", "pagedown": "PageDown"]
                    key = names[part] ?? (part.range(of: "^f([1-9]|1[0-9]|2[0-4])$", options: .regularExpression) != nil ? part : nil)
                }
            }
        }
        guard modifiers >= 2, let key else { return nil }
        let reserved = CGEventFlags.maskCommand.rawValue | CGEventFlags.maskAlternate.rawValue
        if key == "Escape", flags & reserved == reserved { return nil }
        if key == "+" || key == "-" {
            guard let binding = resolve?(key, flags), binding.flags & ~modifierMask == 0,
                  binding.flags & flags == flags else { return nil }
            return EventTapChord(code: binding.code, flags: binding.flags, layout: layout, layoutDependent: true)
        }
        guard let keyCode = code(key) else { return nil }
        return EventTapChord(code: keyCode, flags: flags, layout: layout)
    }
}

struct EventTapBackend {
    let start: (@escaping (EventTapSample) -> Bool, @escaping (EventTapStatus) -> Void) -> Void
    /// The task that may have a tap, named by its run epoch. Nil takes the tap down at once, from any thread.
    let bind: (UUID?) -> Void
    let execute: (@escaping () -> Void) -> Void
    let recover: () -> Void
    let probe: (UInt64) -> Void
    let close: () -> Void
    let cursor: () -> CGPoint?
    let chord: (String) -> EventTapChord?

    static func system(_ native: NativeEventTap = NativeEventTap()) -> EventTapBackend {
        EventTapBackend(start: { callback, changed in
                // The helper starts on the main thread, so the layout is known before the first task asks for it.
                _ = InputNative.keyboard.last()
                native.start(callback, changed)
            }, bind: native.bind, execute: native.execute, recover: native.recover,
            probe: native.probe, close: native.close, cursor: { CGEvent(source: nil)?.location }, chord: { raw in
                // Asked on the tap's thread, where input can wait: so never more than what is known already.
                guard let keyboard = InputNative.keyboard.last() else { return nil }
                return EventTapChord.parse(raw, layout: keyboard.fingerprint, code: InputNative.physicalKeyCode) { key, flags in
                    keyboard.representable ? InputNative.resolveKey(key, flags: flags, translate: keyboard.translate) : nil
                }
            })
    }
}

/// The tap calls Dispatcher only after releasing this monitor's lock. Session hooks may use the opposite
/// Dispatcher -> monitor order, and exact-snapshot callbacks reject events prepared before a phase changed.
final class EventTapMonitor {
    private let lock = NSLock()
    private let backend: EventTapBackend
    private let session: () -> ServerSession?
    private let input: (Event, ServerSession, Bool) -> Bool
    private let stop: (String, ServerSession) -> Bool
    private let statusChanged: (EventTapStatus) -> Void
    private let ownPID: pid_t
    private let tag: Int64
    private var started = false
    private var closed = false
    private var latest = EventTapStatus(generation: 0, installed: false, enabled: false, bindingReady: false)
    private var bindingReady = false
    private var epoch: UUID?
    private var configuration = UUID()
    private var chord: EventTapChord?
    /// Where the pointer was when Vector began to work or last placed it, and where it was last.
    private var pointer: (anchor: CGPoint, last: CGPoint)?
    /// An up is consumed only after this source's actual down was consumed. A fresh nonrepeat down ends
    /// any previous press from that source; disabling a tap also loses continuity and retires these records.
    private var consumedEscape: [pid_t: UInt64] = [:]
    private var escapeSequence: UInt64 = 0

    init(session: @escaping () -> ServerSession?, input: @escaping (Event, ServerSession, Bool) -> Bool,
         stop: @escaping (String, ServerSession) -> Bool, status: @escaping (EventTapStatus) -> Void,
         backend: EventTapBackend? = nil, ownPID: pid_t = getpid(), tag: Int64 = InputNative.eventTag) {
        self.session = session; self.input = input; self.stop = stop; statusChanged = status
        self.backend = backend ?? .system(); self.ownPID = ownPID; self.tag = tag
    }

    /// What this helper is built to do, never whether the tap works now: desktop main keeps its first hello, which
    /// can come before Accessibility is granted. The live `input_detection` event stays the proof before each step.
    func features() -> [String: Bool] {
        ["userInput.detect": true, "stop.esc": true, "stop.chord": true]
    }

    func start() {
        lock.lock()
        guard !closed, !started else { lock.unlock(); return }
        started = true; lock.unlock()
        backend.start({ [weak self] in self?.handle($0) ?? false }, { [weak self] in self?.observe($0) })
        refreshSession()
    }

    /// Safe in the authority notification path: native cursor/layout work is queued on the tap loop.
    func refreshSession() {
        let current = session()
        // Without a task there is no tap. Taking it down never waits for the loop, which a held callback can occupy.
        if current == nil { backend.bind(nil) }
        lock.lock()
        guard !closed else { lock.unlock(); return }
        let ticket = UUID(); configuration = ticket
        let changed = epoch != current?.observationEpoch
        epoch = current?.observationEpoch
        chord = nil; bindingReady = false
        latest = EventTapStatus(generation: latest.generation, installed: latest.installed, enabled: latest.enabled,
            bindingReady: false, bindingEpoch: epoch)
        if changed { pointer = nil; consumedEscape.removeAll(); escapeSequence &+= 1 }
        lock.unlock()
        backend.execute { [weak self] in
            guard let self else { return }
            let point = self.backend.cursor()
            let binding = current.flatMap { self.backend.chord($0.stopChord) }
            guard self.session()?.observationEpoch == current?.observationEpoch else { return }
            self.lock.lock()
            guard !self.closed, self.configuration == ticket else { self.lock.unlock(); return }
            self.chord = binding; self.bindingReady = current == nil || binding != nil
            self.latest = EventTapStatus(generation: self.latest.generation, installed: self.latest.installed, enabled: self.latest.enabled,
                bindingReady: self.bindingReady, bindingEpoch: self.epoch)
            if changed, let point, Self.finite(point) { self.pointer = (anchor: point, last: point) }
            let value = self.latest
            self.lock.unlock(); self.statusChanged(value)
            // The chord comes first, so a slow keyboard layout never holds the first key. A session that ends in
            // between has its own refresh queued behind this one.
            self.backend.bind(current?.runEpoch)
        }
    }

    func status() -> EventTapStatus { lock.lock(); defer { lock.unlock() }; return latest }
    func recover() { lock.lock(); let active = !closed && started; lock.unlock(); if active { backend.recover() } }
    func probe(challenge: UInt64) {
        lock.lock(); let active = !closed && started; lock.unlock()
        guard active else { return }
        backend.execute { [weak self] in
            guard let self else { return }
            let current = self.session()
            self.lock.lock()
            guard !self.closed else { self.lock.unlock(); return }
            let ticket = self.configuration; let matches = self.epoch == current?.observationEpoch
            self.lock.unlock()
            if matches {
                let binding = current.flatMap { self.backend.chord($0.stopChord) }
                self.updateBinding(binding, current: current, ticket: ticket)
            } else { self.refreshSession() }
            self.backend.probe(challenge)
        }
    }

    private func updateBinding(_ binding: EventTapChord?, current: ServerSession?, ticket: UUID) {
        lock.lock()
        guard !closed, configuration == ticket, epoch == current?.observationEpoch else { lock.unlock(); return }
        let ready = current == nil || binding != nil
        let changed = bindingReady != ready
        chord = binding; bindingReady = ready
        latest = EventTapStatus(generation: latest.generation, installed: latest.installed, enabled: latest.enabled,
            challenge: changed ? nil : latest.challenge, bindingReady: ready, bindingEpoch: epoch)
        let value = latest; lock.unlock()
        if changed { statusChanged(value) }
    }

    /// Gives input back and nothing else, so the end of the process can begin with it. It waits for no other lock.
    func release() { backend.close() }

    func close() {
        lock.lock()
        guard !closed else { lock.unlock(); return }
        closed = true; configuration = UUID(); chord = nil; pointer = nil; bindingReady = false; consumedEscape.removeAll(); escapeSequence &+= 1
        latest = EventTapStatus(generation: latest.generation &+ 1, installed: false, enabled: false, bindingReady: false)
        let value = latest; lock.unlock()
        backend.close(); statusChanged(value)
    }

    private func observe(_ value: EventTapStatus) {
        lock.lock()
        guard !closed, value.generation >= latest.generation else { lock.unlock(); return }
        // Only a tap that was there can lose track. The first one of a task goes on from where the task began.
        if latest.installed, latest.enabled, value.generation != latest.generation || !value.installed || !value.enabled {
            consumedEscape.removeAll(); escapeSequence &+= 1; pointer = nil
        }
        let observed = EventTapStatus(generation: value.generation, installed: value.installed, enabled: value.enabled,
            challenge: value.challenge, bindingReady: bindingReady, bindingEpoch: epoch)
        latest = observed; lock.unlock()
        statusChanged(observed)
    }

    /// Returns true only for the exact physical Escape press the tap owns; all other events pass through.
    func handle(_ sample: EventTapSample) -> Bool {
        lock.lock()
        guard !closed, started else { lock.unlock(); return false }
        let own = sample.sourcePID == ownPID && sample.tag == tag
        if own {
            if sample.kind == .pointer || sample.kind == .click, let point = sample.point, Self.finite(point) { pointer = (anchor: point, last: point) }
            lock.unlock(); return false
        }
        guard latest.installed, latest.enabled else { lock.unlock(); return false }
        var press: UInt64?
        if sample.keyCode == 53 {
            if sample.kind == .keyUp {
                escapeSequence &+= 1
                if consumedEscape.removeValue(forKey: sample.sourcePID) != nil { lock.unlock(); return true }
            }
            if sample.kind == .keyDown {
                if sample.repeated, consumedEscape[sample.sourcePID] != nil { lock.unlock(); return true }
                if !sample.repeated { consumedEscape.removeValue(forKey: sample.sourcePID) }
                escapeSequence &+= 1; press = escapeSequence
            }
        }
        lock.unlock()
        guard let current = session() else { return false }
        let working = current.mode == "foreground" && current.escStops && !current.paused
        lock.lock()
        guard !closed else { lock.unlock(); return false }
        let matches = epoch == current.observationEpoch
        let cached = matches ? chord : nil
        let ticket = configuration
        var dx: Double?, dy: Double?
        if matches, sample.kind == .pointer {
            if let point = sample.point, Self.finite(point) {
                if let from = pointer {
                    let step = (x: Double(point.x - from.last.x), y: Double(point.y - from.last.y))
                    let way = (x: Double(point.x - from.anchor.x), y: Double(point.y - from.anchor.y))
                    // One step, or else the way from the anchor: a slow hand takes over too.
                    let moved = hypot(step.x, step.y) >= 8 ? step : way
                    dx = moved.x; dy = moved.y
                }
                pointer = (anchor: working ? pointer?.anchor ?? point : point, last: point)
            } else { pointer = nil }
        } else if matches, sample.kind == .click, let point = sample.point, Self.finite(point) { pointer = (anchor: point, last: point) }
        lock.unlock()

        if sample.kind == .keyDown {
            // Refresh the actual TIS witness only for a potential stop key; ordinary callback work has no
            // layout lookup, AX call, app lookup, content read or key logging.
            let candidate = cached == nil || cached?.layoutDependent == true || cached?.code == sample.keyCode
            let observed = candidate ? backend.chord(current.stopChord) : cached
            if candidate { updateBinding(observed, current: current, ticket: ticket) }
            let isChord = observed.map { $0.code == sample.keyCode && sample.flags & EventTapChord.modifierMask == $0.flags } == true
            let plainEscape = sample.keyCode == 53 && sample.flags & EventTapChord.modifierMask == 0
            let by = isChord ? "chord" : plainEscape && working ? "esc" : nil
            if let by {
                let accepted = stop(by, current)
                guard accepted else { return false }
                if sample.keyCode == 53 && working {
                    lock.lock()
                    if !closed, latest.installed, latest.enabled, let press, escapeSequence == press, consumedEscape.count < 16 {
                        consumedEscape[sample.sourcePID] = press
                    }
                    let consume = press != nil && consumedEscape[sample.sourcePID] == press
                    lock.unlock(); return consume
                }
                return false
            }
        }
        let kind: String
        switch sample.kind {
        case .keyDown, .keyUp, .flagsChanged: kind = "key"
        case .pointer: kind = "pointer"
        case .click: kind = "click"
        case .scroll: kind = "scroll"
        }
        var fields: [String: JSONValue] = ["kind": .string(kind)]
        if let pid = sample.targetPID, pid > 0 { fields["pid"] = .integer(Int64(pid)) }
        if let dx, let dy, dx.isFinite, dy.isFinite { fields["dx"] = .number(dx); fields["dy"] = .number(dy) }
        let qualifies = working && (sample.kind != .pointer || dx == nil || dy == nil || hypot(dx!, dy!) >= 8)
        _ = input(Event(name: "user_input", fields: fields), current, qualifies)
        return false
    }

    private static func finite(_ point: CGPoint) -> Bool { point.x.isFinite && point.y.isFinite && abs(point.x) <= 1_000_000 && abs(point.y) <= 1_000_000 }
}

struct EventTapRights: Equatable {
    let accessibility: Bool
    let postEvent: Bool
}

/// One tap in the path of all input. It comes switched on and can only end: there is no way to switch it on again.
struct EventTapPort {
    let working: () -> Bool
    let end: () -> Void
}

struct EventTapSystem {
    /// Runs on the tap's own loop and leaves the tap served there. Nil when macOS refuses one.
    let create: (NativeEventTap) -> EventTapPort?
    let rights: () -> EventTapRights
    /// Whether macOS would still make an active tap. The rights can go on saying yes long after they were taken away.
    let allowed: () -> Bool
    /// macOS's notice that rights changed, heard on a queue of its own. Nil when it cannot be heard.
    let notice: (@escaping () -> Void) -> (() -> Void)?
    /// Each repeating check has its own queue, so one that waits for macOS holds up no other.
    let every: (Int, @escaping () -> Void) -> (() -> Void)
    let startLoop: () -> Void
    let onLoop: (@escaping () -> Void) -> Void
    let stopLoop: () -> Void
    let publish: (@escaping () -> Void) -> Void
    let now: () -> UInt64
    let exit: () -> Void

    static var system: EventTapSystem {
        let thread = EventTapThread()
        let statuses = DispatchQueue(label: "ai.vector.computer.tap-status", qos: .userInteractive)
        return EventTapSystem(create: NativeEventTap.create,
            rights: { EventTapRights(accessibility: AXIsProcessTrusted(), postEvent: CGPreflightPostEventAccess()) },
            allowed: {
                // It waits for a tablet's pen to come near and is gone again at once, so no input passes through it.
                guard let trial = CGEvent.tapCreate(tap: .cgSessionEventTap, place: .tailAppendEventTap, options: .defaultTap,
                    eventsOfInterest: CGEventMask(1) << CGEventType.tabletProximity.rawValue,
                    callback: { _, _, event, _ in Unmanaged.passUnretained(event) }, userInfo: nil) else { return false }
                CFMachPortInvalidate(trial)
                return true
            },
            notice: { heard in
                var token: Int32 = 0
                let queue = DispatchQueue(label: "ai.vector.computer.tap-notice", qos: .userInteractive)
                guard notify_register_dispatch("com.apple.tcc.access.changed", &token, queue, { _ in heard() }) == 0 else { return nil }
                let registered = token
                return { _ = notify_cancel(registered) }
            },
            every: { milliseconds, body in
                let timer = DispatchSource.makeTimerSource(queue: DispatchQueue(label: "ai.vector.computer.tap-check", qos: .userInteractive))
                timer.schedule(deadline: .now() + .milliseconds(milliseconds), repeating: .milliseconds(milliseconds))
                timer.setEventHandler(handler: body)
                timer.resume()
                return { timer.cancel() }
            },
            startLoop: thread.start, onLoop: thread.perform, stopLoop: thread.stop,
            publish: { statuses.async(execute: $0) }, now: { DispatchTime.now().uptimeNanoseconds }, exit: { Darwin._exit(1) })
    }
}

/// The active (not listen-only) HID tap of the running task, and every way in which it ends.
///
/// macOS holds each key and click of the whole computer until this tap answers. When the right behind it is taken away,
/// macOS refuses the answers and leaves the tap in the path, so nothing arrives anywhere until the tap is gone. So it is
/// there only while a task is, it goes at the first sign and from any thread, and a tap that ended stays ended.
final class NativeEventTap {
    private let lock = NSLock()
    private let system: EventTapSystem
    private var callback: ((EventTapSample) -> Bool)?
    private var changed: ((EventTapStatus) -> Void)?
    private var unobserve: (() -> Void)?
    private var started = false
    private var closed = false
    private var task: UUID?
    /// No further tap for this task. Only the next one, which begins with a person's action, clears it.
    private var spent = false
    private var renewedAt: UInt64?
    private var port: EventTapPort?
    private var granted = EventTapRights(accessibility: false, postEvent: false)
    private var checks: [() -> Void] = []
    /// Since when the loop has been busy. While it is, macOS holds every event back.
    private var heldSince: UInt64?
    private var generation: UInt64 = 0
    private var lastEnd = "none"

    init(system: EventTapSystem = .system) { self.system = system }

    /// Why the last tap ended. For the helper's own checks only; nobody else is told.
    func ending() -> String { lock.lock(); defer { lock.unlock() }; return lastEnd }

    func start(_ callback: @escaping (EventTapSample) -> Bool, _ changed: @escaping (EventTapStatus) -> Void) {
        lock.lock()
        guard !closed, !started else { lock.unlock(); return }
        started = true; self.callback = callback; self.changed = changed; lock.unlock()
        let stop = system.notice { [weak self] in self?.withdraw("notice") }
        lock.lock(); let keep = !closed; if keep { unobserve = stop }; lock.unlock()
        guard keep else { stop?(); return }
        system.startLoop()
    }

    func bind(_ task: UUID?) {
        lock.lock()
        guard !closed, self.task != task else { lock.unlock(); return }
        self.task = task; spent = false; renewedAt = nil
        let taken = task == nil ? take("task") : nil
        lock.unlock()
        end(taken)
        if task != nil { recover() }
    }

    func execute(_ body: @escaping () -> Void) {
        lock.lock(); let active = !closed; lock.unlock()
        if active { system.onLoop { [weak self] in self?.hold(body) } }
    }

    func recover() {
        execute { [weak self] in
            guard let self else { return }
            self.lock.lock(); let current = self.port; self.lock.unlock()
            guard let current else { self.install(); return }
            if current.working() { self.publish() } else { self.renew("off") }
        }
    }

    func probe(_ challenge: UInt64) { execute { [weak self] in self?.publish(challenge) } }

    func close() {
        lock.lock()
        guard !closed else { lock.unlock(); return }
        closed = true; task = nil; callback = nil; changed = nil
        let taken = take("close"), stop = unobserve; unobserve = nil; lock.unlock()
        end(taken)
        system.stopLoop(); stop?()
    }

    /// Called on the loop while macOS holds the event. True keeps the event from every app.
    func answer(_ sample: EventTapSample) -> Bool {
        lock.lock(); let callback = self.callback; lock.unlock()
        return hold { callback?(sample) == true }
    }

    /// The tap held input for too long, by macOS's measure or by ours. One new tap may follow, at most once a minute.
    func renew(_ why: String = "timeout") {
        let time = system.now()
        lock.lock()
        guard let taken = take(why) else { lock.unlock(); return }
        let again = renewedAt.map { time >= $0 && time - $0 >= 60_000_000_000 } ?? true
        if again { renewedAt = time } else { spent = true }
        lock.unlock()
        end(taken)
        if again { recover() }
    }

    /// A right changed. Whose it was is not asked first: macOS can go on answering yes to a program that has lost it.
    private func withdraw(_ why: String) {
        lock.lock(); spent = true; let taken = take(why); lock.unlock()
        end(taken)
    }

    private func install() {
        lock.lock()
        let task = self.task
        // Without the notice nothing would take the tap down in time, so then there is none.
        let wanted = task != nil && !closed && !spent && port == nil && unobserve != nil
        lock.unlock()
        guard wanted else { publish(); return }
        let rights = system.rights()
        guard rights.accessibility, let made = system.create(self) else { publish(); return }
        lock.lock()
        // The notice, the end of the task or a close can have come while macOS was making it.
        guard !closed, !spent, self.task == task, port == nil else { lock.unlock(); end(made); return }
        port = made; granted = rights; generation &+= 1
        checks = [system.every(100) { [weak self] in self?.checkLoop() }, system.every(250) { [weak self] in self?.checkRights() }]
        lock.unlock()
        publish()
    }

    private func hold<T>(_ work: () -> T) -> T {
        lock.lock(); heldSince = system.now(); lock.unlock()
        defer { lock.lock(); heldSince = nil; lock.unlock() }
        return work()
    }

    private func checkLoop() {
        let time = system.now()
        lock.lock(); let late = heldSince.map { time >= $0 && time - $0 > 500_000_000 } == true; lock.unlock()
        if late { renew("held") }
    }

    private func checkRights() {
        let rights = system.rights(), allowed = rights.accessibility && system.allowed()
        lock.lock(); let lost = port != nil && (!allowed || granted.postEvent && !rights.postEvent); lock.unlock()
        if lost { withdraw(allowed || !rights.accessibility ? "right" : "refused") }
    }

    /// With the lock held. From here on the tap counts as gone, and the caller has to end it.
    private func take(_ why: String) -> EventTapPort? {
        guard let taken = port else { return nil }
        lastEnd = why
        port = nil; generation &+= 1
        checks.forEach { $0() }; checks = []
        return taken
    }

    /// Without the lock and before anybody hears of it: whoever listens can wait for a lock while all input is held.
    private func end(_ taken: EventTapPort?) {
        guard let taken else { return }
        // The end of the process frees input too, so a macOS that does not answer here cannot keep it.
        let giveUp = system.every(2000, system.exit)
        taken.end()
        giveUp()
        publish()
    }

    private func publish(_ challenge: UInt64? = nil) {
        lock.lock(); let port = self.port, generation = self.generation, changed = self.changed; lock.unlock()
        guard let changed else { return }
        let status = EventTapStatus(generation: generation, installed: port != nil, enabled: port?.working() == true, challenge: challenge)
        system.publish { changed(status) }
    }

    static func create(_ native: NativeEventTap) -> EventTapPort? {
        // An active default tap uses Accessibility. No listen-only preflight or request API is called.
        let types: [CGEventType] = [.keyDown, .keyUp, .flagsChanged, .mouseMoved, .leftMouseDragged,
            .rightMouseDragged, .otherMouseDragged, .leftMouseDown, .leftMouseUp, .rightMouseDown,
            .rightMouseUp, .otherMouseDown, .otherMouseUp, .scrollWheel]
        let mask = types.reduce(CGEventMask(0)) { $0 | (CGEventMask(1) << $1.rawValue) }
        guard let loop = CFRunLoopGetCurrent(),
              let tap = CGEvent.tapCreate(tap: .cghidEventTap, place: .headInsertEventTap, options: .defaultTap,
                eventsOfInterest: mask, callback: receive, userInfo: Unmanaged.passUnretained(native).toOpaque()) else { return nil }
        guard let source = CFMachPortCreateRunLoopSource(kCFAllocatorDefault, tap, 0) else {
            CGEvent.tapEnable(tap: tap, enable: false); CFMachPortInvalidate(tap); return nil
        }
        CFRunLoopAddSource(loop, source, .commonModes)
        CGEvent.tapEnable(tap: tap, enable: true)
        return EventTapPort(working: { CFMachPortIsValid(tap) && CGEvent.tapIsEnabled(tap: tap) }, end: {
            CGEvent.tapEnable(tap: tap, enable: false)
            CFMachPortInvalidate(tap)
            CFRunLoopRemoveSource(loop, source, .commonModes)
        })
    }

    private static let receive: CGEventTapCallBack = { _, type, event, context in
        guard let context else { return Unmanaged.passUnretained(event) }
        let native = Unmanaged<NativeEventTap>.fromOpaque(context).takeUnretainedValue()
        if type == .tapDisabledByTimeout || type == .tapDisabledByUserInput { native.renew(); return Unmanaged.passUnretained(event) }
        let kind: EventTapKind
        switch type {
        case .keyDown: kind = .keyDown
        case .keyUp: kind = .keyUp
        case .flagsChanged: kind = .flagsChanged
        case .mouseMoved, .leftMouseDragged, .rightMouseDragged, .otherMouseDragged: kind = .pointer
        case .leftMouseDown, .leftMouseUp, .rightMouseDown, .rightMouseUp, .otherMouseDown, .otherMouseUp: kind = .click
        case .scrollWheel: kind = .scroll
        default: return Unmanaged.passUnretained(event)
        }
        let source = event.getIntegerValueField(.eventSourceUnixProcessID)
        let target = event.getIntegerValueField(.eventTargetUnixProcessID)
        let sourcePID = source >= 0 && source <= Int64(Int32.max) ? pid_t(source) : 0
        let targetPID = target > 0 && target <= Int64(Int32.max) ? pid_t(target) : nil
        var sample = EventTapSample(kind: kind, sourcePID: sourcePID,
            tag: event.getIntegerValueField(.eventSourceUserData), targetPID: targetPID,
            flags: event.flags.rawValue, point: kind == .pointer || kind == .click ? event.location : nil)
        if kind == .keyDown || kind == .keyUp || kind == .flagsChanged {
            let code = event.getIntegerValueField(.keyboardEventKeycode)
            if code >= 0 && code <= Int64(UInt16.max) { sample.keyCode = UInt16(code) }
            sample.repeated = event.getIntegerValueField(.keyboardEventAutorepeat) != 0
        }
        return native.answer(sample) ? nil : Unmanaged.passUnretained(event)
    }
}

/// The thread whose run loop serves the tap. It is there from the start; the tap is not.
private final class EventTapThread {
    private let lock = NSLock()
    private var loop: CFRunLoop?
    private var pending: [() -> Void] = []
    private var started = false
    private var stopped = false

    func start() {
        lock.lock()
        guard !stopped, !started else { lock.unlock(); return }
        started = true; lock.unlock()
        let thread = Thread { [self] in run() }
        thread.name = "Vector Hands physical input"; thread.qualityOfService = .userInteractive
        thread.start()
    }
    func perform(_ body: @escaping () -> Void) {
        lock.lock()
        guard !stopped else { lock.unlock(); return }
        guard let loop else {
            if pending.count < 16 { pending.append(body) }
            lock.unlock(); return
        }
        lock.unlock()
        CFRunLoopPerformBlock(loop, CFRunLoopMode.commonModes.rawValue, body)
        CFRunLoopWakeUp(loop)
    }
    func stop() {
        lock.lock()
        guard !stopped else { lock.unlock(); return }
        stopped = true; pending.removeAll()
        let loop = self.loop; lock.unlock()
        if let loop { CFRunLoopPerformBlock(loop, CFRunLoopMode.commonModes.rawValue) { CFRunLoopStop(loop) }; CFRunLoopWakeUp(loop) }
    }
    private func run() {
        guard let loop = CFRunLoopGetCurrent() else { return }
        // A run loop with nothing in it returns at once, and most of the time there is no tap.
        let timer = CFRunLoopTimerCreateWithHandler(kCFAllocatorDefault, CFAbsoluteTimeGetCurrent() + 0.25,
            0.25, 0, 0) { _ in }
        if let timer { CFRunLoopAddTimer(loop, timer, .commonModes) }
        lock.lock()
        self.loop = loop
        let active = !stopped, work = pending; pending.removeAll(); lock.unlock()
        work.forEach { $0() }
        if active { CFRunLoopRun() }
        if let timer { CFRunLoopTimerInvalidate(timer) }
    }
}
