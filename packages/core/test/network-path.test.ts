import { describe, expect, test } from "bun:test"
import { NetworkPath } from "@vectordevai/core/network-path"

describe("a whole path that lies on another computer on Windows", () => {
  const elsewhere = (file: string, folders = ["C:\\work\\project"]) => NetworkPath.elsewhere(file, folders, "win32")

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

  test("Linux on this computer is on it, under both of its names, and a name like them is not", () => {
    for (const file of ["\\\\wsl$\\Ubuntu\\home", "//wsl.localhost/Ubuntu", "\\\\?\\UNC\\WSL.localhost\\Ubuntu\\home"])
      expect({ file, elsewhere: elsewhere(file) }).toEqual({ file, elsewhere: false })
    for (const file of [
      "\\\\wsl\\Ubuntu",
      "\\\\wsl.localhost.evil\\Ubuntu",
      "\\\\wsl$.evil\\a",
      "\\\\wsl.localhost@80\\a",
    ])
      expect({ file, elsewhere: elsewhere(file) }).toEqual({ file, elsewhere: true })
  })

  test("the project's own share is looked at, in either form, and no other of that computer", () => {
    for (const folder of ["\\\\Server\\share\\project", "\\\\?\\UNC\\server\\share\\project"]) {
      expect(elsewhere("\\\\server\\share\\key", [folder])).toBe(false)
      expect(elsewhere("\\\\?\\UNC\\server\\share\\key", [folder])).toBe(false)
      expect(elsewhere("\\\\server\\other\\key", [folder])).toBe(true)
      expect(elsewhere("\\\\?\\UNC\\other\\share\\key", [folder])).toBe(true)
    }
  })

  test("a computer without the name of a share is another one, also for a project without git", () => {
    for (const folder of ["/", "C:\\work", "\\\\server\\share\\project"]) {
      expect(elsewhere("//server", [folder])).toBe(true)
      expect(elsewhere("\\\\server\\", [folder])).toBe(true)
    }
  })

  test("a long form is read as the usual one", () => {
    expect(NetworkPath.short("\\\\?\\C:\\work\\key", "win32")).toBe("C:\\work\\key")
    expect(NetworkPath.short("//?/UNC/server/share/key", "win32")).toBe("//server/share/key")
    for (const file of ["\\\\.\\NUL", "//server/share", "C:/work", "\\\\.\\pipe\\name"])
      expect(NetworkPath.short(file, "win32")).toBe(file)
    expect(NetworkPath.short("//?/C:/work", "linux")).toBe("//?/C:/work")
  })

  test("elsewhere than on Windows no path is one", () => {
    expect(NetworkPath.elsewhere("//server/share/key", ["/work"], "linux")).toBe(false)
  })
})
