import type { Argv } from "yargs"
import { EOL } from "os"
import { confirm } from "@clack/prompts"
import { Effect } from "effect"
import { omit } from "remeda"
import { Flag } from "@vectordevai/core/flag/flag"
import type { ZdrPolicy } from "@vectordevai/core/zdr/policy"
import { cmd } from "./cmd"
import { effectCmd, fail } from "../effect-cmd"
import { eventLine, loggedEvents, logOptions } from "./local"
import { UI } from "../ui"

// `vector zdr`: zero data retention in a terminal, the same settings the zdr routes (GET and PUT /zdr) change in the
// user's own config files (ZdrState). What makes it stricter applies at once. What would loosen it (turning it off,
// turning web on, adding an agreement) asks first, at this terminal, and is refused in a Vector the agent started
// (VECTOR_AGENT_SESSION) with ZdrState's own words. A company lock that names `zdr` refuses every change. The account
// gate leaves `vector zdr` reachable (index.ts), so it can be turned on before anyone signs in.

export const NEEDS_TERMINAL =
  "This change would loosen zero data retention, so it needs your answer at a terminal. Run it yourself in a terminal."
export const LOCKED = "Your organization manages these settings."
export const HELD =
  "A change to zero data retention in your config file is waiting for you to confirm. Until then, the stricter setting stays on."
export const NOT_COVERED =
  "Commands the agent runs in the terminal aren't covered. Use permissions or Vector Local to limit them."
export const NOT_LOGGED =
  "Commands an agent runs, MCP servers and other programs on this computer make their own connections, which Vector doesn't see and this log doesn't list."
/**
 * Which Vector these settings are for. A terminal's Vector and the desktop app read different config folders and keep
 * separate confirmed copies (ConfigUserFiles.key), so `vector zdr on` never turns it on in the app. The config file
 * both read can turn it on in both (ZdrState).
 */
export const SURFACE =
  'This is zero data retention for Vector in a terminal. The desktop app keeps its own setting, in its Settings → Zero data retention. A "zdr" block in ~/.vector/vector.json turns it on in both.'

/**
 * The SURFACE line for this process, or none in a Vector the desktop app started (VECTOR_CLIENT=desktop: its built-in
 * terminal and its agents' commands), which reads and changes the app's own setting.
 */
export function surface(client = Flag.VECTOR_CLIENT) {
  return client === "desktop" ? undefined : SURFACE
}

const CHANGED = "The change your config holds is different now. Look at it again before you confirm it."

export const ZdrCommand = cmd({
  command: "zdr",
  describe: "zero data retention: turn it on or off, and record your agreements with providers",
  builder: (yargs: Argv) =>
    yargs
      .command(ZdrStatusCommand)
      .command(ZdrOnCommand)
      .command(ZdrOffCommand)
      .command(ZdrWebCommand)
      .command(ZdrAttestCommand)
      .command(ZdrLogCommand)
      .command(ZdrConfirmCommand)
      .command(ZdrDiscardCommand)
      .demandCommand(),
  async handler() {},
})

export const ZdrStatusCommand = effectCmd({
  command: "status",
  describe:
    "show zero data retention: on or off, web access, your agreements, any change waiting for you, and which models it keeps",
  instance: false,
  builder: (yargs) => yargs.option("json", { describe: "print JSON", type: "boolean", default: false }),
  handler: Effect.fn("Cli.zdr.status")(function* (args) {
    const { ZdrState } = yield* Effect.promise(() => import("@/zdr/state"))
    const state = ZdrState.status()
    // A config Vector can't read lists no providers, so the models are left out rather than guessed.
    const models = state.unreadable.length > 0 ? undefined : yield* zdrModels()
    const { Config } = yield* Effect.promise(() => import("@/config/config"))
    const status = { ...state, locked: yield* locked(), log: Config.localLog(), ...(models ? { models } : {}) }
    if (args.json) return void process.stdout.write(`${JSON.stringify(status, null, 2)}${EOL}`)
    describe(status)
  }),
})

