import { describe, expect, test } from "bun:test"
import {
  DEFAULT_DOWNLOAD_ORIGIN,
  LEGACY_BLOB_ORIGIN,
  blobBridgeStore,
  downloadHeaders,
  downloadOrigin,
  r2StoreFromEnv,
} from "./download-store"
import { fakeR2 } from "./download-store-fixture"

describe("download headers", () => {
  test.each([
    ["releases/vector-v1.99.111/vector-desktop-win-x64.exe", "application/octet-stream", 2_592_000, false],
    ["releases/vector-v1.99.111/checksums.txt", "text/plain", 2_592_000, false],
    ["releases/vector-v1.99.111/downloads.json", "application/json", 2_592_000, false],
    ["releases/vector-v1.99.111-beta.1/updater/latest-mac.yml", "text/yaml", 2_592_000, false],
    ["releases/vector-v1.99.111/updater/vector-desktop-1.99.111-mac-arm64.zip", "application/zip", 2_592_000, false],
    ["releases/vector-downloads/vector-desktop-linux-x86_64.AppImage", "application/octet-stream", 60, true],
    ["releases/vector-downloads/latest.json", "application/json", 60, true],
    ["releases/vector-updates/latest-linux-arm64.yml", "text/yaml", 60, true],
    ["releases/vector-beta-updates/latest.yml", "text/yaml", 60, true],
    ["releases/vector-updates/vector-desktop-1.99.111-win.exe.blockmap", "application/octet-stream", 31_536_000, false],
    [
      "releases/vector-beta-updates/vector-desktop-1.99.111-beta.1-mac-x64.dmg",
      "application/octet-stream",
      31_536_000,
      false,
    ],
    ["releases/vector-cli/latest.json", "application/json", 60, true],
    ["releases/vector-cli/beta.json", "application/json", 60, true],
    ["releases/vector-cli/v1.99.99/vector-linux-x64.tar.gz", "application/gzip", 31_536_000, false],
    ["releases/vector-cli/v1.99.99/vector-windows-x64.zip", "application/zip", 31_536_000, false],
    ["releases/vector-cli/v1.99.99/manifest.json", "application/json", 31_536_000, false],
    ["releases/knowledge-pack-1/arctic-embed-xs-q8-model_quantized.onnx", "application/octet-stream", 2_592_000, false],
    ["releases/knowledge-pack-1/arctic-embed-xs-q8-tokenizer.json", "application/json", 2_592_000, false],
    ["releases/vector-probe/0f1e2d3c-probe.txt", "text/plain", 60, true],
  ])("%s", (key, contentType, maxAge, mutable) => {
    expect(downloadHeaders(key)).toEqual({ contentType, cacheControl: `public, max-age=${maxAge}`, mutable })
  })

  test.each([
    "releases/vector-v1.99.111/api.json",
    "releases/vector-v1.99.111/updater/api.json",
    "models/api.json",
    "releases/vector-updates/other.yml",
    "releases/vector-cli/v1.99.99/nested/vector-linux-x64.tar.gz",
    "releases/vector-v1.99.111/../vector-downloads/latest.json",
  ])("never writes %s", (key) => {
    expect(() => downloadHeaders(key)).toThrow("never written to download storage")
  })
})

describe("download origin", () => {
  test("defaults when unset and keeps an exact https origin", () => {
    expect(downloadOrigin(undefined)).toBe(DEFAULT_DOWNLOAD_ORIGIN)
    expect(downloadOrigin("")).toBe(DEFAULT_DOWNLOAD_ORIGIN)
    expect(downloadOrigin("https://downloads.example.test")).toBe("https://downloads.example.test")
    expect(downloadOrigin(LEGACY_BLOB_ORIGIN)).toBe(LEGACY_BLOB_ORIGIN)
  })

  test("reads one trailing slash as the same origin, as the workflows do", () => {
    expect(downloadOrigin(`${DEFAULT_DOWNLOAD_ORIGIN}/`)).toBe(DEFAULT_DOWNLOAD_ORIGIN)
    expect(downloadOrigin("https://downloads.example.test/")).toBe("https://downloads.example.test")
  })

  test.each([
    "http://downloads.vectordev.ai",
    "https://downloads.vectordev.ai/releases",
    "https://downloads.vectordev.ai/releases/",
    "https://downloads.vectordev.ai//",
    "https://downloads.vectordev.ai?x=1",
    "https://downloads.vectordev.ai:8443",
    "https://user@downloads.vectordev.ai",
    "https://Downloads.vectordev.ai",
    "downloads.vectordev.ai",
  ])("rejects %s", (value) => {
    expect(() => downloadOrigin(value)).toThrow("download origin must be https")
  })
})

