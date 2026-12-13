// A shortcut as the sidebar's tooltips show it: the boards' Mac glyphs on a Mac ("⌘B"), words elsewhere ("Ctrl+B").
// A web build has no platform.os, so there the browser says which it is.
import type { FrameContext } from "../registry/context"

const MAC_BROWSER = typeof navigator === "object" && /(Mac|iPod|iPhone|iPad)/.test(navigator.platform)

export function shortcut(ctx: FrameContext, mac: string, other: string) {
  return (ctx.platform.os ? ctx.platform.os === "macos" : MAC_BROWSER) ? mac : other
}
