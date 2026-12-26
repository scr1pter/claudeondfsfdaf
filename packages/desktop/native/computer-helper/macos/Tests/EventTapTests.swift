import CoreGraphics
import Darwin
import Foundation

private struct EventTapTestFailure: Error { let message: String }
private func eventTapCheck(_ condition: @autoclosure () -> Bool, _ message: String) throws {
    if !condition() { throw EventTapTestFailure(message: message) }
}

private final class EventTapFixture {
    var current: ServerSession? = ServerSession(id: "tap-session", revision: 2, mode: "foreground", paused: false,
        approved: [], vectorPids: [900], vectorWindowIds: [], overlayWindowIds: [], escStops: true,
        stopChord: "Command+Shift+Escape")
    var installed = true
    var enabled = true
    var accept = true
    var cursor: CGPoint? = .zero
    var queued = false
    var tasks: [() -> Void] = []
    var events: [Event] = []
    var statuses: [EventTapStatus] = []
    var order: [String] = []
    var recovery = 0
    var keyboardReads = 0
    var keyboardAvailable = true
    var layoutName = "synthetic-layout"
    var punctuationOffset: UInt16 = 0
    var received: ((EventTapSample) -> Bool)?
    var changed: ((EventTapStatus) -> Void)?
    var beforeStop: (() -> Void)?
    var beforeInput: (() -> Void)?
    var afterSnapshot: (() -> Void)?

    static func code(_ name: String) -> UInt16? {
        ["Escape": 53, "KeyA": 0, "KeyQ": 12, "Digit4": 21, "f12": 111, "ForwardDelete": 117,
         "ArrowUp": 126, "Space": 49][name]
    }
    static func punctuation(_ value: String, _ flags: UInt64) -> (code: UInt16, flags: UInt64)? {
        if value == "+" { return (24, flags | CGEventFlags.maskShift.rawValue) }
        if value == "-" { return (27, flags) }
        return nil
    }
    lazy var backend = EventTapBackend(start: { sample, status in
        self.received = sample; self.changed = status
        status(EventTapStatus(generation: 1, installed: self.installed, enabled: self.enabled))
    }, bind: { _ in }, execute: { body in
        if self.queued { self.tasks.append(body) } else { body() }
    }, recover: {
        self.recovery += 1
        self.changed?(EventTapStatus(generation: 1, installed: self.installed, enabled: self.enabled))
    }, probe: { challenge in
        self.changed?(EventTapStatus(generation: 1, installed: self.installed, enabled: self.enabled, challenge: challenge))
    }, close: {}, cursor: { self.cursor }, chord: { raw in
        self.keyboardReads += 1
        guard self.keyboardAvailable else { return nil }
        return EventTapChord.parse(raw, layout: self.layoutName, code: Self.code, resolve: { value, flags in
            guard let binding = Self.punctuation(value, flags) else { return nil }
            return (binding.code + self.punctuationOffset, binding.flags)
        })
    })
    lazy var monitor = EventTapMonitor(session: {
        let snapshot = self.current; self.afterSnapshot?(); return snapshot
    }, input: { event, captured, pause in
        self.beforeInput?()
        guard self.accept, self.current?.observationEpoch == captured.observationEpoch,
              self.current?.revision == captured.revision else { return false }
        if pause { self.order += ["latch", "release"]; self.current?.paused = true; self.current?.escStops = false }
        self.order.append("input"); self.events.append(event); return true
    }, stop: { by, captured in
        self.beforeStop?()
        guard self.accept, self.current?.observationEpoch == captured.observationEpoch,
              self.current?.revision == captured.revision else { return false }
        self.order += ["halt", "release", "stop"]
        self.current?.paused = true; self.current?.escStops = false
        self.events.append(Event(name: "stop", fields: ["by": .string(by)])); return true
    }, status: { self.statuses.append($0) }, backend: backend, ownPID: 900, tag: 77)

