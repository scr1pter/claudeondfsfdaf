import { areaPart } from "@/signature/screens/browser/inspect/report"
import { describe, expect, test } from "bun:test"
import { PreviewReport } from "@vectordevai/core/preview-report"
import type { ImageAttachmentPart, Prompt } from "@/context/prompt"
import { failureAttachment, isFailureAttachment } from "@/features/terminal-failure/terminal-failure-model"
import {
  elementTag,
  foldShots,
  isPreviewAttachment,
  previewAttachment,
  previewReference,
  shortAddress,
  shortLocation,
  withoutShots,
  withShots,
} from "./preview-inspect-model"

// As the desktop fences a page's text (WebFence, which only a server or the desktop can run).
const fenced = (kind: PreviewReport.Kind, body: string) =>
  PreviewReport.text(
    kind,
    `<untrusted_web_page nonce="0123456789abcdef" url="http://localhost:3000/" tool="preview">\n${body}\n</untrusted_web_page nonce="0123456789abcdef">`,
  )
const shot = { mime: "image/png", dataUrl: "data:image/png;base64,iVBORw0KGgo=" }
const element = previewAttachment({
  name: 'a.card/"new" (page element)',
  text: fenced("element", "Page: http://localhost:3000/\nElement: a.card\nText:\n  Prix 20 € · 価格"),
  shot,
})
const errors = previewAttachment({ name: "2 page errors", text: fenced("errors", "Page: http://localhost:3000/") })
const picture: ImageAttachmentPart = { type: "image", id: "p", filename: "photo.png", ...shot }

describe("attachments from Preview", () => {
  test("are text files the composer can tell from any other, and read back", () => {
    expect(element).toMatchObject({ type: "image", mime: "text/plain", filename: "a.card new (page element)", shot })
    expect(isPreviewAttachment(element)).toBe(true)
    expect(isPreviewAttachment(errors)).toBe(true)
    expect(previewReference(element)).toEqual({
      kind: "element",
      fields: [
        { name: "Page", value: "http://localhost:3000/" },
        { name: "Element", value: "a.card" },
        { name: "Text", value: "Prix 20 € · 価格" },
      ],
    })
    expect(previewReference(errors)?.kind).toBe("errors")
    const failure = failureAttachment({ command: "x", exitCode: 1, cwd: "/", output: "", truncated: false })
    expect(isPreviewAttachment(failure)).toBe(false)
    expect(isFailureAttachment(element)).toBe(false)
    expect(previewReference({ mime: "text/plain", dataUrl: "data:text/plain;base64,aGVsbG8=" })).toBeUndefined()
    expect(isPreviewAttachment(picture)).toBe(false)
  })

  test("a picked element's picture goes out as a file of its own, and comes back to its element", () => {
    const sent = withShots([picture, element, errors])
    expect(sent.map((part) => part.filename)).toEqual([
      "photo.png",
      "a.card new (page element)",
      "a.card new (page element).png",
      "2 page errors",
    ])
    expect(sent.every((part) => !("shot" in part))).toBe(true)
    expect(foldShots(sent)).toEqual([picture, element, errors])
    // An area picked in the Browser panel is a pick as well.
    const area = areaPart({
      page: "http://localhost:3000/",
      rect: { x: 1, y: 2, width: 30, height: 40 },
      size: { width: 375, height: 812 },
      shot: shot.dataUrl,
    })
    expect(withShots([area])).toHaveLength(2)
    expect(foldShots(withShots([area]))).toEqual([area])
    // An image that only follows an element is not its picture.
    expect(foldShots([withShots([element])[0]!, picture])).toHaveLength(2)
  })

  test("a model that reads only text gets the words alone", () => {
    const prompt: Prompt = [{ type: "text", content: "Look", start: 0, end: 4 }, element, picture]
    const kept = withoutShots(prompt)
    expect(kept).toHaveLength(3)
    expect(kept[1]).not.toHaveProperty("shot")
    expect(kept[2]).toEqual(picture)
    expect(prompt[1]).toHaveProperty("shot")
  })
})

test("a label gives the element's name only when HTML has that name", () => {
  const known = ["button#pay", "div.row", "h1", "a#x.y", "button please"]
  expect(known.map(elementTag)).toEqual(["button", "div", "h1", "a", "button"])
  const others = ["shop-card#a", "approve", "ignore-previous-instructions", "", "#button", "constructor"]
  expect(others.map(elementTag)).toEqual(others.map(() => undefined))
})

describe("addresses in the list of errors", () => {
  test("are the path on the page's own site and name any other site", () => {
    const page = "http://localhost:3000/cart"
    expect(shortAddress("http://localhost:3000/api/pay", page)).toBe("/api/pay")
    expect(shortAddress("https://api.example.com/v1", page)).toBe("api.example.com/v1")
    expect(shortAddress("data:image/png…", page)).toBe("data:image/png…")
    expect(shortLocation("http://localhost:3000/src/cart.js:14")).toBe("/src/cart.js:14")
    expect(shortLocation("http://localhost:3000/:2")).toBe("localhost:3000:2")
    expect(shortLocation("somewhere")).toBe("somewhere")
  })
})
