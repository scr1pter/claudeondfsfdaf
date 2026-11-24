import { describe, expect, test } from "bun:test"
import { ConfigManaged } from "../../src/config/managed"

// On Windows, the company-policy check reads who may change a managed file with PowerShell, synchronously, within
// 20 s (ConfigManaged's ACL reader). PowerShell reads its standard input unless told not to, so an inherited input pipe
// nobody writes to or closes could hold that read until its timeout. It starts with `-InputFormat None` and an ignored
// stdin, and its script takes the paths from VECTOR_ACL_PATHS. These cases read the run on any platform without
// starting PowerShell; the real read stays covered on Windows by the engine's config/managed-trust.test.ts.

const paths = ["C:\\ProgramData\\Vector", "C:\\ProgramData\\Vector\\vector.json"]

describe("the Windows ACL reader's PowerShell run", () => {
  test("passes -InputFormat None before -EncodedCommand", () => {
    const { file, args } = ConfigManaged.aclCommand(paths)
    expect(file).toBe(ConfigManaged.POWERSHELL)
    const format = args.indexOf("-InputFormat")
    const encoded = args.indexOf("-EncodedCommand")
    expect(format).toBeGreaterThan(-1)
    expect(args[format + 1]).toBe("None")
    expect(encoded).toBeGreaterThan(format + 1)
    // The encoded script is the last argument, so nothing after it can be read as one of its parameters.
    expect(encoded).toBe(args.length - 2)
    expect(args.slice(0, encoded)).toEqual(["-NoProfile", "-NonInteractive", "-InputFormat", "None"])
  })

  test("ignores stdin and keeps the 20 s limit, the hidden window and the minimal environment", () => {
    const { options } = ConfigManaged.aclCommand(paths)
    expect(options.stdio).toEqual(["ignore", "pipe", "pipe"])
    expect(options.input).toBeUndefined()
    expect(options.timeout).toBe(20_000)
    expect(options.windowsHide).toBe(true)
    expect(options.encoding).toBe("utf8")
    expect(Object.keys(options.env ?? {}).toSorted()).toEqual([
      "SystemDrive",
      "SystemRoot",
      "VECTOR_ACL_PATHS",
      "windir",
    ])
    expect(options.env?.VECTOR_ACL_PATHS).toBe(paths.join("\n"))
  })

  test("the script takes its paths from VECTOR_ACL_PATHS, never from stdin", () => {
    const { args } = ConfigManaged.aclCommand(paths)
    const script = Buffer.from(args.at(-1)!, "base64").toString("utf16le")
    expect(script).toContain("$env:VECTOR_ACL_PATHS")
    expect(script).not.toMatch(/\$input\b|\[Console\]::In\b|ReadLine\(|Read-Host/i)
  })

  test("the reader starts PowerShell only through aclCommand", async () => {
    const source = await Bun.file(new URL("../../src/config/managed.ts", import.meta.url)).text()
    const start = source.indexOf("function powershellAcl(")
    expect(start).toBeGreaterThan(-1)
    const body = source.slice(start, source.indexOf("\n}\n", start))
    expect(body).toContain("aclCommand(paths)")
    expect(body).toContain("spawnSync(command.file, command.args, command.options)")
    expect(source.match(/spawnSync\(\s*POWERSHELL\b/g) ?? []).toEqual([])
  })
})
