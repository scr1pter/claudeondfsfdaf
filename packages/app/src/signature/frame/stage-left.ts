// Where the stage begins, in px from the window's left: after the sidebar, or after the first column of a place that
// takes the window (frame-root.tsx says which). What stands over the stage and is drawn outside it goes by this. Each
// such part carries `--vxs-stage-left` itself: on `html`, all of the page would be styled again at every step.
import { createSignal } from "solid-js"

const [left, setLeft] = createSignal(0)

export const stageLeft = left
export const setStageLeft = setLeft

/** The style of a part that stands over the stage. */
export const overStage = () => ({ "--vxs-stage-left": `${left()}px` })
