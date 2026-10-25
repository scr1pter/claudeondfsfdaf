import { expect, test } from "bun:test"
import { CliRelease } from "@vectordevai/schema/cli-release"
import { backfillDownloads } from "./backfill-downloads"
import { cliReleaseFixture } from "./cli-release-fixture"
import { packageCliRelease } from "./cli-release-package"
import { desktopReleaseFixture } from "./desktop-release-fixture"
import {
  bridgeDesktopUpdaterMetadata,
  desktopUpdaterMetadataFiles,
  parseDesktopDownloadManifest,
  rebaseDesktopManifestText,
} from "./desktop-release-manifest"
import { DEFAULT_DOWNLOAD_ORIGIN, LEGACY_BLOB_ORIGIN } from "./download-store"
import { memoryDownloadStore, text } from "./download-store-fixture"
import { commitCliRelease, stageCliRelease } from "./upload-cli-release"
import { commitDesktopRelease, stageDesktopRelease } from "./upload-desktop-release"

const previous = "1.99.109"
const stable = "1.99.110"
const onnx = "releases/knowledge-pack-1/arctic-embed-xs-q8-model_quantized.onnx"
const log = () => undefined

// Blob as the release workflows leave it before the move, and an empty download store.
async function stores() {
  const writes: string[] = []
  const blob = memoryDownloadStore("blob", LEGACY_BLOB_ORIGIN, writes)
  const r2 = memoryDownloadStore("r2", DEFAULT_DOWNLOAD_ORIGIN, writes)
  for (const version of [previous, stable]) {
    await using release = await desktopReleaseFixture(version)
    await stageDesktopRelease({ version, channel: "latest", source: release.source, store: blob })
    await commitDesktopRelease({
      version,
      channel: "latest",
      commitScope: "full",
      source: release.source,
      store: blob,
      bridge: memoryDownloadStore("discarded", DEFAULT_DOWNLOAD_ORIGIN),
    })
  }
  await using cli = await cliReleaseFixture()
  const manifest = await packageCliRelease({ ...cli.input, origin: LEGACY_BLOB_ORIGIN })
  await stageCliRelease({ directory: cli.input.output, manifest, store: blob })
  await commitCliRelease({ identity: manifest, store: blob })
  await blob.write(onnx, "model bytes ".repeat(30))
  await blob.write("releases/knowledge-pack-1/arctic-embed-xs-q8-tokenizer.json", "{}")
  blob.objects.set(`releases/vector-v${stable}/api.json`, {
    body: new TextEncoder().encode("{}"),
    contentType: "application/json",
    cacheControl: "public, max-age=31536000",
  })
  writes.length = 0
  return { blob, r2, writes, cli: manifest }
}

test("a plan writes only its probe and lists what a copy would do", async () => {
  const { blob, r2, writes } = await stores()
  const plan = await backfillDownloads({ mode: "plan", r2, blob, log })
  expect(writes).toEqual([expect.stringMatching(/^r2 releases\/vector-probe\/[a-f0-9-]+\.txt$/)])
  expect(r2.objects.size).toBe(0)
  const action = (key: string) => plan.entries.filter((entry) => entry.key === key).map((entry) => entry.action)
  expect(action(`releases/vector-v${stable}/vector-desktop-mac-arm64.dmg`)).toEqual(["copy"])
  expect(action(`releases/vector-v${stable}/downloads.json`)).toEqual(["rebase"])
  expect(action(`releases/vector-updates/vector-desktop-${previous}-mac-arm64.zip.blockmap`)).toEqual(["copy"])
  expect(action(`releases/vector-updates/vector-desktop-${previous}-mac-arm64.zip`)).toEqual([])
  expect(action("releases/vector-updates/latest.yml")).toEqual(["copy", "bridge"])
  expect(action("releases/vector-cli/latest.json")).toEqual(["rebase"])
  expect(action(onnx)).toEqual(["copy"])
  expect(action(`releases/vector-v${stable}/api.json`)).toEqual([])
  expect(plan.entries.filter((entry) => entry.store === "r2").at(-1)?.key).toBe("releases/vector-downloads/latest.json")
  expect(plan.bytes).toBe(plan.entries.reduce((total, entry) => total + entry.bytes, 0))
})

