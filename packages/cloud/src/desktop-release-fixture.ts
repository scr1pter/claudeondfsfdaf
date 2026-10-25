import { mkdtemp, rm } from "node:fs/promises"
import os from "node:os"
import path from "node:path"
import {
  desktopDownloadTargets,
  desktopUpdateAssetNames,
  desktopUpdaterAssets,
  desktopUpdaterMetadataFiles,
} from "./desktop-release-manifest"

// A complete local desktop release as the build leaves it: sixteen payloads, checksums.txt and four relative feeds.
// `variant` changes every payload's bytes while keeping the release consistent.
export async function desktopReleaseFixture(version: string, variant = "") {
  const source = await mkdtemp(path.join(os.tmpdir(), "vector-desktop-release-test-"))
  const records = new Map<string, { size: number; sha256: string; sha512: string }>()
  for (const name of desktopUpdateAssetNames(version)) {
    const bytes = new TextEncoder().encode(`${variant}${name}\n`)
    await Bun.write(path.join(source, name), bytes)
    records.set(name, {
      size: bytes.length,
      sha256: new Bun.CryptoHasher("sha256").update(bytes).digest("hex"),
      sha512: new Bun.CryptoHasher("sha512").update(bytes).digest("base64"),
    })
  }
  const record = (asset: string) => records.get(`vector-desktop-${version}-${asset}`)!
  await Bun.write(
    path.join(source, "checksums.txt"),
    [
      ...[...records].map(([name, entry]) => `${entry.sha256}  ${name}`),
      ...desktopDownloadTargets.map((definition) => `${record(definition.asset).sha256}  ${definition.filename}`),
    ].join("\n") + "\n",
  )
  for (const feed of desktopUpdaterMetadataFiles) {
    const advertised = desktopUpdaterAssets.filter(
      (definition) => definition.updaterMetadata === feed && definition.advertised,
    )
    await Bun.write(
      path.join(source, feed),
      [
        `version: ${version}`,
        "files:",
        ...advertised.flatMap((definition) => [
          `  - url: vector-desktop-${version}-${definition.asset}`,
          `    sha512: ${record(definition.asset).sha512}`,
          `    size: ${record(definition.asset).size}`,
        ]),
        `path: vector-desktop-${version}-${advertised[0]!.asset}`,
        `sha512: ${record(advertised[0]!.asset).sha512}`,
        "releaseDate: '2026-10-24T00:00:00.000Z'",
        "",
      ].join("\n"),
    )
  }
  return { version, source, [Symbol.asyncDispose]: () => rm(source, { recursive: true, force: true }) }
}
