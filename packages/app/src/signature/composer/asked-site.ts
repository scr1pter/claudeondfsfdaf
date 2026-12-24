// The site Vector asks to open in its own browser, for the ask and for the sidebar's row of that session.

/** Only a whole https site: any other address (a plain http one, or one asked for each time) is shown as it is. */
export function askedSite(request: { permission: string; patterns?: readonly string[] }) {
  if (request.permission !== "browser_external" || request.patterns?.length !== 1) return undefined
  const pattern = request.patterns[0]!
  if (!URL.canParse(pattern)) return undefined
  const url = new URL(pattern)
  return url.protocol === "https:" && url.origin === pattern ? url.host : undefined
}
