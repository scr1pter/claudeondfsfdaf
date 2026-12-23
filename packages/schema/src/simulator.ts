export * as Simulator from "./simulator"

import { Schema } from "effect"
import { NonNegativeInt, PositiveInt, optional } from "./schema"

/**
 * Shared shapes for the iOS Simulator (docs/vector/design/signature/build/features/simulator.md, 4.3). The desktop
 * makes them, the engine tool and the app read them; both ends of the engine bridge decode. Sizes and positions are the
 * device's points, never pixels. Names, labels, log lines and build errors come from the project and its app: they are
 * untrusted text.
 */

export const Device = Schema.Struct({
  udid: Schema.String,
  name: Schema.String,
  family: Schema.Literals(["iPhone", "iPad"]),
  /** As people say it: "iOS 27". */
  os: Schema.String,
  state: Schema.Literals(["off", "starting", "on"]),
  width: PositiveInt,
  height: PositiveInt,
})
export type Device = typeof Device.Type

export const Target = Schema.Struct({
  id: Schema.String,
  name: Schema.String,
  kind: Schema.Literals(["xcode", "web"]),
})
export type Target = typeof Target.Type

export const LogLine = Schema.Struct({
  /** Rises by one per device and starts again with a build; a line never changes once it is sent. */
  seq: NonNegativeInt,
  at: Schema.Finite,
  level: Schema.Literals(["info", "warn", "error"]),
  /** The app's name, or "build" for a line of a build. */
  source: Schema.String,
  text: Schema.String,
})
export type LogLine = typeof LogLine.Type

export const Verb = Schema.Literals([
  "list",
  "run",
  "open_url",
  "observe",
  "tap",
  "double_tap",
  "long_press",
  "swipe",
  "type",
  "key",
  "home",
  "rotate",
  "appearance",
  "logs",
  "wait",
  "close",
])
export type Verb = typeof Verb.Type

export const Orientation = Schema.Literals(["portrait", "landscape"])
export type Orientation = typeof Orientation.Type

export const Appearance = Schema.Literals(["light", "dark"])
export type Appearance = typeof Appearance.Type

/** What the agent is doing now; `x` and `y` are where it touches, when it touches. */
export const LeaseStep = Schema.Struct({
  verb: Verb,
  label: optional(Schema.String),
  x: optional(Schema.Finite),
  y: optional(Schema.Finite),
})
export type LeaseStep = typeof LeaseStep.Type

export const Snapshot = Schema.Struct({
  problem: optional(Schema.Literals(["no_xcode", "setup", "no_devices", "failed"])),
  /** Xcode 27 or later, where Device Hub replaces the Simulator app. */
  hub: Schema.Boolean,
  devices: Schema.Array(Device),
  targets: Schema.Array(Target),
  /** The chosen device's udid and the chosen target's id. */
  selected: optional(Schema.String),
  target: optional(Schema.String),
  /** The app open on the chosen device. */
  app: optional(Schema.Struct({ name: Schema.String, bundleID: Schema.String })),
  build: optional(
    Schema.Struct({
      phase: Schema.Literals(["building", "failed"]),
      startedAt: Schema.Finite,
      errors: NonNegativeInt,
    }),
  ),
  /** Who has the device. `sessionID` can be another session's. */
  lease: optional(
    Schema.Struct({
      sessionID: Schema.String,
      control: Schema.Literals(["agent", "person"]),
      step: optional(LeaseStep),
    }),
  ),
  /**
   * `none`: this version cannot touch the screen, so the pane hides Rotate and Home and takes no input. A device that is
   * off keeps the value it will have once it is on.
   */
  touch: Schema.Literals(["none", "preparing", "ready", "failed"]),
  orientation: Orientation,
  appearance: Appearance,
})
export type Snapshot = typeof Snapshot.Type

export const Node = Schema.Struct({
  ref: Schema.String,
  role: Schema.String,
  label: Schema.String,
  value: optional(Schema.String),
  x: Schema.Finite,
  y: Schema.Finite,
  width: Schema.Finite,
  height: Schema.Finite,
  enabled: Schema.Boolean,
  secure: Schema.Boolean,
})
export type Node = typeof Node.Type

export const Observation = Schema.Struct({
  id: Schema.String,
  bundleID: Schema.String,
  width: PositiveInt,
  height: PositiveInt,
  nodes: Schema.Array(Node),
  truncated: Schema.Boolean,
  /** A base64 JPEG, one pixel per point. */
  image: optional(Schema.String),
})
export type Observation = typeof Observation.Type

export const Step = Schema.Union([
  Schema.Struct({ kind: Schema.Literals(["tap", "double", "press"]), x: Schema.Finite, y: Schema.Finite }),
  Schema.Struct({
    kind: Schema.Literal("swipe"),
    x: Schema.Finite,
    y: Schema.Finite,
    toX: Schema.Finite,
    toY: Schema.Finite,
    ms: NonNegativeInt,
  }),
  Schema.Struct({ kind: Schema.Literal("type"), text: Schema.String }),
  Schema.Struct({ kind: Schema.Literal("key"), key: Schema.Literals(["return", "delete"]) }),
  Schema.Struct({ kind: Schema.Literal("home") }),
  Schema.Struct({ kind: Schema.Literal("rotate"), to: Orientation }),
])
export type Step = typeof Step.Type

/** One call of the agent's `simulator` tool, engine to desktop. */
export const Command = Schema.Struct({
  v: Schema.Literal(1),
  sessionID: Schema.String,
  directory: Schema.String,
  action: Verb,
  device: optional(Schema.String),
  target: optional(Schema.String),
  /** The observation a `ref` belongs to. */
  observation: optional(Schema.String),
  ref: optional(Schema.String),
  x: optional(Schema.Finite),
  y: optional(Schema.Finite),
  toX: optional(Schema.Finite),
  toY: optional(Schema.Finite),
  text: optional(Schema.String),
  key: optional(Schema.Literals(["return", "delete"])),
  url: optional(Schema.String),
  value: optional(Schema.String),
  seconds: optional(Schema.Finite),
  image: optional(Schema.Boolean),
})
export type Command = typeof Command.Type

export const Result = Schema.Union([
  Schema.Struct({
    ok: Schema.Literal(true),
    snapshot: Snapshot,
    observation: optional(Observation),
    logs: optional(Schema.Array(LogLine)),
  }),
  Schema.Struct({
    ok: Schema.Literal(false),
    code: Schema.Literals(["unavailable", "busy", "paused", "stale", "refused", "build_failed", "failed"]),
    message: Schema.String,
    observation: optional(Observation),
  }),
])
export type Result = typeof Result.Type
