import type { SpendField } from "@/components/settings-v2/use-spend-limits"
import type { VxsKey } from "../../i18n"

/** Commas between thousands, and nowhere else: 1,000 or 1,234,567.50. */
const THOUSANDS = /^\$?\d{1,3}(?:,\d{3})+(?:\.\d*)?$/

/**
 * What this page turns down before today's rules read it, which drop every comma ("1,5" would be $15) and take a Warn
 * at under one percent, which then reads 0%.
 */
export function refusedLimit(field: SpendField, text: string): VxsKey | undefined {
  const typed = text.replace(/\s/g, "")
  if (field !== "warnAt")
    return typed.includes(",") && !THOUSANDS.test(typed) ? "vxs.settings.spend.refused.comma" : undefined
  const percent = Number(typed.replace("%", ""))
  return percent > 0 && percent < 1 ? "vxs.settings.spend.refused.warnAt" : undefined
}
