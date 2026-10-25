import { describe, expect, test } from "bun:test"
import {
  bridgeDesktopUpdaterMetadata,
  createDesktopDownloadManifest,
  createDesktopReleaseIntegrityManifest,
  desktopDownloadTargets,
  desktopReleaseCommitScope,
  desktopReleasePhase,
  desktopUpdaterAssets,
  latestDesktopDownloadManifestPath,
  parseDesktopDownloadManifest,
  parseDesktopReleaseChecksums,
  parseDesktopReleaseIntegrityManifest,
  rebaseDesktopManifestText,
  unbridgeDesktopUpdaterMetadata,
  validateDesktopRelease,
  validateDesktopReleaseAssetBytes,
  validateStagedDesktopRelease,
  versionedDesktopDownloadManifestPath,
  versionedDesktopReleaseIntegrityPath,
  versionedDesktopUpdaterPath,
} from "./desktop-release-manifest"
import { DEFAULT_DOWNLOAD_ORIGIN, LEGACY_BLOB_ORIGIN } from "./download-store"

const version = "1.19.98"
const origin = DEFAULT_DOWNLOAD_ORIGIN
const updateAssets = desktopUpdaterAssets.map((definition, index) => ({
  sourceName: `vector-desktop-${version}-${definition.asset}`,
  size: 1_000 + index,
  sha256: (index % 16).toString(16).repeat(64),
  sha512: Buffer.alloc(64, index + 1).toString("base64"),
}))
const updateAssetsByName = new Map(updateAssets.map((entry) => [entry.sourceName, entry]))
const installers = desktopDownloadTargets.map((definition) => {
  const sourceName = `vector-desktop-${version}-${definition.asset}`
  const record = updateAssetsByName.get(sourceName)
  if (!record) throw new Error(`Missing test updater asset: ${sourceName}`)
  return {
    target: definition.target,
    sourceName,
    filename: definition.filename,
    size: record.size,
    sha256: record.sha256,
    sha512: record.sha512,
    updaterMetadata: definition.updaterMetadata,
  }
})

function updaterMetadata(releaseVersion = version) {
  return Object.fromEntries(
    [...new Set(desktopDownloadTargets.map((definition) => definition.updaterMetadata))].map((name) => [
      name,
      [
        `version: ${releaseVersion}`,
        "files:",
        ...desktopUpdaterAssets
          .filter((definition) => definition.updaterMetadata === name && definition.advertised)
          .flatMap((definition) => {
            const sourceName = `vector-desktop-${version}-${definition.asset}`
            const record = updateAssetsByName.get(sourceName)
            if (!record) throw new Error(`Missing test updater asset: ${sourceName}`)
            return [`  - url: ${record.sourceName}`, `    sha512: ${record.sha512}`, `    size: ${record.size}`]
          }),
        `releaseDate: '2026-08-28T00:00:00.000Z'`,
      ].join("\n"),
    ]),
  )
}

const checksums = Object.fromEntries([
  ...updateAssets.map((entry) => [entry.sourceName, entry.sha256]),
  ...installers.map((entry) => [entry.filename, entry.sha256]),
])

