import { expect, test } from "bun:test"
import { rm } from "node:fs/promises"
import path from "node:path"
import { CliRelease } from "@vectordevai/schema/cli-release"
import { cliReleaseFixture } from "./cli-release-fixture"
import { hashCliFile, packageCliRelease, rebaseCliManifestText } from "./cli-release-package"
import { DEFAULT_DOWNLOAD_ORIGIN, LEGACY_BLOB_ORIGIN, downloadHeaders, type DownloadStore } from "./download-store"
import { fakeR2 } from "./download-store-fixture"
import { cliBlobBridge, commitCliRelease, stageCliRelease, verifyStagedCliRelease } from "./upload-cli-release"

async function fixture() {
  const local = await cliReleaseFixture()
  const manifest = await packageCliRelease(local.input)
  const log: string[] = []
  const memoryStore = (name: string, origin: string) => {
    const objects = new Map<string, Uint8Array>()
    const writes: Array<{ pathname: string; mutable: boolean }> = []
    const reads: string[] = []
    const heads: string[] = []
    const store: DownloadStore = {
      origin,
      find: async (pathname) => (objects.has(pathname) ? { url: `${origin}/${pathname}` } : undefined),
      write: async (pathname, body) => {
        const mutable = downloadHeaders(pathname).mutable
        if (!mutable && objects.has(pathname)) throw new Error("Already exists")
        writes.push({ pathname, mutable })
        log.push(`${name} ${pathname}`)
        objects.set(pathname, typeof body === "string" ? new TextEncoder().encode(body) : await body.bytes())
        return { url: `${origin}/${pathname}` }
      },
      request: (url, init) => fetch(new URL(`/${name}${new URL(url).pathname}`, server.url), init),
    }
    return { name, store, objects, writes, reads, heads }
  }
  const r2 = memoryStore("r2", local.input.origin)
  const blob = memoryStore("blob", LEGACY_BLOB_ORIGIN)
  const server = Bun.serve({
    hostname: "127.0.0.1",
    port: 0,
    fetch(request) {
      const [, name, ...rest] = new URL(request.url).pathname.split("/")
      const target = name === blob.name ? blob : r2
      const pathname = rest.join("/")
      ;(request.method === "HEAD" ? target.heads : target.reads).push(pathname)
      const bytes = target.objects.get(pathname)
      if (!bytes) return new Response(null, { status: 404 })
      const headers = downloadHeaders(pathname)
      return new Response(bytes, {
        headers: { "content-type": headers.contentType, "cache-control": headers.cacheControl },
      })
    },
  })
  return {
    manifest,
    store: r2.store,
    objects: r2.objects,
    writes: r2.writes,
    reads: r2.reads,
    heads: r2.heads,
    blob,
    log,
    stage: () => stageCliRelease({ directory: local.input.output, manifest, store: r2.store }),
    local,
    async [Symbol.asyncDispose]() {
      await server.stop(true)
      await local[Symbol.asyncDispose]()
    },
  }
}

test("stages immutable complete bytes, reuses verified objects, and commits the pointer only after every target read", async () => {
  await using f = await fixture()
  await f.stage()
  expect(f.writes).toHaveLength(13)
  expect(f.writes.every((entry) => !entry.mutable)).toBe(true)
  expect(f.writes.at(-1)?.pathname).toBe(CliRelease.manifestPath(f.manifest.version))
  await f.stage()
  await stageCliRelease({
    directory: f.local.input.output,
    manifest: { ...f.manifest, publishedAt: "2026-09-26T00:00:00.000Z" },
    store: f.store,
  })
  expect(f.writes).toHaveLength(13)
  expect((await verifyStagedCliRelease({ identity: f.manifest, store: f.store })).manifest).toEqual(f.manifest)
  f.reads.length = 0
  expect(await commitCliRelease({ identity: f.manifest, store: f.store })).toEqual(f.manifest)
  expect(f.reads).toEqual([
    CliRelease.manifestPath(f.manifest.version),
    ...CliRelease.targets.map((target) => f.manifest.targets[target]!.pathname),
  ])
  expect(f.writes.at(-1)).toEqual({ pathname: CliRelease.manifestPath("latest"), mutable: true })
  expect(JSON.parse(new TextDecoder().decode(f.objects.get(CliRelease.manifestPath("latest"))))).toEqual(f.manifest)
})

test("a missing final local target prevents every upload", async () => {
  await using f = await fixture()
  await rm(path.join(f.local.input.output, f.manifest.targets[CliRelease.targets.at(-1)!]!.filename))
  await expect(f.stage()).rejects.toThrow()
  expect(f.writes).toEqual([])
})

