// The Suspense of one page in the new design. A read that holds a page back empties only that page then, and never the
// one Suspense around all routes (pages/layout-new.tsx): a move to another page that began while that one was empty put
// the old page back and left the new one unseen, because Solid ends the move without a word to whatever showed the old
// page. So it stands around each route, and again right inside a keyed Show that swaps pages within one route.
import { batch, createMemo, getOwner, runWithOwner, Suspense, type JSX, type ParentProps } from "solid-js"
import { useSettings } from "@/context/settings"
import { readSignatureMirror, useSignature } from "../flag"

export function RouteStage(props: ParentProps) {
  const settings = useSettings()
  const signature = useSignature()
  // Decided once, so turning the design on or off never builds the open page again.
  if (!(settings.ready() ? signature() : readSignatureMirror())) return <>{props.children}</>
  return (
    <Suspense>
      <Page>{props.children}</Page>
    </Suspense>
  )
}

// Solid lets a move wait for a page's reads only in a Suspense that has shown something. The page is therefore made
// after this Suspense has shown its nothing: the old page stays until the new one can be drawn, as it always did.
function Page(props: ParentProps) {
  const owner = getOwner()
  const made: { page?: () => JSX.Element } = {}
  const page = () => {
    // In a batch, so a read that starts and ends while the page is being made does not ask for it a second time.
    if (!made.page) batch(() => (made.page = runWithOwner(owner, () => createMemo(() => props.children))))
    return made.page!()
  }
  return page as unknown as JSX.Element
}
