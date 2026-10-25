import { mkdtemp, rm } from "node:fs/promises"
import os from "node:os"
import path from "node:path"
import { CliRelease } from "@vectordevai/schema/cli-release"
import { rebaseCliManifestText } from "./cli-release-package"
import {
  bridgeDesktopUpdaterMetadata,
  desktopDownloadTargets,
  desktopUpdateAssetNames,
  desktopUpdaterMetadataFiles,
  latestDesktopDownloadManifestPath,
  parseDesktopDownloadManifest,
  parseDesktopReleaseIntegrityManifest,
  parseDesktopUpdaterMetadata,
  rebaseDesktopManifestText,
  unbridgeDesktopUpdaterMetadata,
  validateStagedDesktopRelease,
  versionedDesktopDownloadManifestPath,
  versionedDesktopReleaseIntegrityPath,
  versionedDesktopUpdaterPath,
  type DesktopReleaseChannel,
} from "./desktop-release-manifest"
import { desktopReleaseVersion } from "./desktop-release-version"
import {
  LEGACY_BLOB_ORIGIN,
  blobBridgeStore,
  downloadDigest,
  downloadHeaders,
  r2StoreFromEnv,
  readDownload,
  requireDownloadHeaders,
  type BlobStore,
  type DownloadStore,
  type R2Store,
} from "./download-store"

export type BackfillEntry = {
  store: "r2" | "blob"
  key: string
  action: "copy" | "rebase" | "verified" | "newer" | "bridge"
  bytes: number
}

type Backfill = {
  mode: "plan" | "copy"
  r2: R2Store
  blob: BlobStore
  log: (line: string) => void
  entries: BackfillEntry[]
  temporary: string
}
type Digest = { size: number; sha256: string; sha512?: string }
type Updates = NonNullable<Awaited<ReturnType<typeof backfillUpdates>>>

// Copies every download Blob serves today to the download store, then points the Blob feeds installed builds read at
// it. `plan` writes only a probe it deletes again; `copy` writes the rest, and a second `copy` changes nothing.
export async function backfillDownloads(input: {
  mode: "plan" | "copy"
  r2: R2Store
  blob: BlobStore
  log?: (line: string) => void
}) {
  if (input.blob.origin !== LEGACY_BLOB_ORIGIN) throw new Error(`The backfill reads Blob at ${LEGACY_BLOB_ORIGIN}`)
  const run: Backfill = {
    ...input,
    log: input.log ?? console.log,
    entries: [],
    temporary: await mkdtemp(path.join(os.tmpdir(), "vector-backfill-")),
  }
  try {
    await probe(run)
    const desktop = await backfillDesktopRelease(run)
    const updates: Updates[] = []
    for (const [prefix, channel] of [
      ["releases/vector-updates", "latest"],
      ["releases/vector-beta-updates", "beta"],
    ] as const) {
      const result = await backfillUpdates(run, prefix, channel)
      if (result) updates.push(result)
    }
    if (desktop) await backfillDownloadAliases(run, desktop)
    await backfillCli(run)
    await backfillKnowledgePacks(run)
    // The website hands out whatever this names, so it is the last write to the download store.
    if (desktop) {
      await pointer(run, {
        key: latestDesktopDownloadManifestPath,
        text: rebaseDesktopManifestText(desktop.latestText, LEGACY_BLOB_ORIGIN, run.r2.origin),
        version: desktop.version,
        versionOf: manifestVersion,
        action: "rebase",
      })
    }
    for (const entry of updates) await bridgeUpdates(run, entry)
    return { entries: run.entries, bytes: run.entries.reduce((total, entry) => total + entry.bytes, 0) }
  } finally {
    await rm(run.temporary, { recursive: true, force: true })
  }
}

async function probe(run: Backfill) {
  const key = `releases/vector-probe/${crypto.randomUUID()}.txt`
  const text = `Vector download backfill probe ${new Date().toISOString()}\n`
  try {
    // The store's write fails unless R2 kept the release headers.
    await run.r2.write(key, text)
    if ((await readText(run.r2, key)) !== text) throw new Error(`R2 did not serve ${key} back`)
  } finally {
    await run.r2.delete(key)
  }
  run.log(`probed ${key}`)
}

