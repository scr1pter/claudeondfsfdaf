// The rows of the Connected tools screen (U31A, SCREENS Connections), built from what the app already reads: the MCP
// servers and the config of the repository, the workflows and learned skills, the desktop's Hands, cloud computer and
// GitHub readers, and the engine's connected members when it lists them. Pure: no Solid, no DOM, no requests.
//
// A row is drawn only for something that is really there. A member of the engine's list that has no row of its own is
// added to its group, so nothing today's Connected tools card lists is missing here.
import type { Connect } from "@vectordevai/schema/connect"
import type { LocalMode } from "@vectordevai/schema/local-mode"
import { LocalPolicy } from "@vectordevai/core/local-mode/policy"
import { destinationLabel, type memberRows } from "@/features/connect/connect-model"
import type { VxsKey } from "../../i18n"

export type Translate = (key: VxsKey, params?: Record<string, string | number>) => string

export const PLACES = ["computer", "actions", "vectorcloud", "remote"] as const
export type ToolPlace = (typeof PLACES)[number]
export const GROUPS = ["agents", "tools", "services", "mcp", "plugins", "workflows"] as const
export type ToolGroup = (typeof GROUPS)[number]
export type ToolState = "ready" | "busy" | "needs" | "unavailable" | "off" | "cantcheck"
export type ToolGlyph = "lens" | "task" | "window" | "hands" | "globe" | "monitor" | "pull" | "mcp" | "plugin" | "brain"

/** What a button does. The screen maps each one to the app's own opener; `target` says which server, job or link. */
export type ToolActionID =
  | "vectorscope"
  | "review"
  | "agents"
  | "browser"
  | "hands-watch"
  | "hands-settings"
  | "cloud-watch"
  | "cloud-morning"
  | "link"
  | "github-agents"
  | "authorize"
  | "workflow"
  | "memory"
  | "why"
  | "allow"

export type ToolAction = {
  id: ToolActionID
  label: string
  /** The accessible name, when the label alone does not say what it acts on. */
  name?: string
  tip?: string
  tint?: boolean
  small?: boolean
  disabled?: boolean
  target?: string
}

export type ToolFact = {
  label: string
  value: string
  mono?: string
  verdict?: "blocking" | "findings" | "clean" | "running"
}
export type ToolNote = { title?: string; text: string; quiet?: boolean }

export type ToolRow = {
  id: string
  group: ToolGroup
  name: string
  glyph: ToolGlyph
  summary: string
  /** Undefined while nothing says where it runs. */
  place?: ToolPlace
  /** The computer's own name, when the engine runs on another one. */
  placeName?: string
  placeTip?: string
  sends: { kind: "chip" | "text" | "none"; text: string; tip?: string; sub?: string }
  state: ToolState
  reason?: string
  actions: ToolAction[]
  /** The MCP server the row's switch turns on and off. */
  toggle?: { server: string; on: boolean }
  /** The account the row's button disconnects, which it asks twice. */
  disconnect?: { provider: AccountSource["provider"]; pending: boolean }
  facts: ToolFact[]
  buttons: ToolAction[]
  notes: ToolNote[]
}

/** A model as people know it, and where it sends the code. */
export type ModelChoice = { name: string; to: Connect.SendsTo }
export type ReviewModel = ModelChoice & { why: "role" | "recent" | "configured" | "provider" }

export type HandsSource = {
  state: ToolState
  reason?: string
  /** The app it works in now. */
  app?: string
  /** The session it works for now. */
  session?: string
  permissions: { screen: string; accessibility: string }
  mode: string
  screenshots: string
  always: readonly string[]
}

export type CloudSource = {
  running: readonly { id: string; title?: string; minutes?: number }[]
  queued: readonly { title?: string; at?: string }[]
  /** The share of this month's cloud computer hours used, 0..1. */
  used?: number
  /** Done by Morning is in the plan. */
  overnight?: boolean
}

export type AutoReviewSource = {
  state: "on" | "asked" | "old" | "missing"
  path: string
  url?: string
}

export type McpSource = {
  name: string
  status: "connected" | "failed" | "needs_auth" | "needs_client_registration" | "disabled"
  error?: string
  type?: "local" | "remote"
  url?: string
  /** Why Vector Local keeps it off (`refusal`). */
  refused?: string
  /** Its sign-in was started and is not finished. */
  signingIn?: boolean
  plugin?: { name: string; token: boolean }
}

/** An account of the person's own that an earlier version connected. Nothing uses it; it is there to disconnect. */
export type AccountSource = {
  provider: "vercel" | "supabase"
  /** Its name on the other side, when the desktop knows it. */
  account?: string
  /** The desktop could not read its connections, so this one may or may not be there. */
  unread?: boolean
  /** It is being disconnected. */
  leaving?: boolean
}

export type WorkflowSource = {
  name: string
  title: string
  description?: string
  source: "repository" | "user"
  issue?: string
  /** The session it runs in now. */
  running?: string
}

