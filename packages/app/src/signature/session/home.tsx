// Placeholder (U07): what "/" shows under the flag, through app.tsx's HomeRoute wrapper so the route table stays
// static. Until the Home unit builds it, today's Home sits on the Signature stage under a plain header.
import { NewHome } from "@/pages/home"
import { SignatureHeader } from "../header"

export function SignatureHome() {
  return (
    <div data-vxs-home>
      <SignatureHeader kind="new" />
      <div data-vxs-part="home-body">
        <NewHome />
      </div>
    </div>
  )
}
