import path from "node:path"
import { CliRelease } from "@vectordevai/schema/cli-release"
import { cliReleaseUrl, hashCliFile, packageCliRelease, rebaseCliManifestText } from "./cli-release-package"
import {
  blobBridgeStore,
  downloadOrigin,
  r2StoreFromEnv,
  readDownload,
  requireDownloadHeaders,
  type DownloadStore,
} from "./download-store"
import { assertCleanArtifacts } from "../../../script/artifact-audit"

export type CliReleaseIdentity = Pick<CliRelease.Manifest, "version" | "channel" | "sourceRevision" | "catalogSha256">

export async function stageCliRelease(input: {
  directory: string
  manifest: CliRelease.Manifest
  store: DownloadStore
  // CLIs that predate the download origin read Blob's manifest, so while they are served it names Blob's copies.
  bridge?: DownloadStore
}) {
  const manifest = CliRelease.decode(input.manifest, input.store.origin)
  // Finish validating the whole local matrix before the first upload.
  for (const target of CliRelease.targets) {
    const asset = manifest.targets[target]!
    equalBytes(await hashCliFile(path.join(input.directory, asset.filename)), asset, asset.pathname)
  }
  await assertCleanArtifacts(
    CliRelease.targets.map((target) => path.join(input.directory, manifest.targets[target]!.filename)),
  )
  const staged = await stageStore(input.store, input.directory, manifest)
  if (input.bridge) {
    const text = rebaseCliManifestText(JSON.stringify(staged, null, 2) + "\n", input.store.origin, input.bridge.origin)
    await stageStore(input.bridge, input.directory, CliRelease.decode(JSON.parse(text), input.bridge.origin))
  }
  return staged
}

export async function verifyStagedCliRelease(input: {
  identity: CliReleaseIdentity
  store: DownloadStore
  bridge?: DownloadStore
}) {
  const staged = await verifyStore(input.identity, input.store)
  if (input.bridge) await verifyStore(input.identity, input.bridge)
  return staged
}

export async function commitCliRelease(input: {
  identity: CliReleaseIdentity
  store: DownloadStore
  bridge?: DownloadStore
}) {
  // Both stores pass every check before either channel pointer moves.
  const staged = await readyToCommit(input.identity, input.store)
  const bridged = input.bridge && (await readyToCommit(input.identity, input.bridge))
  // Release workflow concurrency must serialize commits to the same channel.
  // Neither store has compare-and-swap; these are the sole mutable writes/commit points.
  requireUrl(input.store, staged.pathname, (await input.store.write(staged.pathname, staged.text)).url)
  if (input.bridge && bridged)
    requireUrl(input.bridge, bridged.pathname, (await input.bridge.write(bridged.pathname, bridged.text)).url)
  return staged.manifest
}

export function cliBlobBridge(value: string | undefined) {
  if (!value || value === "true") return true
  if (value === "false") return false
  throw new Error(`VECTOR_CLI_BLOB_BRIDGE must be true or false; got ${value}.`)
}

async function stageStore(store: DownloadStore, directory: string, manifest: CliRelease.Manifest) {
  const pathname = CliRelease.manifestPath(manifest.version)
  const existing = await store.find(pathname)
  const staged = existing
    ? CliRelease.decode(JSON.parse(await remoteText(store, pathname, existing.url)), store.origin)
    : manifest
  if (JSON.stringify({ ...staged, publishedAt: manifest.publishedAt }) !== JSON.stringify(manifest))
    throw new Error("An immutable CLI manifest already exists with different release content.")
  for (const target of CliRelease.targets) {
    const asset = manifest.targets[target]!
    await immutable(store, asset.pathname, Bun.file(path.join(directory, asset.filename)), asset)
  }
  const text = JSON.stringify(staged, null, 2) + "\n"
  await immutable(store, pathname, text, {
    size: Buffer.byteLength(text),
    sha256: new Bun.CryptoHasher("sha256").update(text).digest("hex"),
  })
  return staged
}

