export * as ComputerSendGate from "./send-gate"

import { resolveTemplate } from "@solid-primitives/i18n"
import type { VectorClient } from "@vectordevai/sdk/v2/client"
import { Computer } from "@vectordevai/schema/computer"
import { Hands } from "@vectordevai/schema/hands"
import { dict } from "../../i18n/en"
import { ComputerOnboarding } from "./onboarding-model"

export type RefusalKey =
  | ComputerOnboarding.BlockedKey
  | Extract<
      keyof typeof dict,
      | "computer.mention.setupFirst"
      | "computer.mention.shell"
      | "computer.mention.command"
      | "computer.mention.quick"
      | "computer.mention.research"
      | "computer.availability.mayTrain"
      | "computer.availability.mayTrainCompany"
      | "computer.availability.engine"
      | "computer.availability.disabled"
      | "computer.availability.localNone"
    >

export type Readiness = {
  ready: boolean
  /** The fixed sentence for what stops Hands; absent when only setup or enabling is missing. */
  blocked?: ComputerOnboarding.BlockedKey
  /** Set up and on: the one thing that has to be done again, the mouse and keyboard check or the Stop shortcut. */
  only?: "input" | "shortcut"
  policy?: Computer.ComputerPolicy
}

/** What a refusal opens: the whole setup, only the mouse and keyboard check, or a setting on the page of Hands. */
export type SetupTarget = "setup" | "input" | "shortcut" | "training"

/**
 * A computer-marked message the destination cannot carry. `setup` refusals can be fixed in onboarding, and `input`
 * ones by the mouse and keyboard check alone, and `shortcut` and `training` ones in Settings; `engine`
 * refusals come from the engine that would receive the message; `local` ones need no more than their sentence.
 */
export class Refusal extends Error {
  constructor(
    readonly key: RefusalKey,
    readonly kind: SetupTarget | "engine" | "local",
  ) {
    super(resolveTemplate(dict[key], { name: Hands.NAME, mention: Hands.MENTION }))
    this.name = "ComputerSendGateRefusal"
  }
}

// Blockers onboarding itself can clear or try again: a failed check, a helper that did not start, Windows' capture
// setting and the Stop shortcut, which it opens.
const SETUP = new Set<RefusalKey>([
  "computer.onboarding.checkFailed",
  "computer.availability.elevationUnchecked",
  "computer.onboarding.windows.captureBlocked",
  "computer.inputSetup.required",
  "computer.onboarding.helperFailed",
  "computer.stopShortcut.taken",
])

const ONLY = new Map<RefusalKey, "input" | "shortcut">([
  ["computer.inputSetup.required", "input"],
  ["computer.stopShortcut.taken", "shortcut"],
])

/** How long a readiness read or the engine's capability answer may take before the send fails closed. */
export const LIMIT = 5000

/**
 * A permission probe that rejects once `LIMIT` passes without an answer. On the desktop each probe asks the helper,
 * and a hung one would otherwise hold Settings and onboarding, with every change queued behind it.
 */
export function bounded<T>(probe: Promise<T>) {
  let timer: ReturnType<typeof setTimeout> | undefined
  const limit = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new Error("The permission check did not answer")), LIMIT)
  })
  return Promise.race([probe, limit]).finally(() => clearTimeout(timer))
}

// The engine's client vocabulary (ComputerAvailability.capabilities); any other reason uses the engine sentence.
const ENGINE = new Map<string, RefusalKey>([
  ["policy", "computer.availability.company"],
  ["policy_disabled", "computer.availability.company"],
  ["disabled", "computer.availability.disabled"],
  ["offline", "computer.availability.localNone"],
  ["elevated", "computer.availability.elevated"],
])

/** Whether a prompt carries a computer pill, and so sends a mention marker. */
export function marked(prompt: readonly { type: string }[]) {
  return prompt.some((part) => part.type === "computer")
}

/**
 * Whether Hands is set up and on. Without `permissions` it reads only preferences, status and state, which never start
 * a helper probe, so the @ popover can read it as often as it opens. With it, it reads the permission view once more,
 * which on the desktop starts a fresh helper probe: only a send uses that. "consented" is for a pick: it reads the view
 * only for someone set up, because only the view reports a taken Stop shortcut, and someone new needs the setup anyway.
 */