describe("R2 store", () => {
  test("writes through a presigned PUT carrying both headers, then reads them back past the cache", async () => {
    await using r2 = fakeR2()
    const key = "releases/vector-updates/latest-mac.yml"
    expect(await r2.store.write(key, "version: 1.99.111\n")).toEqual({ url: `${DEFAULT_DOWNLOAD_ORIGIN}/${key}` })
    const [upload, readBack] = r2.requests
    expect(upload?.method).toBe("PUT")
    expect(upload?.path).toBe(`/fixture-bucket/${key}`)
    expect(upload?.search.get("X-Amz-Expires")).toBe("3600")
    expect(upload?.search.get("X-Amz-Signature")).toMatch(/^[a-f0-9]{64}$/)
    expect(upload?.headers.get("content-type")).toBe("text/yaml")
    expect(upload?.headers.get("cache-control")).toBe("public, max-age=60")
    expect(readBack?.method).toBe("HEAD")
    expect(readBack?.path).toBe(`/${key}`)
    expect(readBack?.search.has("release-validation")).toBe(true)
    expect(readBack?.headers.get("cache-control")).toBe("no-cache")
    expect(new TextDecoder().decode(r2.objects.get(key)?.body)).toBe("version: 1.99.111\n")
  })

  test("finds an object with an authenticated HEAD", async () => {
    await using r2 = fakeR2()
    await r2.store.write("releases/vector-cli/latest.json", "{}")
    r2.requests.length = 0
    expect(await r2.store.find("releases/vector-cli/latest.json")).toEqual({
      url: `${DEFAULT_DOWNLOAD_ORIGIN}/releases/vector-cli/latest.json`,
    })
    expect(await r2.store.find("releases/vector-cli/beta.json")).toBeUndefined()
    expect(r2.requests.map((request) => [request.method, request.path, request.headers.has("authorization")])).toEqual([
      ["HEAD", "/fixture-bucket/releases/vector-cli/latest.json", true],
      ["HEAD", "/fixture-bucket/releases/vector-cli/beta.json", true],
    ])
  })

  test("fails a write whose header R2 did not keep", async () => {
    await using r2 = fakeR2({ dropCacheControl: true })
    await expect(r2.store.write("releases/vector-downloads/checksums.txt", "sums\n")).rejects.toThrow(
      "R2 did not keep the headers for releases/vector-downloads/checksums.txt",
    )
  })

  test("names the key and status of a refused PUT", async () => {
    await using r2 = fakeR2({ putStatus: 403 })
    await expect(r2.store.write("releases/vector-downloads/checksums.txt", "sums\n")).rejects.toThrow(
      "R2 refused releases/vector-downloads/checksums.txt with status 403",
    )
  })

  test("refuses a key that is not a download before any request", async () => {
    await using r2 = fakeR2()
    await expect(r2.store.write("releases/vector-v1.99.111/api.json", "{}")).rejects.toThrow("never written")
    expect(r2.requests).toEqual([])
  })

  test("deletes with an authenticated DELETE", async () => {
    await using r2 = fakeR2()
    await r2.store.write("releases/vector-probe/probe.txt", "probe\n")
    await r2.store.delete("releases/vector-probe/probe.txt")
    expect(r2.objects.has("releases/vector-probe/probe.txt")).toBe(false)
  })

  test("reads its configuration from the environment and names every missing secret", () => {
    const env = {
      R2_ACCOUNT_ID: "fixture-account",
      R2_ACCESS_KEY_ID: "fixture-key",
      R2_SECRET_ACCESS_KEY: "fixture-secret",
      R2_BUCKET: "fixture-bucket",
    }
    expect(r2StoreFromEnv(env).origin).toBe(DEFAULT_DOWNLOAD_ORIGIN)
    expect(r2StoreFromEnv({ ...env, VECTOR_DOWNLOAD_ORIGIN: "https://downloads.example.test" }).origin).toBe(
      "https://downloads.example.test",
    )
    expect(r2StoreFromEnv({ ...env, VECTOR_DOWNLOAD_ORIGIN: "https://downloads.example.test/" }).origin).toBe(
      "https://downloads.example.test",
    )
    expect(() =>
      r2StoreFromEnv({ ...env, VECTOR_DOWNLOAD_ORIGIN: "https://downloads.example.test/releases" }),
    ).toThrow()
    expect(() => r2StoreFromEnv({})).toThrow(
      "R2_ACCOUNT_ID is required; R2_ACCESS_KEY_ID is required; R2_SECRET_ACCESS_KEY is required; R2_BUCKET is required",
    )
    expect(() => r2StoreFromEnv({ ...env, R2_SECRET_ACCESS_KEY: "" })).toThrow(/^R2_SECRET_ACCESS_KEY is required$/)
  })
})