async function backfillDesktopRelease(run: Backfill) {
  const latestText = await readText(run.blob, latestDesktopDownloadManifestPath)
  if (latestText === undefined) return undefined
  const version = desktopReleaseVersion(manifestVersion(latestText))
  parseDesktopDownloadManifest(JSON.parse(latestText) as unknown, {
    version,
    channel: "latest",
    origin: LEGACY_BLOB_ORIGIN,
  })
  const release = await readStagedDesktopRelease(run, version, "latest")
  for (const installer of release.installers) await byteCopy(run, installer.pathname, installer.digest)
  await byteCopy(run, `releases/vector-v${version}/checksums.txt`, textDigest(release.checksums))
  for (const asset of Object.values(release.integrity.assets)) await byteCopy(run, asset.pathname, asset)
  for (const name of desktopUpdaterMetadataFiles) {
    await byteCopy(run, versionedDesktopUpdaterPath(version, name), textDigest(release.updaterMetadata[name]))
  }
  await immutableText(
    run,
    versionedDesktopReleaseIntegrityPath(version),
    rebaseDesktopManifestText(release.integrityText, LEGACY_BLOB_ORIGIN, run.r2.origin),
  )
  await immutableText(
    run,
    versionedDesktopDownloadManifestPath(version),
    rebaseDesktopManifestText(release.manifestText, LEGACY_BLOB_ORIGIN, run.r2.origin),
  )
  return { version, latestText, release }
}

async function backfillUpdates(run: Backfill, prefix: string, channel: DesktopReleaseChannel) {
  const texts = await Promise.all(desktopUpdaterMetadataFiles.map((name) => readText(run.blob, `${prefix}/${name}`)))
  const present = texts.filter((text) => text !== undefined)
  if (!present.length) return undefined
  if (present.length !== texts.length) throw new Error(`Blob holds only some of the ${prefix} feeds`)
  const blobFeeds = Object.fromEntries(desktopUpdaterMetadataFiles.map((name, index) => [name, present[index]!]))
  const versions = new Set(
    desktopUpdaterMetadataFiles.map((name) => parseDesktopUpdaterMetadata(name, blobFeeds[name]).version),
  )
  if (versions.size !== 1) throw new Error(`The ${prefix} feeds on Blob disagree on their version`)
  const version = [...versions][0]!
  const base = `${run.r2.origin}/${prefix}/`
  // A release made after the move stages on the download store only and bridges Blob's feeds itself, so Blob holds
  // neither its staged objects nor anything of it to copy.
  const staged = (await run.blob.find(versionedDesktopReleaseIntegrityPath(version)))
    ? await readStagedDesktopRelease(run, version, channel)
    : undefined
  const feeds = Object.fromEntries(
    desktopUpdaterMetadataFiles.map((name) => [
      name,
      staged ? staged.updaterMetadata[name] : unbridgeDesktopUpdaterMetadata(blobFeeds[name], base),
    ]),
  )
  if (!staged) {
    for (const name of desktopUpdaterMetadataFiles) {
      const current = await readText(run.r2, `${prefix}/${name}`)
      if (current === undefined || Bun.semver.order(parseDesktopUpdaterMetadata(name, current).version, version) < 0)
        throw new Error(`Blob's ${prefix}/${name} is bridged to ${version}, which R2's feed has not reached`)
    }
  }
  const payloads = new Set(desktopUpdateAssetNames(version).map((name) => `${prefix}/${name}`))
  if (staged) {
    for (const name of desktopUpdateAssetNames(version)) {
      await byteCopy(run, `${prefix}/${name}`, staged.integrity.assets[name], {
        source: versionedDesktopUpdaterPath(version, name),
      })
    }
  }
  // A differential update reads the running version's blockmap from beside the new payload. Only builds up to 1.99.110
  // would read these, and they send multi-range requests the download host answers without multipart/byteranges, so
  // they fall back to full downloads; the copies are kept in case the host ever answers them.
  for (const object of await run.blob.list(`${prefix}/`)) {
    if (!object.key.endsWith(".blockmap") || object.key.slice(prefix.length + 1).includes("/")) continue
    if (staged && payloads.has(object.key)) continue
    await byteCopy(run, object.key, await digestOf(run.blob, object.key))
  }
  for (const name of desktopUpdaterMetadataFiles) {
    await pointer(run, {
      key: `${prefix}/${name}`,
      text: feeds[name],
      version,
      versionOf: (text) => parseDesktopUpdaterMetadata(name, text).version,
      action: "copy",
    })
  }
  return { prefix, version, base, feeds, blobFeeds }
}

