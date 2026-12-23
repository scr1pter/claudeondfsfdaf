import fs from "fs"
import path from "path"
import { ChildEnvironment } from "@vectordevai/core/child-environment"
import { Global } from "@vectordevai/core/global"
import { ZdrState } from "@/zdr/state"

// Zero data retention for this computer, set as the owner sets it: the `zdr` block of the user's own config file (in the
// preload's temporary config folder), confirmed so that a loosening applies at once. Undefined writes a config without
// the key, which with the owner's confirmation is off.
export function setZdr(zdr?: {
  readonly enabled: boolean
  readonly attested?: readonly unknown[]
  readonly web?: boolean
}) {
  fs.mkdirSync(Global.Path.config, { recursive: true })
  fs.writeFileSync(path.join(Global.Path.config, "vector.json"), JSON.stringify(zdr ? { zdr } : {}))
  ZdrState.refresh()
  return confirmZdr()
}

// The owner confirms what the user's config now says, never the agent: the marker an agent's shell carries is set aside
// for the confirmation alone.
export function confirmZdr() {
  const marker = process.env[ChildEnvironment.AGENT_MARKER]
  delete process.env[ChildEnvironment.AGENT_MARKER]
  const confirmed = ZdrState.confirm()
  if (marker !== undefined) process.env[ChildEnvironment.AGENT_MARKER] = marker
  if ("refused" in confirmed) throw new Error(confirmed.refused)
  return confirmed.policy
}