describe("desktop release validation", () => {
  test("accepts six installers whose hashes, sizes, and updater versions agree", () => {
    expect(
      validateDesktopRelease({ version, installers, updateAssets, checksums, updaterMetadata: updaterMetadata() }),
    ).toEqual(installers)
  })

  test("rejects a missing or mismatched checksum", () => {
    const missing = { ...checksums }
    delete missing[installers[0].sourceName]
    expect(() =>
      validateDesktopRelease({
        version,
        installers,
        updateAssets,
        checksums: missing,
        updaterMetadata: updaterMetadata(),
      }),
    ).toThrow("checksums.txt has no entry")

    expect(() =>
      validateDesktopRelease({
        version,
        installers,
        updateAssets,
        checksums: { ...checksums, [installers[0].sourceName]: "f".repeat(64) },
        updaterMetadata: updaterMetadata(),
      }),
    ).toThrow("checksums.txt sha256 mismatch")
  })

  test("rejects stale updater metadata and installer size drift", () => {
    expect(() =>
      validateDesktopRelease({
        version,
        installers,
        updateAssets,
        checksums,
        updaterMetadata: updaterMetadata("1.19.97"),
      }),
    ).toThrow("version mismatch: expected 1.19.98, got 1.19.97")

    const changed = updaterMetadata()
    changed["latest-mac.yml"] = changed["latest-mac.yml"].replace(
      `size: ${installers[0].size}`,
      `size: ${installers[0].size + 1}`,
    )
    expect(() =>
      validateDesktopRelease({ version, installers, updateAssets, checksums, updaterMetadata: changed }),
    ).toThrow("size mismatch")
  })

  test("rejects installer sha512 drift in updater metadata", () => {
    const changed = updaterMetadata()
    changed["latest-mac.yml"] = changed["latest-mac.yml"].replace(
      installers[0].sha512,
      Buffer.alloc(64, 255).toString("base64"),
    )
    expect(() =>
      validateDesktopRelease({ version, installers, updateAssets, checksums, updaterMetadata: changed }),
    ).toThrow("sha512 mismatch")
  })

  test("rejects corruption in a non-installer updater payload", () => {
    const blockmap = updateAssets.find((entry) => entry.sourceName.endsWith("mac-arm64.zip.blockmap"))
    if (!blockmap) throw new Error("Missing test blockmap")
    const corrupted = updateAssets.map((entry) =>
      entry.sourceName === blockmap.sourceName ? { ...entry, sha256: "f".repeat(64) } : entry,
    )
    expect(() =>
      validateDesktopRelease({
        version,
        installers,
        updateAssets: corrupted,
        checksums,
        updaterMetadata: updaterMetadata(),
      }),
    ).toThrow(`checksums.txt sha256 mismatch for ${blockmap.sourceName}`)
  })

  test("rejects unknown, duplicate, and missing updater metadata URLs", () => {
    const unknown = updaterMetadata()
    unknown["latest.yml"] = unknown["latest.yml"].replace(
      `vector-desktop-${version}-win.exe`,
      `vector-desktop-${version}-unknown.exe`,
    )
    expect(() =>
      validateDesktopRelease({ version, installers, updateAssets, checksums, updaterMetadata: unknown }),
    ).toThrow("references unknown updater asset")

    const duplicate = updaterMetadata()
    const windows = updateAssetsByName.get(`vector-desktop-${version}-win.exe`)
    if (!windows) throw new Error("Missing test Windows updater")
    duplicate["latest.yml"] +=
      `\n  - url: ${windows.sourceName}\n    sha512: ${windows.sha512}\n    size: ${windows.size}\n`
    expect(() =>
      validateDesktopRelease({ version, installers, updateAssets, checksums, updaterMetadata: duplicate }),
    ).toThrow("Duplicate updater metadata URL")

    const missing = updaterMetadata()
    const macDmg = updateAssetsByName.get(`vector-desktop-${version}-mac-arm64.dmg`)
    if (!macDmg) throw new Error("Missing test macOS updater")
    missing["latest-mac.yml"] = missing["latest-mac.yml"].replace(
      `  - url: ${macDmg.sourceName}\n    sha512: ${macDmg.sha512}\n    size: ${macDmg.size}\n`,
      "",
    )
    expect(() =>
      validateDesktopRelease({ version, installers, updateAssets, checksums, updaterMetadata: missing }),
    ).toThrow(`has no entry for ${macDmg.sourceName}`)

    const blockmap = updaterMetadata()
    const macBlockmap = updateAssetsByName.get(`vector-desktop-${version}-mac-arm64.dmg.blockmap`)
    if (!macBlockmap) throw new Error("Missing test macOS blockmap")
    blockmap["latest-mac.yml"] +=
      `\n  - url: ${macBlockmap.sourceName}\n    sha512: ${macBlockmap.sha512}\n    size: ${macBlockmap.size}\n`
    expect(() =>
      validateDesktopRelease({ version, installers, updateAssets, checksums, updaterMetadata: blockmap }),
    ).toThrow("references unknown updater asset")
  })

  test("requires exactly one installer for each target", () => {
    expect(() =>
      validateDesktopRelease({
        version,
        installers: installers.slice(1),
        updateAssets,
        checksums,
        updaterMetadata: updaterMetadata(),
      }),
    ).toThrow("Expected 6 desktop installers, got 5")
  })
})

