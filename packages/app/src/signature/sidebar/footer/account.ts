// What the account row shows (FRAME 3.9): the name, the Codium plan and the Founding pill, from the desktop's account
// bridge exactly as today's sidebar reads it. Pure helpers are exported for tests.
import { ModelPlanStatus } from "@vectordevai/core/model-plan-status"
import { CodiumPlan } from "@vectordevai/schema/codium-plan"
import { createMemo, createSignal, onCleanup, onMount } from "solid-js"
import { useLanguage } from "@/context/language"
import { usePlatform } from "@/context/platform"
import { accountChip, onCodiumChange, type VectorAccountStatus } from "@/vector-account"
import { signatureSample } from "../../data/sample"

/** This month on a plan: the share left, from 0 to 1, when it could be verified, and when the plan renews or ends. `notice`
 * says why a paused or held plan cannot be used, in the words of Settings › Account. */
export type AccountUsage = { left?: number; at: number; ends: boolean; notice?: string }

export type AccountRow =
  /** No account bridge (a web build): a plain line of text. */
  | { kind: "workspace" }
  /** `error` is why the last sign-in did not finish, in the desktop's words. */
  | { kind: "signed-out"; pending: boolean; error?: string }
  | {
      kind: "account"
      name: string
      /** The plan's own name ("Max"), or "Free" without a subscription; left out until Vector has read it. */
      plan?: string
      /** On a plan Vector sells: the row then reads "Codium Max". */
      subscribed: boolean
      founding: boolean
      initial: string
      photo?: string
      usage?: AccountUsage
    }

const subscribed = (plan: string | undefined) => plan !== undefined && plan !== CodiumPlan.FREE

export function accountRow(input: {
  bridge: boolean
  status: VectorAccountStatus
  codium?: ModelPlanStatus.Status
  /** What the row reads for an account without a name. The row is always on screen, so it never shows the address. */
  unnamed: string
}): AccountRow {
  if (!input.bridge) return { kind: "workspace" }
  if (!input.status.authenticated)
    return {
      kind: "signed-out",
      pending: input.status.pending,
      ...(input.status.error && !input.status.pending ? { error: input.status.error } : {}),
    }
  const chip = accountChip(input.status, input.codium)
  const name = input.status.name?.trim() && !chip.label.includes("@") ? chip.label : input.unnamed
  return {
    kind: "account",
    name,
    plan: chip.plan,
    subscribed: subscribed(chip.plan),
    founding: chip.founding !== undefined,
    initial: name.charAt(0).toUpperCase(),
    photo: chip.photo,
    ...(chip.plan && input.codium?.plan
      ? {
          usage: {
            left: input.codium.plan.left,
            at: input.codium.plan.renewsAt,
            ends: input.codium.plan.cancelAtPeriodEnd,
            ...(input.codium.plan.state === "paused" || input.codium.plan.state === "frozen"
              ? { notice: ModelPlanStatus.notice(input.codium)?.text }
              : {}),
          },
        }
      : {}),
  }
}

/** "You, Codium Max, Founding member": the words after "Account:" in the row's accessible name. */
export function accountWords(row: { name: string; plan?: string; founding: boolean }, foundingMember: string) {
  return [row.name, ...(row.plan ? [row.plan] : []), ...(row.founding ? [foundingMember] : [])].join(", ")
}

export function useAccountRow() {
  const platform = usePlatform()
  const language = useLanguage()
  const [status, setStatus] = createSignal<VectorAccountStatus>({ authenticated: false, pending: false })
  const [codium, setCodium] = createSignal<ModelPlanStatus.Status>()

  const refresh = { run: () => {} }

  onMount(() => {
    const account = platform.vectorAccount
    if (!account) return
    // The plan is read on launch, on signing in or out, after a billing window and, at most once a minute, when
    // Vector comes back to the front or the account popover opens. Only the latest read counts, and one that failed
    // leaves what the last one said.
    const reads = { latest: 0, at: 0 }
    const readPlan = () => {
      if (!account.codium) return
      const current = ++reads.latest
      reads.at = Date.now()
      void account
        .codium()
        .catch(() => undefined)
        .then((next) => {
          if (current !== reads.latest || (codium() && (!next || next.error))) return
          setCodium(next)
        })
    }
    refresh.run = () => {
      if (Date.now() - reads.at >= 60_000) readPlan()
    }
    onCleanup(
      account.onChange((next) => {
        if (next.email !== status().email) setCodium(undefined)
        setStatus(next)
        readPlan()
      }),
    )
    onCleanup(onCodiumChange(readPlan))
    window.addEventListener("focus", refresh.run)
    onCleanup(() => window.removeEventListener("focus", refresh.run))
    void account
      .status()
      .then(setStatus)
      .catch(() => undefined)
    readPlan()
  })

  const row = createMemo((): AccountRow => {
    const sample = signatureSample().account
    if (sample)
      return {
        kind: "account",
        name: sample.name,
        plan: sample.plan,
        subscribed: subscribed(sample.plan),
        founding: sample.founding === true,
        initial: sample.name.charAt(0).toUpperCase(),
      }
    return accountRow({
      bridge: Boolean(platform.vectorAccount),
      status: status(),
      codium: codium(),
      unnamed: language.t("vxs.sidebar.account.unnamed"),
    })
  })
  return { row, codium, refresh: () => refresh.run() }
}
