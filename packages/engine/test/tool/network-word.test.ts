import { describe, expect, test } from "bun:test"
import { NetworkWord } from "../../src/tool/shell/network-word"

const kind = (word: string, item = word, options: { posix?: boolean; folders?: string[] } = {}) =>
  NetworkWord.kind({
    word,
    item,
    posix: options.posix ?? false,
    folders: options.folders ?? ["C:\\work\\project"],
    platform: "win32",
  })

describe("a word that names another computer on Windows", () => {
  test("a web address is no file, whichever shell reads it", () => {
    for (const posix of [true, false]) {
      expect(kind("https://example.com/install.sh", "//example.com/install.sh", { posix })).toBe("address")
      expect(kind("git+ssh://example.com/a/b", "//example.com/a/b", { posix })).toBe("address")
      expect(kind("fetch('https://example.com/a')", "//example.com/a')", { posix })).toBe("address")
    }
    expect(kind("https://example.com", "//example.com", { posix: true })).toBe("address")
  })

  test("a file on a share is one, also behind an option and in a file address", () => {
    expect(kind("//server/share/key")).toBe("file")
    expect(kind("\\\\server\\share\\key")).toBe("file")
    expect(kind("\\\\?\\UNC\\server\\share\\key")).toBe("file")
    expect(kind("--file=//server/share/key", "//server/share/key")).toBe("file")
    expect(kind("file://server/share/key", "//server/share/key")).toBe("file")
  })

  test("what lies on this computer or on the project's own share is looked up", () => {
    for (const word of ["key", "/c/work/key", "C:\\work\\key", "\\\\?\\C:\\work\\key", "\\\\.\\pipe\\name", "//key"])
      expect(kind(word), word).toBeUndefined()
    const folders = ["\\\\Server\\share\\project"]
    expect(kind("//server/share/key", undefined, { folders })).toBeUndefined()
    expect(kind("//server/other/key", undefined, { folders })).toBe("file")
  })

  test("elsewhere such a word is a path like any other", () => {
    expect(
      NetworkWord.kind({ word: "//a/b", item: "//a/b", posix: true, folders: ["/work"], platform: "linux" }),
    ).toBeUndefined()
  })
})
