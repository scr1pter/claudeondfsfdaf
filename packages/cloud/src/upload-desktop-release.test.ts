import { expect, test } from "bun:test"
import path from "node:path"
import { desktopReleaseFixture } from "./desktop-release-fixture"
import {
  bridgeDesktopUpdaterMetadata,
  desktopDownloadTargets,
  desktopUpdateAssetNames,
  desktopUpdaterMetadataFiles,
  parseDesktopDownloadManifest,
  parseDesktopReleaseIntegrityManifest,
} from "./desktop-release-manifest"
import { DEFAULT_DOWNLOAD_ORIGIN, LEGACY_BLOB_ORIGIN } from "./download-store"
import { memoryDownloadStore, text } from "./download-store-fixture"
import { commitDesktopRelease, stageDesktopRelease } from "./upload-desktop-release"

const version = "1.99.111"

function stores() {
  const writes: string[] = []
  return {
    writes,
    r2: memoryDownloadStore("r2", DEFAULT_DOWNLOAD_ORIGIN, writes),
    blob: memoryDownloadStore("blob", LEGACY_BLOB_ORIGIN, writes),
  }
}

test("stages every object from the local bytes under its versioned key, manifests last", async () => {
  await using release = await desktopReleaseFixture(version)
  const { r2, writes } = stores()
  await stageDesktopRelease({ version, channel: "latest", source: release.source, store: r2 })
  const versioned = `releases/vector-v${version}`
  expect(writes.toSorted()).toEqual(
    [
      ...desktopDownloadTargets.map((definition) => `${versioned}/${definition.filename}`),
      `${versioned}/checksums.txt`,
      ...[...desktopUpdateAssetNames(version), ...desktopUpdaterMetadataFiles].map(
        (name) => `${versioned}/updater/${name}`,
      ),
      `${versioned}/integrity.json`,
      `${versioned}/downloads.json`,
    ]
      .map((key) => `r2 ${key}`)
      .toSorted(),
  )
  expect(writes.slice(-2)).toEqual([`r2 ${versioned}/integrity.json`, `r2 ${versioned}/downloads.json`])
  for (const definition of desktopDownloadTargets) {
    expect(r2.objects.get(`${versioned}/${definition.filename}`)?.body).toEqual(
      await Bun.file(path.join(release.source, `vector-desktop-${version}-${definition.asset}`)).bytes(),
    )
  }
  const expected = { version, channel: "latest" as const, origin: DEFAULT_DOWNLOAD_ORIGIN }
  const manifest = parseDesktopDownloadManifest(JSON.parse(text(r2, `${versioned}/downloads.json`)!), expected)
  expect(manifest.targets["linux-x64"].url).toBe(
    `${DEFAULT_DOWNLOAD_ORIGIN}/${versioned}/vector-desktop-linux-x86_64.AppImage`,
  )
  parseDesktopReleaseIntegrityManifest(JSON.parse(text(r2, `${versioned}/integrity.json`)!), expected)
})

test("a retry reuses verified objects and keeps the first publication time, and never overwrites other bytes", async () => {
  await using release = await desktopReleaseFixture(version)
  const { r2, writes } = stores()
  await stageDesktopRelease({ version, channel: "latest", source: release.source, store: r2 })
  const staged = text(r2, `releases/vector-v${version}/downloads.json`)
  writes.length = 0
  await stageDesktopRelease({ version, channel: "latest", source: release.source, store: r2 })
  expect(writes).toEqual([])
  expect(text(r2, `releases/vector-v${version}/downloads.json`)).toBe(staged)

  const key = `releases/vector-v${version}/updater/vector-desktop-${version}-win.exe`
  r2.objects.set(key, { ...r2.objects.get(key)!, body: new TextEncoder().encode("different bytes") })
  await expect(stageDesktopRelease({ version, channel: "latest", source: release.source, store: r2 })).rejects.toThrow(
    `does not match validated bytes: ${key}`,
  )
  expect(writes).toEqual([])
})

