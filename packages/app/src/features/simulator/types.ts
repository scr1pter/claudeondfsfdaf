// The iOS Simulator between the app and the desktop (simulator.md 4.5). The shared shapes are Effect schemas in
// packages/schema/src/simulator.ts, which the engine tool decodes too; what only the renderer and the desktop's main
// process exchange is here. The desktop puts a SimulatorApi at `window.api.simulator`; a browser test puts a fake there.
import type { Simulator } from "@vectordevai/schema/simulator"

export type Appearance = Simulator.Appearance
export type Device = Simulator.Device
export type LeaseStep = Simulator.LeaseStep
export type LogLine = Simulator.LogLine
export type Orientation = Simulator.Orientation
export type Snapshot = Simulator.Snapshot
export type Step = Simulator.Step
export type Target = Simulator.Target

/** One still picture of the screen. `width` and `height` are the JPEG's pixels. */
export type Frame = { seq: number; width: number; height: number; jpeg: Uint8Array }

/** What the person does in the pane. Each acts on the project's chosen device unless it names one. */
export type PersonInput = { sessionID: string; directory: string } & (
  | { do: "select"; device?: string; target?: string }
  | { do: "appearance"; mode: Appearance }
  /** While the agent has the device, a touch cancels its step and takes over first. */
  | { do: "touch"; step: Step }
  | {
      do:
        /** Starts the chosen device, or the last one used. Never builds. */
        | "start"
        | "shutdown"
        | "erase"
        /** Builds the chosen target and opens it. Resolves once the build is under way; the snapshot tells the rest. */
        | "run"
        /** Cancels the build. */
        | "cancel"
        /** Opens the device in the Simulator app, or in Device Hub. */
        | "open_app"
        /** Opens Xcode, where simulators are added. */
        | "manage"
        | "take_over"
        | "give_back"
        /** Ends this session's hold on the device (Stop). */
        | "release"
    }
)

export type SimulatorApi = {
  /** The project's devices, targets and state. `web` is the localhost address Browser has open, if any. */
  snapshot(directory: string, sessionID: string, web?: string): Promise<Snapshot>
  /** Rejects when the desktop could not do it. */
  person(input: PersonInput): Promise<void>
  /** Sends pictures of a device until the returned function is called. The newest picture comes first. */
  watch(udid: string, sink: (frame: Frame) => void): () => void
  /** Something in a snapshot changed: read it again. */
  onChange(cb: () => void): () => void
  /**
   * First the lines kept for each device, oldest first, then each new one. A build's lines have the source "build", and
   * a build starts the device's log again: its first line has a `seq` no higher than the last one sent.
   */
  onLog(cb: (udid: string, line: LogLine) => void): () => void
}
