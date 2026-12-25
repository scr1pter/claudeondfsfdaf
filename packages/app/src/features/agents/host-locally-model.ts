import { ExternalAgent } from "@vectordevai/schema/external-agent"

/* What the Host locally launcher shows for each coding agent in the catalog: its status on this computer and the copy
   around starting, signing in to and installing it. Everything here is derived from the catalog and
   desktop's detection; nothing reads the agents' own files. */

/** A row's status. "checking" is the first detection still running; "unknown" is an agent Vector cannot read the
    sign-in of, or one this desktop build does not detect yet. */
export type HostState = ExternalAgent.State | "checking"

export const STATUS_LABEL: Record<HostState, string> = {
  ready: "Ready",
  "signed-out": "Signed out",
  "not-installed": "Not installed",
  checking: "Checking",
  unknown: "Unknown",
}

export type HostRow = {
  agent: ExternalAgent.Agent
  state: HostState
  detection?: ExternalAgent.Detection
}

/** Every catalog agent in the catalog's order, with what desktop detected for it. */
export function hostRows(detections: readonly ExternalAgent.Detection[], checking: boolean): HostRow[] {
  return ExternalAgent.catalog.map((agent) => {
    const detection = detections.find((item) => item.id === agent.id)
    return { agent, detection, state: hostState(detection, checking) }
  })
}

/** A refresh keeps showing the last known state; only an agent never detected shows Checking. */
export function hostState(detection: ExternalAgent.Detection | undefined, checking: boolean): HostState {
  if (!detection) return checking ? "checking" : "unknown"
  if ((ExternalAgent.states as readonly string[]).includes(detection.state)) return detection.state
  // Desktop builds from before the shared catalog report only installed and signedIn.
  if (!detection.installed) return "not-installed"
  if (detection.signedIn === false) return "signed-out"
  return detection.signedIn ? "ready" : "unknown"
}

/** Whether Start is offered: the agent is installed, even when Vector cannot tell whether it is signed in. */
export function canStart(row: HostRow) {
  return row.state === "ready" || (row.state === "unknown" && row.detection?.installed === true)
}

/** Rows matching every word of the search, by name, vendor, label, command, status or what the row says (`shown`). */
export function filterHostRows(rows: readonly HostRow[], term: string, shown?: (row: HostRow) => string) {
  const words = term.trim().toLowerCase().split(/\s+/).filter(Boolean)
  if (words.length === 0) return [...rows]
  return rows.filter((row) => {
    const haystack = [
      row.agent.name,
      row.agent.vendor,
      row.agent.label ?? "",
      ...row.agent.binaries.map((binary) => binary.name),
      STATUS_LABEL[row.state],
      shown?.(row) ?? "",
    ]
      .join(" ")
      .toLowerCase()
    return words.every((word) => haystack.includes(word))
  })
}

export function startCopy(agent: ExternalAgent.Agent) {
  const surface = agent.tier === "chat" ? "Vector's chat" : "Vector's terminal"
  return `Runs your installed ${agent.name} in ${surface}, in an isolated copy of the repository.`
}

export const NOTE_LABEL: Record<ExternalAgent.Note["kind"], string> = {
  billing: "Billing",
  terms: "Terms",
  data: "Your data",
  trademark: "Trademark",
  info: "Note",
}

/** Why Host locally starts, prompts and sets up nothing over this connection, or undefined when it may. Its agents run on
    this computer, signed in to the account of the person using it, so they start only from this computer's own Vector
    for its owner: never through a server elsewhere (a remote or SSH host, where the agent would run on that machine),
    and never as a guest of someone's invite, whose agents are theirs. `username` is the one this app connects with;
    an invite's link always signs its guests in as "guest". */
export function hostLocallyRefusal(connection: { local: boolean; username?: string }) {
  if (connection.local && connection.username !== "guest") return undefined
  return HOST_LOCALLY_ELSEWHERE
}