export const ZdrOnCommand = effectCmd({
  command: "on",
  describe: "turn zero data retention on",
  instance: false,
  handler: Effect.fn("Cli.zdr.on")(function* () {
    describe(yield* change(() => ({ enabled: true })))
  }),
})

export const ZdrOffCommand = effectCmd({
  command: "off",
  describe: "turn zero data retention off (asks first)",
  instance: false,
  handler: Effect.fn("Cli.zdr.off")(function* () {
    describe(yield* change(() => ({ enabled: false })))
  }),
})

export const ZdrWebCommand = effectCmd({
  command: "web <setting>",
  describe: "let the agent use the web while zero data retention is on (on asks first), or not",
  instance: false,
  builder: (yargs) =>
    yargs.positional("setting", {
      describe: "on: web pages and remote MCP servers see what the agent asks them; off: no web tools",
      choices: ["on", "off"] as const,
      demandOption: true,
    }),
  handler: Effect.fn("Cli.zdr.web")(function* (args) {
    describe(yield* change(() => ({ web: args.setting === "on" })))
  }),
})

export const ZdrAttestCommand = effectCmd({
  command: "attest <provider>",
  describe: "record your zero data retention agreement with a provider (asks first), or take it back with --remove",
  instance: false,
  builder: (yargs) =>
    yargs
      .positional("provider", {
        describe: "the provider ID, such as anthropic or google-vertex, or a host",
        type: "string",
        demandOption: true,
      })
      .option("operator", { describe: "who processes the data, such as Anthropic or Google Cloud", type: "string" })
      .option("project", {
        describe:
          "the Google Cloud project ID (Vertex), the Azure resource name, or the AWS account ID (Bedrock, recorded, not checked on each request)",
        type: "string",
      })
      .option("region", { describe: "the OpenRouter region your agreement covers", choices: ["eu", "us"] as const })
      .option("extended-cache", {
        describe: "your agreement also covers OpenAI's 24-hour prompt cache",
        type: "boolean",
      })
      .option("remove", { describe: "take every agreement with this provider back", type: "boolean", default: false }),
  handler: Effect.fn("Cli.zdr.attest")(function* (args) {
    const id = args.provider.toLowerCase()
    // Removing makes zero data retention stricter, so it applies at once, also to an agreement the config file adds
    // that still waits for you. Every agreement for the provider goes, in any spelling of its ID.
    if (args.remove)
      return describe(
        yield* change((base) => ({ attested: base.attested.filter((entry) => entry.id.toLowerCase() !== id) })),
      )
    if (!args.operator?.trim())
      return yield* fail(`Say who processes the data with --operator, such as --operator "Anthropic".`)
    const { readZdrAttestation, regionProblem } = yield* Effect.promise(
      () => import("@vectordevai/core/review/privacy"),
    )
    // An agreement is the owner's own statement, which Vector cannot check: it is read as the config file's are, and
    // recorded with today's date.
    const read = readZdrAttestation({
      id: args.provider,
      operator: args.operator,
      ...(args.project === undefined ? {} : { project: args.project }),
      ...(args.region === undefined ? {} : { region: args.region }),
      ...(args.extendedCache === undefined ? {} : { extendedCache: args.extendedCache }),
      attestedAt: new Date().toLocaleDateString("en-CA"),
    })
    // The problem names the config file's keys, which are this command's flags here.
    if (!("attestation" in read))
      return yield* fail(
        `The agreement with ${args.provider} ${read.problem.replace(/"(project|operator|region|extendedCache)"/, (_, key: string) => `--${key === "extendedCache" ? "extended-cache" : key}`)}, so nothing was added.`,
      )
    const added = read.attestation
    const region = regionProblem(added)
    if (region)
      return yield* fail(
        `The agreement with ${args.provider} ${region}. Nothing was added. If it covers every region you use, add it without --region.`,
      )
    const key = (entry: typeof added) => JSON.stringify(omit(entry, ["attestedAt"]))
    describe(
      yield* change(
        // An agreement already recorded, on any day, keeps the day it was first added and is not added again.
        (base) => ({
          attested: base.attested.some((entry) => key(entry) === key(added))
            ? base.attested
            : [...base.attested, added],
        }),
        `Only add this if ${added.operator} has confirmed zero data retention for your account. Vector can't check this for you; you're telling Vector it's true.`,
      ),
    )
  }),
})