async function verifyStore(identity: CliReleaseIdentity, store: DownloadStore) {
  const pathname = CliRelease.manifestPath(identity.version)
  const found = await store.find(pathname)
  if (!found) throw new Error("The immutable CLI manifest has not been staged.")
  const text = await remoteText(store, pathname, found.url)
  const manifest = CliRelease.decode(JSON.parse(text), store.origin)
  for (const field of ["version", "channel", "sourceRevision", "catalogSha256"] as const)
    if (manifest[field] !== identity[field]) throw new Error(`The staged CLI release has a different ${field}.`)
  // Commit is its own workflow run, and a stage that failed a header check still left that object behind.
  await requireDownloadHeaders(store, pathname)
  for (const target of CliRelease.targets) {
    const asset = manifest.targets[target]!
    await verifyStored(store, asset.pathname, asset.url, asset)
  }
  return { manifest, text }
}

async function readyToCommit(identity: CliReleaseIdentity, store: DownloadStore) {
  const staged = await verifyStore(identity, store)
  const pathname = CliRelease.manifestPath(staged.manifest.channel)
  const current = await store.find(pathname)
  if (current) {
    const manifest = CliRelease.decode(JSON.parse(await remoteText(store, pathname, current.url)), store.origin)
    if (manifest.channel !== staged.manifest.channel || Bun.semver.order(manifest.version, staged.manifest.version) > 0)
      throw new Error("Refusing to move the CLI channel backwards or across channels.")
    if (manifest.version === staged.manifest.version && JSON.stringify(manifest) !== JSON.stringify(staged.manifest))
      throw new Error("The current CLI version has different immutable release content.")
  }
  return { ...staged, pathname }
}

async function immutable(
  store: DownloadStore,
  pathname: string,
  body: Bun.BunFile | string,
  expected: { size: number; sha256: string },
) {
  const existing = await store.find(pathname)
  if (existing) return verifyStored(store, pathname, existing.url, expected)
  const written = await store.write(pathname, body).catch(async (error: unknown) => {
    // Another staging attempt may have won the immutable create, or this write stored the object and then failed its
    // header check. Reconcile only an object whose exact bytes and headers can be verified; never overwrite it.
    const raced = await store.find(pathname)
    if (!raced) throw error
    await verifyStored(store, pathname, raced.url, expected)
    return undefined
  })
  // The write itself checked the headers of what it stored.
  if (written) await verifyBytes(store, pathname, written.url, expected)
}

// An object this run's write did not check: its exact bytes, then the headers downloadHeaders(pathname) names.
async function verifyStored(
  store: DownloadStore,
  pathname: string,
  url: string,
  expected: { size: number; sha256: string },
) {
  await verifyBytes(store, pathname, url, expected)
  await requireDownloadHeaders(store, pathname)
}

function requireUrl(store: DownloadStore, pathname: string, url: string) {
  if (url !== cliReleaseUrl(store.origin, pathname))
    throw new Error("The CLI release belongs to a different storage object or origin.")
}

async function response(store: DownloadStore, pathname: string, url: string) {
  requireUrl(store, pathname, url)
  const result = await readDownload(store, url, { signal: AbortSignal.timeout(120_000) })
  if (!result.ok || !result.body) {
    await result.body?.cancel()
    throw new Error(`The staged CLI object is unavailable: ${pathname}.`)
  }
  return result
}

async function remoteText(store: DownloadStore, pathname: string, url: string) {
  const result = await response(store, pathname, url)
  const chunks: Uint8Array[] = []
  let size = 0
  const reader = result.body!.getReader()
  try {
    for (;;) {
      const chunk = await reader.read()
      if (chunk.done) break
      size += chunk.value.byteLength
      if (size > CliRelease.MAX_MANIFEST_BYTES) throw new Error("The staged CLI manifest exceeds the size limit.")
      chunks.push(chunk.value)
    }
    return Buffer.concat(chunks).toString("utf8")
  } finally {
    await reader.cancel().catch(() => undefined)
    reader.releaseLock()
  }
}

