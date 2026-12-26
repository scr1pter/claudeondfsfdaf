import { describe, expect, test } from "bun:test"
import { errorDescriptionKey } from "@/pages/error-description"
import { crashDetails, safely, startupSignature, updateButton } from "./startup-model"

describe("startupSignature", () => {
  test("the saved mirror answers once the attribute has gone with the settings", () => {
    expect(startupSignature(undefined, true)).toBe(true)
    expect(startupSignature("signature", false)).toBe(true)
    expect(startupSignature(undefined, false)).toBe(false)
  })
})

describe("crashDetails", () => {
  test("keeps the text of an ordinary error", () => {
    const text =
      "TypeError: x is not a function\n    at App (src/app.tsx:652:7)\n    at http://127.0.0.1:3000/src/a.ts?t=1"
    expect(crashDetails(() => text, "unreadable")).toBe(text)
  })

  test("answers when the error cannot be read", () => {
    expect(
      crashDetails(() => {
        throw new Error("no")
      }, "unreadable"),
    ).toBe("unreadable")
  })

  test("leaves out passwords", () => expect(crashDetails(() => "password=value", "")).toBe("password=[redacted]"))
})

test("the description of an error that cannot be read is the general one", () => {
  const { proxy, revoke } = Proxy.revocable({}, {})
  revoke()
  expect(safely(() => errorDescriptionKey(proxy), "error.page.description")).toBe("error.page.description")
})

describe("updateButton", () => {
  test("is left out without an updater, or with updates turned off", () => {
    expect(updateButton(undefined)).toBeUndefined()
    expect(updateButton({ status: "disabled" })).toBeUndefined()
  })

  test("installs what is ready, says what is going on, and checks otherwise", () => {
    expect(updateButton({ status: "ready", version: "2.0.1" })).toEqual({ run: "install", version: "2.0.1" })
    expect(updateButton({ status: "idle" })).toEqual({ run: "check", latest: false })
    expect(updateButton({ status: "up-to-date" })).toEqual({ run: "check", latest: true })
    expect(updateButton({ status: "checking" })).toEqual({ run: "wait", label: "settings.updates.action.checking" })
    expect(updateButton({ status: "downloading", version: "2.0.1" })).toEqual({
      run: "wait",
      label: "settings.updates.action.downloading",
    })
    expect(updateButton({ status: "installing", version: "2.0.1" })).toEqual({
      run: "wait",
      label: "settings.updates.action.installing",
    })
  })
})