test("a retry reuses a staged object only when the store kept its headers", async () => {
  await using release = await desktopReleaseFixture(version)
  const { r2, writes } = stores()
  await stageDesktopRelease({ version, channel: "latest", source: release.source, store: r2 })
  writes.length = 0
  // A write that failed its header check leaves its object behind, where the retry finds it.
  for (const key of [
    `releases/vector-v${version}/updater/vector-desktop-${version}-win.exe`,
    `releases/vector-v${version}/downloads.json`,
  ]) {
    const object = r2.objects.get(key)!
    r2.objects.set(key, { ...object, cacheControl: "no-store" })
    await expect(
      stageDesktopRelease({ version, channel: "latest", source: release.source, store: r2 }),
    ).rejects.toThrow(`R2 did not keep the headers for ${key}`)
    r2.objects.set(key, object)
  }
  expect(writes).toEqual([])
})

test("a full stable commit uploads payloads and feeds, then bridges Blob's feeds, then moves latest.json last", async () => {
  await using release = await desktopReleaseFixture(version)
  const { r2, blob, writes } = stores()
  await stageDesktopRelease({ version, channel: "latest", source: release.source, store: r2 })
  writes.length = 0
  await commitDesktopRelease({
    version,
    channel: "latest",
    commitScope: "full",
    source: release.source,
    store: r2,
    bridge: blob,
  })
  expect(writes).toEqual([
    ...desktopDownloadTargets.map((definition) => `r2 releases/vector-downloads/${definition.filename}`),
    "r2 releases/vector-downloads/checksums.txt",
    ...desktopUpdateAssetNames(version).map((name) => `r2 releases/vector-updates/${name}`),
    ...desktopUpdaterMetadataFiles.map((name) => `r2 releases/vector-updates/${name}`),
    ...desktopUpdaterMetadataFiles.map((name) => `blob releases/vector-updates/${name}`),
    "r2 releases/vector-downloads/latest.json",
  ])
  for (const name of desktopUpdaterMetadataFiles) {
    const feed = await Bun.file(path.join(release.source, name)).text()
    expect(text(r2, `releases/vector-updates/${name}`)).toBe(feed)
    expect(text(blob, `releases/vector-updates/${name}`)).toBe(
      bridgeDesktopUpdaterMetadata(feed, `${DEFAULT_DOWNLOAD_ORIGIN}/releases/vector-updates/`),
    )
  }
  expect(text(r2, "releases/vector-downloads/latest.json")).toBe(text(r2, `releases/vector-v${version}/downloads.json`))
  expect(r2.objects.get("releases/vector-downloads/vector-desktop-win-x64.exe")?.body).toEqual(
    await Bun.file(path.join(release.source, `vector-desktop-${version}-win-x64.exe`)).bytes(),
  )
})

test("a download-only commit moves only the stable downloads and needs no bridge", async () => {
  await using release = await desktopReleaseFixture(version)
  const { r2, writes } = stores()
  await stageDesktopRelease({ version, channel: "latest", source: release.source, store: r2 })
  writes.length = 0
  await commitDesktopRelease({
    version,
    channel: "latest",
    commitScope: "downloads",
    source: release.source,
    store: r2,
  })
  expect(writes).toEqual([
    ...desktopDownloadTargets.map((definition) => `r2 releases/vector-downloads/${definition.filename}`),
    "r2 releases/vector-downloads/checksums.txt",
    "r2 releases/vector-downloads/latest.json",
  ])
})