export const ZdrLogCommand = effectCmd({
  command: "log",
  describe: "show what Vector sent or refused while zero data retention was on (origins only)",
  instance: false,
  builder: (yargs) => logOptions(yargs, "only refused requests"),
  handler: Effect.fn("Cli.zdr.log")(function* (args) {
    const events = yield* loggedEvents("zdr", args)
    if (args.json) return void process.stdout.write(`${JSON.stringify(events, null, 2)}${EOL}`)
    if (events.length === 0) UI.println("Nothing in the network log matches.")
    // A request Vector Local stopped while both were on names it, since its reason is not zero data retention's.
    events.forEach((event) =>
      UI.println(
        eventLine(
          event,
          [
            event.provider,
            event.agent,
            event.decision !== "allow" && event.zdr?.decision === "allow"
              ? `Vector Local: ${event.reason}`
              : (event.zdr?.reason ?? event.reason),
          ]
            .filter((part) => part !== undefined)
            .join(" · "),
        ),
      ),
    )
    UI.println(`${UI.Style.TEXT_DIM}${NOT_LOGGED}${UI.Style.TEXT_NORMAL}`)
  }),
})

export const ZdrConfirmCommand = effectCmd({
  command: "confirm",
  describe: "apply a change to your config that would loosen zero data retention and waits for you (asks first)",
  instance: false,
  handler: Effect.fn("Cli.zdr.confirm")(function* () {
    const { ZdrState } = yield* Effect.promise(() => import("@/zdr/state"))
    yield* unlocked()
    const held = ZdrState.status().held
    if (held.length === 0) return UI.println("No change to zero data retention is waiting for you.")
    if (ZdrState.agentMarked()) return yield* fail(ZdrState.AGENT_REFUSAL)
    if (!process.stdin.isTTY || !process.stdout.isTTY)
      return yield* fail(`${NEEDS_TERMINAL} The change: ${held.join("; ")}.`)
    const answer = yield* Effect.promise(() =>
      confirm({ message: `This loosens zero data retention: ${held.join("; ")}. Apply it?`, initialValue: false }),
    )
    if (answer !== true) return yield* fail("Nothing changed.")
    // The held change applies only as the owner saw it: the files are read again, and a different list refuses.
    ZdrState.refresh()
    if (JSON.stringify(ZdrState.status().held) !== JSON.stringify(held)) return yield* fail(CHANGED)
    const result = ZdrState.confirm()
    if ("refused" in result) return yield* fail(result.refused)
    describe({ ...ZdrState.status(), locked: false })
    elsewhere()
  }),
})

export const ZdrDiscardCommand = effectCmd({
  command: "discard",
  describe: "drop a change to your config that waits for you, writing the setting in effect back into the config",
  instance: false,
  handler: Effect.fn("Cli.zdr.discard")(function* () {
    const { ZdrState } = yield* Effect.promise(() => import("@/zdr/state"))
    yield* unlocked()
    if (ZdrState.status().held.length === 0) return UI.println("No change to zero data retention is waiting for you.")
    const result = ZdrState.discard()
    if ("refused" in result) return yield* fail(result.refused)
    describe({ ...ZdrState.status(), locked: false })
  }),
})