test("a prepared archive that fails the byte audit prevents every upload", async () => {
  await using f = await fixture()
  // Derived from the required MIT notice, as the audit itself does; never written here.
  const name = (await Bun.file(path.resolve(import.meta.dir, "../../../THIRD_PARTY_NOTICES.md")).text())
    .split("<!-- vector-upstream-attribution -->")[1]
    ?.match(/^Copyright \(c\) \d{4} (.+)$/m)?.[1]
    ?.trim() as string
  const target = CliRelease.targets.find((item) => item.startsWith("linux-"))!
  const archive = path.join(f.local.input.output, f.manifest.targets[target]!.filename)
  // A consistent manifest, so only the audit can stop this archive.
  await Bun.write(archive, Bun.gzipSync(new TextEncoder().encode(`vector\0${name} agent\0`)))
  const manifest = {
    ...f.manifest,
    targets: { ...f.manifest.targets, [target]: { ...f.manifest.targets[target]!, ...(await hashCliFile(archive)) } },
  }
  await expect(stageCliRelease({ directory: f.local.input.output, manifest, store: f.store })).rejects.toThrow(
    "artifact audit violation",
  )
  expect(f.writes).toEqual([])
})

test.each(["changed", "truncated", "oversized", "missing"])(
  "remote %s bytes cannot advance the channel",
  async (mode) => {
    await using f = await fixture()
    await f.stage()
    const target = f.manifest.targets["windows-arm64"]!
    const bytes = f.objects.get(target.pathname)!
    if (mode === "changed")
      f.objects.set(
        target.pathname,
        bytes.map((value) => value ^ 1),
      )
    if (mode === "truncated") f.objects.set(target.pathname, bytes.slice(0, -1))
    if (mode === "oversized") f.objects.set(target.pathname, new Uint8Array(bytes.length + 1))
    if (mode === "missing") f.objects.delete(target.pathname)
    await expect(commitCliRelease({ identity: f.manifest, store: f.store })).rejects.toThrow()
    expect(f.writes.every((entry) => !entry.mutable)).toBe(true)
    expect(f.objects.has(CliRelease.manifestPath("latest"))).toBe(false)
  },
)

test("different immutable content and wrong requested build identities cannot be reconciled", async () => {
  await using f = await fixture()
  await f.stage()
  const pathname = CliRelease.manifestPath(f.manifest.version)
  f.objects.set(pathname, new TextEncoder().encode(JSON.stringify({ ...f.manifest, catalogSha256: "0".repeat(64) })))
  await expect(f.stage()).rejects.toThrow("different release content")
  await expect(commitCliRelease({ identity: f.manifest, store: f.store })).rejects.toThrow("different catalogSha256")
  expect(f.writes).toHaveLength(13)
})

test("oversized manifests and other storage origins are rejected before channel mutation", async () => {
  await using f = await fixture()
  await f.stage()
  const pathname = CliRelease.manifestPath(f.manifest.version)
  f.objects.set(pathname, new Uint8Array(CliRelease.MAX_MANIFEST_BYTES + 1))
  await expect(commitCliRelease({ identity: f.manifest, store: f.store })).rejects.toThrow("exceeds the size limit")
  await expect(
    verifyStagedCliRelease({
      identity: f.manifest,
      store: { ...f.store, find: async () => ({ url: `https://another.public.blob.vercel-storage.com/${pathname}` }) },
    }),
  ).rejects.toThrow("different storage object or origin")
  expect(f.writes).toHaveLength(13)
})

test("a raced immutable write is accepted only after its bytes and headers are verified", async () => {
  await using f = await fixture()
  await stageCliRelease({
    directory: f.local.input.output,
    manifest: f.manifest,
    store: {
      ...f.store,
      write: async (pathname, body) => {
        await f.store.write(pathname, body)
        throw new Error("Uncertain write response")
      },
    },
  })
  expect(f.writes).toHaveLength(13)
  expect(f.reads).toHaveLength(13)
  expect(f.heads).toEqual(f.reads)
})

test("a stage whose objects R2 keeps without their headers fails, its retry fails, and no channel moves", async () => {
  await using local = await cliReleaseFixture()
  const manifest = await packageCliRelease(local.input)
  await using r2 = fakeR2({ dropCacheControl: true })
  const stage = () => stageCliRelease({ directory: local.input.output, manifest, store: r2.store })
  const first = manifest.targets[CliRelease.targets[0]]!.pathname
  await expect(stage()).rejects.toThrow(`R2 did not keep the headers for ${first}`)
  // The retry finds the object the failed write left behind and checks its headers again rather than reuse it.
  await expect(stage()).rejects.toThrow(`R2 did not keep the headers for ${first}`)
  expect([...r2.objects.keys()]).toEqual([first])
  await expect(commitCliRelease({ identity: manifest, store: r2.store })).rejects.toThrow("has not been staged")
  expect(r2.objects.has(CliRelease.manifestPath("latest"))).toBe(false)
})

