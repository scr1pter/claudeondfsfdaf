import path from "node:path"
import {
  bridgeDesktopUpdaterMetadata,
  createDesktopDownloadManifest,
  createDesktopReleaseIntegrityManifest,
  desktopDownloadTargets,
  desktopReleaseCommitScope,
  desktopReleasePhase,
  desktopUpdateAssetNames,
  desktopUpdaterMetadataFiles,
  latestDesktopDownloadManifestPath,
  parseDesktopDownloadManifest,
  parseDesktopReleaseChecksums,
  parseDesktopReleaseIntegrityManifest,
  validateDesktopRelease,
  validateDesktopReleaseAssetBytes,
  validateStagedDesktopRelease,
  versionedDesktopDownloadManifestPath,
  versionedDesktopReleaseIntegrityPath,
  versionedDesktopUpdaterPath,
  type DesktopReleaseChannel,
  type DesktopReleaseCommitScope,
} from "./desktop-release-manifest"
import { desktopReleaseVersion } from "./desktop-release-version"
import {
  blobBridgeStore,
  downloadDigest,
  downloadOrigin,
  r2StoreFromEnv,
  readDownload,
  requireDownloadHeaders,
  type DownloadStore,
} from "./download-store"

type DesktopReleaseInput = {
  version: string
  channel: DesktopReleaseChannel
  source: string
  store: DownloadStore
  dryRun?: boolean
}
type DesktopRelease = ReturnType<typeof desktopRelease>

export async function stageDesktopRelease(input: DesktopReleaseInput) {
  const release = desktopRelease(input)
  const local = await validateLocalRelease(release)

  for (const name of new Set([...release.updateAssets, ...release.downloads.keys()])) {
    const downloadName = release.downloads.get(name)
    const pathnames = [
      ...(downloadName ? [`releases/vector-v${input.version}/${downloadName}`] : []),
      ...(release.updateAssets.includes(name) ? [versionedDesktopUpdaterPath(input.version, name)] : []),
    ]
    const record = local.files.get(name)
    if (!record) throw new Error(`Missing validated desktop release asset: ${name}`)
    await publishImmutableFile(release, name, pathnames, record)
  }

  for (const name of release.updateMetadata) {
    const record = local.files.get(name)
    if (!record) throw new Error(`Missing validated desktop release metadata: ${name}`)
    await publishImmutableFile(release, name, [versionedDesktopUpdaterPath(input.version, name)], record)
  }

  const integrity = createDesktopReleaseIntegrityManifest({
    version: input.version,
    channel: input.channel,
    assets: local.updateAssets,
    destinations: Object.fromEntries(
      local.updateAssets.map((entry) => {
        const pathname = versionedDesktopUpdaterPath(input.version, entry.sourceName)
        return [entry.sourceName, { pathname, url: `${input.store.origin}/${pathname}` }]
      }),
    ),
  })
  await publishImmutableText(
    release,
    versionedDesktopReleaseIntegrityPath(input.version),
    JSON.stringify(integrity, null, 2) + "\n",
  )

  const manifestPath = versionedDesktopDownloadManifestPath(input.version)
  const existingManifest =
    !input.dryRun && (await findStaged(release, manifestPath))
      ? parseDesktopDownloadManifest(JSON.parse(await readStagedText(release, manifestPath)) as unknown, {
          version: input.version,
          channel: input.channel,
          origin: input.store.origin,
        })
      : undefined
  const manifest = createDesktopDownloadManifest({
    version: input.version,
    channel: input.channel,
    publishedAt: existingManifest?.publishedAt ?? new Date().toISOString(),
    installers: local.installers,
    destinations: Object.fromEntries(
      local.installers.map((installer) => {
        const pathname = `releases/vector-v${input.version}/${installer.filename}`
        return [installer.target, { pathname, url: `${input.store.origin}/${pathname}` }]
      }),
    ),
  })
  await publishImmutableText(release, manifestPath, JSON.stringify(manifest, null, 2) + "\n")
}

