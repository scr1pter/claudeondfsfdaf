// A simulator for tests and the board gate, in place of the desktop's: no Xcode, no device. The app never imports it.
import type { Device, Frame, LogLine, Orientation, PersonInput, SimulatorApi, Snapshot, Target } from "./types"

/** JSON-safe input for addInitScript. */
export type FakeSimulatorScript = {
  /** A lease with an empty session id belongs to the first session that asks. */
  snapshot: Snapshot
  /** The chosen device's log so far. */
  logs?: LogLine[]
  /** What is on the screen, as base64 JPEGs. Without one no picture arrives. */
  pictures?: Partial<Record<Orientation, { jpeg: string; width: number; height: number }>>
  /** `person` answers with an error for these. */
  refuse?: PersonInput["do"][]
}

export type FakeSimulatorControl = {
  /** Everything the person did, oldest first. */
  calls: PersonInput[]
  snapshot(): Snapshot
  /** Changes the snapshot as the desktop would, and says so. */
  set(patch: Partial<Snapshot>): void
  log(line: LogLine): void
  /** How many pictures are being watched for. */
  watching(): number
}

export type FakeSimulatorWindow = Window & {
  api?: { simulator?: SimulatorApi }
  __vectorSimulator?: FakeSimulatorControl
}

/** Runs in the page before the app does (`page.addInitScript`), so it may use nothing from outside itself. */
export function installFakeSimulator(script: FakeSimulatorScript) {
  const target = window as unknown as FakeSimulatorWindow
  const state = { snapshot: script.snapshot }
  const calls: PersonInput[] = []
  const logs = [...(script.logs ?? [])]
  const changes = new Set<() => void>()
  const sinks = new Map<(frame: Frame) => void, string>()
  const readers = new Set<(udid: string, line: LogLine) => void>()
  const sent = { frames: 0 }

  const chosen = () => state.snapshot.selected ?? state.snapshot.devices[0]?.udid ?? ""
  const picture = () => {
    const file = script.pictures?.[state.snapshot.orientation]
    if (!file) return
    const frame = { width: file.width, height: file.height, jpeg: Uint8Array.from(atob(file.jpeg), (c) => c.charCodeAt(0)) }
    for (const [sink, udid] of sinks) if (udid === chosen()) sink({ ...frame, seq: ++sent.frames })
  }
  const set = (patch: Partial<Snapshot>) => {
    state.snapshot = { ...state.snapshot, ...patch }
    for (const change of changes) change()
  }
  const device = (next: Device["state"]) =>
    state.snapshot.devices.map((item) => (item.udid === chosen() ? { ...item, state: next } : item))
  const lease = (control: "agent" | "person", sessionID: string) => ({ ...state.snapshot.lease, sessionID, control })

  const effect = (input: PersonInput): Partial<Snapshot> | undefined => {
    if (input.do === "select")
      return {
        ...(input.device ? { selected: input.device } : {}),
        ...(input.target ? { target: input.target } : {}),
      }
    if (input.do === "appearance") return { appearance: input.mode }
    if (input.do === "touch")
      return {
        ...(state.snapshot.lease ? { lease: lease("person", input.sessionID) } : {}),
        ...(input.step.kind === "rotate" ? { orientation: input.step.to } : {}),
      }
    if (input.do === "start") return { devices: device("on") }
    if (input.do === "shutdown") return { devices: device("off"), app: undefined, lease: undefined }
    if (input.do === "erase") return { app: undefined }
    if (input.do === "run") return { build: { phase: "building", startedAt: Date.now(), errors: 0 }, app: undefined }
    if (input.do === "cancel") return { build: undefined }
    if (input.do === "take_over") return { lease: lease("person", input.sessionID) }
    if (input.do === "give_back") return { lease: lease("agent", input.sessionID) }
    if (input.do === "release") return { lease: undefined }
  }

  target.__vectorSimulator = {
    calls,
    snapshot: () => state.snapshot,
    set,
    log: (line) => {
      logs.push(line)
      for (const reader of readers) reader(chosen(), line)
    },
    watching: () => sinks.size,
  }
  target.api = {
    ...target.api,
    simulator: {
      snapshot: (_directory, sessionID) => {
        const held = state.snapshot.lease
        if (held && !held.sessionID) state.snapshot = { ...state.snapshot, lease: { ...held, sessionID } }
        return Promise.resolve(structuredClone(state.snapshot))
      },
      person: (input) => {
        calls.push(structuredClone(input))
        if (script.refuse?.includes(input.do)) return Promise.reject(new Error("refused"))
        const patch = effect(input)
        if (patch) set(patch)
        if (input.do === "touch" && input.step.kind === "rotate") picture()
        return Promise.resolve()
      },
      watch: (udid, sink) => {
        sinks.set(sink, udid)
        queueMicrotask(picture)
        return () => void sinks.delete(sink)
      },
      onChange: (cb) => {
        changes.add(cb)
        return () => void changes.delete(cb)
      },
      onLog: (cb) => {
        readers.add(cb)
        for (const line of logs) cb(chosen(), line)
        return () => void readers.delete(cb)
      },
    },
  }
}

/** The boards' three simulators and their one target. */
export const FAKE_DEVICES: Device[] = [
  { udid: "sim-iphone-17-pro", name: "iPhone 17 Pro", family: "iPhone", os: "iOS 27", state: "on", width: 402, height: 874 },
  { udid: "sim-iphone-17", name: "iPhone 17", family: "iPhone", os: "iOS 27", state: "off", width: 402, height: 874 },
  { udid: "sim-ipad-air", name: "iPad Air 11-inch", family: "iPad", os: "iOS 27", state: "off", width: 820, height: 1180 },
]
export const FAKE_TARGETS: Target[] = [{ id: "remote", name: "Vector Remote", kind: "web" }]
