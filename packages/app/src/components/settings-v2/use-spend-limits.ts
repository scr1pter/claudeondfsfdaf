// The spend limits as Settings reads and saves them, for both designs' pages. The desktop's ledger keeps them.
import { createResource, createSignal } from "solid-js"
import {
  clearSpendPolicyCache,
  type SpendLimitSet,
  type SpendLimitsApi,
  type SpendPolicy,
} from "@/features/economics/spend-limits-api"
import {
  STRAY_COMMA,
  strayComma,
  columnWarnAt,
  parseUsd,
  parseWarnAt,
  withLimit,
  withWarnAt,
  type LimitKey,
} from "./spend-limits-model"

export const SPEND_COLUMNS: readonly { key: keyof SpendPolicy; title: string }[] = [
  { key: "interactive", title: "While you watch" },
  { key: "unattended", title: "Left alone" },
]

export type SpendField = LimitKey | "warnAt"

/** `refuse` may turn down what was typed before today's rules read it: the sentence to show, or undefined. */
export function useSpendLimits(
  api: SpendLimitsApi,
  options: { refuse?: (field: SpendField, text: string) => string | undefined } = {},
) {
  // A number that was refused or not saved, and the field it was typed in.
  const [problem, setProblem] = createSignal<{ column: keyof SpendPolicy; field: SpendField; text: string }>()
  const [policy, { mutate }] = createResource(() => api.limits())
  const [summary, { refetch: refetchSummary }] = createResource(() => api.status())
  const [recent] = createResource(() => api.recent(20))
  // A Warn at typed into a column with no cap yet, applied to its first cap.
  const [pending, setPending] = createSignal<Partial<Record<keyof SpendPolicy, number>>>({})

  // A save replaces its whole column, so each waits for the one before it and starts from what that one left.
  const queue = { last: Promise.resolve(true) }
  // Each resolves to whether the ledger saved it. `change` gives the column's next limits, or undefined for no change.
  const save = (
    column: keyof SpendPolicy,
    field: SpendField,
    change: (set: SpendLimitSet) => SpendLimitSet | undefined,
  ) => {
    setProblem(undefined)
    // From what the ledger holds now, not what this window read: another window may have saved in between.
    const write = async () => {
      const now = await api.limits()
      const next = change(now[column] ?? {})
      return next ? api.setLimits({ [column]: next }) : now
    }
    const run = async () => {
      const saved = await write().catch((cause: unknown) => {
        setProblem({
          column,
          field,
          text: cause instanceof Error ? cause.message : "Vector could not save the limit.",
        })
        return undefined
      })
      if (!saved) return false
      mutate(saved)
      // Stored on the caps now, where another window may change it.
      if (Object.keys(saved[column]).length > 0) setPending((current) => ({ ...current, [column]: undefined }))
      clearSpendPolicyCache()
      void refetchSummary()
      return true
    }
    queue.last = queue.last.then(run, run)
    return queue.last
  }
  const refused = (column: keyof SpendPolicy, field: SpendField, text: string) => {
    const reason = options.refuse?.(field, text) ?? (field !== "warnAt" && strayComma(text) ? STRAY_COMMA : undefined)
    if (reason) setProblem({ column, field, text: reason })
    return !!reason
  }

  const setLimit = async (column: keyof SpendPolicy, key: LimitKey, text: string) => {
    if (refused(column, key, text)) return false
    const parsed = parseUsd(text)
    if (!parsed.ok) {
      setProblem({
        column,
        field: key,
        text: "Enter a dollar amount above zero, or leave the field empty for no limit.",
      })
      return false
    }
    return save(column, key, (set) => withLimit(set, key, parsed.usd, pending()[column]))
  }

  const setWarnAt = async (column: keyof SpendPolicy, text: string) => {
    if (refused(column, "warnAt", text)) return false
    const parsed = parseWarnAt(text)
    if (!parsed.ok) {
      setProblem({
        column,
        field: "warnAt",
        text: "Enter a percentage between 1 and 100, or leave the field empty for 80%.",
      })
      return false
    }
    setPending((current) => ({ ...current, [column]: parsed.warnAt }))
    return save(column, "warnAt", (set) => (Object.keys(set).length === 0 ? undefined : withWarnAt(set, parsed.warnAt)))
  }

  return {
    policy,
    summary,
    recent,
    pending,
    problem,
    error: () => problem()?.text ?? "",
    setLimit,
    setWarnAt,
  }
}

export function warnAtText(set: SpendLimitSet | undefined, pendingWarnAt: number | undefined) {
  const warnAt = (set ? columnWarnAt(set) : undefined) ?? pendingWarnAt
  return warnAt === undefined ? "" : `${Math.round(warnAt * 100)}%`
}