export const HOST_LOCALLY_ELSEWHERE =
  "Coding agents from Host locally run only on this computer, for the person using it. Vector is connected to a server elsewhere or as a guest, so they are off here."

/** Why zero data retention keeps these agents off: it is on, the conversation they would work for began under it, or
    Vector cannot read whether it is on. */
export const HOST_LOCALLY_ZDR = {
  on: "Coding agents from Host locally do not start while zero data retention is on. They would send your prompt and files to their own providers, and Vector can't check an agreement for that.",
  started:
    "Coding agents from Host locally do not start from a conversation that began under zero data retention. They would send your prompt and files to their own providers, and Vector can't check an agreement for that.",
  unread:
    "Coding agents from Host locally do not start until Vector can read whether zero data retention is on. Try again, or restart Vector.",
}

/** Zero data retention's reason to keep these agents off, from what the engine answered (useZdrStatus), or undefined
    when it has none. Desktop asks the engine again before every start and sign-in; this only says so before anyone
    tries. */
export function hostLocallyZdr(zdr: { enabled: boolean | undefined; failed: boolean; started?: boolean }) {
  if (zdr.enabled) return HOST_LOCALLY_ZDR.on
  if (zdr.started) return HOST_LOCALLY_ZDR.started
  if (zdr.enabled === undefined && zdr.failed) return HOST_LOCALLY_ZDR.unread
  return undefined
}

/** The launcher's fine print. Vector names these agents only to say which installed command runs. */
export const HOST_FOOTNOTE =
  "Vector runs each agent's own command and never reads its credentials. Vector is independent and is not affiliated with, endorsed by or sponsored by these companies. Their names are trademarks of their owners."

/** A link from the catalog, only when it is https on one of the agent's own vendor domains. The catalog test holds
    every entry to this; the check here keeps an off-domain link from ever reaching the screen. */
export function vendorLink(agent: ExternalAgent.Agent, raw: string | undefined) {
  if (!raw || !URL.canParse(raw)) return undefined
  const url = new URL(raw)
  if (url.protocol !== "https:") return undefined
  const owned = agent.domains.some((domain) => {
    const [host, ...path] = domain.split("/")
    if (!path.length) return url.hostname === host || url.hostname.endsWith(`.${host}`)
    return url.hostname === host && url.pathname.startsWith(`/${path.join("/")}/`)
  })
  if (!owned) return undefined
  return { href: url.href, label: `${url.hostname}${url.pathname === "/" ? "" : url.pathname}` }
}

/** The model flag a chosen model reaches, as the user would read it (`--model`), for the surface the agent runs on. */
export function modelFlag(agent: ExternalAgent.Agent) {
  const flag = agent.tier === "chat" ? agent.headless?.model : agent.interactive.model
  return flag?.[0]
}

// Desktop refuses any other value before it reaches a command line (MODEL_VALUE_PATTERN in
// packages/desktop/src/main/external-agents.ts): a leading dash would read as a flag, and quotes or shell syntax
// would break the argv. Checking here says so while the user types.
const MODEL_VALUE = /^[A-Za-z0-9][\w.:/@-]{0,127}(?:\[[\w.,=-]{1,128}\])?$/

export function customModelError(value: string) {
  const model = value.trim()
  if (!model || MODEL_VALUE.test(model)) return undefined
  return "Use letters, digits and . _ : / @ - only, starting with a letter or digit."
}

/** The install options to show: desktop's, which carry the launch for the terminal, else the catalog's own commands
    for this platform from an older desktop build that cannot run them. */
export function installOptions(
  agent: ExternalAgent.Agent,
  platform: ExternalAgent.Platform,
  commands: ExternalAgent.Commands | undefined,
): (ExternalAgent.Install & { launch?: ExternalAgent.TerminalLaunch })[] {
  if (commands?.install.length) return [...commands.install]
  return ExternalAgent.installFor(agent, platform)
}
