// More menu rows, one file per row in signature/more/<id>.more.ts. A row file starts out opening today's surface; the
// screen unit for that row takes the file over.
import { collect, type Glyph, type VxsKey } from "./common"
import type { FrameContext } from "./context"

export type MoreRowDefinition = {
  id: string
  label: VxsKey
  glyph: Glyph
  order: number
  /** Draw a separator above this row (dropped when nothing visible is above it). */
  sepBefore?: boolean
  visible(ctx: FrameContext): boolean
  open(ctx: FrameContext): void
}

export function defineMoreRow(def: MoreRowDefinition): MoreRowDefinition {
  return def
}

export type MoreMenuEntry = { type: "row"; row: MoreRowDefinition } | { type: "separator"; id: string }

/** The visible rows in order, with separators only between visible rows (never first, last or doubled). */
export function moreMenu(rows: readonly MoreRowDefinition[], ctx: FrameContext): MoreMenuEntry[] {
  const out: MoreMenuEntry[] = []
  let pendingSeparator = false
  for (const row of rows) {
    if (row.sepBefore) pendingSeparator = true
    if (!row.visible(ctx)) continue
    if (pendingSeparator && out.length) out.push({ type: "separator", id: `sep-${row.id}` })
    pendingSeparator = false
    out.push({ type: "row", row })
  }
  return out
}

export type MoreRegistry = ReturnType<typeof createMoreRegistry>

export function createMoreRegistry(defs: readonly MoreRowDefinition[]) {
  const list = collect("more row", defs)
  return {
    list: () => list,
    get: (id: string) => list.find((row) => row.id === id),
    menu: (ctx: FrameContext) => moreMenu(list, ctx),
  }
}