// Applies a change to the settings in effect, and returns the status after it. A change that would loosen zero data
// retention is refused under the agent marker before anything is asked, and needs a yes at this terminal otherwise;
// `note` is shown just before the question.
const change = Effect.fn("Cli.zdr.change")(function* (
  update: (base: ZdrPolicy.Info) => Partial<ZdrPolicy.Info>,
  note?: string,
) {
  const { ZdrState } = yield* Effect.promise(() => import("@/zdr/state"))
  yield* unlocked()
  const first = ZdrState.change(update)
  if ("refused" in first) return yield* fail(first.refused)
  if ("policy" in first) return { ...ZdrState.status(), locked: false }
  if (ZdrState.agentMarked()) return yield* fail(ZdrState.AGENT_REFUSAL)
  if (!process.stdin.isTTY || !process.stdout.isTTY)
    return yield* fail(`${NEEDS_TERMINAL} The change: ${first.confirm.join("; ")}.`)
  if (note) UI.println(note)
  const answer = yield* Effect.promise(() =>
    confirm({
      message: `This loosens zero data retention: ${first.confirm.join("; ")}. Apply it?`,
      initialValue: false,
    }),
  )
  if (answer !== true) return yield* fail("Nothing changed.")
  const second = ZdrState.change(update, true)
  if ("refused" in second) return yield* fail(second.refused)
  if ("confirm" in second) return yield* fail(`${NEEDS_TERMINAL} The change: ${second.confirm.join("; ")}.`)
  elsewhere()
  return { ...ZdrState.status(), locked: false }
})

type Model = {
  readonly providerID: string
  readonly modelID: string
  readonly name: string
  readonly status: "ready" | "needs-agreement" | "not-available"
  readonly short?: string
  readonly agreement?: string
}

// Every model the providers list for this folder, decided as GET /zdr decides them, also while it is off. None when
// the providers can't be read.
const zdrModels = Effect.fn("Cli.zdr.models")(function* () {
  const { InstanceStore } = yield* Effect.promise(() => import("@/project/instance-store"))
  const { InstanceRef } = yield* Effect.promise(() => import("@/effect/instance-ref"))
  const { Provider } = yield* Effect.promise(() => import("@/provider/provider"))
  const { ZdrCopy } = yield* Effect.promise(() => import("@vectordevai/core/zdr/copy"))
  const store = yield* InstanceStore.Service
  const routes = yield* Effect.acquireUseRelease(
    store.load({ directory: process.cwd() }),
    (ctx) =>
      Effect.gen(function* () {
        const provider = yield* Provider.Service
        return provider.zdrRoutes ? yield* provider.zdrRoutes() : []
      }).pipe(Effect.provideService(InstanceRef, ctx)),
    (ctx) => store.dispose(ctx),
  ).pipe(Effect.orElseSucceed(() => []))
  return routes.map(
    (route): Model => ({
      providerID: route.providerID,
      modelID: route.modelID,
      name: route.name,
      status: !route.refusal ? "ready" : ZdrCopy.AGREEMENT.has(route.refusal) ? "needs-agreement" : "not-available",
      ...(route.refusal ? { short: ZdrCopy.short(route.refusal) } : {}),
      ...(route.agreement ? { agreement: route.agreement } : {}),
    }),
  )
})

// One line per provider, as the settings tab's rows: Ready when a model is, else what an agreement would need, else
// why nothing can. A server on your network is attested by its host.
function providerLines(models: readonly Model[]) {
  return [...Map.groupBy(models, (model) => model.providerID).entries()]
    .map(([id, group]) => {
      if (group.some((model) => model.status === "ready")) return { rank: 0, text: `${id}: Ready` }
      const needs = group.find((model) => model.status === "needs-agreement")
      if (needs)
        return {
          rank: 1,
          text: `${id}: Needs your agreement (vector zdr attest ${needs.agreement ?? id} --operator "<who processes the data>")`,
        }
      return { rank: 2, text: `${id}: Not available (${group[0]?.short ?? "no agreement can admit it"})` }
    })
    .toSorted((a, b) => a.rank - b.rank || a.text.localeCompare(b.text))
    .map((line) => line.text)
}

