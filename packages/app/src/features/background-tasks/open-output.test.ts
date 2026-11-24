import { describe, expect, test } from "bun:test"
import { outputFolder, shellOutputFolder } from "./background-tasks"

// Open output (5.H) opens a folder on this computer from a path the server sent. The engine writes each background
// command's log to `<data>/tool-output/shell-<id>.log`, so that is the only shape opened.
describe("Open output", () => {
  test("opens the tool-output folder of the command's own log, with POSIX or Windows separators", () => {
    expect(
      shellOutputFolder({ id: "shl_1", outputPath: "/home/user/.local/share/vector/tool-output/shell-shl_1.log" }),
    ).toBe("/home/user/.local/share/vector/tool-output")
    expect(
      shellOutputFolder({
        id: "shl_1",
        outputPath: "C:\\Users\\user\\AppData\\Local\\vector\\tool-output\\shell-shl_1.log",
      }),
    ).toBe("C:\\Users\\user\\AppData\\Local\\vector\\tool-output")
    // The same folder outputFolder gives, with the server's own separators.
    const path = "C:/Users/user/vector/tool-output/shell-shl_1.log"
    expect(shellOutputFolder({ id: "shl_1", outputPath: path })).toBe(outputFolder(path))
  })

  test("refuses another command's log", () => {
    expect(shellOutputFolder({ id: "shl_1", outputPath: "/data/vector/tool-output/shell-shl_2.log" })).toBeUndefined()
    expect(
      shellOutputFolder({ id: "shl_1", outputPath: "/data/vector/tool-output/shell-shl_1.log.txt" }),
    ).toBeUndefined()
  })

  test("refuses a path with . or .. segments, however it ends", () => {
    expect(
      shellOutputFolder({ id: "shl_1", outputPath: "/data/vector/../../etc/tool-output/shell-shl_1.log" }),
    ).toBeUndefined()
    expect(shellOutputFolder({ id: "shl_1", outputPath: "C:\\data\\..\\tool-output\\shell-shl_1.log" })).toBeUndefined()
    expect(shellOutputFolder({ id: "shl_1", outputPath: "/data/./tool-output/shell-shl_1.log" })).toBeUndefined()
  })

  test("refuses a log outside a tool-output folder", () => {
    expect(shellOutputFolder({ id: "shl_1", outputPath: "/Users/user/Documents/shell-shl_1.log" })).toBeUndefined()
    expect(shellOutputFolder({ id: "shl_1", outputPath: "/data/tool-output/nested/shell-shl_1.log" })).toBeUndefined()
    expect(shellOutputFolder({ id: "shl_1", outputPath: "/data/tool-output-old/shell-shl_1.log" })).toBeUndefined()
    // A relative path names nothing on this computer by itself.
    expect(shellOutputFolder({ id: "shl_1", outputPath: "tool-output/shell-shl_1.log" })).toBeUndefined()
  })

  test("refuses a command without an output path", () => {
    expect(shellOutputFolder({ id: "shl_1" })).toBeUndefined()
    expect(shellOutputFolder({ id: "shl_1", outputPath: "" })).toBeUndefined()
  })
})
