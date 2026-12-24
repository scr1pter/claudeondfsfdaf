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

/** What a refusal opens: the whole setup, only the mouse and keyboard check, or the Stop shortcut's setting. */
export type SetupTarget = "setup" | "input" | "shortcut"

/**
 * A computer-marked message the destination cannot carry. `setup` refusals can be fixed in onboarding, and `input`
 * ones by the mouse and keyboard check alone, and `shortcut` ones in Settings; `engine`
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
 * which on the desktop starts a fresh helper probe: only a send uses that.
 */
export async function readiness(
  computer: Computer.ComputerPlatform | undefined,
  options: { permissions?: boolean } = {},
): Promise<Readiness> {
  if (!computer) return { ready: false, blocked: "computer.availability.desktop" }
  if (!computer.supported) return { ready: false, blocked: "computer.status.linux" }
  // A read that never answers, such as a hung helper probe, fails closed rather than holding a send or the queue.
  const limit = AbortSignal.timeout(LIMIT)
  const read = await Promise.race([
    Promise.all([
      computer.prefs(),
      computer.status(),
      computer.state(),
      options.permissions ? computer.permissions() : undefined,
    ]),
    new Promise<undefined>((resolve) => limit.addEventListener("abort", () => resolve(undefined), { once: true })),
  ]).catch(() => undefined)
  if (!read) return { ready: false, blocked: "computer.onboarding.checkFailed" }
  const [settings, status, state, permissions] = read
  const view = { settings, status, backend: state.backend, permissions }
  const blocked = options.permissions
    ? (ComputerOnboarding.setupBlocked(view, true) ?? ComputerOnboarding.probeBlocked(permissions))
    : ComputerOnboarding.blocked(view, true)
  const enabled = settings.prefs.enabled === true
  if (blocked)
    return {
      ready: false,
      blocked,
      ...(enabled && ComputerOnboarding.consented(settings.prefs.consentedAt) ? { only: ONLY.get(blocked) } : {}),
      policy: settings.policy,
    }
  return {
    ready: options.permissions
      ? enabled && ComputerOnboarding.canFinish(permissions, settings.prefs.consentedAt)
      : enabled && ComputerOnboarding.consented(settings.prefs.consentedAt) && status.available === true,
    policy: settings.policy,
  }
}

/**
 * The engine that would receive the message must report the computer capability at this app's protocol. A missing
 * field, a 404, an older engine or a failed request is unavailable, never implicit support.
 */
export async function engine(client: Pick<VectorClient, "experimental">): Promise<RefusalKey | undefined> {
  const result = await client.experimental.capabilities
    .get({}, { throwOnError: false, signal: AbortSignal.timeout(LIMIT) })
    .catch(() => undefined)
  const computer = result?.data?.computer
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
 * What to open for someone who picked Hands and is not ready: only the part to do again, or the whole setup. A read
 * without permissions cannot tell, so someone already set up is asked once more with them, as the setup itself would.
 * Someone new goes to the setup at once.
 */
export async function setupTarget(
  computer: Computer.ComputerPlatform | undefined,
  known: Readiness,
): Promise<SetupTarget> {
  if (known.only) return known.only
  const settings = await computer?.prefs().catch(() => undefined)
  if (!settings?.prefs.enabled || !ComputerOnboarding.consented(settings.prefs.consentedAt)) return "setup"
  return (await readiness(computer, { permissions: true })).only ?? "setup"
}

/**
 * Whether onboarding can make Hands ready: it is not set up, enabled or granted yet, a check failed, or Windows blocks
 * capture, its helper did not start or another app has the Stop shortcut. Anything else (company off, administrator,
 * macOS version, no desktop) only has its sentence.
 */
export function needsSetup(readiness: Readiness) {
  return !readiness.ready && (!readiness.blocked || SETUP.has(readiness.blocked))
}