export async function commitDesktopRelease(
  input: DesktopReleaseInput & { commitScope: DesktopReleaseCommitScope; bridge?: DownloadStore },
) {
  if (input.commitScope === "downloads" && input.channel !== "latest") {
    throw new Error("Download-only desktop releases require the stable channel")
  }
  if (input.commitScope === "full" && !input.dryRun && !input.bridge) {
    throw new Error("A full desktop release commit requires the Blob bridge store")
  }
  const release = desktopRelease(input)
  if (input.dryRun) {
    if (input.channel === "latest") {
      release.downloads.forEach((downloadName) => console.log(`validated releases/vector-downloads/${downloadName}`))
    }
    if (input.commitScope === "full") {
      release.updateAssets.forEach((name) => console.log(`validated ${release.updatePrefix}/${name}`))
      release.updateMetadata.forEach((name) => console.log(`validated ${release.updatePrefix}/${name}`))
      release.updateMetadata.forEach((name) => console.log(`validated bridge ${release.updatePrefix}/${name}`))
    }
    if (input.channel === "latest") console.log(`validated ${latestDesktopDownloadManifestPath}`)
    return
  }

  const staged = await verifyStagedRelease(release)
  // Every committed object is uploaded from the local bytes, so they must be the bytes that were staged and verified.
  const local = await validateLocalRelease(release)
  const stagedRecords = new Map([
    ...Object.entries(staged.integrity.assets),
    ["checksums.txt", hashBytes(Buffer.from(staged.checksums))],
    ...Object.entries(staged.updaterMetadata).map(([name, text]) => [name, hashBytes(Buffer.from(text))] as const),
  ])
  for (const [name, record] of local.files) {
    const expected = stagedRecords.get(name)
    if (
      !expected ||
      expected.size !== record.size ||
      expected.sha256 !== record.sha256 ||
      expected.sha512 !== record.sha512
    ) {
      throw new Error(`Local desktop release asset differs from the staged release: ${name}`)
    }
  }

  if (input.channel === "latest") {
    for (const definition of desktopDownloadTargets) {
      await uploadLocal(release, `releases/vector-downloads/${definition.filename}`, release.asset(definition.asset))
    }
    await uploadLocal(release, "releases/vector-downloads/checksums.txt", "checksums.txt")
  }

  if (input.commitScope === "full") {
    for (const name of release.updateAssets) await uploadLocal(release, `${release.updatePrefix}/${name}`, name)
    for (const name of release.updateMetadata) await uploadLocal(release, `${release.updatePrefix}/${name}`, name)
    // Installed builds up to 1.99.110 read their feed from Blob, so Blob keeps a copy naming the payloads above by
    // absolute URL. It is written only once every payload and feed it names is on the download store.
    for (const name of release.updateMetadata) {
      await input.bridge!.write(
        `${release.updatePrefix}/${name}`,
        bridgeDesktopUpdaterMetadata(staged.updaterMetadata[name], `${input.store.origin}/${release.updatePrefix}/`),
      )
      console.log(`bridged ${release.updatePrefix}/${name}`)
    }
  }

  // The public download manifest is the stable commit point and must remain the
  // final operation. Beta releases have no stable download aliases or manifest.
  if (input.channel === "latest") {
    await input.store.write(latestDesktopDownloadManifestPath, staged.manifestText)
    console.log(`uploaded ${latestDesktopDownloadManifestPath}`)
  }
}

function desktopRelease(input: DesktopReleaseInput) {
  const asset = (name: string) => `vector-desktop-${input.version}-${name}`
  return {
    ...input,
    asset,
    downloads: new Map<string, string>([
      ...desktopDownloadTargets.map((definition) => [asset(definition.asset), definition.filename] as const),
      ["checksums.txt", "checksums.txt"],
    ]),
    updateAssets: desktopUpdateAssetNames(input.version),
    updateMetadata: [...desktopUpdaterMetadataFiles],
    updatePrefix: input.channel === "beta" ? "releases/vector-beta-updates" : "releases/vector-updates",
  }
}