describe("Blob bridge store", () => {
  test("puts public, unsuffixed objects with today's headers and returns the canonical URL", async () => {
    await using blob = fakeBlob()
    const store = blobBridgeStore({ token: "vercel_blob_rw_42QRYducihx01gl0_fixture", request: blob.request })
    expect(store.origin).toBe(LEGACY_BLOB_ORIGIN)
    const feed = "releases/vector-updates/latest.yml"
    expect(await store.write(feed, "version: 1.99.111\n")).toEqual({ url: `${LEGACY_BLOB_ORIGIN}/${feed}` })
    const archive = "releases/vector-cli/v1.99.99/manifest.json"
    await store.write(archive, "{}")
    expect(blob.puts).toEqual([
      {
        pathname: feed,
        access: "public",
        addRandomSuffix: "0",
        allowOverwrite: "1",
        cacheControlMaxAge: "60",
        contentType: "text/yaml",
      },
      {
        pathname: archive,
        access: "public",
        addRandomSuffix: "0",
        allowOverwrite: "0",
        cacheControlMaxAge: "31536000",
        contentType: "application/json",
      },
    ])
    expect(await store.find(feed)).toEqual({ url: `${LEGACY_BLOB_ORIGIN}/${feed}` })
    expect(await store.find("releases/vector-updates/latest-mac.yml")).toBeUndefined()
    expect(await store.list("releases/vector-")).toEqual([
      { key: feed, size: 18 },
      { key: archive, size: 2 },
    ])
  })

  test("fails a write whose headers Blob did not keep", async () => {
    await using blob = fakeBlob({ servedCacheControl: "public, max-age=2592000" })
    const store = blobBridgeStore({ token: "vercel_blob_rw_42QRYducihx01gl0_fixture", request: blob.request })
    await expect(store.write("releases/vector-updates/latest.yml", "version: 1\n")).rejects.toThrow(
      "Blob did not keep the headers for releases/vector-updates/latest.yml",
    )
  })

  test("refuses a token for another Blob store", async () => {
    await using blob = fakeBlob({ host: "otherstore.public.blob.vercel-storage.com" })
    const store = blobBridgeStore({ token: "vercel_blob_rw_otherstore_fixture", request: blob.request })
    await expect(store.write("releases/vector-updates/latest.yml", "version: 1\n")).rejects.toThrow("Blob answered")
  })
})

// The Blob API on a local server. The SDK reads its API address from the environment only, so the test sets it.
function fakeBlob(options: { servedCacheControl?: string; host?: string } = {}) {
  const objects = new Map<string, { body: Uint8Array; contentType: string; cacheControl: string }>()
  const puts: Array<Record<string, string | null>> = []
  const host = options.host ?? "42QRYducihx01gl0.public.blob.vercel-storage.com"
  const server = Bun.serve({
    hostname: "127.0.0.1",
    port: 0,
    async fetch(request) {
      const url = new URL(request.url)
      if (request.method === "GET") {
        const prefix = url.searchParams.get("prefix") ?? ""
        return Response.json({
          hasMore: false,
          blobs: [...objects]
            .filter(([pathname]) => pathname.startsWith(prefix))
            .map(([pathname, object]) => ({
              pathname,
              url: `https://${host}/${pathname}`,
              downloadUrl: `https://${host}/${pathname}?download=1`,
              size: object.body.length,
              uploadedAt: "2026-10-24T00:00:00.000Z",
            })),
        })
      }
      const pathname = url.searchParams.get("pathname") ?? ""
      const body = new Uint8Array(await request.arrayBuffer())
      puts.push({
        pathname,
        access: request.headers.get("x-vercel-blob-access"),
        addRandomSuffix: request.headers.get("x-add-random-suffix"),
        allowOverwrite: request.headers.get("x-allow-overwrite"),
        cacheControlMaxAge: request.headers.get("x-cache-control-max-age"),
        contentType: request.headers.get("x-content-type"),
      })
      objects.set(pathname, {
        body,
        contentType: request.headers.get("x-content-type") ?? "",
        cacheControl: options.servedCacheControl ?? `public, max-age=${request.headers.get("x-cache-control-max-age")}`,
      })
      return Response.json({
        url: `https://${host}/${pathname}`,
        downloadUrl: `https://${host}/${pathname}?download=1`,
        pathname,
        contentType: request.headers.get("x-content-type"),
        contentDisposition: "inline",
      })
    },
  })
  const previous = { api: process.env.VERCEL_BLOB_API_URL, retries: process.env.VERCEL_BLOB_RETRIES }
  process.env.VERCEL_BLOB_API_URL = `${server.url.origin}/api`
  process.env.VERCEL_BLOB_RETRIES = "0"
  return {
    puts,
    request: async (url: string, init: RequestInit) => {
      const object = objects.get(new URL(url).pathname.slice(1))
      if (new URL(url).origin !== LEGACY_BLOB_ORIGIN || !object) return new Response(null, { status: 404 })
      const headers = { "content-type": object.contentType, "cache-control": object.cacheControl }
      return new Response(init.method === "HEAD" ? null : object.body, { headers })
    },
    async [Symbol.asyncDispose]() {
      if (previous.api === undefined) delete process.env.VERCEL_BLOB_API_URL
      if (previous.api !== undefined) process.env.VERCEL_BLOB_API_URL = previous.api
      if (previous.retries === undefined) delete process.env.VERCEL_BLOB_RETRIES
      if (previous.retries !== undefined) process.env.VERCEL_BLOB_RETRIES = previous.retries
      await server.stop(true)
    },
  }
}