test("a copy moves every download, rebased, bridges Blob's feeds last, and a second copy changes nothing", async () => {
  const { blob, r2, writes, cli } = await stores()
  await backfillDownloads({ mode: "copy", r2, blob, log })
  const copied = writes.filter((entry) => !entry.includes("vector-probe"))
  expect(copied.slice(-5)).toEqual([
    "r2 releases/vector-downloads/latest.json",
    ...desktopUpdaterMetadataFiles.map((name) => `blob releases/vector-updates/${name}`),
  ])
  expect(copied.filter((entry) => entry.startsWith("blob "))).toHaveLength(4)

  const latest = text(r2, "releases/vector-downloads/latest.json")!
  expect(latest).toBe(
    rebaseDesktopManifestText(
      text(blob, "releases/vector-downloads/latest.json")!,
      LEGACY_BLOB_ORIGIN,
      DEFAULT_DOWNLOAD_ORIGIN,
    ),
  )
  parseDesktopDownloadManifest(JSON.parse(latest), {
    version: stable,
    channel: "latest",
    origin: DEFAULT_DOWNLOAD_ORIGIN,
  })
  for (const name of desktopUpdaterMetadataFiles) {
    const staged = text(blob, `releases/vector-v${stable}/updater/${name}`)!
    expect(text(r2, `releases/vector-updates/${name}`)).toBe(staged)
    expect(text(blob, `releases/vector-updates/${name}`)).toBe(
      bridgeDesktopUpdaterMetadata(staged, `${DEFAULT_DOWNLOAD_ORIGIN}/releases/vector-updates/`),
    )
  }
  expect(CliRelease.decode(JSON.parse(text(r2, "releases/vector-cli/latest.json")!), DEFAULT_DOWNLOAD_ORIGIN)).toEqual({
    ...cli,
    targets: Object.fromEntries(
      Object.entries(cli.targets).map(([target, asset]) => [
        target,
        { ...asset, url: `${DEFAULT_DOWNLOAD_ORIGIN}/${asset.pathname}` },
      ]),
    ),
  })
  // Everything else is a byte copy: the manifests are rebased, and Blob's feeds are now the bridge.
  const byteCopies = [...r2.objects].filter(
    ([key]) =>
      !(key.endsWith(".json") && !key.startsWith("releases/knowledge-pack-")) &&
      !key.startsWith("releases/vector-updates/latest"),
  )
  for (const [key, object] of byteCopies) expect(object.body).toEqual(blob.objects.get(key)!.body)
  expect(r2.objects.has(`releases/vector-updates/vector-desktop-${previous}-win.exe.blockmap`)).toBe(true)
  expect(r2.objects.has(`releases/vector-updates/vector-desktop-${previous}-win.exe`)).toBe(false)
  expect(r2.objects.has(`releases/vector-v${previous}/downloads.json`)).toBe(false)
  expect(r2.objects.has(`releases/vector-v${stable}/api.json`)).toBe(false)
  expect(r2.objects.has(onnx)).toBe(true)

  writes.length = 0
  const again = await backfillDownloads({ mode: "copy", r2, blob, log })
  expect(writes).toEqual([expect.stringMatching(/^r2 releases\/vector-probe\//)])
  expect(again.entries.filter((entry) => entry.action !== "verified")).toEqual([])
  expect(again.bytes).toBe(0)
})

test("a release made after the backfill is never moved backwards", async () => {
  const { blob, r2, writes, cli } = await stores()
  await backfillDownloads({ mode: "copy", r2, blob, log })
  // Desktop 1.99.111 ships through the new workflow, to R2 with Blob's feeds bridged, and so does a newer CLI.
  await using next = await desktopReleaseFixture("1.99.111")
  await stageDesktopRelease({ version: "1.99.111", channel: "latest", source: next.source, store: r2 })
  await commitDesktopRelease({
    version: "1.99.111",
    channel: "latest",
    commitScope: "full",
    source: next.source,
    store: r2,
    bridge: blob,
  })
  const newerCli = text(r2, "releases/vector-cli/latest.json")!
    .replaceAll(`v${cli.version}`, "v1.99.124")
    .replace(`"version": "${cli.version}"`, `"version": "1.99.124"`)
  await r2.write("releases/vector-cli/latest.json", newerCli)
  const before = new Map([...r2.objects].map(([key, object]) => [key, object.body]))
  writes.length = 0

  const result = await backfillDownloads({ mode: "copy", r2, blob, log })
  expect(writes).toEqual([expect.stringMatching(/^r2 releases\/vector-probe\//)])
  expect(new Map([...r2.objects].map(([key, object]) => [key, object.body]))).toEqual(before)
  const action = (key: string) => result.entries.filter((entry) => entry.key === key).map((entry) => entry.action)
  expect(action("releases/vector-downloads/latest.json")).toEqual(["newer"])
  expect(action("releases/vector-downloads/vector-desktop-win-x64.exe")).toEqual(["newer"])
  expect(action("releases/vector-cli/latest.json")).toEqual(["newer"])
  expect(action("releases/vector-updates/latest-mac.yml")).toEqual(["verified", "verified"])
})

test("an object the download store holds with other bytes fails the run and is never overwritten", async () => {
  const { blob, r2, writes } = await stores()
  const key = `releases/vector-v${stable}/vector-desktop-mac-arm64.dmg`
  await r2.write(key, "other bytes")
  writes.length = 0
  await expect(backfillDownloads({ mode: "copy", r2, blob, log })).rejects.toThrow(`${key} does not match`)
  expect(text(r2, key)).toBe("other bytes")
  expect(writes.filter((entry) => !entry.includes("vector-probe"))).toEqual([])

  await r2.delete(key)
  await r2.write(`releases/vector-v${stable}/integrity.json`, "{}")
  await expect(backfillDownloads({ mode: "copy", r2, blob, log })).rejects.toThrow(
    `R2 already holds a different releases/vector-v${stable}/integrity.json`,
  )
  expect(text(r2, `releases/vector-v${stable}/integrity.json`)).toBe("{}")
})

test("a rerun refuses an object the download store already holds without its headers", async () => {
  const { blob, r2, writes } = await stores()
  await backfillDownloads({ mode: "copy", r2, blob, log })
  // A copy that failed its header check leaves its object behind, where the rerun finds it: a byte copy, a rebased
  // manifest and a pointer.
  for (const key of [
    `releases/vector-updates/vector-desktop-${previous}-win.exe.blockmap`,
    `releases/vector-v${stable}/downloads.json`,
    "releases/vector-cli/latest.json",
  ]) {
    const object = r2.objects.get(key)!
    r2.objects.set(key, { ...object, cacheControl: "no-store" })
    writes.length = 0
    await expect(backfillDownloads({ mode: "copy", r2, blob, log })).rejects.toThrow(
      `R2 did not keep the headers for ${key}`,
    )
    expect(writes.filter((entry) => !entry.includes("vector-probe"))).toEqual([])
    r2.objects.set(key, object)
  }
})

test("Blob's feeds are bridged only from the staged feed, and never over a newer download feed", async () => {
  const tampered = await stores()
  const feed = "releases/vector-updates/latest.yml"
  await tampered.blob.write(feed, `${text(tampered.blob, feed)}# edited by hand\n`)
  tampered.writes.length = 0
  await expect(backfillDownloads({ mode: "copy", r2: tampered.r2, blob: tampered.blob, log })).rejects.toThrow(
    `Refusing to bridge ${feed}`,
  )
  expect(tampered.writes.filter((entry) => entry.startsWith("blob "))).toEqual([])

  const { blob, r2, writes } = await stores()
  const linux = "releases/vector-updates/latest-linux.yml"
  await r2.write(linux, text(blob, linux)!.replace(`version: ${stable}`, "version: 1.99.200"))
  const relative = text(blob, linux)
  writes.length = 0
  const result = await backfillDownloads({ mode: "copy", r2, blob, log })
  expect(result.entries.filter((entry) => entry.key === linux).map((entry) => entry.action)).toEqual(["newer", "newer"])
  expect(text(blob, linux)).toBe(relative)
  expect(text(r2, linux)).toContain("version: 1.99.200")
  expect(writes.filter((entry) => entry.startsWith("blob "))).toEqual(
    desktopUpdaterMetadataFiles
      .filter((name) => name !== "latest-linux.yml")
      .map((name) => `blob releases/vector-updates/${name}`),
  )
})

test("the copied model resumes with a range request", async () => {
  const { blob, r2 } = await stores()
  await backfillDownloads({ mode: "copy", r2, blob, log })
  const response = await r2.request(`${DEFAULT_DOWNLOAD_ORIGIN}/${onnx}`, { headers: { Range: "bytes=0-99" } })
  expect(response.status).toBe(206)
  expect((await response.bytes()).byteLength).toBe(100)
  const rangeless = { ...r2, request: (url: string, init: RequestInit) => r2.request(url, { ...init, headers: {} }) }
  await expect(backfillDownloads({ mode: "plan", r2: rangeless, blob, log })).rejects.toThrow(
    `R2 does not answer a range request for ${onnx}`,
  )
})
