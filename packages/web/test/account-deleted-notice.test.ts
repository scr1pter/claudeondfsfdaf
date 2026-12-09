import { afterEach, expect, test } from "bun:test"
import path from "node:path"
import { GlobalRegistrator } from "../../app/scripts/test-dom"

// After a deletion the account page signs out and sends the browser to "/?deleted=1". The home page is prerendered, so
// its own inline script is what tells the person the deletion went through. The page's notice and script run here as
// the browser runs them.
const web = path.join(import.meta.dir, "..")
const index = await Bun.file(path.join(web, "src/pages/index.astro")).text()
const account = await Bun.file(path.join(web, "src/components/marketing/account/AccountPage.tsx")).text()
const notice = index.match(/<p [^>]*data-account-deleted[^>]*>[\s\S]*?<\/p>/)?.[0]
const script = index.match(/<script is:inline data-account-deleted-script>([\s\S]*?)<\/script>/)?.[1]

afterEach(async () => {
  if (GlobalRegistrator.isRegistered) await GlobalRegistrator.unregister()
})

function open(url: string) {
  GlobalRegistrator.register({ url })
  document.body.innerHTML = notice ?? ""
  new Function(script ?? "")()
  return document.querySelector<HTMLElement>("[data-account-deleted]")
}

test("the account page sends a deleted account to the home page's notice", () => {
  expect(account).toContain('location.replace("/?deleted=1")')
  expect(notice).toBeDefined()
  expect(script).toBeDefined()
})

test("the home page says the account was deleted, once", () => {
  const shown = open("https://vectordev.ai/?deleted=1")
  expect(shown?.hidden).toBe(false)
  expect(shown?.getAttribute("role")).toBe("status")
  expect(shown?.textContent?.trim()).toBe("Your Vector account was deleted.")
  // The address loses the marker, so reloading or sharing the page does not repeat the notice.
  expect(location.pathname + location.search).toBe("/")
})

test("the home page shows no deletion notice otherwise", async () => {
  expect(open("https://vectordev.ai/")?.hidden).toBe(true)
  await GlobalRegistrator.unregister()
  expect(open("https://vectordev.ai/?deleted=0")?.hidden).toBe(true)
})
