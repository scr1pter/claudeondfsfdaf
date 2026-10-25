import { describe, expect, test } from "bun:test"
import { buildIdentityPath, checkPackagedApp, checkUpdaterMetadata, updaterMetadataPath } from "./verify-package"

const good = `provider: generic
url: https://downloads.vectordev.ai/releases/vector-updates
useMultipleRangeRequest: false
updaterCacheDirName: vector-desktop-updater
`

const release = (channel: "prod" | "beta", contents: string) =>
  checkPackagedApp({
    bundleID: channel === "prod" ? "ai.vector.app" : "ai.vector.app.beta",
    version: "1.99.111",
    buildIdentity: {
      present: true,
      contents: JSON.stringify({ schemaVersion: 1, channel, version: "1.99.111", requiredCliVersion: "1.99.99" }),
    },
    updaterMetadata: { present: true, contents },
  })

describe("verifying a packaged app can self-update", () => {
  test("a --dir build is rejected", () => {
    // The 1.19.96 regression: packaged, launchable, and every update check
    // failed with ENOENT on app-update.yml.
    const result = checkUpdaterMetadata({ present: false })
    expect(result.ok).toBe(false)
    expect(result.ok === false && result.problem).toContain("--dir")
  })

  test("a real target with a feed is accepted", () => {
    expect(checkUpdaterMetadata({ present: true, contents: good })).toEqual({ ok: true })
  })

  test("a file without a feed url is rejected", () => {
    const result = checkUpdaterMetadata({ present: true, contents: "provider: generic\n" })
    expect(result.ok).toBe(false)
  })

  test("a non-https feed is rejected", () => {
    const result = checkUpdaterMetadata({
      present: true,
      contents: "provider: generic\nurl: http://example.com/releases\n",
    })
    expect(result.ok).toBe(false)
  })

  test("the metadata lives where electron-updater looks for it", () => {
    expect(updaterMetadataPath("/Applications/Vector.app")).toBe(
      "/Applications/Vector.app/Contents/Resources/app-update.yml",
    )
    expect(buildIdentityPath("/Applications/Vector.app")).toBe(
      "/Applications/Vector.app/Contents/Resources/vector-build.json",
    )
  })

  test("rejects the production shell around dev-compiled output", () => {
    const result = checkPackagedApp({
      bundleID: "ai.vector.app",
      version: "1.19.99",
      buildIdentity: {
        present: true,
        contents: JSON.stringify({
          schemaVersion: 1,
          channel: "dev",
          version: "1.19.99",
          requiredCliVersion: "1.17.14",
        }),
      },
      updaterMetadata: { present: true, contents: good },
    })
    expect(result.ok).toBe(false)
    expect(result.ok === false && result.problem).toContain("mixed-channel")
  })

  test("accepts a production package built and configured as production", () => {
    expect(
      checkPackagedApp({
        bundleID: "ai.vector.app",
        version: "1.19.99",
        buildIdentity: {
          present: true,
          contents: JSON.stringify({
            schemaVersion: 1,
            channel: "prod",
            version: "1.19.99",
            requiredCliVersion: "1.17.14",
          }),
        },
        updaterMetadata: { present: true, contents: good },
      }),
    ).toEqual({ ok: true })
  })

  test("rejects a production package pointed at the beta feed", () => {
    const result = checkPackagedApp({
      bundleID: "ai.vector.app",
      version: "1.19.99",
      buildIdentity: {
        present: true,
        contents: JSON.stringify({
          schemaVersion: 1,
          channel: "prod",
          version: "1.19.99",
          requiredCliVersion: "1.17.14",
        }),
      },
      updaterMetadata: {
        present: true,
        contents: good.replace("/vector-updates", "/vector-beta-updates"),
      },
    })
    expect(result.ok).toBe(false)
    expect(result.ok === false && result.problem).toContain("wrong update feed")
  })

  test("accepts each release channel's feed on the download store, with or without a trailing slash", () => {
    expect(release("beta", good.replace("/vector-updates", "/vector-beta-updates/"))).toEqual({ ok: true })
    expect(release("prod", good.replace("/vector-updates", "/vector-updates/"))).toEqual({ ok: true })
  })

  test("rejects a release feed on the Blob store or any other host", () => {
    for (const url of [
      "https://42qryducihx01gl0.public.blob.vercel-storage.com/releases/vector-updates",
      "https://downloads.vectordev.ai.example.com/releases/vector-updates",
      "https://vectordev.ai/releases/vector-updates",
      "https://downloads.vectordev.ai/mirror/releases/vector-updates",
    ]) {
      const result = release("prod", good.replace("https://downloads.vectordev.ai/releases/vector-updates", url))
      expect(result).toEqual({ ok: false, problem: `prod package points at the wrong update feed: ${url}.` })
    }
  })

  test("rejects a release feed that lets the updater ask for several byte ranges at once", () => {
    for (const contents of [
      good.replace("useMultipleRangeRequest: false\n", ""),
      good.replace("useMultipleRangeRequest: false", "useMultipleRangeRequest: true"),
    ]) {
      const result = release("prod", contents)
      expect(result.ok).toBe(false)
      expect(result.ok === false && result.problem).toContain("useMultipleRangeRequest: false")
    }
  })

  test("allows a development package only without a release feed", () => {
    expect(
      checkPackagedApp({
        bundleID: "ai.vector.app.dev",
        version: "1.19.99",
        buildIdentity: {
          present: true,
          contents: JSON.stringify({
            schemaVersion: 1,
            channel: "dev",
            version: "1.19.99",
            requiredCliVersion: "1.17.14",
          }),
        },
        updaterMetadata: { present: false },
      }),
    ).toEqual({ ok: true })
  })
})