async function backfillDownloadAliases(
  run: Backfill,
  desktop: NonNullable<Awaited<ReturnType<typeof backfillDesktopRelease>>>,
) {
  // The aliases move with the stable manifest: R2 keeps a newer release's, and replaces an older release's.
  const current = await readText(run.r2, latestDesktopDownloadManifestPath)
  const order = current === undefined ? -1 : Bun.semver.order(manifestVersion(current), desktop.version)
  const aliases = [
    ...desktop.release.installers.map((installer) => ({
      key: `releases/vector-downloads/${installer.filename}`,
      digest: installer.digest,
    })),
    { key: "releases/vector-downloads/checksums.txt", digest: textDigest(desktop.release.checksums) },
  ]
  if (order > 0) {
    aliases.forEach((alias) => record(run, "r2", alias.key, "newer", 0))
    return
  }
  for (const alias of aliases) await byteCopy(run, alias.key, alias.digest, { overwrite: order < 0 })
}

async function backfillCli(run: Backfill) {
  // Install scripts and WSL setup ask for exact versions, so every version Blob holds is copied.
  const versions = (await run.blob.list("releases/vector-cli/v"))
    .map((object) => object.key.match(/^releases\/vector-cli\/v([^/]+)\/manifest\.json$/)?.[1])
    .filter((version) => version !== undefined)
    .sort(Bun.semver.order)
  for (const version of versions) {
    const text = await requireText(run.blob, CliRelease.manifestPath(version))
    const manifest = CliRelease.decode(JSON.parse(text), LEGACY_BLOB_ORIGIN)
    if (manifest.version !== version) throw new Error(`Blob's CLI ${version} manifest names ${manifest.version}`)
    for (const target of CliRelease.targets) {
      await byteCopy(run, manifest.targets[target]!.pathname, manifest.targets[target]!)
    }
    await immutableText(
      run,
      CliRelease.manifestPath(version),
      rebaseCliManifestText(text, LEGACY_BLOB_ORIGIN, run.r2.origin),
    )
  }
  for (const channel of ["latest", "beta"] as const) {
    const text = await readText(run.blob, CliRelease.manifestPath(channel))
    if (text === undefined) continue
    const manifest = CliRelease.decode(JSON.parse(text), LEGACY_BLOB_ORIGIN)
    if (manifest.channel !== channel || !versions.includes(manifest.version))
      throw new Error(`Blob's ${CliRelease.manifestPath(channel)} names a CLI release Blob does not hold`)
    await pointer(run, {
      key: CliRelease.manifestPath(channel),
      text: rebaseCliManifestText(text, LEGACY_BLOB_ORIGIN, run.r2.origin),
      version: manifest.version,
      versionOf: (current) => CliRelease.decode(JSON.parse(current), run.r2.origin).version,
      action: "rebase",
    })
  }
}

async function backfillKnowledgePacks(run: Backfill) {
  for (const object of await run.blob.list("releases/knowledge-pack-")) {
    const action = await byteCopy(run, object.key, await digestOf(run.blob, object.key))
    // Vector resumes a cut model download with a range request.
    if (object.key.endsWith(".onnx") && (action === "verified" || run.mode === "copy")) {
      const response = await readDownload(run.r2, `${run.r2.origin}/${object.key}`, {
        headers: { Range: "bytes=0-99" },
      })
      if (response.status !== 206 || (await response.bytes()).byteLength !== 100)
        throw new Error(`R2 does not answer a range request for ${object.key}`)
    }
  }
}

// Every feed of the prefix is decided before Blob's first write, so a refused feed leaves Blob as it was.
async function bridgeUpdates(run: Backfill, updates: Updates) {
  const feeds = await Promise.all(desktopUpdaterMetadataFiles.map((name) => bridgeFeed(run, updates, name)))
  for (const feed of feeds) {
    record(run, "blob", feed.key, feed.action, feed.action === "bridge" ? Buffer.byteLength(feed.text) : 0)
    if (feed.action === "bridge" && run.mode === "copy") await run.blob.write(feed.key, feed.text)
  }
}

