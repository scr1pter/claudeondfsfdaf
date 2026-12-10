export function nativeWindowChromeLayout(input: {
  enabled: boolean
  platform: "web" | "desktop"
  os?: "macos" | "windows" | "linux"
  zoom?: number
  /**
   * `signature`: the Signature shell draws its own top rows (the sidebar's chrome row clears the traffic lights, the
   * header is a drag region), so the strip is 0 tall and pushes nothing down. The native controls do not move.
   */
  variant?: "default" | "signature"
}) {
  if (!input.enabled || input.platform !== "desktop" || (input.os !== "macos" && input.os !== "windows")) return
  const zoom = Math.max(
    typeof input.zoom === "number" && Number.isFinite(input.zoom) && input.zoom > 0 ? input.zoom : 1,
    0.25,
  )
  const signature = input.variant === "signature"
  return {
    os: input.os,
    height: signature ? 0 : input.os === "macos" ? 40 / zoom : 40 / Math.min(zoom, 1),
    left: input.os === "macos" ? 84 / zoom : 0,
    right: input.os === "windows" ? 138 / zoom : 0,
  }
}