describe("desktop release checksums", () => {
  test("parses sha256sum output and normalizes hashes", () => {
    expect(parseDesktopReleaseChecksums(`${"A".repeat(64)}  first.dmg\n${"b".repeat(64)} *second.exe\n`)).toEqual({
      "first.dmg": "a".repeat(64),
      "second.exe": "b".repeat(64),
    })
  })

  test("rejects malformed and duplicate entries", () => {
    expect(() => parseDesktopReleaseChecksums("not-a-checksum first.dmg")).toThrow("Invalid checksums.txt entry")
    expect(() => parseDesktopReleaseChecksums(`${"a".repeat(64)}  first.dmg\n${"b".repeat(64)}  first.dmg`)).toThrow(
      "Duplicate checksums.txt entry",
    )
  })
})

describe("immutable desktop release bytes", () => {
  const expected = {
    size: 10,
    sha256: "a".repeat(64),
    sha512: Buffer.alloc(64, 1).toString("base64"),
  }

  test("accepts an identical staged object", () => {
    expect(validateDesktopReleaseAssetBytes("release.bin", expected, expected)).toBeUndefined()
  })

  test.each([
    { ...expected, size: 11 },
    { ...expected, sha256: "b".repeat(64) },
    { ...expected, sha512: Buffer.alloc(64, 2).toString("base64") },
  ])("rejects corrupt staged bytes", (actual) => {
    expect(() => validateDesktopReleaseAssetBytes("release.bin", actual, expected)).toThrow(
      "does not match validated bytes",
    )
  })
})

