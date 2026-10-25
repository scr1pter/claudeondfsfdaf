import { expect, test } from "bun:test"
import { CliRelease } from "@vectordevai/schema/cli-release"
import { Standalone } from "../../src/installation/standalone"

const installed: Standalone.Receipt = {
  directory: "/opt/vector",
  executable: "/opt/vector/vector",
  metadata: "/opt/vector/.vector-vector",
  version: "1.2.2",
  target: "linux-x64",
  channel: "latest",
  binary: "vector",
  binarySha256: "a".repeat(64),
  archiveSha256: "b".repeat(64),
}

const selection = (origin: string) => ({
  version: "1.2.3",
  target: "linux-x64",
  filename: CliRelease.filename("linux-x64"),
  pathname: CliRelease.archivePath("1.2.3", "linux-x64"),
  url: `${origin}/${CliRelease.archivePath("1.2.3", "linux-x64")}`,
  size: 123,
  sha256: "c".repeat(64),
})

test("asks the release API for the download store's copy and accepts an archive there", async () => {
  const requests: { url: string; redirect?: RequestRedirect }[] = []
  const version = await Standalone.latest(installed, async (url, init) => {
    requests.push({ url, redirect: init.redirect })
    return Response.json(selection("https://downloads.vectordev.ai"))
  })
  expect(version).toBe("1.2.3")
  expect(requests).toEqual([
    {
      url: "https://vectordev.ai/api/cli-release?version=latest&target=linux-x64&origin=downloads",
      redirect: "error",
    },
  ])
})

test("rejects an archive on the Blob store or any host but the download store", async () => {
  for (const origin of [
    "https://42qryducihx01gl0.public.blob.vercel-storage.com",
    "http://downloads.vectordev.ai",
    "https://downloads.vectordev.ai:8443",
    "https://downloads.vectordev.ai.example.com",
    "https://vectordev.ai",
  ])
    await expect(Standalone.latest(installed, async () => Response.json(selection(origin)))).rejects.toThrow(
      "Vector returned invalid standalone release metadata.",
    )
})