export type Sources = {
  now: number
  /** The desktop app; the browser needs it. */
  desktop: boolean
  /** Vector Local's restricted sources by id while it is on; undefined while it is off. */
  local?: Readonly<Record<string, { off: boolean; allowable: boolean }>>
  /** The name of the computer the engine runs on, when it is not this one. */
  engine?: string
  agentModel?: ModelChoice
  reviewModel?: ReviewModel
  /** False until the models are known, so no model yet is not the same as none. */
  modelsRead?: boolean
  /** The engine lists its connected members. */
  connected: boolean
  /** It should list them, but they could not be read. */
  unread?: boolean
  members: ReturnType<typeof memberRows>
  runs: readonly Connect.Run[]
  /** A last review the engine's runs do not know (the dev sample's). */
  lastReview?: { verdict: "blocking" | "findings" | "clean"; minutes: number; about: string; today: number }
  /** The specialists that ship with Vector, by engine id, and which of them are on. */
  specialists?: readonly { id: string; name: string; on: boolean }[]
  research?: { model?: ModelChoice }
  hands?: HandsSource
  cloud?: CloudSource
  autoReview?: AutoReviewSource
  accounts?: readonly AccountSource[]
  mcp: readonly McpSource[]
  workflows: readonly WorkflowSource[]
  /** How many learned skills are in use in this repository. */
  skills?: number
}

/** Where code leaves the computer and the servers a person hosts. */
export const isCloud = (to: Connect.SendsTo | undefined) =>
  to === "vector-codium" || to?.startsWith("provider:") === true

const REFUSED = "Off in Vector Local: "
/** The engine's own no to a remote server, as it says it (packages/engine/src/mcp/index.ts). */
export const refusedServer = (server: Pick<McpSource, "status" | "error">) =>
  server.status === "failed" && server.error?.startsWith(REFUSED) ? server.error.slice(REFUSED.length) : undefined

/**
 * Why Vector Local keeps a remote server off: the engine's own rule, by the server's host, for every request it makes.
 * It is asked here because the engine judges a server again only when it starts one, so its status can be from before
 * Vector Local was switched on or its host was allowed. Without an address what the engine said is all there is.
 */
export function refusal(
  policy: LocalMode.Policy | undefined,
  server: Pick<McpSource, "status" | "error" | "type" | "url">,
) {
  if (!policy?.enabled || server.type === "local") return
  if (!server.url || !URL.canParse(server.url)) return refusedServer(server)
  const verdict = LocalPolicy.decide(policy, { purpose: "mcp", source: "mcp-remote", url: server.url })
  return verdict.decision === "allow" ? undefined : verdict.reason
}

/** A server as Vector Local leaves it now. One it refused before and would let run is off until it is turned on. */
export function underPolicy(policy: LocalMode.Policy | undefined, server: McpSource): McpSource {
  const refused = refusal(policy, server)
  if (refused !== undefined || refusedServer(server) === undefined) return { ...server, refused }
  return { ...server, status: "disabled", error: undefined }
}

export function toolRows(input: Sources, t: Translate): ToolRow[] {
  const taken = new Set<string>()
  const own = [
    vectorscope(input, t, taken),
    specialists(input, t, taken),
    browser(input, t, taken),
    hands(input, t, taken),
    research(input, t, taken),
    cloud(input, t),
    autoReview(input, t),
    ...(input.accounts ?? []).map((item) => account(item, t)),
    ...input.mcp.map((server) => mcp(server, input, t, taken)),
    ...input.workflows.map((item) => workflow(item, input, t, taken)),
    skills(input, t),
  ].filter((row) => row !== undefined)
  const rest = input.members.filter((member) => !taken.has(member.id)).map((member) => memberRow(member, input, t))
  return GROUPS.flatMap((group) => [...own, ...rest].filter((row) => row.group === group))
}

/** What the filter field and the place tabs keep. Every word a row shows counts, as the board's filter does. */
export function visibleRows(
  rows: readonly ToolRow[],
  filter: { place: "all" | ToolPlace; query: string },
  t: Translate,
) {
  const query = filter.query.trim().toLowerCase()
  return rows.filter(
    (row) =>
      (filter.place === "all" || row.place === filter.place) &&
      (!query ||
        [
          row.name,
          row.summary,
          placeText(row, t),
          row.sends.text,
          row.sends.sub ?? "",
          t(`vxs.connections.state.${row.state}`),
          row.reason ?? "",
        ]
          .join(" ")
          .toLowerCase()
          .includes(query)),
  )
}

export function placeText(row: Pick<ToolRow, "place" | "placeName">, t: Translate) {
  return row.placeName ?? (row.place ? t(`vxs.connections.place.${row.place}`) : "")
}

export function placeCounts(rows: readonly ToolRow[]) {
  return {
    all: rows.length,
    ...(Object.fromEntries(PLACES.map((place) => [place, rows.filter((row) => row.place === place).length])) as Record<
      ToolPlace,
      number
    >),
  }
}

