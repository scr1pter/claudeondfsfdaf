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

describe("a whole path that lies on another computer on Windows", () => {
  const elsewhere = (file: string, folders = ["C:\\work\\project"]) => NetworkWord.elsewhere(file, folders, "win32")

  test("a share is one, however it is written", () => {
    for (const file of [
      "\\\\server\\share\\key",
      "//server/share",
      "\\\\server\\*\\",
      "\\\\?\\UNC\\server\\share\\key",
      "\\\\.\\UNC\\server\\share",
      "\\\\?\\GLOBALROOT\\Device\\Mup\\server\\share",
      "\\\\server\\pipe\\name",
    ])
      expect({ file, elsewhere: elsewhere(file) }).toEqual({ file, elsewhere: true })
  })

  test("a drive and a device are on this computer", () => {
    for (const file of ["C:\\work\\key", "\\\\?\\C:\\work\\key", "\\\\.\\C:", "\\\\.\\NUL", "/work/key", "key"])
      expect({ file, elsewhere: elsewhere(file) }).toEqual({ file, elsewhere: false })
  })

  test("the project's own share is looked at, in either form, and no other of that computer", () => {
    for (const folder of ["\\\\Server\\share\\project", "\\\\?\\UNC\\server\\share\\project"]) {
      expect(elsewhere("\\\\server\\share\\key", [folder])).toBe(false)
      expect(elsewhere("\\\\?\\UNC\\server\\share\\key", [folder])).toBe(false)
      expect(elsewhere("\\\\server\\other\\key", [folder])).toBe(true)
      expect(elsewhere("\\\\?\\UNC\\other\\share\\key", [folder])).toBe(true)
    }
  })

  test("a long form is read as the usual one", () => {
    expect(NetworkWord.short("\\\\?\\C:\\work\\key", "win32")).toBe("C:\\work\\key")
    expect(NetworkWord.short("//?/UNC/server/share/key", "win32")).toBe("//server/share/key")
    for (const file of ["\\\\.\\NUL", "//server/share", "C:/work", "\\\\.\\pipe\\name"])
      expect(NetworkWord.short(file, "win32")).toBe(file)
    expect(NetworkWord.short("//?/C:/work", "linux")).toBe("//?/C:/work")
  })

  test("elsewhere than on Windows no path is one", () => {
    expect(NetworkWord.elsewhere("//server/share/key", ["/work"], "linux")).toBe(false)
  })
})
