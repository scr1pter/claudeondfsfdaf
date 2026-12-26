import { expect, test } from "bun:test"
import { SIGNATURE_MIRROR_KEY, applySignatureAttribute, readSignatureMirror, writeSignatureMirror } from "./flag"

function memory() {
  const map = new Map<string, string>()
  return {
    getItem: (k: string) => map.get(k) ?? null,
    setItem: (k: string, v: string) => void map.set(k, v),
    removeItem: (k: string) => void map.delete(k),
  }
}

test("the mirror round-trips, and without one the page is in the new design", () => {
  const s = memory()
  expect(readSignatureMirror(s)).toBe(true)
  writeSignatureMirror(true, s)
  expect(s.getItem(SIGNATURE_MIRROR_KEY)).toBe("1")
  expect(readSignatureMirror(s)).toBe(true)
  writeSignatureMirror(false, s)
  expect(s.getItem(SIGNATURE_MIRROR_KEY)).toBe("0")
  expect(readSignatureMirror(s)).toBe(false)
})

test("the attribute is set and removed on the root", () => {
  const root = document.createElement("html")
  applySignatureAttribute(true, root)
  expect(root.dataset.shell).toBe("signature")
  applySignatureAttribute(false, root)
  expect(root.hasAttribute("data-shell")).toBe(false)
})
