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