export async function readiness(
  computer: Computer.ComputerPlatform | undefined,
  options: { permissions?: boolean | "consented" } = {},
): Promise<Readiness> {
  if (!computer) return { ready: false, blocked: "computer.availability.desktop" }
  if (!computer.supported) return { ready: false, blocked: "computer.status.linux" }
  // A read that never answers, such as a hung helper probe, fails closed rather than holding a send or the queue.
  const limit = AbortSignal.timeout(LIMIT)
  const probes = (settings: Computer.ResolvedComputerSettings) =>
    options.permissions === "consented" ? setUp(settings) : options.permissions === true
  const prefs = computer.prefs()
  const read = await Promise.race([
    Promise.all([
      prefs,
      computer.status(),
      computer.state(),
      prefs.then((settings) => (probes(settings) ? computer.permissions() : undefined)),
    ]),
    new Promise<undefined>((resolve) => limit.addEventListener("abort", () => resolve(undefined), { once: true })),
  ]).catch(() => undefined)
  if (!read) return { ready: false, blocked: "computer.onboarding.checkFailed" }
  const [settings, status, state, permissions] = read
  const view = { settings, status, backend: state.backend, permissions }
  const probed = probes(settings)
  const blocked = probed
    ? (ComputerOnboarding.setupBlocked(view, true) ?? ComputerOnboarding.probeBlocked(permissions))
    : ComputerOnboarding.blocked(view, true)
  if (blocked)
    return {
      ready: false,
      blocked,
      ...(setUp(settings) ? { only: ONLY.get(blocked) } : {}),
      policy: settings.policy,
    }
  return {
    ready:
      setUp(settings) &&
      (probed ? ComputerOnboarding.canFinish(permissions, settings.prefs.consentedAt) : status.available === true),
    policy: settings.policy,
  }
}

/** Agreed to and switched on, whatever may have been lost since. */
function setUp(settings: Computer.ResolvedComputerSettings) {
  return settings.prefs.enabled === true && ComputerOnboarding.consented(settings.prefs.consentedAt)
}

/**
 * The engine that would receive the message must report the computer capability at this app's protocol. A missing
 * field, a 404, an older engine or a failed request is unavailable, never implicit support.
 */
export async function engine(client: Pick<VectorClient, "experimental">): Promise<RefusalKey | undefined> {
  return refusal((await capabilities(client))?.computer)
}

/**
 * The engine's refusal where setting Hands up on this computer changes nothing: a policy, Vector Local, an engine
 * elsewhere or one without Hands. A helper that did not start is the setup's to repair, and no answer says nothing.
 */
export async function beyondSetup(client: Pick<VectorClient, "experimental">): Promise<RefusalKey | undefined> {
  const read = await capabilities(client)
  if (!read) return
  const reason = read.computer?.available === false ? (read.computer.reason ?? "") : undefined
  if (reason !== undefined && !ENGINE.has(reason) && !["no_desktop_bridge", "remote_unavailable"].includes(reason))
    return
  return refusal(read.computer)
}

async function capabilities(client: Pick<VectorClient, "experimental">) {
  const result = await client.experimental.capabilities
    .get({}, { throwOnError: false, signal: AbortSignal.timeout(LIMIT) })
    .catch(() => undefined)
  return result?.data
}

function refusal(
  computer: { available: boolean; protocol?: number; reason?: string } | undefined,
): RefusalKey | undefined {
  if (computer?.available === true && (computer.protocol === undefined || computer.protocol === Computer.PROTOCOL))
    return
  return (computer?.available === false && ENGINE.get(computer.reason ?? "")) || "computer.availability.engine"
}

/**
 * Refuses a computer-marked message before it is cleared, queued or sent: local setup first, then the destination
 * engine. An unmarked message reads nothing.
 */
export async function check(input: {
  prompt: readonly { type: string }[]
  computer: Computer.ComputerPlatform | undefined
  client: Pick<VectorClient, "experimental">
}): Promise<Refusal | undefined> {
  if (!marked(input.prompt)) return
  const local = await readiness(input.computer, { permissions: true })
  if (!local.ready)
    return new Refusal(
      local.blocked ?? "computer.mention.setupFirst",
      local.only ?? (needsSetup(local) ? "setup" : "local"),
    )
  const key = await engine(input.client)
  if (key) return new Refusal(key, "engine")
}

/**
 * Why a model that may train on it does not see the screen; nothing where the person turned off keeping it from them. No
 * answer means it is kept. Where a company decides, Settings has nothing to change.
 */
export async function training(computer: Computer.ComputerPlatform | undefined): Promise<Refusal | undefined> {
  const kept = new Refusal("computer.availability.mayTrain", "training")
  if (!computer) return kept
  const limit = AbortSignal.timeout(LIMIT)
  const settings = await Promise.race([
    computer.prefs(),
    new Promise<undefined>((resolve) => limit.addEventListener("abort", () => resolve(undefined), { once: true })),
  ]).catch(() => undefined)
  if (settings?.prefs.training === true) return undefined
  return settings?.policy.managed ? new Refusal("computer.availability.mayTrainCompany", "training") : kept
}

/**
 * Whether onboarding can make Hands ready: it is not set up, enabled or granted yet, a check failed, or Windows blocks
 * capture, its helper did not start or another app has the Stop shortcut. Anything else (company off, administrator,
 * macOS version, no desktop) only has its sentence.
 */
export function needsSetup(readiness: Readiness) {
  return !readiness.ready && (!readiness.blocked || SETUP.has(readiness.blocked))
}
