// Placeholder (U07): the Signature side-panel host (SESSION 8.3: wrap, do not rewrite). U15 replaces it with the
// pane strip over the panel registry (registry/panels.ts); until then it draws today's SessionSidePanel unchanged.
import type { ParentProps } from "solid-js"

export function SignaturePanelHost(props: ParentProps) {
  return <>{props.children}</>
}