async function validateLocalRelease(release: DesktopRelease) {
  const required = new Set([...release.downloads.keys(), ...release.updateAssets, ...release.updateMetadata])
  const missing = (
    await Promise.all(
      [...required].map(async (name) => ({
        name,
        present: await Bun.file(path.join(release.source, name)).exists(),
      })),
    )
  ).filter((entry) => !entry.present)
  if (missing.length) {
    throw new Error(`Missing desktop release asset: ${missing.map((entry) => entry.name).join(", ")}`)
  }

  // Sequential hashing keeps sixteen large cross-platform release payloads from
  // competing for disk bandwidth and finishes before the first immutable upload.
  const files = new Map<string, Awaited<ReturnType<typeof downloadDigest>>>()
  for (const name of required) files.set(name, await downloadDigest(Bun.file(path.join(release.source, name)).stream()))
  const updateAssetRecords = release.updateAssets.map((sourceName) => {
    const record = files.get(sourceName)
    if (!record) throw new Error(`Missing hashed updater asset: ${sourceName}`)
    return { sourceName, ...record }
  })
  const installers = desktopDownloadTargets.map((definition) => {
    const sourceName = release.asset(definition.asset)
    const record = files.get(sourceName)
    if (!record) throw new Error(`Missing hashed desktop installer: ${sourceName}`)
    return {
      target: definition.target,
      sourceName,
      filename: definition.filename,
      ...record,
      updaterMetadata: definition.updaterMetadata,
    }
  })
  const checksums = parseDesktopReleaseChecksums(await Bun.file(path.join(release.source, "checksums.txt")).text())
  const updaterMetadata = Object.fromEntries(
    await Promise.all(
      release.updateMetadata.map(
        async (name) => [name, await Bun.file(path.join(release.source, name)).text()] as const,
      ),
    ),
  )
  validateDesktopRelease({
    version: release.version,
    installers,
    updateAssets: updateAssetRecords,
    checksums,
    updaterMetadata,
  })
  return { installers, updateAssets: updateAssetRecords, files }
}

async function verifyStagedRelease(release: DesktopRelease) {
  const expected = { version: release.version, channel: release.channel, origin: release.store.origin }
  const manifestPath = versionedDesktopDownloadManifestPath(release.version)
  if (!(await findStaged(release, manifestPath)))
    throw new Error(`Missing staged desktop release object: ${manifestPath}`)
  const manifestText = await readStagedText(release, manifestPath)
  const manifest = parseDesktopDownloadManifest(JSON.parse(manifestText) as unknown, expected)
  const integrityPath = versionedDesktopReleaseIntegrityPath(release.version)
  if (!(await findStaged(release, integrityPath))) {
    throw new Error(`Missing staged desktop release object: ${integrityPath}`)
  }
  const integrity = parseDesktopReleaseIntegrityManifest(
    JSON.parse(await readStagedText(release, integrityPath)) as unknown,
    expected,
  )
  const checksums = await readStagedText(release, `releases/vector-v${release.version}/checksums.txt`)
  const updaterMetadata = Object.fromEntries(
    await Promise.all(
      release.updateMetadata.map(
        async (name) =>
          [name, await readStagedText(release, versionedDesktopUpdaterPath(release.version, name))] as const,
      ),
    ),
  )
  validateStagedDesktopRelease({ version: release.version, manifest, integrity, checksums, updaterMetadata })
  for (const entry of Object.values(integrity.assets)) await verifyRemoteAsset(release, entry.pathname, entry)
  for (const definition of desktopDownloadTargets) {
    const target = manifest.targets[definition.target]
    const updater = integrity.assets[release.asset(definition.asset)]
    await verifyRemoteAsset(release, target.pathname, {
      size: target.size,
      sha256: target.sha256,
      sha512: updater.sha512,
    })
  }
  return { manifestText, integrity, checksums, updaterMetadata }
}

async function publishImmutableFile(
  release: DesktopRelease,
  name: string,
  pathnames: string[],
  expected: { size: number; sha256: string; sha512: string },
) {
  for (const pathname of pathnames) {
    if (release.dryRun) {
      console.log(`validated ${pathname}`)
      continue
    }
    if (await findStaged(release, pathname)) {
      await verifyRemoteAsset(release, pathname, expected)
      // A write that failed its header check left its object behind, so a retry checks the headers again.
      await requireDownloadHeaders(release.store, pathname)
      console.log(`reused ${pathname}`)
      continue
    }
    await uploadLocal(release, pathname, name)
  }
}