/** "4m", "3h", "2d": the time words the sidebar uses. */
export function ago(minutes: number) {
  if (minutes < 1) return "now"
  if (minutes < 60) return `${Math.floor(minutes)}m`
  if (minutes < 60 * 24) return `${Math.floor(minutes / 60)}h`
  return `${Math.floor(minutes / 60 / 24)}d`
}

/** Where reviews send code: the engine's own answer, and until it has one the model Vectorscope would choose. */
export const reviewsGoTo = (input: Pick<Sources, "members" | "reviewModel">) =>
  input.members.find((item) => item.id === "vectorscope")?.sendsTo ?? input.reviewModel?.to

function vectorscope(input: Sources, t: Translate, taken: Set<string>): ToolRow {
  taken.add("vectorscope")
  const member = input.members.find((item) => item.id === "vectorscope")
  const model = input.reviewModel
  const to = reviewsGoTo(input)
  const review = lastReview(input, t)
  const open: ToolAction = {
    id: "vectorscope",
    label: t("vxs.connections.action.open"),
    name: t("vxs.connections.vectorscope.open"),
    tip: t("vxs.connections.vectorscope.open.tip"),
  }
  const refused = !!input.local && isCloud(to)
  const row: ToolRow = {
    id: "vectorscope",
    group: "agents",
    name: t("vxs.connections.vectorscope"),
    glyph: "lens",
    summary: t("vxs.connections.vectorscope.text"),
    ...place(input, t, "computer", member),
    sends: sends(input, to, t, { tip: t("vxs.connections.sends.review") }),
    ...memberState(member, input, t),
    actions: [open],
    facts: [
      ...(model
        ? [
            { label: t("vxs.connections.fact.reviewModel"), value: model.name },
            { label: t("vxs.connections.fact.chosen"), value: t(`vxs.connections.chosen.${model.why}`) },
          ]
        : []),
      ...review,
      input.connected
        ? {
            label: t("vxs.connections.fact.reached"),
            mono: "/vectorscope",
            value: t("vxs.connections.reached.vectorscope"),
          }
        : { label: t("vxs.connections.fact.reached"), value: t("vxs.connections.reached.vectorscope.screen") },
    ],
    buttons: [
      {
        id: "review",
        label: t("vxs.connections.vectorscope.review"),
        tip: refused ? t("vxs.connections.vectorscope.review.model") : t("vxs.connections.vectorscope.review.tip"),
        disabled: refused,
      },
      { ...open, label: t("vxs.connections.vectorscope.open"), name: undefined },
    ],
    notes: [],
  }
  if (row.state === "ready") row.reason = model?.name ?? row.reason
  if (!model && !member && input.modelsRead !== false && !input.unread) {
    row.state = "needs"
    row.reason = t("vxs.connections.vectorscope.noModel")
  }
  if (!refused) return row
  const why = t("vxs.connections.why.review", { model: model?.name ?? destinationLabel(to) })
  return {
    ...row,
    ...refusedByLocal(t),
    // The board keeps Open: the screen still shows what earlier reviews found.
    notes: [{ text: t("vxs.connections.why.models.note", { why }) }],
  }
}

function lastReview(input: Sources, t: Translate): ToolFact[] {
  const label = t("vxs.connections.fact.lastRun")
  const today = t("vxs.connections.fact.runsToday")
  if (input.lastReview)
    return [
      {
        label,
        verdict: input.lastReview.verdict,
        value: `${t("vxs.connections.ago", { time: ago(input.lastReview.minutes) })} · ${input.lastReview.about}`,
      },
      { label: today, value: String(input.lastReview.today) },
    ]
  const reviews = input.runs
    .filter((run) => run.request.to === "vectorscope" && run.request.action === "review")
    .toSorted((a, b) => b.time.created - a.time.created)
  const last = reviews[0]
  if (!last) return []
  const at = last.time.ended ?? last.time.started ?? last.time.created
  const midnight = new Date(input.now).setHours(0, 0, 0, 0)
  const about = reviewTarget(last.request, t)
  const minutes = (input.now - at) / 60_000
  return [
    {
      label,
      verdict: verdictOf(last),
      value: [minutes < 1 ? t("vxs.connections.now") : t("vxs.connections.ago", { time: ago(minutes) }), about]
        .filter(Boolean)
        .join(" · "),
    },
    { label: today, value: String(reviews.filter((run) => run.time.created >= midnight).length) },
  ]
}

function verdictOf(run: Connect.Run): ToolFact["verdict"] {
  if (run.status !== "done") return "running"
  const result = run.result
  if (result?.state !== "completed") return
  if (result.verdict === "blocking" || result.verdict === "findings" || result.verdict === "clean")
    return result.verdict
}

export function reviewTarget(request: Connect.Run["request"], t: Translate) {
  if (request.action !== "review") return ""
  const target = request.target
  if (target.kind === "branch" && target.base) return t("vxs.connections.target.base", { base: target.base })
  return t(`vxs.connections.target.${target.kind}`)
}

