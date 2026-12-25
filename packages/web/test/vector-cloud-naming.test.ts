import { expect, test } from "bun:test"
import path from "node:path"

// The docs describe the screens the app shows: Vector Cloud, and Connections
// for the accounts. The page keeps its /docs/cloud-services URL for old links.
// Release notes are history and keep the name they shipped with.
const OLD_NAMES = /Cloud [Ss]ervices|(?:>|→)\s*Integrations\b/

test("the docs and landing page never call it Cloud Services or send people to Integrations", async () => {
  const root = path.join(import.meta.dir, "../src")
  const files = [
    ...(await Array.fromAsync(new Bun.Glob("pages/docs/**/*.{astro,md,mdx}").scan({ cwd: root }))),
    ...(await Array.fromAsync(new Bun.Glob("components/**/*.astro").scan({ cwd: root }))),
    "data/docs-nav.ts",
  ]
  const texts = await Promise.all(
    files.map(async (file) => ({ file, text: await Bun.file(path.join(root, file)).text() })),
  )
  expect(files).toContain("pages/docs/cloud-services.astro")
  expect(texts.filter((item) => OLD_NAMES.test(item.text)).map((item) => item.file)).toEqual([])
})

test("the Cloud docs say that the screens are gone, and teach no step on them", async () => {
  const text = (await Bun.file(path.join(import.meta.dir, "../src/pages/docs/cloud-services.astro")).text()).replace(
    /\s+/g,
    " ",
  )
  // The site can go out before the release, so what the release changes is said through its label.
  expect(text).toContain("<strong>{release121.since}</strong> the Vector Cloud screens are gone")
  expect(text).toContain("<strong>More</strong> in the sidebar, then <strong>Connected tools</strong>")
  expect(text).toContain("A disconnected account cannot be connected again in Vector.")
  expect(text).not.toMatch(/open Connections|Open Vector Cloud|Hosting settings|Vector Cloud (→|>)|Use access token/)
})

test("the Cloud docs name the place where the app has the accounts", async () => {
  const app = path.join(import.meta.dir, "../../app/src/signature/i18n")
  expect(await Bun.file(path.join(app, "connections.ts")).text()).toContain(
    '"vxs.connections.title": "Connected tools"',
  )
  expect(await Bun.file(path.join(app, "connections.ts")).text()).toContain(
    '"vxs.connections.disconnect": "Disconnect"',
  )
})
