// What the More menu draws for a row beyond the registry's fields: the right-hand meta, a tooltip of its own and a
// progress ring in the glyph slot. The row shape in registry/more.ts is the frame's, so these live beside the menu,
// by row id. Each row file exports its own detail; a screen unit that takes a row file over changes it there.
import { coordinatedRunsDetail } from "../../more/coordinated-runs.more"
import { gettingStartedDetail } from "../../more/getting-started.more"
import type { FrameContext } from "../../registry/context"

export type MoreRowDetail = {
  /** Right-hand meta ("2 running", "2/3"). Nothing is drawn without it. */
  meta?(ctx: FrameContext): string | undefined
  /** Tooltip. The label when left out. */
  tip?(ctx: FrameContext): string | undefined
  /** A share from 0 to 1: the glyph slot draws a progress ring in place of the row's glyph. */
  progress?(ctx: FrameContext): number | undefined
}

export const moreDetails: Record<string, MoreRowDetail | undefined> = {
  "coordinated-runs": coordinatedRunsDetail,
  "getting-started": gettingStartedDetail,
}
