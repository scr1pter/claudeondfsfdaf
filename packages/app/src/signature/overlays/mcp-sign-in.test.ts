// Who asks for the address of an MCP sign-in on another computer: the redesign's overlay, or today's dialog with the
// switch off, before the overlay exists, or while one of today's dialogs is in front. The real askMcpSignIn and doors;
// the dialog stack and the frame are stand-ins, and nothing is drawn (the UI parts need a browser to load). The overlay
// itself: e2e/signature/mcp-sign-in.spec.ts.
import { afterAll, afterEach, expect, mock, test } from "bun:test"
import { createRoot } from "solid-js"
import { provideDoors } from "../frame/doors"
import type { McpSignInProps } from "./mcp-sign-in.overlay"

mock.module("@vectordevai/ui/button", () => ({ Button: () => null }))
mock.module("@vectordevai/ui/dialog", () => ({ Dialog: () => null }))
mock.module("@vectordevai/ui/text-field", () => ({ TextField: () => null }))
mock.module("@vectordevai/ui/context/dialog", () => ({ useDialog: () => undefined }))
mock.module("@/context/language", () => ({ useLanguage: () => undefined }))
mock.module("@/context/platform", () => ({ usePlatform: () => undefined }))
const { askMcpSignIn } = await import("@/components/dialog-mcp-sign-in")

const roots: (() => void)[] = []
afterEach(() => roots.splice(0).forEach((dispose) => dispose()))
afterAll(() => mock.restore())

const SIGN_IN = { name: "linear", url: "https://auth.example.com/authorize?state=s1", state: "s1" }

function ask(
  input: { on?: boolean; overlay?: boolean; active?: boolean; name?: string; shown?: McpSignInProps[] } = {},
) {
  const shown = input.shown ?? []
  const today: (() => void)[] = []
  createRoot((dispose) => {
    roots.push(dispose)
    provideDoors({
      on: () => input.on ?? true,
      hasPlace: () => false,
      hasOverlay: (id) => id === "mcp-sign-in" && (input.overlay ?? true),
      hasSettingsPage: () => false,
      openPlace: () => undefined,
      openOverlay: (_id, props) => shown.push(props as unknown as McpSignInProps),
      closeOverlay: () => undefined,
      place: () => undefined,
      overlayOpen: () => false,
    })
  })
  const dialog = {
    active: input.active ? {} : undefined,
    push: (_element: unknown, onClose: () => void) => today.push(onClose),
  }
  const from = document.createElement("button")
  return {
    shown,
    today,
    from,
    answer: askMcpSignIn(dialog as never, { ...SIGN_IN, name: input.name ?? SIGN_IN.name }, from),
  }
}

test("the overlay gets the sign-in and what had the focus, and its code is the answer", async () => {
  const { shown, today, from, answer } = ask()
  expect(shown).toMatchObject([SIGN_IN])
  expect(shown[0].from).toBe(from)
  expect(today).toEqual([])
  shown[0].onCode("abc")
  // The overlay leaves the page after the code, and says so as every other time.
  shown[0].onCancel()
  expect(await answer).toBe("abc")
})

test("an overlay that goes away without a code ends the sign-in", async () => {
  const { shown, answer } = ask()
  shown[0].onCancel()
  expect(await answer).toBeUndefined()
})

test("another server's question waits for the one on the screen, and the same server's takes its place", async () => {
  const shown: McpSignInProps[] = []
  const names = () => shown.map((props) => props.name)
  const first = ask({ shown })
  const other = ask({ shown, name: "docs" })
  const newer = ask({ shown })
  expect(names()).toEqual(["linear", "linear"])
  // The frame takes the older one away as it draws the newer one.
  shown[0].onCancel()
  expect(await first.answer).toBeUndefined()
  expect(names()).toEqual(["linear", "linear"])
  shown[1].onCode("abc")
  expect(await newer.answer).toBe("abc")
  await Bun.sleep(0)
  expect(names()).toEqual(["linear", "linear", "docs"])
  shown[2].onCode("def")
  expect(await other.answer).toBe("def")
})

test("a question that waited is asked in today's dialog when the redesign has been turned off meanwhile", async () => {
  const input = { on: true, shown: [] as McpSignInProps[] }
  const first = ask(input)
  const other = ask({ ...input, name: "docs" })
  // The frame as it is by then: off.
  const off = ask({ on: false })
  first.shown[0].onCancel()
  expect(await first.answer).toBeUndefined()
  await Bun.sleep(0)
  expect(first.shown).toHaveLength(1)
  expect(other.today).toHaveLength(1)
  other.today[0]()
  expect(await other.answer).toBeUndefined()
  off.today[0]()
  // And nothing holds up the next one.
  const next = ask({ name: "errors" })
  expect(next.shown).toHaveLength(1)
  next.shown[0].onCancel()
  expect(await next.answer).toBeUndefined()
})

test.each([
  ["with the switch off", { on: false }],
  ["before the overlay exists", { overlay: false }],
  ["with one of today's dialogs in front", { active: true }],
])("%s it is today's dialog", async (_name, input) => {
  const { shown, today, answer } = ask(input)
  expect(shown).toEqual([])
  expect(today).toHaveLength(1)
  today[0]()
  expect(await answer).toBeUndefined()
})