async function verifyBytes(
  store: DownloadStore,
  pathname: string,
  url: string,
  expected: { size: number; sha256: string },
) {
  const result = await response(store, pathname, url)
  const reader = result.body!.getReader()
  const hash = new Bun.CryptoHasher("sha256")
  let size = 0
  try {
    for (;;) {
      const chunk = await reader.read()
      if (chunk.done) break
      size += chunk.value.byteLength
      if (size > expected.size) throw new Error(`The staged CLI bytes exceed their recorded size: ${pathname}.`)
      hash.update(chunk.value)
    }
    equalBytes({ size, sha256: hash.digest("hex") }, expected, pathname)
  } finally {
    await reader.cancel().catch(() => undefined)
    reader.releaseLock()
  }
}

function equalBytes(
  actual: { size: number; sha256: string },
  expected: { size: number; sha256: string },
  pathname: string,
) {
  if (actual.size !== expected.size || actual.sha256 !== expected.sha256)
    throw new Error(`The CLI release bytes differ from the manifest: ${pathname}.`)
}

if (import.meta.main) {
  const phase = process.argv[2] ?? "prepare"
  if (!["prepare", "stage", "verify", "commit", "all"].includes(phase))
    throw new Error("Expected prepare, stage, verify, commit or all.")
  const required = (name: string) => {
    const value = process.env[name]
    if (!value) throw new Error(`${name} is required.`)
    return value
  }
  const origin = downloadOrigin(process.env.VECTOR_DOWNLOAD_ORIGIN)
  const bridged = cliBlobBridge(process.env.VECTOR_CLI_BLOB_BRIDGE)
  const channel = process.env.VECTOR_RELEASE_CHANNEL ?? "latest"
  if (channel !== "latest" && channel !== "beta") throw new Error("VECTOR_RELEASE_CHANNEL must be latest or beta.")
  const identity: CliReleaseIdentity = {
    version: required("VECTOR_RELEASE_VERSION"),
    channel,
    sourceRevision: required("VECTOR_SOURCE_REVISION"),
    catalogSha256: required("VECTOR_CATALOG_SHA256"),
  }
  const directory = path.resolve(
    process.env.VECTOR_CLI_RELEASE_DIR ?? path.join(import.meta.dir, "../../engine/dist-cli"),
  )
  if (phase === "prepare" || phase === "all") {
    await packageCliRelease({
      ...identity,
      origin,
      source: path.resolve(process.env.VECTOR_CLI_RELEASE_SOURCE ?? path.join(import.meta.dir, "../../engine/dist")),
      output: directory,
      publishedAt: required("VECTOR_RELEASE_PUBLISHED_AT"),
    })
    console.log(`Prepared all twelve CLI archives in ${directory}`)
  }
  if (phase !== "prepare") {
    const store = r2StoreFromEnv(process.env)
    const bridge = bridged ? blobBridgeStore({ token: required("BLOB_READ_WRITE_TOKEN") }) : undefined
    if (phase === "stage" || phase === "all") {
      const file = Bun.file(path.join(directory, "manifest.json"))
      if (file.size > CliRelease.MAX_MANIFEST_BYTES)
        throw new Error("The prepared CLI manifest exceeds the size limit.")
      const manifest = CliRelease.decode(await file.json(), origin)
      for (const field of ["version", "channel", "sourceRevision", "catalogSha256"] as const)
        if (manifest[field] !== identity[field]) throw new Error(`The prepared CLI release has a different ${field}.`)
      await stageCliRelease({ directory, manifest, store, bridge })
      console.log(`Staged CLI ${identity.version}${bridge ? " and its Blob bridge" : ""}`)
    }
    if (phase === "verify") {
      await verifyStagedCliRelease({ identity, store, bridge })
      console.log(`Verified immutable CLI ${identity.version}${bridge ? " and its Blob bridge" : ""}`)
    }
    if (phase === "commit" || phase === "all") {
      await commitCliRelease({ identity, store, bridge })
      console.log(`Committed CLI ${identity.version} to ${channel}${bridge ? " and its Blob bridge" : ""}`)
    }
  }
}