test("a staged object without its headers stops verify and commit before the channel moves", async () => {
  await using local = await cliReleaseFixture()
  const manifest = await packageCliRelease(local.input)
  await using r2 = fakeR2()
  await stageCliRelease({ directory: local.input.output, manifest, store: r2.store })
  const pathname = manifest.targets["linux-arm64"]!.pathname
  r2.objects.set(pathname, { ...r2.objects.get(pathname)!, cacheControl: null })
  await expect(verifyStagedCliRelease({ identity: manifest, store: r2.store })).rejects.toThrow(
    `R2 did not keep the headers for ${pathname}`,
  )
  await expect(commitCliRelease({ identity: manifest, store: r2.store })).rejects.toThrow(
    `R2 did not keep the headers for ${pathname}`,
  )
  expect(r2.objects.has(CliRelease.manifestPath("latest"))).toBe(false)
})

test("an old release retry cannot move the stable pointer backwards", async () => {
  await using f = await fixture()
  await f.stage()
  const newer = CliRelease.decode({
    ...f.manifest,
    version: "1.99.124",
    targets: Object.fromEntries(
      Object.entries(f.manifest.targets).map(([target, asset]) => [
        target,
        {
          ...asset,
          pathname: asset.pathname.replace("v1.99.123", "v1.99.124"),
          url: asset.url.replace("v1.99.123", "v1.99.124"),
        },
      ]),
    ),
  })
  f.objects.set(CliRelease.manifestPath("latest"), new TextEncoder().encode(JSON.stringify(newer)))
  await expect(commitCliRelease({ identity: f.manifest, store: f.store })).rejects.toThrow("backwards")
  expect(f.writes).toHaveLength(13)
})

test("while bridged, Blob gets the same archives and a manifest naming them, committed after the download store", async () => {
  await using f = await fixture()
  const directory = f.local.input.output
  await stageCliRelease({ directory, manifest: f.manifest, store: f.store, bridge: f.blob.store })
  expect(f.manifest.targets["linux-x64"]!.url.startsWith(`${DEFAULT_DOWNLOAD_ORIGIN}/`)).toBe(true)
  expect(f.blob.writes).toEqual(f.writes)
  for (const target of CliRelease.targets) {
    const pathname = f.manifest.targets[target]!.pathname
    expect(f.blob.objects.get(pathname)).toEqual(f.objects.get(pathname)!)
  }
  const versioned = CliRelease.manifestPath(f.manifest.version)
  expect(new TextDecoder().decode(f.blob.objects.get(versioned))).toBe(
    rebaseCliManifestText(
      new TextDecoder().decode(f.objects.get(versioned)),
      DEFAULT_DOWNLOAD_ORIGIN,
      LEGACY_BLOB_ORIGIN,
    ),
  )
  await verifyStagedCliRelease({ identity: f.manifest, store: f.store, bridge: f.blob.store })
  f.log.length = 0
  await commitCliRelease({ identity: f.manifest, store: f.store, bridge: f.blob.store })
  expect(f.log).toEqual([`r2 ${CliRelease.manifestPath("latest")}`, `blob ${CliRelease.manifestPath("latest")}`])
  const bridged = CliRelease.decode(
    JSON.parse(new TextDecoder().decode(f.blob.objects.get(CliRelease.manifestPath("latest")))),
    LEGACY_BLOB_ORIGIN,
  )
  expect(bridged.targets["linux-x64"]!.url).toBe(
    `${LEGACY_BLOB_ORIGIN}/${CliRelease.archivePath(f.manifest.version, "linux-x64")}`,
  )
})

test("a damaged Blob copy keeps both channels where they are", async () => {
  await using f = await fixture()
  await stageCliRelease({ directory: f.local.input.output, manifest: f.manifest, store: f.store, bridge: f.blob.store })
  const pathname = f.manifest.targets["darwin-arm64"]!.pathname
  f.blob.objects.set(
    pathname,
    f.blob.objects.get(pathname)!.map((value) => value ^ 1),
  )
  await expect(verifyStagedCliRelease({ identity: f.manifest, store: f.store, bridge: f.blob.store })).rejects.toThrow(
    "differ from the manifest",
  )
  await expect(commitCliRelease({ identity: f.manifest, store: f.store, bridge: f.blob.store })).rejects.toThrow(
    "differ from the manifest",
  )
  expect(f.objects.has(CliRelease.manifestPath("latest"))).toBe(false)
  expect(f.blob.objects.has(CliRelease.manifestPath("latest"))).toBe(false)
})

test("the Blob bridge is on unless VECTOR_CLI_BLOB_BRIDGE is false, and any other value is refused", () => {
  expect(cliBlobBridge(undefined)).toBe(true)
  expect(cliBlobBridge("")).toBe(true)
  expect(cliBlobBridge("true")).toBe(true)
  expect(cliBlobBridge("false")).toBe(false)
  for (const value of ["TRUE", "1", "no", "off"])
    expect(() => cliBlobBridge(value)).toThrow("VECTOR_CLI_BLOB_BRIDGE must be true or false")
})