// A company lock that names `zdr` keeps it as the company's policy says: nothing here changes it.
const locked = Effect.fn("Cli.zdr.locked")(function* () {
  const { Config } = yield* Effect.promise(() => import("@/config/config"))
  return Config.lockedKeys().includes("zdr")
})

const unlocked = Effect.fn("Cli.zdr.unlocked")(function* () {
  if (yield* locked()) return yield* fail(LOCKED)
})

// What a loosening this process applied does elsewhere: another Vector keeps its own copy of what the owner confirmed,
// read when it starts, so it holds the change until then.
function elsewhere() {
  UI.println(
    `${UI.Style.TEXT_DIM}A Vector that is already running keeps the stricter setting until it next starts.${UI.Style.TEXT_NORMAL}`,
  )
}

// The status, as a person reads it.
function describe(status: {
  readonly policy: ZdrPolicy.Info
  readonly held: readonly string[]
  readonly problems: readonly string[]
  readonly unreadable: readonly string[]
  readonly forced: boolean
  readonly locked: boolean
  readonly log?: { readonly directory: string; readonly retain_days: number }
  readonly models?: readonly Model[]
}) {
  const policy = status.policy
  UI.println(
    policy.enabled ? "Zero data retention is on." : "Zero data retention is off. Turn it on with vector zdr on.",
  )
  if (status.forced) UI.println("VECTOR_ZDR=1 keeps it on in this Vector and in every Vector it starts.")
  if (status.locked) UI.println(LOCKED)
  UI.println(`Let the agent use the web: ${policy.web ? "on" : "off"}`)
  if (policy.attested.length === 0) UI.println("Agreements: none yet (vector zdr attest adds one)")
  if (policy.attested.length > 0) UI.println("Agreements:")
  policy.attested.forEach((entry) =>
    UI.println(
      `  ${entry.operator} for ${entry.id}${entry.project ? `, covering ${entry.project}` : ""}${entry.attestedAt ? `, added ${entry.attestedAt}` : ""}`,
    ),
  )
  if (status.held.length > 0)
    UI.println(
      `${UI.Style.TEXT_WARNING}${HELD} Waiting: ${status.held.join("; ")}. Run vector zdr confirm to apply it, or vector zdr discard to drop it.${UI.Style.TEXT_NORMAL}`,
    )
  status.unreadable.forEach((file) =>
    UI.println(
      `${UI.Style.TEXT_WARNING}Vector can't read ${file}, so the setting you last confirmed stays in effect.${UI.Style.TEXT_NORMAL}`,
    ),
  )
  status.problems.forEach((problem) => UI.println(`${UI.Style.TEXT_WARNING}${problem}${UI.Style.TEXT_NORMAL}`))
  if (status.models) {
    const ready = status.models.filter((model) => model.status === "ready").length
    UI.println(
      `Models ${policy.enabled ? "it keeps" : "it would keep"}: ${ready} of ${status.models.length}${ready === 0 ? ". Add an agreement, or run a model on this computer." : ""}`,
    )
    providerLines(status.models).forEach((line) => UI.println(`  ${line}`))
  }
  if (policy.enabled) UI.println(`${UI.Style.TEXT_DIM}${NOT_COVERED}${UI.Style.TEXT_NORMAL}`)
  if (status.log)
    UI.println(
      `${UI.Style.TEXT_DIM}Network log: kept for ${status.log.retain_days} days in ${status.log.directory} while zero data retention is on (vector zdr log).${UI.Style.TEXT_NORMAL}`,
    )
  const note = surface()
  if (note) UI.println(`${UI.Style.TEXT_DIM}${note}${UI.Style.TEXT_NORMAL}`)
}
