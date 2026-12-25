import { expect, test } from "bun:test"
import path from "node:path"
import { CloudCli } from "../../engine/src/tool/shell/cloud-cli"
import { docsNav } from "../src/data/docs-nav"

const root = path.join(import.meta.dir, "../src")
const page = (await Bun.file(path.join(root, "pages/docs/cloud-services.astro")).text())
  .replace(/<[^>]+>/g, " ")
  .replace(/\s+/g, " ")

test("the docs call the page Deploying, at the address old links use", () => {
  expect(docsNav.flatMap((group) => group.links).find((link) => link.id === "cloud-services")?.title).toBe("Deploying")
})

// Release notes are history and keep the name they shipped with.
test("only the note on the versions that have the deploy screens names them", async () => {
  const files = [
    ...(await Array.fromAsync(new Bun.Glob("pages/**/*.{astro,md,mdx}").scan({ cwd: root }))),
    ...(await Array.fromAsync(new Bun.Glob("components/**/*.{astro,ts,tsx}").scan({ cwd: root }))),
    "data/docs-nav.ts",
  ]
  const texts = await Promise.all(
    files.map(async (file) => ({ file, text: await Bun.file(path.join(root, file)).text() })),
  )
  expect(
    texts.flatMap((item) =>
      Array.from(item.text.matchAll(/vector cloud\b|cloud services\b(?! of its own \(intent\))/gi), () => item.file),
    ),
  ).toEqual(["pages/docs/cloud-services.astro"])
  expect(page).toContain("Up to desktop 1.99.120, Home opens those screens as Vector Cloud.")
})

test("the page says how to deploy, and which commands ask every time", () => {
  expect(page).toContain("It pushes to the branch your host deploys, or runs your host's own command line")
  expect(page).toContain("asks you every time and shows the command")
  for (const command of ["vercel", "vercel --prod", "vercel dev"]) {
    expect(page).toContain(command)
    expect(CloudCli.request(command.split(" "))).toBeDefined()
  }
  for (const command of ["vercel ls", "supabase start"]) {
    expect(page).toContain(command)
    expect(CloudCli.request(command.split(" "))).toBeUndefined()
  }
})

test("the page says where an account from an earlier version is disconnected, and nowhere how to connect one", async () => {
  // The site can go out before the release, so what the release changes is said through its label.
  expect(page).toContain("{release121.since} Vector has no deploy screens of its own")
  expect(page).toContain("{release121.since} choose More in the sidebar, then Connected tools .")
  expect(page).toContain("A disconnected account cannot be connected again in Vector.")
  expect(page).not.toMatch(/open Connections|Hosting settings|Use access token|connect (?:a|your) (?:Vercel|Supabase)/i)
  const words = await Bun.file(path.join(root, "../../app/src/signature/i18n/connections.ts")).text()
  expect(words).toContain('"vxs.connections.title": "Connected tools"')
  expect(words).toContain('"vxs.connections.disconnect": "Disconnect"')
})
