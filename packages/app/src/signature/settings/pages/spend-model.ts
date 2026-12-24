import { strayComma } from "@/components/settings-v2/spend-limits-model"
import type { SpendField } from "@/components/settings-v2/use-spend-limits"
import type { VxsKey } from "../../i18n"

/**
 * What this page turns down before today's rules read it, which drop every comma ("1,5" would be $15) and take a Warn
 * at under one percent, which then reads 0%.
 */
export function refusedLimit(field: SpendField, text: string): VxsKey | undefined {
  if (field !== "warnAt") return strayComma(text) ? "vxs.settings.spend.refused.comma" : undefined
  const percent = Number(text.replace(/[%\s]/g, ""))
  return percent > 0 && percent < 1 ? "vxs.settings.spend.refused.warnAt" : undefined
}