async function bridgeFeed(run: Backfill, updates: Updates, name: string) {
  const key = `${updates.prefix}/${name}`
  const text = bridgeDesktopUpdaterMetadata(updates.feeds[name], updates.base)
  if (updates.blobFeeds[name] === text) return { key, text, action: "verified" as const }
  const current = await readText(run.r2, key)
  if (current && Bun.semver.order(parseDesktopUpdaterMetadata(name, current).version, updates.version) > 0)
    return { key, text, action: "newer" as const }
  if (updates.blobFeeds[name] !== updates.feeds[name])
    throw new Error(`Refusing to bridge ${key}: Blob's feed is neither ${updates.version}'s staged feed nor its bridge`)
  // A plan counts on the copy above; a copy checks that it happened.
  if (run.mode === "copy") await requireUpdatesOnR2(run, updates, name, current)
  return { key, text, action: "bridge" as const }
}

async function requireUpdatesOnR2(run: Backfill, updates: Updates, name: string, current: string | undefined) {
  if (current === undefined || parseDesktopUpdaterMetadata(name, current).version !== updates.version)
    throw new Error(`Refusing to bridge ${updates.prefix}/${name}: R2's feed is not at ${updates.version}`)
  for (const asset of desktopUpdateAssetNames(updates.version)) {
    if (!(await run.r2.find(`${updates.prefix}/${asset}`)))
      throw new Error(`Refusing to bridge ${updates.prefix}/${name}: R2 lacks ${asset}`)
  }
}

async function readStagedDesktopRelease(run: Backfill, version: string, channel: DesktopReleaseChannel) {
  const expected = { version, channel, origin: LEGACY_BLOB_ORIGIN }
  const manifestText = await requireText(run.blob, versionedDesktopDownloadManifestPath(version))
  const integrityText = await requireText(run.blob, versionedDesktopReleaseIntegrityPath(version))
  const manifest = parseDesktopDownloadManifest(JSON.parse(manifestText) as unknown, expected)
  const integrity = parseDesktopReleaseIntegrityManifest(JSON.parse(integrityText) as unknown, expected)
  const checksums = await requireText(run.blob, `releases/vector-v${version}/checksums.txt`)
  const updaterMetadata = Object.fromEntries(
    await Promise.all(
      desktopUpdaterMetadataFiles.map(
        async (name) => [name, await requireText(run.blob, versionedDesktopUpdaterPath(version, name))] as const,
      ),
    ),
  )
  validateStagedDesktopRelease({ version, manifest, integrity, checksums, updaterMetadata })
  const installers = desktopDownloadTargets.map((definition) => {
    const target = manifest.targets[definition.target]
    return {
      filename: target.filename,
      pathname: target.pathname,
      // Each installer is the same bytes as its updater payload, whose sha512 integrity.json records.
      digest: {
        size: target.size,
        sha256: target.sha256,
        sha512: integrity.assets[`vector-desktop-${version}-${definition.asset}`].sha512,
      },
    }
  })
  return { manifestText, integrityText, integrity, checksums, updaterMetadata, installers }
}

// Streams the Blob object to a temporary file, checks it against `expected`, writes it, then reads R2's public copy
// back. An existing R2 object must already match, headers included, and is never overwritten, except a pointer the
// caller replaces.
async function byteCopy(
  run: Backfill,
  key: string,
  expected: Digest,
  options: { source?: string; overwrite?: boolean } = {},
) {
  downloadHeaders(key)
  if (!options.overwrite && (await run.r2.find(key))) {
    requireDigest(key, await digestOf(run.r2, key), expected)
    // A copy that failed its header check left its object behind, so a rerun checks the headers again.
    await requireDownloadHeaders(run.r2, key)
    return record(run, "r2", key, "verified", 0)
  }
  record(run, "r2", key, "copy", expected.size)
  if (run.mode === "plan") return "copy"
  const source = options.source ?? key
  const file = path.join(run.temporary, "object")
  const response = await readDownload(run.blob, `${run.blob.origin}/${source}`)
  if (!response.ok) {
    await response.body?.cancel()
    throw new Error(`Could not read ${source} from Blob: ${response.status}`)
  }
  await Bun.write(file, response)
  requireDigest(source, await downloadDigest(Bun.file(file).stream()), expected)
  await run.r2.write(key, Bun.file(file))
  requireDigest(key, await digestOf(run.r2, key), expected)
  await rm(file)
  return "copy"
}