function specialists(input: Sources, t: Translate, taken: Set<string>): ToolRow | undefined {
  const all = input.specialists
  if (!all?.length) return
  all.forEach((item) => taken.add(`agent:${item.id}`))
  const on = all.filter((item) => item.on).map((item) => item.name)
  const readOnly = all.some((item) => item.id === "explore") && all.some((item) => item.id === "review")
  return agentModelRow(
    {
      id: "specialists",
      group: "agents",
      name: t("vxs.connections.specialists"),
      glyph: "task",
      summary: (on.length ? on : all.map((item) => item.name)).join(", "),
      ...place(input, t, "computer"),
      sends: sends(input, input.agentModel?.to, t, { tip: t("vxs.connections.sends.agent") }),
      state: on.length ? "ready" : "off",
      reason: on.length
        ? t("vxs.connections.specialists.on", { count: on.length })
        : t("vxs.connections.state.turnedOff"),
      actions: [
        {
          id: "agents",
          label: t("vxs.connections.action.manage"),
          name: t("vxs.connections.specialists.manage.label"),
          tip: t("vxs.connections.specialists.manage.tip"),
        },
      ],
      facts: [
        {
          label: t("vxs.connections.fact.turnedOn"),
          value:
            on.length === all.length
              ? t("vxs.connections.specialists.all", { count: on.length })
              : on.join(", ") || t("vxs.connections.specialists.nobody"),
        },
        ...(readOnly
          ? [{ label: t("vxs.connections.fact.readOnly"), value: t("vxs.connections.specialists.readOnly") }]
          : []),
        { label: t("vxs.connections.fact.model"), value: agentModelText(input, t) },
        { label: t("vxs.connections.fact.ask"), value: t("vxs.connections.specialists.ask") },
      ],
      buttons: [],
      notes: [],
    },
    input,
    "specialists",
    t,
  )
}

function browser(input: Sources, t: Translate, taken: Set<string>): ToolRow {
  taken.add("browser")
  const member = input.members.find((item) => item.id === "browser")
  const usable = member ? member.state === "ready" || member.state === "busy" : input.desktop
  return {
    id: "browser",
    group: "tools",
    name: t("vxs.connections.browser"),
    glyph: "window",
    summary: t("vxs.connections.browser.text"),
    // The browser is the desktop app's own, wherever the engine runs.
    ...place({}, t, "computer", member),
    sends: { kind: "none", text: t("vxs.connections.sends.none") },
    ...(member
      ? memberState(member, input, t)
      : input.desktop
        ? { state: "ready" as const }
        : { state: "unavailable" as const, reason: t("vxs.connections.browser.desktop") }),
    actions: usable
      ? [
          {
            id: "browser",
            label: t("vxs.connections.action.open"),
            name: t("vxs.connections.browser.open.label"),
            tip: t("vxs.connections.browser.open.tip"),
          },
        ]
      : [],
    facts: [{ label: t("vxs.connections.fact.reached"), value: t("vxs.connections.browser.reached") }],
    buttons: [],
    notes: [],
  }
}

function hands(input: Sources, t: Translate, taken: Set<string>): ToolRow | undefined {
  const source = input.hands
  // Without the desktop's own reader the engine's member, when it lists one, keeps its row.
  if (!source) return
  taken.add("computer")
  const watch: ToolAction = {
    id: "hands-watch",
    label: t("vxs.connections.action.watch"),
    name: t("vxs.connections.hands.watch.label"),
    tip: source.app
      ? t("vxs.connections.hands.watch.tip", { app: source.app })
      : t("vxs.connections.hands.watch.tip.any"),
    target: source.session,
  }
  const settings: ToolAction = {
    id: "hands-settings",
    label: t("vxs.connections.hands.settings"),
    tip: t("vxs.connections.hands.settings.tip"),
  }
  // Watch goes to the session it works for, so there is one to go to only while it works.
  const working = source.state === "busy" && !(input.local && isCloud(input.agentModel?.to))
  const setUp = { ...settings, label: t("vxs.connections.action.setUp"), name: t("vxs.connections.hands.settings") }
  return agentModelRow(
    {
      id: "hands",
      group: "tools",
      name: t("vxs.connections.hands"),
      glyph: "hands",
      summary: t("vxs.connections.hands.text"),
      ...place({}, t, "computer"),
      sends: sends(input, input.agentModel?.to, t, {
        tip: t("vxs.connections.sends.agent"),
        sub: t("vxs.connections.sends.screenshots"),
      }),
      state: source.state,
      reason:
        source.state === "busy"
          ? source.app
            ? t("vxs.connections.hands.working", { app: source.app })
            : t("vxs.connections.hands.working.any")
          : source.reason,
      actions: working ? [watch] : source.state === "needs" ? [setUp] : [],
      facts: [
        {
          label: t("vxs.connections.fact.permissions"),
          value: [
            t("vxs.connections.hands.screen", { status: source.permissions.screen }),
            t("vxs.connections.hands.accessibility", { status: source.permissions.accessibility }),
          ].join(" · "),
        },
        { label: t("vxs.connections.fact.mode"), value: source.mode },
        { label: t("vxs.connections.fact.screenshots"), value: source.screenshots },
        {
          label: t("vxs.connections.fact.always"),
          value: source.always.join(", ") || t("vxs.connections.hands.noApps"),
        },
      ],
      buttons: [...(working ? [{ ...watch, name: undefined }] : []), settings],
      notes: [],
    },
    input,
    "hands",
    t,
  )
}

