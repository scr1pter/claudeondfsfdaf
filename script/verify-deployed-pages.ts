// The pages people open and the files installed apps read from vectordev.ai. A deploy that drops one, or answers with
// the HTML fallback in its place, fails here: an earlier prune removed changelog.json and the desktop's "what's new"
// silently stopped.
export const PAGE_PATHS = [
  "/",
  "/docs",
  "/login",
  "/download",
  "/account",
  "/install",
  "/api/auth/config",
  "/changelog.json",
  "/models/api.json",
  "/policy/providers.json",
] as const

const CHECKS: Record<
  (typeof PAGE_PATHS)[number],
  { type: string; problem: (response: Response) => Promise<string | undefined> }
> = {
  "/": html("<title>Vector"),
  "/docs": html("<title>Vector documentation"),
  "/login": html("<title>Sign in to Vector</title>"),
  "/download": html("<title>Download Vector</title>"),
  "/account": html("<title>Your Vector account</title>"),
  "/install": {
    type: "text/plain",
    problem: async (response) => ((await response.text()).startsWith("#!") ? undefined : "expected a shell script"),
  },
  "/api/auth/config": json((value) => value.available === true, "expected available: true"),
  // The desktop's "what's new" dialog reads this feed.
  "/changelog.json": json(
    (value) => Array.isArray(value.releases) && value.releases.length > 0,
    "expected a non-empty releases list",
  ),
  // The model catalog every installed app refreshes from (packages/core/src/model-catalog.ts).
  "/models/api.json": json(() => true, "expected a JSON object"),
  // The Sign in with ChatGPT switch every installed app reads (packages/core/src/provider-remote-policy.ts).
  "/policy/providers.json": json((value) => typeof value.chatgptSignIn === "boolean", "expected chatgptSignIn"),
}

export async function verifyDeployedPages(origin: string, request: typeof fetch = fetch) {
  return Promise.all(
    PAGE_PATHS.map(async (path) => {
      const response = await request(new URL(path, origin), { signal: AbortSignal.timeout(30_000), redirect: "error" })
      if (response.status !== 200) throw new Error(`${path}: expected HTTP 200, received ${response.status}`)
      const mime = response.headers.get("content-type")?.split(";")[0]?.trim()
      if (mime !== CHECKS[path].type)
        throw new Error(`${path}: expected ${CHECKS[path].type}, received ${mime ?? "no content type"}`)
      const problem = await CHECKS[path].problem(response)
      if (problem) throw new Error(`${path}: ${problem}`)
      return { path, status: response.status, contentType: mime }
    }),
  )
}

function html(marker: string) {
  return {
    type: "text/html",
    problem: async (response: Response) =>
      (await response.text()).includes(marker) ? undefined : `expected ${marker}`,
  }
}

function json(valid: (value: Record<string, unknown>) => boolean, expected: string) {
  return {
    type: "application/json",
    problem: async (response: Response) => {
      const value: unknown = await response.json().catch(() => undefined)
      return isRecord(value) && valid(value) ? undefined : expected
    },
  }
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value && typeof value === "object" && !Array.isArray(value))
}

if (import.meta.main) {
  const origin = process.argv[2] ?? "https://vectordev.ai"
  console.log(JSON.stringify(await verifyDeployedPages(origin), null, 2))
}
