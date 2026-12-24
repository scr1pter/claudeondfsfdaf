/**
 * What a call to the desktop app failed with, in its own words. Electron puts "Error invoking remote method …: Error:"
 * before them; `fallback` is for a failure that says nothing.
 */
export function desktopErrorText(error: unknown, fallback: string) {
  const message = error instanceof Error ? error.message : typeof error === "string" ? error : ""
  return message.replace(/^Error invoking remote method '[^']+': (?:\w*Error: )?/, "").trim() || fallback
}