function research(input: Sources, t: Translate, taken: Set<string>): ToolRow | undefined {
  const member = input.members.find((item) => item.id === "research")
  if (!member && !input.research) return
  taken.add("research")
  const model = input.research?.model ?? input.agentModel
  const to = member?.sendsTo ?? model?.to
  const row: ToolRow = {
    id: "research",
    group: "tools",
    name: t("vxs.connections.research"),
    glyph: "globe",
    summary: t("vxs.connections.research.text"),
    ...place(input, t, "computer", member),
    sends: sends(input, to, t, {
      tip: model ? t("vxs.connections.sends.research", { model: model.name }) : undefined,
      sub: t("vxs.connections.sends.reads"),
    }),
    ...memberState(member, input, t),
    actions: [],
    facts: [
      ...(model
        ? [
            {
              label: t("vxs.connections.fact.model"),
              value: t("vxs.connections.research.model", { model: model.name }),
            },
          ]
        : []),
      { label: t("vxs.connections.fact.reads"), value: t("vxs.connections.research.reads") },
      { label: t("vxs.connections.fact.writes"), value: t("vxs.connections.research.writes") },
    ],
    buttons: [],
    notes: [],
  }
  if (!input.local || !isCloud(to)) return row
  return { ...row, ...refusedByLocal(t), notes: refusedNotes("research", model?.name ?? destinationLabel(to), t) }
}

function cloud(input: Sources, t: Translate): ToolRow | undefined {
  const source = input.cloud
  if (!source) return
  const title = (item: { title?: string }) => item.title || t("vxs.connections.cloud.untitled")
  const first = source.running[0]
  const blocked = blockedBy(input, "cloud-computer")
  const watch: ToolAction | undefined = first && {
    id: "cloud-watch",
    label: t("vxs.connections.action.watch"),
    name: t("vxs.connections.cloud.watch.label"),
    tip: t("vxs.connections.cloud.watch.tip", { title: title(first) }),
    target: first.id,
  }
  const counts = [
    ...(source.running.length ? [t("vxs.connections.cloud.running", { count: source.running.length })] : []),
    ...(source.queued.length ? [t("vxs.connections.cloud.queued", { count: source.queued.length })] : []),
  ]
  const line = (...parts: (string | undefined)[]) => parts.filter(Boolean).join(" · ")
  const row: ToolRow = {
    id: "cloud",
    group: "services",
    name: t("vxs.connections.cloud"),
    glyph: "monitor",
    summary: t("vxs.connections.cloud.text"),
    ...place(input, t, "vectorcloud"),
    sends: { kind: "text", text: t("vxs.connections.sends.cloud"), sub: t("vxs.connections.sends.cloud.asks") },
    state: source.running.length ? "busy" : "ready",
    reason: counts.join(" · ") || undefined,
    actions: watch ? [watch] : [],
    facts: [
      ...source.running.map((item) => ({
        label: t("vxs.connections.fact.running"),
        value: line(title(item), item.minutes === undefined ? undefined : ago(item.minutes)),
      })),
      ...source.queued.map((item) => ({
        label: t("vxs.connections.fact.queued"),
        value: line(title(item), item.at),
      })),
      ...(source.used === undefined
        ? []
        : [
            {
              label: t("vxs.connections.fact.month"),
              value: t("vxs.connections.cloud.used", { percent: Math.round(source.used * 100) }),
            },
          ]),
      { label: t("vxs.connections.fact.asks"), value: t("vxs.connections.cloud.asks") },
    ],
    buttons: [
      ...(watch && !blocked ? [{ ...watch, name: undefined }] : []),
      ...(source.overnight
        ? [
            {
              id: "cloud-morning" as const,
              label: t("vxs.connections.cloud.morning"),
              tip: t("vxs.connections.cloud.morning.tip"),
            },
          ]
        : []),
    ],
    notes: [],
  }
  if (!blocked) return row
  return {
    ...row,
    state: "off",
    reason: t("vxs.connections.local.source"),
    actions: localActions("cloud-computer", row.name, blocked.allowable, t),
    notes: [{ title: t("vxs.connections.why.title"), text: t("vxs.connections.why.cloud") }],
  }
}

