import { afterAll, beforeAll, expect, test } from "bun:test"
import { createServer } from "node:http"
import { CliRelease } from "@vectordevai/schema/cli-release"
import { BRIDGE_ORIGIN, currentCliManifest } from "../../../api/_lib/cli-release"
import { DOWNLOAD_ORIGIN } from "../../../api/_lib/downloads"
import { handleCliRelease } from "../../../api/cli-release"

const fixture = (origin: string, version = "1.2.3") => ({
  schemaVersion: 1,
  version,
  channel: "latest",
  publishedAt: "2026-09-25T00:00:00.000Z",
  sourceRevision: "a".repeat(40),
  catalogSha256: "b".repeat(64),
  targets: Object.fromEntries(
    CliRelease.targets.map((target) => [
      target,
      {
        filename: CliRelease.filename(target),
        pathname: CliRelease.archivePath(version, target),
        url: `${origin}/${CliRelease.archivePath(version, target)}`,
        size: 123,
        sha256: "c".repeat(64),
      },
    ]),
  ),
})
const served =
  (body: string, status = 200) =>
  () =>
    Promise.resolve(new Response(body, { status }))
const requests: string[] = []
// R2 and the Blob bridge each hold their own copy of the release, naming archives on their own origin.
const storage = (url: string) => {
  requests.push(url)
  return Promise.resolve(Response.json(fixture(new URL(url).origin)))
}
const server = createServer(
  (request, response) =>
    void handleCliRelease(request, response, (version, origin) => currentCliManifest(version, origin, storage)),
)
const state = { origin: "" }
beforeAll(async () => {
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve))
  const address = server.address()
  if (!address || typeof address === "string") throw new Error("Missing fixture address")
  state.origin = `http://127.0.0.1:${address.port}`
})
afterAll(() => {
  server.closeAllConnections()
  server.close()
})

test("without an origin, older CLIs keep reading the Blob bridge copy they accept", async () => {
  requests.length = 0
  const manifest = await fetch(state.origin)
  expect(manifest.status).toBe(200)
  expect(manifest.headers.get("cache-control")).toBe("no-store")
  expect(manifest.headers.get("x-vector-release")).toBe("1.2.3")
  expect(await manifest.json()).toEqual(fixture(BRIDGE_ORIGIN))
  expect(requests).toHaveLength(1)
  expect(requests[0]).toMatch(
    /^https:\/\/42qryducihx01gl0\.public\.blob\.vercel-storage\.com\/releases\/vector-cli\/latest\.json\?fresh=\d+$/,
  )
})

test("origin=downloads serves R2's complete JSON and exact shell-safe target rows", async () => {
  requests.length = 0
  const release = CliRelease.decode(fixture(DOWNLOAD_ORIGIN), DOWNLOAD_ORIGIN)
  for (const target of CliRelease.targets) {
    const selected = CliRelease.select(release, target)
    expect(selected.url).toStartWith("https://downloads.vectordev.ai/releases/vector-cli/v1.2.3/")
    const json = await fetch(`${state.origin}/?version=1.2.3&target=${target}&origin=downloads`)
    expect(await json.json()).toEqual(selected)
    const tsv = await fetch(`${state.origin}/?target=${target}&format=tsv&origin=downloads`)
    expect(tsv.headers.get("content-type")).toBe("text/plain; charset=utf-8")
    expect(await tsv.text()).toBe(CliRelease.tsv(selected))
  }
  expect(requests.every((url) => url.startsWith("https://downloads.vectordev.ai/releases/vector-cli/"))).toBe(true)
})

test("reads storage past any cached copy, with no token", async () => {
  const seen: RequestInit[] = []
  await currentCliManifest("1.2.3", DOWNLOAD_ORIGIN, (url, init) => {
    seen.push(init)
    return storage(url)
  })
  expect(seen).toHaveLength(1)
  expect(seen[0]).toMatchObject({ cache: "no-store", redirect: "error" })
  expect(seen[0]!.signal).toBeInstanceOf(AbortSignal)
  expect(seen[0]!.headers).toBeUndefined()
})

test("invalid and duplicate inputs never reach storage", async () => {
  const before = requests.length
  for (const query of [
    "version=../x",
    "target=linux-mips",
    "format=tsv",
    "format=xml",
    "version=latest&version=1.2.3",
    "target=linux-x64&target=linux-arm64",
    "version=1.2.3%0Ax",
    "origin=blob",
    "origin=DOWNLOADS",
    "origin=",
    "origin=downloads&origin=downloads",
  ]) {
    const response = await fetch(`${state.origin}/?${query}`)
    expect(response.status).toBe(400)
    expect((await response.json()).error.code).toBe("CLI_RELEASE_QUERY")
  }
  const method = await fetch(state.origin, { method: "POST" })
  expect(method.status).toBe(405)
  await method.text()
  expect(requests.length).toBe(before)
})

test("storage decoding rejects wrong versions, channels, origins and oversized bodies", async () => {
  for (const [body, version, origin] of [
    [JSON.stringify(fixture(DOWNLOAD_ORIGIN)), "1.2.4", DOWNLOAD_ORIGIN],
    [JSON.stringify(fixture(DOWNLOAD_ORIGIN)), "beta", DOWNLOAD_ORIGIN],
    [JSON.stringify(fixture(BRIDGE_ORIGIN)), "latest", DOWNLOAD_ORIGIN],
    [JSON.stringify(fixture(DOWNLOAD_ORIGIN)), "latest", BRIDGE_ORIGIN],
    [JSON.stringify(fixture("https://other.public.blob.vercel-storage.com")), "latest", BRIDGE_ORIGIN],
    ["not JSON", "latest", DOWNLOAD_ORIGIN],
    [" ".repeat(CliRelease.MAX_MANIFEST_BYTES + 1), "latest", DOWNLOAD_ORIGIN],
  ] as const)
    await expect(currentCliManifest(version, origin, served(body))).rejects.toMatchObject({
      statusCode: 503,
      code: "CLI_RELEASE_INVALID",
    })
  expect(await currentCliManifest("latest", DOWNLOAD_ORIGIN, served(JSON.stringify(fixture(DOWNLOAD_ORIGIN))))).toEqual(
    CliRelease.decode(fixture(DOWNLOAD_ORIGIN), DOWNLOAD_ORIGIN),
  )
})

test("a missing release is 404 and a storage failure or timeout is 503", async () => {
  await expect(currentCliManifest("1.2.3", DOWNLOAD_ORIGIN, served("missing", 404))).rejects.toMatchObject({
    statusCode: 404,
    code: "CLI_RELEASE_NOT_FOUND",
  })
  for (const request of [
    served("down", 500),
    () => Promise.reject(new DOMException("The operation timed out.", "TimeoutError")),
  ])
    await expect(currentCliManifest("1.2.3", BRIDGE_ORIGIN, request)).rejects.toMatchObject({
      statusCode: 503,
      code: "CLI_RELEASE_UNAVAILABLE",
    })
})
