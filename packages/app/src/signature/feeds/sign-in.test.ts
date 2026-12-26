import { afterEach, expect, mock, test } from "bun:test"

// The real feed and the real queue of links, with Solid's browser build, whose effects run.
const browserSolid = "solid-js/dist/solid.js"
const solid: typeof import("solid-js") = await import(browserSolid)
mock.module("solid-js", () => solid)
const { LINK_WAITS, takeLinks } = await import("../screens/browser/link-queue")
const { wantedSite, wantSite } = await import("../screens/browser/sign-in")

const toasts: { title: string }[] = []
mock.module("@solidjs/router", () => ({
  useParams: () => ({ id: "ses_a" }),
  useLocation: () => ({ pathname: "/server/c2VydmVy/session/ses_a", search: "" }),
}))
// The stage draws the page; the feed only asks it whether the browser stands in a window of its own.
mock.module("../screens/browser/browser-stage", () => ({ inOwnWindow: () => false }))
mock.module("@/context/server-sdk", () => ({ useServerSDK: () => () => undefined }))
mock.module("@vectordevai/ui/signature/recipes/toast", () => ({
  showVxsToast: (toast: { title: string }) => void toasts.push(toast),
}))

const commands: unknown[] = []
const opened: string[] = []
const loaded = { feed: undefined as unknown as (typeof import("./sign-in.feed"))["default"] }
// At the top of the file, not in a hook: a busy machine may need longer to load the app than a hook has.
{
  window.api = { runBrowserAgent: async (input: unknown) => void commands.push(input) } as unknown as typeof window.api
  loaded.feed = (await import("./sign-in.feed")).default
}

const run = () =>
  solid.createRoot((dispose) => {
    loaded.feed.run({
      has: () => true,
      openPanel: (id: string) => opened.push(id) > 0,
      pathname: () => "/server/c2VydmVy/session/ses_a",
      t: (key: string) => key,
    } as unknown as Parameters<typeof loaded.feed.run>[0])
    return dispose
  })

afterEach(() => {
  commands.length = 0
  opened.length = 0
  toasts.length = 0
  wantSite(undefined)
})

test("the site goes to the browser beside the chat, which takes the page over from Vector first", () => {
  wantSite("vercel.com")
  const dispose = run()
  expect(wantedSite()).toBeUndefined()
  expect(opened).toEqual(["preview"])
  // Opened from here, the page would come up under a command of Vector's that is still running.
  expect(commands).toEqual([])
  expect(takeLinks("ses_a").map((link) => link.url)).toEqual(["https://vercel.com/"])
  dispose()
})

test("a site no browser takes in time is said, and opens nowhere else", async () => {
  wantSite("vercel.com")
  const dispose = run()
  await Bun.sleep(LINK_WAITS + 100)
  expect(toasts.map((toast) => toast.title)).toEqual(["vxs.browser.import.signIn.failed"])
  expect(commands).toEqual([])
  dispose()
}, 10_000)