function autoReview(input: Sources, t: Translate): ToolRow | undefined {
  const source = input.autoReview
  if (!source) return
  const blocked = blockedBy(input, "github")
  const view: ToolAction = {
    id: "link",
    label: t("vxs.connections.autoreview.view"),
    name: t("vxs.connections.autoreview.view.label"),
    tip: t("vxs.connections.autoreview.view.tip", { path: source.path }),
    target: source.url,
  }
  const setUp: ToolAction = {
    id: "github-agents",
    label: t("vxs.connections.action.setUp"),
    name: t("vxs.connections.autoreview.setUp.label"),
    tip: t("vxs.connections.autoreview.setUp.tip"),
  }
  const row: ToolRow = {
    id: "autoreview",
    group: "services",
    name: t("vxs.connections.autoreview"),
    glyph: "pull",
    summary: t("vxs.connections.autoreview.text"),
    ...place(input, t, "actions"),
    sends: { kind: "text", text: t("vxs.connections.sends.workflow", { path: source.path }) },
    ...(
      {
        on: { state: "ready", reason: t("vxs.connections.state.on") },
        asked: { state: "off", reason: t("vxs.connections.autoreview.onlyAsked") },
        old: { state: "ready", reason: t("vxs.connections.autoreview.old") },
        missing: { state: "off", reason: t("vxs.connections.autoreview.notSetUp") },
      } as const
    )[source.state],
    actions: source.state === "on" && source.url ? [view] : source.state === "on" ? [] : [setUp],
    facts: [
      { label: t("vxs.connections.fact.workflow"), value: "", mono: source.path },
      { label: t("vxs.connections.fact.runsOn"), value: t("vxs.connections.autoreview.runsOn") },
      { label: t("vxs.connections.fact.model"), value: t("vxs.connections.autoreview.model") },
    ],
    buttons: [],
    notes: [],
  }
  if (!blocked) return row
  return {
    ...row,
    state: "cantcheck",
    reason: t("vxs.connections.local.github"),
    actions: localActions("github", row.name, blocked.allowable, t),
    notes: [
      { title: t("vxs.connections.why.title"), text: t("vxs.connections.why.github") },
      { text: t("vxs.connections.why.github.note"), quiet: true },
    ],
  }
}

/** Vector has no page to connect one any more, so the row is there only to see it and to disconnect it. */
function account(source: AccountSource, t: Translate): ToolRow {
  const name = t(`vxs.connections.account.${source.provider}`)
  return {
    id: `account:${source.provider}`,
    group: "services",
    name,
    glyph: "globe",
    summary: t("vxs.connections.account.text"),
    place: "remote",
    placeName: t("vxs.connections.account.place"),
    placeTip: t("vxs.connections.place.accounts.tip"),
    sends: { kind: "none", text: t("vxs.connections.sends.none") },
    ...(source.unread
      ? { state: "cantcheck", reason: t("vxs.connections.account.unread") }
      : { state: "ready", reason: source.account ?? t("vxs.connections.state.connected") }),
    actions: [],
    disconnect: { provider: source.provider, pending: source.leaving === true },
    facts: source.account ? [{ label: t("vxs.connections.fact.account"), value: source.account }] : [],
    buttons: [],
    notes: [{ text: t("vxs.connections.account.note", { name }), quiet: true }],
  }
}

function mcp(server: McpSource, input: Sources, t: Translate, taken: Set<string>): ToolRow {
  taken.add(`mcp:${server.name}`)
  const name = server.plugin?.name ?? server.name
  const kind = server.type ? t(`vxs.connections.mcp.${server.type}`) : t("vxs.connections.mcp.configured")
  const asks = server.status === "needs_auth" || server.status === "needs_client_registration"
  const row: ToolRow = {
    id: `mcp:${server.name}`,
    group: server.plugin ? "plugins" : "mcp",
    name,
    glyph: server.plugin ? "plugin" : "mcp",
    summary: server.plugin ? t("vxs.connections.plugin.text") : kind,
    ...place(input, t, server.type === "remote" ? "remote" : server.type && "computer"),
    sends: { kind: "text", text: t("vxs.connections.sends.passes") },
    ...(
      {
        connected: { state: "ready", reason: t("vxs.connections.state.connected") },
        disabled: { state: "off", reason: t("vxs.connections.state.turnedOff") },
        failed: { state: "unavailable", reason: t("vxs.connections.state.failed") },
        needs_auth: {
          state: "needs",
          reason: t(server.signingIn ? "vxs.connections.state.signingIn" : "vxs.connections.state.needsAuth"),
        },
        needs_client_registration: { state: "needs", reason: t("vxs.connections.state.needsRegistration") },
      } as const
    )[server.status],
    actions: asks
      ? [
          {
            id: "authorize",
            label: t("vxs.connections.action.authorize"),
            name: t("vxs.connections.action.authorize.label", { name }),
            tip: t(`vxs.connections.action.authorize.tip.${server.plugin ? "plugin" : "server"}`, { name }),
            tint: true,
            target: server.name,
          },
        ]
      : [],
    ...(asks ? {} : { toggle: { server: server.name, on: server.status === "connected" } }),
    facts: [
      ...(server.plugin
        ? [
            { label: t("vxs.connections.fact.runsAs"), value: t("vxs.connections.plugin.runsAs") },
            ...(server.plugin.token
              ? [{ label: t("vxs.connections.fact.token"), value: t("vxs.connections.plugin.token") }]
              : []),
            { label: t("vxs.connections.fact.managed"), value: t("vxs.connections.plugin.managed") },
          ]
        : [
            { label: t("vxs.connections.fact.kind"), value: kind },
            { label: t("vxs.connections.fact.scope"), value: t("vxs.connections.scope.repository") },
            { label: t("vxs.connections.fact.managed"), value: t("vxs.connections.mcp.managed") },
          ]),
      // Under Vector Local the notes say why it is off.
      ...(server.error && server.refused === undefined
        ? [{ label: t("vxs.connections.fact.error"), value: server.error }]
        : []),
    ],
    buttons: [],
    notes: [],
  }
  if (server.refused === undefined) return row
  return {
    ...row,
    state: "off",
    reason: t("vxs.connections.local.source"),
    toggle: undefined,
    // An entry that names other hosts does not cover this one, and Always allow covers them all.
    actions: localActions("mcp-remote", name, input.local?.["mcp-remote"]?.allowable === true, t),
    notes: [{ title: t("vxs.connections.why.title"), text: t("vxs.connections.why.mcp", { name }) }],
  }
}