describe("desktop download manifest", () => {
  test("records all six immutable targets in the stable schema", () => {
    const destinations = manifestDestinations()
    const manifest = createDesktopDownloadManifest({
      version,
      channel: "latest",
      publishedAt: "2026-08-28T00:00:00.000Z",
      installers,
      destinations,
    })

    expect(manifest).toEqual({
      schemaVersion: 1,
      version,
      channel: "latest",
      publishedAt: "2026-08-28T00:00:00.000Z",
      targets: Object.fromEntries(
        installers.map((installer) => [
          installer.target,
          {
            filename: installer.filename,
            pathname: destinations[installer.target].pathname,
            url: destinations[installer.target].url,
            size: installer.size,
            sha256: installer.sha256,
            verification: "release-workflow",
          },
        ]),
      ),
    })
    expect(versionedDesktopDownloadManifestPath(version)).toBe(`releases/vector-v${version}/downloads.json`)
    expect(latestDesktopDownloadManifestPath).toBe("releases/vector-downloads/latest.json")
  })

  test("parses a complete immutable manifest for stable and beta channels", () => {
    for (const channel of ["latest", "beta"] as const) {
      const manifest = createDesktopDownloadManifest({
        version,
        channel,
        publishedAt: "2026-08-28T00:00:00.000Z",
        installers,
        destinations: manifestDestinations(),
      })
      expect(parseDesktopDownloadManifest(manifest, { version, channel, origin })).toEqual(manifest)
    }
  })

  test("rejects stale, incomplete, or redirected immutable manifests", () => {
    const manifest = createDesktopDownloadManifest({
      version,
      channel: "latest",
      publishedAt: "2026-08-28T00:00:00.000Z",
      installers,
      destinations: manifestDestinations(),
    })
    expect(() => parseDesktopDownloadManifest(manifest, { version: "1.19.99", channel: "latest", origin })).toThrow(
      "version mismatch",
    )
    expect(() => parseDesktopDownloadManifest(manifest, { version, channel: "beta", origin })).toThrow(
      "channel mismatch",
    )

    const missing = structuredClone(manifest)
    delete missing.targets["linux-arm64"]
    expect(() => parseDesktopDownloadManifest(missing, { version, channel: "latest", origin })).toThrow(
      "does not contain exactly six targets",
    )

    const redirected = structuredClone(manifest)
    redirected.targets["mac-arm64"].url = "https://example.com/vector-desktop-mac-arm64.dmg"
    expect(() => parseDesktopDownloadManifest(redirected, { version, channel: "latest", origin })).toThrow(
      "target URL is invalid",
    )
  })

  test.each([
    `https://user@downloads.vectordev.ai/releases/vector-v${version}/vector-desktop-mac-arm64.dmg`,
    `https://downloads.vectordev.ai:443/releases/vector-v${version}/vector-desktop-mac-arm64.dmg`,
    `https://downloads.vectordev.ai/releases/vector-v${version}/vector-desktop-mac-arm64.dmg?x=1`,
    `https://downloads.vectordev.ai/releases/vector-v${version}/vector-desktop-mac-arm64.dmg#x`,
    `https://downloads.vectordev.ai/releases/vector-v${version}/%76ector-desktop-mac-arm64.dmg`,
    `http://downloads.vectordev.ai/releases/vector-v${version}/vector-desktop-mac-arm64.dmg`,
  ])("rejects non-canonical target URL: %s", (url) => {
    const manifest = createDesktopDownloadManifest({
      version,
      channel: "latest",
      publishedAt: "2026-08-28T00:00:00.000Z",
      installers,
      destinations: manifestDestinations(),
    })
    manifest.targets["mac-arm64"].url = url
    expect(() => parseDesktopDownloadManifest(manifest, { version, channel: "latest", origin })).toThrow(
      "target URL is invalid",
    )
  })

  test("accepts only the origin it is asked for", () => {
    const manifest = createDesktopDownloadManifest({
      version,
      channel: "latest",
      publishedAt: "2026-08-28T00:00:00.000Z",
      installers,
      destinations: manifestDestinations(),
    })
    expect(() =>
      parseDesktopDownloadManifest(manifest, { version, channel: "latest", origin: LEGACY_BLOB_ORIGIN }),
    ).toThrow("target URL is invalid")
    const blob = manifestDestinations(LEGACY_BLOB_ORIGIN)
    const onBlob = createDesktopDownloadManifest({
      version,
      channel: "latest",
      publishedAt: "2026-08-28T00:00:00.000Z",
      installers,
      destinations: blob,
    })
    expect(parseDesktopDownloadManifest(onBlob, { version, channel: "latest", origin: LEGACY_BLOB_ORIGIN })).toEqual(
      onBlob,
    )
    expect(() => parseDesktopDownloadManifest(onBlob, { version, channel: "latest", origin })).toThrow(
      "target URL is invalid",
    )
    const mixed = structuredClone(manifest)
    mixed.targets["mac-arm64"].url = blob["mac-arm64"].url
    expect(() => parseDesktopDownloadManifest(mixed, { version, channel: "latest", origin })).toThrow(
      "target URL is invalid: mac-arm64",
    )
  })
})

describe("desktop release integrity manifest", () => {
  test("records and parses every immutable updater payload", () => {
    const destinations = Object.fromEntries(
      updateAssets.map((entry) => {
        const pathname = versionedDesktopUpdaterPath(version, entry.sourceName)
        return [entry.sourceName, { pathname, url: `${origin}/${pathname}` }]
      }),
    )
    const manifest = createDesktopReleaseIntegrityManifest({
      version,
      channel: "latest",
      assets: updateAssets,
      destinations,
    })
    expect(parseDesktopReleaseIntegrityManifest(manifest, { version, channel: "latest", origin })).toEqual(manifest)
    expect(versionedDesktopReleaseIntegrityPath(version)).toBe(`releases/vector-v${version}/integrity.json`)
  })

  test("rejects corruption and any other origin", () => {
    const destinations = Object.fromEntries(
      updateAssets.map((entry) => {
        const pathname = versionedDesktopUpdaterPath(version, entry.sourceName)
        return [entry.sourceName, { pathname, url: `${origin}/${pathname}` }]
      }),
    )
    const manifest = createDesktopReleaseIntegrityManifest({
      version,
      channel: "latest",
      assets: updateAssets,
      destinations,
    })
    manifest.assets[updateAssets[0].sourceName].sha512 = "invalid"
    expect(() => parseDesktopReleaseIntegrityManifest(manifest, { version, channel: "latest", origin })).toThrow(
      "sha512 is invalid",
    )

    const mixed = createDesktopReleaseIntegrityManifest({
      version,
      channel: "latest",
      assets: updateAssets,
      destinations,
    })
    mixed.assets[updateAssets[0].sourceName].url = mixed.assets[updateAssets[0].sourceName].url.replace(
      origin,
      LEGACY_BLOB_ORIGIN,
    )
    expect(() => parseDesktopReleaseIntegrityManifest(mixed, { version, channel: "latest", origin })).toThrow(
      `asset URL is invalid: ${updateAssets[0].sourceName}`,
    )
    expect(() =>
      parseDesktopReleaseIntegrityManifest(
        createDesktopReleaseIntegrityManifest({ version, channel: "latest", assets: updateAssets, destinations }),
        { version, channel: "latest", origin: "https://other.example.test" },
      ),
    ).toThrow("asset URL is invalid")
  })
})

