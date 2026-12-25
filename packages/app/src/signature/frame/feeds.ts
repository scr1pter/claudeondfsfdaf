// <SignatureFeeds/>: runs every feed file once per window (registry/feeds.ts). Mounted by the frame.
import { feeds } from "../registry/load.glob"
import { useFrameContext } from "./frame-context"

export function SignatureFeeds() {
  const ctx = useFrameContext()
  feeds.list().forEach((feed) => feed.run(ctx))
  return null
}