function workflow(item: WorkflowSource, input: Sources, t: Translate, taken: Set<string>): ToolRow {
  taken.add(`workflow:${item.name}`)
  return agentModelRow(
    {
      id: `workflow:${item.name}`,
      group: "workflows",
      name: item.title,
      glyph: "task",
      summary: t(`vxs.connections.workflow.${item.source}`),
      ...place(input, t, "computer"),
      sends: sends(input, input.agentModel?.to, t, { tip: t("vxs.connections.sends.agent") }),
      ...(item.running
        ? { state: "busy" as const, reason: t("vxs.connections.workflow.running", { title: item.running }) }
        : item.issue
          ? {
              state: "unavailable" as const,
              reason: t("vxs.connections.workflow.invalid", { message: item.issue }),
            }
          : { state: "ready" as const }),
      actions: item.issue
        ? []
        : [
            {
              id: "workflow",
              label: t("vxs.connections.workflow.run"),
              name: t("vxs.connections.workflow.run.label", { name: item.title }),
              tip: t("vxs.connections.workflow.run.tip"),
              target: item.name,
            },
          ],
      facts: [
        { label: t("vxs.connections.fact.savedIn"), value: t(`vxs.connections.workflow.savedIn.${item.source}`) },
        ...(item.description ? [{ label: t("vxs.connections.fact.about"), value: item.description }] : []),
        ...(item.running ? [{ label: t("vxs.connections.fact.runningIn"), value: item.running }] : []),
      ],
      buttons: [],
      notes: [],
    },
    input,
    "workflow",
    t,
  )
}

function skills(input: Sources, t: Translate): ToolRow | undefined {
  const count = input.skills
  if (!count) return
  const one = count === 1
  return {
    id: "skills",
    group: "workflows",
    name: t("vxs.connections.skills"),
    glyph: "brain",
    summary: one ? t("vxs.connections.skills.text.one") : t("vxs.connections.skills.text", { count }),
    ...place(input, t, "computer"),
    sends: { kind: "none", text: t("vxs.connections.sends.none") },
    state: "ready",
    actions: [
      {
        id: "memory",
        label: t("vxs.connections.skills.open"),
        name: t("vxs.connections.skills.open.label"),
        tip: t("vxs.connections.skills.open.tip"),
      },
    ],
    facts: [
      {
        label: t("vxs.connections.fact.learned"),
        value: one ? t("vxs.connections.skills.learned.one") : t("vxs.connections.skills.learned", { count }),
      },
      { label: t("vxs.connections.fact.keptIn"), value: t("vxs.connections.skills.keptIn") },
      { label: t("vxs.connections.fact.usedBy"), value: t("vxs.connections.skills.usedBy") },
    ],
    buttons: [],
    notes: [],
  }
}

const MEMBER_GROUP: Record<Connect.Member["kind"], ToolGroup> = {
  agent: "agents",
  helper: "tools",
  runtime: "tools",
  tool: "tools",
  service: "services",
  mcp: "mcp",
  workflow: "workflows",
  skill: "workflows",
}
const MEMBER_GLYPH: Record<Connect.Member["kind"], ToolGlyph> = {
  agent: "task",
  helper: "task",
  runtime: "task",
  tool: "window",
  service: "monitor",
  mcp: "mcp",
  workflow: "task",
  skill: "brain",
}