test("a beta commit updates and bridges the beta feed and leaves the stable downloads alone", async () => {
  const beta = "1.99.112-beta.1"
  await using release = await desktopReleaseFixture(beta)
  const { r2, blob, writes } = stores()
  await stageDesktopRelease({ version: beta, channel: "beta", source: release.source, store: r2 })
  writes.length = 0
  await commitDesktopRelease({
    version: beta,
    channel: "beta",
    commitScope: "full",
    source: release.source,
    store: r2,
    bridge: blob,
  })
  expect(writes).toEqual([
    ...[...desktopUpdateAssetNames(beta), ...desktopUpdaterMetadataFiles].map(
      (name) => `r2 releases/vector-beta-updates/${name}`,
    ),
    ...desktopUpdaterMetadataFiles.map((name) => `blob releases/vector-beta-updates/${name}`),
  ])
  expect(text(blob, "releases/vector-beta-updates/latest.yml")).toContain(
    `  - url: ${DEFAULT_DOWNLOAD_ORIGIN}/releases/vector-beta-updates/vector-desktop-${beta}-win.exe`,
  )
  await expect(
    commitDesktopRelease({
      version: beta,
      channel: "beta",
      commitScope: "downloads",
      source: release.source,
      store: r2,
    }),
  ).rejects.toThrow("require the stable channel")
})

test("a dry run validates the local release and never reaches a store", async () => {
  await using release = await desktopReleaseFixture(version)
  const refuse = () => Promise.reject(new Error("reached the store"))
  const store = { origin: DEFAULT_DOWNLOAD_ORIGIN, find: refuse, write: refuse }
  await stageDesktopRelease({ version, channel: "latest", source: release.source, store, dryRun: true })
  await commitDesktopRelease({
    version,
    channel: "latest",
    commitScope: "full",
    source: release.source,
    store,
    dryRun: true,
  })
})

test("a commit writes nothing unless the staged objects and the local bytes are the same release", async () => {
  await using release = await desktopReleaseFixture(version)
  const { r2, blob, writes } = stores()
  await stageDesktopRelease({ version, channel: "latest", source: release.source, store: r2 })
  writes.length = 0
  await expect(
    commitDesktopRelease({ version, channel: "latest", commitScope: "full", source: release.source, store: r2 }),
  ).rejects.toThrow("requires the Blob bridge store")

  await using rebuilt = await desktopReleaseFixture(version, "rebuilt ")
  await expect(
    commitDesktopRelease({
      version,
      channel: "latest",
      commitScope: "full",
      source: rebuilt.source,
      store: r2,
      bridge: blob,
    }),
  ).rejects.toThrow("Local desktop release asset differs from the staged release")

  const key = `releases/vector-v${version}/vector-desktop-mac-arm64.dmg`
  r2.objects.set(key, { ...r2.objects.get(key)!, body: new TextEncoder().encode("corrupt") })
  await expect(
    commitDesktopRelease({
      version,
      channel: "latest",
      commitScope: "full",
      source: release.source,
      store: r2,
      bridge: blob,
    }),
  ).rejects.toThrow(`does not match validated bytes: ${key}`)
  expect(writes).toEqual([])
})

test("the release step needs no secret for a dry run and names each missing secret otherwise", async () => {
  await using release = await desktopReleaseFixture(version)
  const run = async (env: Record<string, string>) => {
    const child = Bun.spawn([process.execPath, path.join(import.meta.dir, "upload-desktop-release.ts")], {
      env: {
        PATH: process.env.PATH ?? "",
        VECTOR_RELEASE_VERSION: version,
        VECTOR_RELEASE_DIR: release.source,
        ...env,
      },
      stdout: "pipe",
      stderr: "pipe",
    })
    return {
      code: await child.exited,
      output: (await new Response(child.stdout).text()) + (await new Response(child.stderr).text()),
    }
  }
  const dry = await run({ VECTOR_RELEASE_DRY_RUN: "true" })
  expect(dry.code).toBe(0)
  expect(dry.output).toContain("validated releases/vector-downloads/latest.json")
  expect(dry.output).toContain("validated bridge releases/vector-updates/latest-mac.yml")
  const missing = await run({ VECTOR_RELEASE_PHASE: "stage" })
  expect(missing.code).not.toBe(0)
  expect(missing.output).toContain(
    "R2_ACCOUNT_ID is required; R2_ACCESS_KEY_ID is required; R2_SECRET_ACCESS_KEY is required; R2_BUCKET is required",
  )
})
