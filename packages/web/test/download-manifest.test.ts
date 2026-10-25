import { afterAll, expect, test } from "bun:test"
import { DOWNLOAD_ORIGIN, PUBLIC_DOWNLOAD_TARGETS } from "../../../api/_lib/downloads"
import { currentDownloadManifest } from "../../../api/_lib/release-downloads"

const version = "1.99.111"
const manifest = (origin: string) => ({
  schemaVersion: 1,
  version,
  channel: "latest",
  publishedAt: "2026-10-24T12:00:00.000Z",
  targets: Object.fromEntries(
    Object.entries(PUBLIC_DOWNLOAD_TARGETS).map(([target, filename]) => [
      target,
      {
        filename,
        pathname: `releases/vector-v${version}/${filename}`,
        url: `${origin}/releases/vector-v${version}/${filename}`,
        size: 123_456,
        sha256: "a".repeat(64),
        verification: "release-workflow",
      },
    ]),
  ),
})
const served = (response: () => Response) => () => Promise.resolve(response())
// Redirects to a valid manifest, so only redirect: "error" keeps the API from following it.
const redirecting = Bun.serve({
  hostname: "127.0.0.1",
  port: 0,
  fetch: (request) =>
    new URL(request.url).pathname === "/elsewhere"
      ? Response.json(manifest(DOWNLOAD_ORIGIN))
      : new Response(null, { status: 302, headers: { location: "/elsewhere" } }),
})
afterAll(() => redirecting.stop(true))

test("reads R2's latest.json past any cached copy, with no token", async () => {
  const requests: { url: string; init: RequestInit }[] = []
  const parsed = await currentDownloadManifest((url, init) => {
    requests.push({ url, init })
    return Promise.resolve(Response.json(manifest(DOWNLOAD_ORIGIN)))
  })
  expect(parsed.version).toBe(version)
  expect(parsed.targets["mac-arm64"]?.url).toBe(
    `https://downloads.vectordev.ai/releases/vector-v${version}/vector-desktop-mac-arm64.dmg`,
  )
  expect(requests).toHaveLength(1)
  expect(requests[0]!.url).toMatch(
    /^https:\/\/downloads\.vectordev\.ai\/releases\/vector-downloads\/latest\.json\?fresh=\d+$/,
  )
  expect(requests[0]!.init).toMatchObject({ cache: "no-store", redirect: "error" })
  expect(requests[0]!.init.signal).toBeInstanceOf(AbortSignal)
  expect(requests[0]!.init.headers).toBeUndefined()
})

test("a missing latest.json is a missing release", async () => {
  await expect(currentDownloadManifest(served(() => new Response("missing", { status: 404 })))).rejects.toMatchObject({
    statusCode: 503,
    code: "DOWNLOAD_MANIFEST_MISSING",
  })
})

test("a failed answer, a timeout or a redirect leaves downloads unavailable", async () => {
  for (const request of [
    served(() => new Response("down", { status: 500 })),
    () => Promise.reject(new DOMException("The operation timed out.", "TimeoutError")),
    (_url: string, init: RequestInit) => fetch(redirecting.url, init),
  ])
    await expect(currentDownloadManifest(request)).rejects.toMatchObject({
      statusCode: 503,
      code: "DOWNLOAD_MANIFEST_UNAVAILABLE",
    })
})

test("refuses a manifest whose installers are on Vercel Blob or any other origin", async () => {
  for (const origin of ["https://42qryducihx01gl0.public.blob.vercel-storage.com", "https://example.com"])
    await expect(currentDownloadManifest(served(() => Response.json(manifest(origin))))).rejects.toMatchObject({
      statusCode: 503,
      code: "DOWNLOAD_MANIFEST_INVALID",
    })
})

test("stops reading a manifest past 64 KB", async () => {
  await expect(currentDownloadManifest(served(() => new Response(" ".repeat(64_001))))).rejects.toMatchObject({
    statusCode: 503,
    code: "DOWNLOAD_MANIFEST_INVALID",
    message: "Vector's release manifest is too large.",
  })
})