/** A member the engine or the desktop lists that has no row of its own: what today's card says about it, as a row. */
function memberRow(member: Sources["members"][number], input: Sources, t: Translate): ToolRow {
  const external = member.id.startsWith("external:")
  const to = member.sendsTo
  const row: ToolRow = {
    id: member.id,
    group: MEMBER_GROUP[member.kind],
    name: member.title,
    glyph: member.id === "github-agent" ? "pull" : member.id === "computer" ? "hands" : MEMBER_GLYPH[member.kind],
    summary: member.summary,
    ...place(input, t, "computer", member),
    sends: external ? { kind: "text", text: t("vxs.connections.sends.external") } : sends(input, to, t, {}),
    ...memberState(member, input, t),
    actions: [],
    facts: [
      ...(member.summary ? [{ label: t("vxs.connections.fact.about"), value: member.summary }] : []),
      {
        label: t("vxs.connections.fact.reached"),
        value:
          member.reach === "connect" || member.reach === "ui" || member.reach === "none"
            ? t(`vxs.connections.member.reach.${member.reach}`)
            : t("vxs.connections.member.reach.tool", { reach: member.reach }),
      },
    ],
    buttons: [],
    notes: [],
  }
  // The engine already reads its members with Vector Local applied; only one it still calls ready is refused here.
  if (!input.local || !isCloud(to) || row.state !== "ready") return row
  return {
    ...row,
    ...refusedByLocal(t),
    notes: [
      {
        title: t("vxs.connections.why.title"),
        text: t("vxs.connections.why.models", {
          why: t("vxs.connections.why.member", { destination: destinationLabel(to, member.place) }),
        }),
      },
    ],
  }
}

function place(
  input: Pick<Sources, "engine">,
  t: Translate,
  fallback: ToolPlace | undefined,
  member?: Pick<Connect.Member, "id" | "place">,
): Pick<ToolRow, "place" | "placeName" | "placeTip"> {
  if (member?.id === "github-agent") return { place: "actions", placeTip: t("vxs.connections.place.actions.tip") }
  if (member?.place === "vector-cloud")
    return { place: "vectorcloud", placeTip: t("vxs.connections.place.vectorcloud.tip") }
  if (member?.place === "your-cloud") return { place: "remote", placeTip: t("vxs.connections.place.accounts.tip") }
  const at = member ? "computer" : fallback
  if (!at) return {}
  // What the engine runs is on the engine's computer. What the desktop found runs here.
  if (at === "computer" && input.engine && !member?.id.startsWith("external:"))
    return {
      place: "remote",
      placeName: input.engine,
      placeTip: t("vxs.connections.place.engine.tip", { name: input.engine }),
    }
  return { place: at, placeTip: t(`vxs.connections.place.${at}.tip`) }
}

function memberState(member: Sources["members"][number] | undefined, input: Sources, t: Translate) {
  if (!member) return { state: (input.unread ? "cantcheck" : "ready") as ToolState }
  if (member.state === "not-installed")
    return { state: "unavailable" as ToolState, reason: member.reason ?? t("vxs.connections.state.notInstalled") }
  return { state: member.state as ToolState, reason: member.reason }
}

function sends(
  input: Pick<Sources, "engine">,
  to: Connect.SendsTo | undefined,
  t: Translate,
  rest: { tip?: string; sub?: string },
): ToolRow["sends"] {
  if (to === "vector-codium") return { kind: "chip", text: t("vxs.connections.sends.codium"), ...rest }
  // The engine's own computer, which is not this one when it has a name.
  const text = to === "this-computer" && input.engine ? input.engine : destinationLabel(to)
  return { kind: "text", text, sub: rest.sub }
}

function agentModelText(input: Sources, t: Translate) {
  return input.agentModel
    ? t("vxs.connections.model.agent", { model: input.agentModel.name })
    : t("vxs.connections.model.agent.none")
}

/** A row whose model is the agent's: Vector Local refuses it while that model is a cloud one. */
function agentModelRow(row: ToolRow, input: Sources, why: "specialists" | "hands" | "workflow", t: Translate): ToolRow {
  if (!input.local || !input.agentModel || !isCloud(input.agentModel.to)) return row
  return {
    ...row,
    ...refusedByLocal(t),
    actions: row.actions.filter((action) => action.id !== "hands-watch" && action.id !== "workflow"),
    notes: refusedNotes(why, input.agentModel.name, t),
  }
}

function refusedByLocal(t: Translate) {
  return { state: "off" as const, reason: t("vxs.connections.local.models") }
}

function refusedNotes(why: "specialists" | "hands" | "workflow" | "research", model: string, t: Translate): ToolNote[] {
  return [
    {
      title: t("vxs.connections.why.title"),
      text: t("vxs.connections.why.models", { why: t(`vxs.connections.why.${why}`, { model }) }),
    },
  ]
}

function blockedBy(input: Sources, source: string) {
  const entry = input.local?.[source]
  return entry?.off ? entry : undefined
}

function localActions(source: string, name: string, allowable: boolean, t: Translate): ToolAction[] {
  return [
    {
      id: "why",
      label: t("vxs.connections.why"),
      name: t("vxs.connections.why.label", { name }),
      tip: t("vxs.connections.why.tip"),
      small: true,
    },
    ...(allowable
      ? [
          {
            id: "allow" as const,
            label: t("vxs.connections.allow"),
            name: t("vxs.connections.allow.label", { name }),
            tip: t("vxs.connections.allow.tip", { name }),
            small: true,
            target: source,
          },
        ]
      : []),
  ]
}
