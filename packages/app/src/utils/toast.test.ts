import { expect, test } from "bun:test"
import { signatureToast } from "./toast"

test("good news in one line is the boards' line; anything else is a card", () => {
  expect(signatureToast({ variant: "success", title: "Link copied" }).variant).toBe("line")
  expect(signatureToast({ variant: "success", title: "Shared", description: "Anyone can read it" }).variant).toBe(
    "card",
  )
  expect(signatureToast({ variant: "error", title: "Request failed" }).variant).toBe("card")
  expect(signatureToast("Open a repository first")).toMatchObject({ variant: "card", title: "Open a repository first" })
})

test("a card that says something was done has the green check, unless it has a mark of its own", () => {
  const shared = { title: "Shared", description: "Anyone can read it" }
  expect(signatureToast({ ...shared, variant: "success" }).done).toBe(true)
  expect(signatureToast({ ...shared, icon: "circle-check" })).toMatchObject({ done: true, icon: undefined })
  expect(signatureToast({ ...shared, variant: "error" }).done).toBe(false)
  expect(signatureToast(shared).done).toBe(false)
})

test("an action that only dismisses is the card's own ×", () => {
  const run = () => {}
  const toast = signatureToast({
    title: "Permission required",
    persistent: true,
    actions: [
      { label: "Go to session", onClick: run },
      { label: "Dismiss", onClick: "dismiss" },
    ],
  })
  expect(toast.actions).toEqual([{ label: "Go to session", onClick: run }])
  expect(toast.persistent).toBe(true)
})