// Rebased manifests are immutable: the copy must already be exactly the rebased text or be absent.
async function immutableText(run: Backfill, key: string, text: string) {
  downloadHeaders(key)
  const current = await readText(run.r2, key)
  if (current !== undefined) {
    if (current !== text) throw new Error(`R2 already holds a different ${key}`)
    await requireDownloadHeaders(run.r2, key)
    return record(run, "r2", key, "verified", 0)
  }
  record(run, "r2", key, "rebase", Buffer.byteLength(text))
  if (run.mode === "copy") await writeText(run, key, text)
}

// A pointer moves only forward: R2 keeps one naming a newer release, and one naming the same release must already be
// what the backfill would write.
async function pointer(
  run: Backfill,
  input: {
    key: string
    text: string
    version: string
    versionOf: (text: string) => string
    action: "copy" | "rebase"
  },
) {
  const current = await readText(run.r2, input.key)
  const order = current === undefined ? -1 : Bun.semver.order(input.versionOf(current), input.version)
  if (order > 0) return record(run, "r2", input.key, "newer", 0)
  if (order === 0 && current !== input.text) {
    throw new Error(`R2 already holds a different ${input.key} for ${input.version}`)
  }
  if (order === 0) {
    await requireDownloadHeaders(run.r2, input.key)
    return record(run, "r2", input.key, "verified", 0)
  }
  record(run, "r2", input.key, input.action, Buffer.byteLength(input.text))
  if (run.mode === "copy") await writeText(run, input.key, input.text)
}

async function writeText(run: Backfill, key: string, text: string) {
  await run.r2.write(key, text)
  if ((await readText(run.r2, key)) !== text) throw new Error(`R2 did not keep ${key}`)
}

function record(
  run: Backfill,
  store: BackfillEntry["store"],
  key: string,
  action: BackfillEntry["action"],
  bytes: number,
) {
  run.entries.push({ store, key, action, bytes })
  run.log(`${action} ${store} ${key}${bytes ? ` (${bytes} bytes)` : ""}`)
  return action
}

async function readText(store: DownloadStore, key: string) {
  const response = await readDownload(store, `${store.origin}/${key}`)
  if (response.status === 404) {
    await response.body?.cancel()
    return undefined
  }
  if (!response.ok) {
    await response.body?.cancel()
    throw new Error(`Could not read ${store.origin}/${key}: ${response.status}`)
  }
  return response.text()
}

async function requireText(store: DownloadStore, key: string) {
  const text = await readText(store, key)
  if (text === undefined) throw new Error(`Missing ${store.origin}/${key}`)
  return text
}

async function digestOf(store: DownloadStore, key: string) {
  const response = await readDownload(store, `${store.origin}/${key}`)
  if (!response.ok || !response.body) {
    await response.body?.cancel()
    throw new Error(`Could not read ${store.origin}/${key}: ${response.status}`)
  }
  return downloadDigest(response.body)
}

function textDigest(text: string) {
  return {
    size: Buffer.byteLength(text),
    sha256: new Bun.CryptoHasher("sha256").update(text).digest("hex"),
    sha512: new Bun.CryptoHasher("sha512").update(text).digest("base64"),
  }
}

function requireDigest(key: string, actual: Digest, expected: Digest) {
  if (
    actual.size !== expected.size ||
    actual.sha256 !== expected.sha256 ||
    (expected.sha512 !== undefined && actual.sha512 !== expected.sha512)
  )
    throw new Error(`${key} does not match the bytes its manifest names`)
}

function manifestVersion(text: string) {
  const input: unknown = JSON.parse(text)
  if (typeof input !== "object" || input === null || !("version" in input) || typeof input.version !== "string")
    throw new Error("A release manifest has no version")
  return input.version
}

if (import.meta.main) {
  const mode = process.argv[2]
  if (mode !== "plan" && mode !== "copy") throw new Error("Expected plan or copy.")
  const r2 = r2StoreFromEnv(process.env)
  const token = process.env.BLOB_READ_WRITE_TOKEN
  if (!token) throw new Error("BLOB_READ_WRITE_TOKEN is required")
  const result = await backfillDownloads({ mode, r2, blob: blobBridgeStore({ token }) })
  console.log(
    `${mode === "plan" ? "Planned" : "Copied"} ${result.entries.length} objects; ${result.bytes} bytes ${mode === "plan" ? "to copy" : "copied"}`,
  )
}
