// More › Getting started (MAP 1 row 7, FRAME 3.3 row 6), after a separator: the progress ring and "2/3" until all
// three first steps are done or the person hides it. Opens today's checklist until the Getting started dialog unit
// takes this file over.
import { defineMoreRow } from "../registry/more"
import { moreData, withExtras } from "../sidebar/menus/more-data"

export default withExtras(
  defineMoreRow({
    id: "getting-started",
    label: "vxs.sidebar.more.gettingStarted",
    glyph: "progress",
    order: 60,
    sepBefore: true,
    visible: (ctx) => moreData(ctx).setup.visible,
    open: (ctx) => ctx.bridge.open.gettingStarted(),
  }),
  {
    meta: (ctx) => {
      const setup = moreData(ctx).setup
      return `${setup.done}/${setup.total}`
    },
    tip: (ctx) => {
      const setup = moreData(ctx).setup
      return ctx.t("vxs.sidebar.more.gettingStarted.tip", { done: setup.done, total: setup.total })
    },
  },
)
