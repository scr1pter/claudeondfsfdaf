export * as EgressLine from "./line"

import type { LocalMode } from "@vectordevai/schema/local-mode"

// Which setting a line of the network log belongs to. Vector Local and zero data retention write one log, so every
// reader of it (the routes, the app, the terminal and `vector`) asks here. Pure and browser-safe.

type Line = {
  readonly decision: LocalMode.Decision
  readonly rule: LocalMode.Rule
  readonly settings?: readonly LocalMode.Setting[]
}

/** The settings that were on when the request was decided. A line that names none is Vector Local's alone. */
export function settings(event: Pick<Line, "settings">): readonly LocalMode.Setting[] {
  return event.settings ?? ["local"]
}

/**
 * The settings that decided the request: each one that was on for one that went, and the one that stopped any other.
 * None did when a rule of Vector's own stopped one that zero data retention alone had let go, such as a research
 * browser's.
 */
export function decidedBy(event: Line): readonly LocalMode.Setting[] {
  const on = settings(event)
  if (event.decision === "allow") return on
  if (event.rule === "zero-data-retention") return ["zdr"]
  return on.filter((setting) => setting === "local")
}