async function publishImmutableText(release: DesktopRelease, pathname: string, contents: string) {
  if (release.dryRun) {
    console.log(`validated ${pathname}`)
    return
  }
  if (await findStaged(release, pathname)) {
    await verifyRemoteAsset(release, pathname, hashBytes(Buffer.from(contents)))
    await requireDownloadHeaders(release.store, pathname)
    console.log(`reused ${pathname}`)
    return
  }
  await release.store.write(pathname, contents)
  console.log(`uploaded ${pathname}`)
}

async function uploadLocal(release: DesktopRelease, pathname: string, name: string) {
  await release.store.write(pathname, Bun.file(path.join(release.source, name)))
  console.log(`uploaded ${pathname}`)
}

// A store answers with its own public URL for the key, the exact-origin check the manifests make too.
async function findStaged(release: DesktopRelease, pathname: string) {
  const found = await release.store.find(pathname)
  if (found && found.url !== `${release.store.origin}/${pathname}`) {
    throw new Error(`Invalid staged desktop release URL: ${found.url}`)
  }
  return found !== undefined
}

async function readStagedText(release: DesktopRelease, pathname: string) {
  const response = await readDownload(release.store, `${release.store.origin}/${pathname}`)
  if (!response.ok) {
    await response.body?.cancel()
    throw new Error(`Missing staged desktop release object: ${pathname}`)
  }
  return response.text()
}

async function verifyRemoteAsset(
  release: DesktopRelease,
  pathname: string,
  expected: { size: number; sha256: string; sha512: string },
) {
  const response = await readDownload(release.store, `${release.store.origin}/${pathname}`)
  if (!response.ok || !response.body) throw new Error(`Missing staged desktop release object: ${pathname}`)
  validateDesktopReleaseAssetBytes(pathname, await downloadDigest(response.body), expected)
}

function hashBytes(bytes: Uint8Array) {
  const sha256 = new Bun.CryptoHasher("sha256")
  const sha512 = new Bun.CryptoHasher("sha512")
  sha256.update(bytes)
  sha512.update(bytes)
  return { size: bytes.byteLength, sha256: sha256.digest("hex"), sha512: sha512.digest("base64") }
}

if (import.meta.main) {
  const version = desktopReleaseVersion(process.env.VECTOR_RELEASE_VERSION)
  const channel = process.env.VECTOR_RELEASE_CHANNEL === "beta" ? "beta" : "latest"
  const phase = desktopReleasePhase(process.env.VECTOR_RELEASE_PHASE)
  const commitScope = desktopReleaseCommitScope(process.env.VECTOR_RELEASE_COMMIT_SCOPE)
  const source = path.resolve(process.env.VECTOR_RELEASE_DIR ?? path.join(import.meta.dir, "../../desktop/dist"))
  const dryRun = process.env.VECTOR_RELEASE_DRY_RUN === "true"
  if (commitScope === "downloads" && channel !== "latest") {
    throw new Error("Download-only desktop releases require the stable channel")
  }
  const committing = phase === "commit" || phase === "all"
  const token = process.env.BLOB_READ_WRITE_TOKEN
  if (!dryRun && committing && commitScope === "full" && !token) throw new Error("BLOB_READ_WRITE_TOKEN is required")
  // A dry run validates the local release only and never reaches storage, so it needs no secret.
  const refuse = () => Promise.reject(new Error("A dry run never reaches download storage"))
  const store = dryRun
    ? { origin: downloadOrigin(process.env.VECTOR_DOWNLOAD_ORIGIN), find: refuse, write: refuse }
    : r2StoreFromEnv(process.env)
  if (phase === "stage" || phase === "all") await stageDesktopRelease({ version, channel, source, store, dryRun })
  if (committing) {
    await commitDesktopRelease({
      version,
      channel,
      commitScope,
      source,
      store,
      bridge: token && !dryRun && commitScope === "full" ? blobBridgeStore({ token }) : undefined,
      dryRun,
    })
  }
}