describe("desktop release phase", () => {
  test("defaults to all and accepts each explicit phase", () => {
    expect(desktopReleasePhase(undefined)).toBe("all")
    expect(desktopReleasePhase("stage")).toBe("stage")
    expect(desktopReleasePhase("commit")).toBe("commit")
    expect(desktopReleasePhase("all")).toBe("all")
  })

  test("rejects an unknown phase", () => {
    expect(() => desktopReleasePhase("publish")).toThrow("must be stage, commit, or all")
  })
})

describe("desktop release commit scope", () => {
  test("defaults to a full release and accepts a download-only commit", () => {
    expect(desktopReleaseCommitScope(undefined)).toBe("full")
    expect(desktopReleaseCommitScope("full")).toBe("full")
    expect(desktopReleaseCommitScope("downloads")).toBe("downloads")
  })

  test("rejects an unknown commit scope", () => {
    expect(() => desktopReleaseCommitScope("updates")).toThrow("must be downloads or full")
  })
})

describe("staged desktop release", () => {
  const staged = () => ({
    version,
    manifest: createDesktopDownloadManifest({
      version,
      channel: "latest",
      publishedAt: "2026-08-28T00:00:00.000Z",
      installers,
      destinations: manifestDestinations(),
    }),
    integrity: createDesktopReleaseIntegrityManifest({
      version,
      channel: "latest",
      assets: updateAssets,
      destinations: Object.fromEntries(
        updateAssets.map((entry) => {
          const pathname = versionedDesktopUpdaterPath(version, entry.sourceName)
          return [entry.sourceName, { pathname, url: `${origin}/${pathname}` }]
        }),
      ),
    }),
    checksums: Object.entries(checksums)
      .map(([name, sha256]) => `${sha256}  ${name}`)
      .join("\n"),
    updaterMetadata: updaterMetadata(),
  })

  test("accepts manifests, checksums and feeds that describe one release", () => {
    expect(validateStagedDesktopRelease(staged())).toHaveLength(6)
  })

  test("rejects a staged feed that disagrees with the integrity manifest", () => {
    const release = staged()
    release.updaterMetadata["latest-mac.yml"] = release.updaterMetadata["latest-mac.yml"].replace(
      installers[0].sha512,
      Buffer.alloc(64, 255).toString("base64"),
    )
    expect(() => validateStagedDesktopRelease(release)).toThrow("sha512 mismatch")
  })
})

describe("desktop manifest rebase", () => {
  test("rewrites exactly the URLs of a downloads.json and an integrity.json", () => {
    for (const build of [
      (at: string) =>
        createDesktopDownloadManifest({
          version,
          channel: "latest",
          publishedAt: "2026-08-28T00:00:00.000Z",
          installers,
          destinations: manifestDestinations(at),
        }),
      (at: string) =>
        createDesktopReleaseIntegrityManifest({
          version,
          channel: "beta",
          assets: updateAssets,
          destinations: Object.fromEntries(
            updateAssets.map((entry) => {
              const pathname = versionedDesktopUpdaterPath(version, entry.sourceName)
              return [entry.sourceName, { pathname, url: `${at}/${pathname}` }]
            }),
          ),
        }),
    ]) {
      const blob = JSON.stringify(build(LEGACY_BLOB_ORIGIN), null, 2) + "\n"
      expect(rebaseDesktopManifestText(blob, LEGACY_BLOB_ORIGIN, origin)).toBe(
        JSON.stringify(build(origin), null, 2) + "\n",
      )
    }
  })

  test("refuses text that does not name the source origin", () => {
    const text =
      JSON.stringify(
        createDesktopDownloadManifest({
          version,
          channel: "latest",
          publishedAt: "2026-08-28T00:00:00.000Z",
          installers,
          destinations: manifestDestinations("https://other.example.test"),
        }),
        null,
        2,
      ) + "\n"
    expect(() => rebaseDesktopManifestText(text, LEGACY_BLOB_ORIGIN, origin)).toThrow("target URL is invalid")
  })
})

