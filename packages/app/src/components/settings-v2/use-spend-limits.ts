// The spend limits as Settings reads and saves them, for both designs' pages. The desktop's ledger keeps them.
import { createResource, createSignal } from "solid-js"
import {
  clearSpendPolicyCache,
  type SpendLimitSet,
  type SpendLimitsApi,
  type SpendPolicy,
} from "@/features/economics/spend-limits-api"
import { columnWarnAt, parseUsd, parseWarnAt, withLimit, withWarnAt, type LimitKey } from "./spend-limits-model"

export const SPEND_COLUMNS: readonly { key: keyof SpendPolicy; title: string }[] = [
  { key: "interactive", title: "While you watch" },
  { key: "unattended", title: "Left alone" },
]

export type SpendField = LimitKey | "warnAt"

export function useSpendLimits(api: SpendLimitsApi) {
  // A number that was refused or not saved, and the field it was typed in.
  const [problem, setProblem] = createSignal<{ column: keyof SpendPolicy; field: SpendField; text: string }>()
  const [policy, { mutate }] = createResource(() => api.limits())
  const [summary, { refetch: refetchSummary }] = createResource(() => api.status())
  const [recent] = createResource(() => api.recent(20))
  // A Warn at typed into a column with no cap yet, applied to its first cap.
  const [pending, setPending] = createSignal<Partial<Record<keyof SpendPolicy, number>>>({})

  // Each resolves to whether the ledger saved it.
  const save = async (column: keyof SpendPolicy, field: SpendField, next: SpendLimitSet) => {
    setProblem(undefined)
    const saved = await api.setLimits({ [column]: next }).catch((cause: unknown) => {
      setProblem({
        column,
        field,
        text: cause instanceof Error ? cause.message : "Vector could not save the limit.",
      })
      return undefined
    })
    if (!saved) return false
    mutate(saved)
    clearSpendPolicyCache()
    void refetchSummary()
    return true
  }

  const setLimit = async (column: keyof SpendPolicy, key: LimitKey, text: string) => {
    const parsed = parseUsd(text)
    if (!parsed.ok) {
      setProblem({
        column,
        field: key,
        text: "Enter a dollar amount above zero, or leave the field empty for no limit.",
      })
      return false
    }
    return save(column, key, withLimit(policy()?.[column] ?? {}, key, parsed.usd, pending()[column]))
  }

  const setWarnAt = async (column: keyof SpendPolicy, text: string) => {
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
    const set = policy()?.[column] ?? {}
    if (Object.keys(set).length === 0) {
      setProblem(undefined)
      return true
    }
    return save(column, "warnAt", withWarnAt(set, parsed.warnAt))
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
