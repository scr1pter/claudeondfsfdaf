// Placeholder (U07): the New session screen under the flag (seam 8). It keeps every bit of logic in
// pages/new-session.tsx, which passes its composer block in as children. U14 replaces the inside with Chat view=new
// (headline, centred 720 column, chips).
import type { ParentProps } from "solid-js"
import { SignatureHeader } from "../header"

export function SignatureNewSession(props: ParentProps) {
  return (
    <div data-vxs-new-session>
      <SignatureHeader kind="new" />
      <div data-vxs-part="new-session-body">
        <div data-vxs-part="new-session-column">{props.children}</div>
      </div>
    </div>
  )
}