describe("bridged updater metadata", () => {
  const sha512 = Buffer.alloc(64, 7).toString("base64")
  const feed = [
    "version: 1.99.111",
    "files:",
    "  - url: vector-desktop-1.99.111-mac-arm64.zip",
    `    sha512: ${sha512}`,
    "    size: 177775512",
    "    blockMapSize: 185260",
    "  - url: vector-desktop-1.99.111-mac-arm64.dmg",
    `    sha512: ${sha512}`,
    "    size: 180000000",
    "path: vector-desktop-1.99.111-mac-arm64.zip",
    `sha512: ${sha512}`,
    "releaseDate: '2026-10-24T00:00:00.000Z'",
    "",
  ].join("\n")
  const base = `${origin}/releases/vector-updates/`

  test("names each file by its absolute download URL and keeps every other byte", () => {
    expect(bridgeDesktopUpdaterMetadata(feed, base)).toBe(
      [
        "version: 1.99.111",
        "files:",
        `  - url: ${base}vector-desktop-1.99.111-mac-arm64.zip`,
        `    sha512: ${sha512}`,
        "    size: 177775512",
        "    blockMapSize: 185260",
        `  - url: ${base}vector-desktop-1.99.111-mac-arm64.dmg`,
        `    sha512: ${sha512}`,
        "    size: 180000000",
        `path: ${base}vector-desktop-1.99.111-mac-arm64.zip`,
        `sha512: ${sha512}`,
        "releaseDate: '2026-10-24T00:00:00.000Z'",
        "",
      ].join("\n"),
    )
  })

  test("round trips for both update channels", () => {
    for (const channelBase of [base, `${origin}/releases/vector-beta-updates/`]) {
      expect(unbridgeDesktopUpdaterMetadata(bridgeDesktopUpdaterMetadata(feed, channelBase), channelBase)).toBe(feed)
    }
  })

  test.each([
    feed.replace("  - url: vector-desktop", `  - url: ${base}vector-desktop`),
    feed.replace("path: vector-desktop", "path: nested/vector-desktop"),
    feed.replace("path: vector-desktop-1.99.111-mac-arm64.zip", "path: 'vector-desktop-1.99.111-mac-arm64.zip'"),
  ])("refuses a file that is not a bare file name", (input) => {
    expect(() => bridgeDesktopUpdaterMetadata(input, base)).toThrow("not a bare file name")
  })

  test.each([
    `${origin}/releases/vector-updates`,
    `${origin}/releases/vector-downloads/`,
    `${origin}/mirror/releases/vector-updates/`,
    "http://downloads.vectordev.ai/releases/vector-updates/",
    "https://downloads.vectordev.ai:8443/releases/vector-updates/",
  ])("refuses the base %s", (input) => {
    expect(() => bridgeDesktopUpdaterMetadata(feed, input)).toThrow()
  })

  test("unbridges only files under its own base", () => {
    const bridged = bridgeDesktopUpdaterMetadata(feed, `${LEGACY_BLOB_ORIGIN}/releases/vector-updates/`)
    expect(() => unbridgeDesktopUpdaterMetadata(bridged, base)).toThrow(`not under ${base}`)
    expect(() => unbridgeDesktopUpdaterMetadata(feed, base)).toThrow(`not under ${base}`)
  })
})

function manifestDestinations(at = origin) {
  return Object.fromEntries(
    installers.map((installer) => [
      installer.target,
      {
        pathname: `releases/vector-v${version}/${installer.filename}`,
        url: `${at}/releases/vector-v${version}/${installer.filename}`,
      },
    ]),
  )
}