    func start() { monitor.start() }
    func withChord(_ chord: String) {
        guard let previous = current else { return }
        current = ServerSession(id: previous.id, revision: previous.revision, mode: previous.mode, paused: previous.paused,
            approved: previous.approved, vectorPids: previous.vectorPids, vectorWindowIds: previous.vectorWindowIds,
            overlayWindowIds: previous.overlayWindowIds, escStops: previous.escStops, stopChord: chord)
    }
    @discardableResult func send(_ sample: EventTapSample) -> Bool { received?(sample) ?? false }
    func escape(_ kind: EventTapKind = .keyDown, source: pid_t = 0, flags: UInt64 = 0, repeated: Bool = false) -> EventTapSample {
        EventTapSample(kind: kind, sourcePID: source, keyCode: 53, flags: flags, repeated: repeated)
    }
    func fresh(mode: String = "foreground", esc: Bool = true) {
        current?.observationEpoch = UUID(); current?.revision = 3; current?.mode = mode
        current?.paused = false; current?.escStops = esc
        monitor.refreshSession()
    }
}

/// Everything macOS does for the tap, played by hand: no test installs a real one.
private final class EventTapNativeFixture {
    final class Port {
        var working = true
        var ended = 0
    }
    var ports: [Port] = []
    var rights = EventTapRights(accessibility: true, postEvent: true)
    var allowed = true
    var questions = 0
    var noticeWorks = true
    var clock: UInt64 = 1_000_000_000
    var notice: (() -> Void)?
    var checks: [Int: (milliseconds: Int, body: () -> Void)] = [:]
    var nextCheck = 0
    var queued = false
    var loop: [() -> Void] = []
    var loopRuns = false
    var exits = 0
    var order: [String] = []
    var statuses: [EventTapStatus] = []
    var onCreate: (() -> Void)?
    var onEnd: (() -> Void)?
    var onEvent: (() -> Void)?
    lazy var native = NativeEventTap(system: EventTapSystem(create: { _ in
        let port = Port(); self.ports.append(port); self.onCreate?()
        return EventTapPort(working: { port.working }, end: { port.ended += 1; self.order.append("end"); self.onEnd?() })
    }, rights: { self.questions += 1; return self.rights }, allowed: { self.allowed }, notice: { heard in
        guard self.noticeWorks else { return nil }
        self.notice = heard; return { self.notice = nil }
    }, every: { milliseconds, body in
        self.nextCheck += 1; let id = self.nextCheck; self.checks[id] = (milliseconds, body)
        return { self.checks[id] = nil }
    }, startLoop: { self.loopRuns = true }, onLoop: { body in
        if self.queued { self.loop.append(body) } else { body() }
    }, stopLoop: { self.loopRuns = false }, publish: { $0() }, now: { self.clock }, exit: { self.exits += 1 }))
    lazy var backend = EventTapBackend(start: native.start, bind: native.bind, execute: native.execute, recover: native.recover,
        probe: native.probe, close: native.close, cursor: { .zero },
        chord: { EventTapChord.parse($0, layout: "synthetic-layout", code: EventTapFixture.code) })

    var standing: Int { ports.filter { $0.ended == 0 }.count }
    func start() {
        native.start({ _ in self.onEvent?(); return false }, { status in
            self.statuses.append(status); self.order.append(status.installed ? "there" : "gone")
        })
    }
    func check(_ milliseconds: Int) { checks.values.filter { $0.milliseconds == milliseconds }.forEach { $0.body() } }
    func drain() { while !loop.isEmpty { loop.removeFirst()() } }
}

