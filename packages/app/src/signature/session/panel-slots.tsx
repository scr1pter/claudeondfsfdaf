// The seam between today's side panel and the pane files (SESSION 8.3: wrap, do not rewrite). The side panel keeps
// the data and the content components of the panes it already has; it hands each one over as a slot, and the pane
// file's `render` draws the slot. A pane added later draws its own content and needs no slot.
// No registry import here, so the pane files (which the registry loads) can import this file.
import { createContext, useContext, type JSX } from "solid-js"
import { createStore } from "solid-js/store"

/** Today's pane ids (registry/panels.ts LEGACY_PANEL_IDS) to what draws them. */
export type PanelSlots = Partial<Record<string, () => JSX.Element>>

const SlotContext = createContext<PanelSlots>({})

export const PanelSlotProvider = SlotContext.Provider

export function PanelSlot(props: { id: string }) {
  const slots = useContext(SlotContext)
  return <>{slots[props.id]?.()}</>
}

// What a pane's `canOpen` needs to know about the open session and cannot read from the frame: set by the side panel
// (one session view per window), read by the pane files.
const [facts, setFacts] = createStore({
  /** The project is a repository the session can review. */
  review: false,
  /** The session has a research run, so Sources has something to list. */
  research: false,
  /** The changed files Changes counts; undefined draws no count. */
  changes: undefined as number | undefined,
  /** The files Changes lists while it shows the branch or the last turn; undefined for the working tree. */
  listed: undefined as number | undefined,
})

export const panelFacts = facts
export const setPanelFacts = setFacts