func runEventTapTests() throws -> Int {
    var groups = 0
    func test(_ body: () throws -> Void) throws { try body(); groups += 1 }

    try test {
        let f = EventTapFixture()
        try eventTapCheck(f.statuses.isEmpty && f.received == nil, "Construction must remain inert.")
        f.start(); f.start()
        try eventTapCheck(f.monitor.status().enabled && f.monitor.status().bindingReady && f.statuses.count == 2, "Start publishes installation and completed exact-session binding once.")
    }
    try test {
        let f = EventTapFixture(); f.start()
        _ = f.send(EventTapSample(kind: .keyDown, sourcePID: 900, tag: 77, keyCode: 53))
        _ = f.send(EventTapSample(kind: .pointer, sourcePID: 900, tag: 77, point: CGPoint(x: 1000, y: 400)))
        try eventTapCheck(f.events.isEmpty && f.order.isEmpty, "Own PID/tag must have no public or authority effects.")
        _ = f.send(EventTapSample(kind: .pointer, point: CGPoint(x: 1001, y: 400)))
        try eventTapCheck(f.order == ["input"] && f.events[0].value.objectValue?["dx"] == .number(1), "Own warps update only the private logical baseline.")
    }
    try test {
        let f = EventTapFixture(); f.start()
        _ = f.send(EventTapSample(kind: .keyDown, sourcePID: 901, tag: 77, keyCode: 0))
        try eventTapCheck(f.order == ["latch", "release", "input"], "A foreign source cannot hide physical input with the fixed marker.")
    }
    try test {
        let f = EventTapFixture(); f.start()
        _ = f.send(EventTapSample(kind: .keyDown, sourcePID: 900, tag: 78, targetPID: 101, keyCode: 0))
        let fields = f.events[0].value.objectValue!
        try eventTapCheck(Set(fields.keys) == ["event", "kind", "pid"] && fields["pid"] == .integer(101), "Only the actual target PID and kind may cross the wire.")
    }
    try test {
        let f = EventTapFixture(); f.start()
        for x in [2, 4, 6, 7] { _ = f.send(EventTapSample(kind: .pointer, point: CGPoint(x: x, y: 0))) }
        try eventTapCheck(f.order == ["input", "input", "input", "input"], "Motion below eight points stays without takeover.")
        _ = f.send(EventTapSample(kind: .pointer, point: CGPoint(x: 8, y: 0)))
        try eventTapCheck(f.order.suffix(3).elementsEqual(["latch", "release", "input"]) && f.events.last?.value.objectValue?["dx"] == .number(8), "Slow motion adds up from where the run began to work.")
    }
    try test {
        let f = EventTapFixture(); f.start()
        _ = f.send(EventTapSample(kind: .pointer, point: CGPoint(x: 6, y: 0)))
        _ = f.send(EventTapSample(kind: .pointer, point: CGPoint(x: -2, y: 0)))
        try eventTapCheck(f.order == ["input", "latch", "release", "input"] && f.events.last?.value.objectValue?["dx"] == .number(-8), "An observed eight-point motion latches before publication.")
    }
    try test {
        let f = EventTapFixture(); f.start()
        for index in 0..<20 { _ = f.send(EventTapSample(kind: .pointer, point: CGPoint(x: index % 2 == 0 ? 3 : -3, y: 0))) }
        try eventTapCheck(!f.order.contains("latch"), "A hand that trembles in place never adds up.")
        _ = f.send(EventTapSample(kind: .pointer, sourcePID: 900, tag: 77, point: CGPoint(x: 500, y: 0)))
        _ = f.send(EventTapSample(kind: .pointer, point: CGPoint(x: 507, y: 0)))
        try eventTapCheck(!f.order.contains("latch"), "Own motion moves the anchor along.")
        _ = f.send(EventTapSample(kind: .pointer, point: CGPoint(x: 508, y: 0)))
        try eventTapCheck(f.order.contains("latch"), "Motion is measured from where Vector last placed the pointer.")
    }
    try test {
        let f = EventTapFixture(); f.current?.paused = true; f.start()
        for x in [6, 12, 18] { _ = f.send(EventTapSample(kind: .pointer, point: CGPoint(x: x, y: 0))) }
        f.current?.paused = false
        _ = f.send(EventTapSample(kind: .pointer, point: CGPoint(x: 24, y: 0)))
        try eventTapCheck(f.order == ["input", "input", "input", "input"], "The way made while the person had the computer does not count.")
        _ = f.send(EventTapSample(kind: .pointer, point: CGPoint(x: 26, y: 0)))
        try eventTapCheck(f.order.contains("latch"), "The measure starts where Vector goes on.")
    }
    try test {
        let f = EventTapFixture(); f.cursor = nil; f.start()
        _ = f.send(EventTapSample(kind: .pointer, point: CGPoint(x: 1, y: 1)))
        try eventTapCheck(f.order == ["latch", "release", "input"] && f.events[0].value.objectValue?["dx"] == nil, "Unknown logical displacement must conservatively pause.")
    }
    try test {
        for kind in [EventTapKind.click, .scroll, .flagsChanged, .keyUp] {
            let f = EventTapFixture(); f.start(); _ = f.send(EventTapSample(kind: kind))
            try eventTapCheck(f.order == ["latch", "release", "input"], "Every non-motion physical input category pauses a working foreground run.")
        }
    }
    try test {
        let f = EventTapFixture(); f.start()
        try eventTapCheck(f.send(f.escape()), "Accepted genuine Escape down must be consumed.")
        try eventTapCheck(f.order == ["halt", "release", "stop"], "Escape must halt and release before Stop publication.")
        try eventTapCheck(f.send(f.escape(repeated: true)) && f.events.count == 1, "A consumed physical press owns its repeats without duplicate Stop.")
        try eventTapCheck(f.send(f.escape(.keyUp)) && !f.send(f.escape(.keyUp)), "Only the matching consumed press owns one up.")
    }
    try test {
        let f = EventTapFixture(); f.start(); _ = f.send(f.escape())
        try eventTapCheck(!f.send(f.escape(.keyUp, source: 44)), "A foreign source up cannot be consumed for another press.")
        try eventTapCheck(f.send(f.escape(.keyUp)), "Foreign up must not retire the actual consumed press.")
    }
    try test {
        let f = EventTapFixture(); f.start(); _ = f.send(f.escape())
        f.fresh(mode: "background", esc: false)
        try eventTapCheck(!f.send(f.escape()) && !f.send(f.escape(.keyUp)), "A successor's fresh unrelated Escape down/up must pass through.")
    }
    try test {
        let f = EventTapFixture(); f.start(); f.accept = false
        try eventTapCheck(!f.send(f.escape()) && !f.send(f.escape(.keyUp)), "Rejected exact-session Stop must never consume a new press.")
        try eventTapCheck(f.events.isEmpty, "Rejected events cannot reach a successor.")
    }
    try test {
        let f = EventTapFixture(); f.start()
        f.beforeStop = { f.current?.observationEpoch = UUID() }
        try eventTapCheck(!f.send(f.escape()) && f.events.isEmpty, "Phase retirement between observation and Stop prevents consumption/publication.")
    }
    try test {
        let f = EventTapFixture(); f.start()
        f.beforeInput = { f.current?.observationEpoch = UUID() }
        _ = f.send(EventTapSample(kind: .keyDown, keyCode: 0))
        try eventTapCheck(f.events.isEmpty && f.order.isEmpty, "Exact-session input callback rejects a retired observation.")
    }
    try test {
        for mode in ["foreground", "background"] {
            let f = EventTapFixture(); f.current?.mode = mode; f.current?.paused = true; f.current?.escStops = false; f.start()
            let flags = CGEventFlags.maskCommand.rawValue | CGEventFlags.maskShift.rawValue
            try eventTapCheck(!f.send(f.escape(flags: flags)), "Stop chord observation does not reserve a background or paused key.")
            try eventTapCheck(f.events.last?.value.objectValue?["by"] == .string("chord"), "Configured chord stops in every session phase.")
        }
    }
    try test {
        let f = EventTapFixture(); f.current?.mode = "background"; f.current?.escStops = true; f.start()
        try eventTapCheck(!f.send(f.escape()), "Background Escape must pass even if a stale Esc setting is true.")
        _ = f.send(EventTapSample(kind: .keyDown, targetPID: 101, keyCode: 0))
        try eventTapCheck(!f.order.contains("latch") && f.events.count == 2, "Background physical presence remains observable without foreground takeover.")
    }
    try test {
        let f = EventTapFixture(); f.current?.escStops = false; f.start()
        _ = f.send(EventTapSample(kind: .click))
        try eventTapCheck(f.order == ["input"], "Nonworking foreground phases do not acquire physical takeover.")
    }
    try test {
        let f = EventTapFixture(); f.installed = false; f.enabled = false; f.start()
        try eventTapCheck(!f.monitor.status().enabled && !f.send(f.escape()) && f.events.isEmpty, "Denied installation cannot claim availability or consume input.")
        f.installed = true; f.enabled = true; f.monitor.recover()
        try eventTapCheck(f.recovery == 1 && f.monitor.status().enabled, "Recovery reports actual injected state.")
    }
    try test {
        let f = EventTapFixture(); f.start(); _ = f.send(f.escape())
        f.changed?(EventTapStatus(generation: 1, installed: true, enabled: false))
        f.monitor.recover()
        try eventTapCheck(!f.send(f.escape(.keyUp)), "Tap discontinuity retires unknown physical-press continuity.")
        f.monitor.probe(challenge: 81)
        try eventTapCheck(f.statuses.last?.challenge == 81 && f.statuses.last?.enabled == true, "Loop challenge replies retain actual generation and availability.")
    }
    try test {
        let f = EventTapFixture(); f.start()
        f.changed?(EventTapStatus(generation: 2, installed: true, enabled: true))
        f.changed?(EventTapStatus(generation: 1, installed: false, enabled: false, challenge: 7))
        try eventTapCheck(f.monitor.status().generation == 2 && f.monitor.status().enabled, "Old installation status cannot replace successor state.")
        f.monitor.close(); let count = f.statuses.count
        f.monitor.recover(); f.monitor.probe(challenge: 9); _ = f.send(f.escape())
        try eventTapCheck(f.statuses.count == count && !f.monitor.status().enabled && f.events.isEmpty, "Close revokes callbacks and prevents recovery from reopening authority.")
    }
    try test {
        let f = EventTapFixture(); f.queued = true; f.start()
        f.fresh(mode: "background", esc: false)
        let tasks = f.tasks; f.tasks.removeAll(); tasks.forEach { $0() }
        _ = f.send(EventTapSample(kind: .pointer, point: CGPoint(x: 1, y: 0)))
        try eventTapCheck(f.order == ["input"], "Queued configuration cannot restore a retired working phase.")
    }
    try test {
        let command = CGEventFlags.maskCommand.rawValue, shift = CGEventFlags.maskShift.rawValue
        let physical = EventTapChord.parse("Shift+Command+Q", layout: "azerty-measured", code: EventTapFixture.code)
        try eventTapCheck(physical?.code == 12 && physical?.flags == (command | shift), "Recorded letters preserve physical key positions across non-US layouts.")
        try eventTapCheck(EventTapChord.parse("Control+Alt+Shift+Escape", layout: "portable", code: EventTapFixture.code) != nil, "Portable chord observation is separate from OS shortcut registration policy.")
        for invalid in ["Command+Escape", "Command+Command+Escape", "Command+Shift+", "Command+Shift+A+Q", "Other", "Command+Shift+Ж"] {
            try eventTapCheck(EventTapChord.parse(invalid, layout: "synthetic", code: EventTapFixture.code) == nil, "Malformed chord must not invent a key mapping.")
        }
    }
    try test {
        let f = EventTapFixture(); f.start()
        f.afterSnapshot = {
            f.afterSnapshot = nil
            f.fresh()
        }
        _ = f.send(EventTapSample(kind: .pointer, point: CGPoint(x: 100, y: 0)))
        try eventTapCheck(f.events.isEmpty, "A phase hook between snapshot and reducer must reject the old event without mutating successor state.")
        _ = f.send(EventTapSample(kind: .pointer, point: CGPoint(x: 1, y: 0)))
        try eventTapCheck(f.order == ["input"], "A retired event must not poison the successor logical baseline.")
    }
    try test {
        let f = EventTapFixture(); f.start(); _ = f.send(f.escape())
        f.fresh(mode: "background", esc: false)
        try eventTapCheck(!f.send(f.escape(.keyUp)), "A successor authority must not inherit an isolated Escape up from retired authority.")
    }
    try test {
        let f = EventTapFixture(); f.start()
        let heldOSModifiers = CGEventFlags.maskCommand.rawValue | CGEventFlags.maskAlternate.rawValue
        try eventTapCheck(!f.send(f.escape(flags: heldOSModifiers)), "A reserved modified Escape must remain available to macOS when modifiers were already held.")
        try eventTapCheck(f.order == ["latch", "release", "input"] && f.events[0].value.objectValue?["kind"] == .string("key"), "Modified Escape is ordinary physical takeover when it is not the configured chord.")
    }
    try test {
        let command = CGEventFlags.maskCommand.rawValue, shift = CGEventFlags.maskShift.rawValue
        for spelling in ["Command+Shift+Minus", "Command+Shift+-"] {
            let binding = EventTapChord.parse(spelling, layout: "synthetic", code: EventTapFixture.code, resolve: EventTapFixture.punctuation)
            try eventTapCheck(binding?.code == 27 && binding?.flags == (command | shift), "Minus aliases preserve explicit modifiers and measured punctuation mapping.")
        }
        let plus = EventTapChord.parse("Command+Control+Plus", layout: "synthetic", code: EventTapFixture.code, resolve: EventTapFixture.punctuation)
        try eventTapCheck(plus?.code == 24 && plus?.flags == (command | CGEventFlags.maskControl.rawValue | shift), "Plus retains actual layout-required Shift.")
        let f = EventTapFixture(); f.withChord("Command+Shift+Plus"); f.start()
        _ = f.send(EventTapSample(kind: .keyDown, keyCode: 24, flags: command | shift))
        try eventTapCheck(f.events.last?.value.objectValue?["by"] == .string("chord"), "A valid punctuation chord must reach native Stop observation.")
    }
    try test {
        let f = EventTapFixture(); f.queued = true; f.start()
        try eventTapCheck(f.monitor.status().enabled && !f.monitor.status().bindingReady, "A healthy installed tap cannot stand in for completed chord binding.")
        let tasks = f.tasks; f.tasks.removeAll(); tasks.forEach { $0() }
        try eventTapCheck(f.monitor.status().bindingReady && f.monitor.status().bindingEpoch == f.current?.observationEpoch, "Completed binding must name the actual captured epoch.")
        f.withChord("Other"); f.monitor.refreshSession()
        let next = f.tasks; f.tasks.removeAll(); next.forEach { $0() }
        try eventTapCheck(f.monitor.status().enabled && !f.monitor.status().bindingReady, "Unsupported configured chord cannot report detection readiness.")
        f.withChord("Command+Shift+Escape"); f.queued = false; f.monitor.refreshSession()
        f.monitor.probe(challenge: 91)
        try eventTapCheck(f.monitor.status().bindingReady && f.monitor.status().challenge == 91, "A fresh accepted configuration and loop probe can recover without input or prompts.")
    }
    try test {
        try eventTapCheck(EventTapChord.parse("Command+Alt+Escape", layout: "synthetic", code: EventTapFixture.code) == nil, "Even private configuration cannot reserve Force Quit as a helper stop chord.")
    }
    try test {
        let f = EventTapFixture(); f.start(); f.keyboardAvailable = false
        f.monitor.probe(challenge: 101)
        try eventTapCheck(f.monitor.status().enabled && !f.monitor.status().bindingReady, "Loop liveness must not preserve an unavailable current keyboard binding.")
        f.keyboardAvailable = true; f.monitor.probe(challenge: 102)
        try eventTapCheck(f.monitor.status().bindingReady && f.monitor.status().bindingEpoch == f.current?.observationEpoch, "A valid measured binding can recover on a later real loop probe.")
        f.withChord("Command+Shift+Q"); f.monitor.refreshSession(); f.keyboardAvailable = false
        _ = f.send(EventTapSample(kind: .keyDown, keyCode: 12, flags: CGEventFlags.maskCommand.rawValue | CGEventFlags.maskShift.rawValue))
        try eventTapCheck(!f.monitor.status().bindingReady, "A fresh stop-key binding failure must immediately invalidate advertised binding health.")
    }
    try test {
        let f = EventTapFixture(); f.withChord("Command+Shift+Plus"); f.start()
        f.layoutName = "changed-measured-layout"; f.punctuationOffset = 6
        _ = f.send(EventTapSample(kind: .keyDown, keyCode: 30, flags: CGEventFlags.maskCommand.rawValue | CGEventFlags.maskShift.rawValue))
        try eventTapCheck(f.events.last?.value.objectValue?["by"] == .string("chord"), "A layout-dependent punctuation chord must resolve its new actual code before matching.")
    }
    try test {
        let f = EventTapFixture()
        let declared = ["userInput.detect": true, "stop.esc": true, "stop.chord": true]
        try eventTapCheck(!f.monitor.status().installed && f.monitor.features() == declared, "The first hello must name detection and Stop before the tap is installed or permission is granted.")
        f.start(); f.monitor.close()
        try eventTapCheck(!f.monitor.status().enabled && f.monitor.features() == declared, "Declared features are facts about the build and cannot stand in for live detection.")
    }
    try test {
        let f = EventTapNativeFixture(); f.start(); f.native.recover(); f.notice?(); f.native.recover(); f.native.bind(nil)
        try eventTapCheck(f.loopRuns && f.ports.isEmpty && f.checks.isEmpty, "Without a task no tap is made, whatever is asked or switched.")
        let task = UUID(); f.native.bind(task); f.native.bind(task); f.native.recover()
        try eventTapCheck(f.ports.count == 1 && f.standing == 1 && f.statuses.last?.enabled == true, "A task gets exactly one tap, and a notice before it does not count.")
        f.native.bind(UUID())
        try eventTapCheck(f.ports.count == 1 && f.standing == 1, "A task that follows at once keeps the working tap.")
        let before = f.statuses.last!.generation; f.order = []
        f.native.bind(nil)
        try eventTapCheck(f.ports[0].ended == 1 && f.order == ["end", "gone"] && f.checks.isEmpty, "The end of the task ends the tap first and tells of it afterwards.")
        try eventTapCheck(f.statuses.last!.generation > before && f.statuses.last!.enabled == false, "The end is a state of its own, so no older answer can stand for it.")
    }
    try test {
        let f = EventTapNativeFixture(); f.start(); f.native.bind(UUID())
        let questions = f.questions; f.order = []
        f.notice?(); f.notice?()
        try eventTapCheck(f.ports[0].ended == 1 && f.order == ["end", "gone"] && f.questions == questions, "The notice ends the tap once and asks nothing, although macOS still answers yes.")
        for _ in 0..<20 { f.native.recover(); f.check(100); f.check(250); f.clock += 10_000_000_000 }
        try eventTapCheck(f.ports.count == 1, "Nothing brings a tap back for the task that lost it.")
        f.native.bind(UUID())
        try eventTapCheck(f.ports.count == 2 && f.standing == 1 && f.statuses.last?.enabled == true, "The next task may have a new one.")
    }
    try test {
        let f = EventTapNativeFixture(); f.start(); f.native.bind(UUID())
        f.check(250)
        try eventTapCheck(f.standing == 1, "The check leaves a rightful tap alone.")
        f.rights = EventTapRights(accessibility: false, postEvent: true); f.check(250); f.native.recover()
        try eventTapCheck(f.standing == 0 && f.ports.count == 1, "A lost Accessibility right ends the tap even when no notice came.")
        f.rights = EventTapRights(accessibility: true, postEvent: true); f.native.bind(UUID())
        f.rights = EventTapRights(accessibility: true, postEvent: false); f.check(250)
        try eventTapCheck(f.standing == 0 && f.ports.count == 2, "So does the right to send events, which macOS takes away together with it.")
        f.native.bind(UUID()); f.check(250)
        try eventTapCheck(f.standing == 1, "A right that was missing from the start is no loss.")
        f.rights = EventTapRights(accessibility: true, postEvent: true); f.allowed = false; f.check(250); f.native.recover()
        try eventTapCheck(f.standing == 0 && f.ports.count == 3 && f.native.ending() == "refused", "When macOS refuses a new tap the right is gone, although every answer still says yes.")
    }
    try test {
        let f = EventTapNativeFixture(); f.rights = EventTapRights(accessibility: false, postEvent: false); f.start(); f.native.bind(UUID())
        try eventTapCheck(f.ports.isEmpty && f.statuses.last?.installed == false, "Without the right no tap is made and none is claimed.")
        f.rights = EventTapRights(accessibility: true, postEvent: true); f.native.recover()
        try eventTapCheck(f.standing == 1, "A right that macOS answers late still counts for the task that waits for it.")
        let deaf = EventTapNativeFixture(); deaf.noticeWorks = false; deaf.start(); deaf.native.bind(UUID()); deaf.native.recover()
        try eventTapCheck(deaf.ports.isEmpty, "Without the notice that takes a tap down there is no tap.")
    }
    try test {
        let f = EventTapNativeFixture(); f.start(); f.native.bind(UUID())
        f.ports[0].working = false; f.native.renew()
        try eventTapCheck(f.ports[0].ended == 1 && f.ports.count == 2 && f.standing == 1, "A tap that macOS switched off ends, and one new tap follows.")
        f.clock += 59_000_000_000; f.native.renew(); f.native.recover()
        try eventTapCheck(f.ports.count == 2 && f.standing == 0, "The second time within a minute there is none until the next task.")
        f.native.bind(UUID()); f.native.renew()
        try eventTapCheck(f.ports.count == 4 && f.standing == 1, "The next task starts afresh.")
        f.clock += 60_000_000_000; f.ports[3].working = false; f.native.recover()
        try eventTapCheck(f.ports[3].ended == 1 && f.ports.count == 5 && f.standing == 1, "After a quiet minute a new one may follow again, and asking for recovery never switches the old one on.")
    }
    try test {
        let f = EventTapNativeFixture(); f.queued = true; f.start(); f.native.bind(UUID()); f.drain()
        let sample = EventTapSample(kind: .keyDown, keyCode: 0)
        f.onEvent = { f.clock += 500_000_000; f.check(100) }
        _ = f.native.answer(sample)
        try eventTapCheck(f.standing == 1, "An answer within half a second is in time.")
        f.onEvent = { f.clock += 500_000_001; f.check(100); f.order.append("still held") }
        f.order = []; _ = f.native.answer(sample)
        try eventTapCheck(f.order == ["end", "gone", "still held"], "An event held for longer ends the tap while the answer is still missing.")
        f.drain()
        try eventTapCheck(f.ports.count == 2 && f.standing == 1, "One new tap follows once the loop is free again.")
        f.clock += 5_000_000_000; f.check(100)
        try eventTapCheck(f.standing == 1, "Time without an event is not held against the tap.")
        f.native.execute { f.clock += 500_000_001; f.check(100) }; f.drain()
        try eventTapCheck(f.standing == 0, "Other work that occupies the loop holds events back just the same.")
    }
    try test {
        let f = EventTapNativeFixture(); f.start(); f.native.bind(UUID())
        f.onEvent = { f.native.close(); f.order.append("still held") }
        f.order = []
        try eventTapCheck(!f.native.answer(EventTapSample(kind: .keyDown, keyCode: 53)) && f.order == ["end", "still held"],
            "Closing never waits for a held event, and the event passes through.")
        f.native.close(); f.native.bind(UUID()); f.native.recover(); f.native.renew()
        try eventTapCheck(f.ports.count == 1 && f.ports[0].ended == 1 && !f.loopRuns && f.notice == nil && f.checks.isEmpty, "Closed stays closed.")
    }
    try test {
        for interruption in ["notice", "end", "close"] {
            let f = EventTapNativeFixture(); f.start()
            f.onCreate = { if interruption == "notice" { f.notice?() } else if interruption == "end" { f.native.bind(nil) } else { f.native.close() } }
            f.native.bind(UUID())
            try eventTapCheck(f.ports.count == 1 && f.standing == 0 && f.checks.isEmpty && !f.order.contains("there"),
                "A tap that is no longer wanted when macOS hands it over ends at once and is never claimed.")
        }
    }
    try test {
        let f = EventTapNativeFixture(); f.start(); f.native.bind(UUID())
        f.onEnd = { f.check(2000) }; f.native.bind(nil)
        try eventTapCheck(f.exits == 1, "When macOS does not take the tap back within two seconds, the end of the process does it.")
        f.onEnd = nil; f.native.bind(UUID()); f.native.bind(nil); f.check(2000)
        try eventTapCheck(f.exits == 1 && f.checks.isEmpty, "A tap that ended in time leaves the process alone.")
    }
    try test {
        let f = EventTapFixture(), tap = EventTapNativeFixture(), begun = f.current
        f.current = nil; f.backend = tap.backend; f.start()
        try eventTapCheck(tap.ports.isEmpty && !f.monitor.status().installed, "A helper without a task has no tap.")
        f.current = begun; f.monitor.refreshSession()
        try eventTapCheck(tap.standing == 1 && f.monitor.status().enabled && f.monitor.status().bindingReady, "The task's begin makes one.")
        let sent = f.monitor.handle(EventTapSample(kind: .pointer, point: CGPoint(x: 1, y: 0)))
        try eventTapCheck(!sent && f.order == ["input"], "The new tap measures from where the task began, so a tremble takes nothing over.")
        f.fresh(mode: "background", esc: false); f.fresh()
        try eventTapCheck(tap.ports.count == 1 && tap.standing == 1, "A change within the task keeps the tap.")
        f.current = nil; f.monitor.refreshSession()
        try eventTapCheck(tap.standing == 0 && !f.monitor.status().installed, "The task's end takes it down.")
        f.monitor.recover()
        try eventTapCheck(tap.ports.count == 1, "Recovery makes none without a task.")
    }
    try test {
        let f = EventTapFixture(), tap = EventTapNativeFixture()
        f.backend = tap.backend; f.start(); tap.queued = true
        f.current = nil; f.monitor.refreshSession()
        try eventTapCheck(tap.standing == 0, "The task's end takes the tap down although the loop is busy.")
        let g = EventTapFixture(), last = EventTapNativeFixture()
        g.backend = last.backend; g.start(); g.monitor.release()
        try eventTapCheck(last.standing == 0 && !last.loopRuns, "The end of the process can give input back before anything else.")
    }
    return groups
}
