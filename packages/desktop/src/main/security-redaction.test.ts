import { describe, expect, test } from "bun:test"
import { loggedAddress, redactText, redactValue } from "./security-redaction"

describe("security redaction", () => {
  test("a page's address is logged without its query and what follows the #", () => {
    expect(loggedAddress("https://screen.example/#vt=vvt1.one.two")).toBe("https://screen.example/")
    expect(loggedAddress("https://screen.example/view?key=one#two?three")).toBe("https://screen.example/view")
    expect(loggedAddress("https://screen.example/view#one\ntwo")).toBe("https://screen.example/view")
    expect(loggedAddress("vector://renderer/index.html")).toBe("vector://renderer/index.html")
    expect(loggedAddress("")).toBe("")
  })

  // Electron cannot run here, so the log lines themselves are read: none may take an address as it is.
  test("no log line in the main process takes a page's address as it is", async () => {
    const files = await Array.fromAsync(new Bun.Glob("*.ts").scan(import.meta.dir))
    const sources = await Promise.all(
      files
        .filter((file) => !file.endsWith(".test.ts"))
        .map(async (file) => ({ file, text: await Bun.file(`${import.meta.dir}/${file}`).text() })),
    )
    const calls = sources.flatMap((source) =>
      [...source.text.matchAll(/(?:writeLog|logger\.\w+)\([^]*?\n?\s*\)\n/g)].map((call) => `${source.file}: ${call[0]}`),
    )
    expect(calls.filter((call) => call.startsWith("index.ts") && call.includes("getURL()"))).toHaveLength(1)
    expect(calls.filter((call) => /(?<!loggedAddress\([\w.]*)\bgetURL\(\)/.test(call))).toEqual([])
  })

  test("removes headers, provider keys, and sensitive URL values", () => {
    const value = redactText(
      "Authorization: Bearer abc.def.ghi api_key=sk-abcdefghijklmnopqrstuvwxyz https://example.com/callback?code=secret-code&tab=logs",
    )
    expect(value).not.toContain("abc.def.ghi")
    expect(value).not.toContain("sk-abcdefghijklmnopqrstuvwxyz")
    expect(value).not.toContain("secret-code")
    expect(value).toContain("tab=logs")
  })

  test("redacts nested values by key without losing useful diagnostics", () => {
    const value = redactValue({
      provider: "anthropic",
      password: "hunter2",
      nested: { accessToken: "token-value", status: 401 },
    })
    expect(value).toEqual({
      provider: "anthropic",
      password: "[REDACTED]",
      nested: { accessToken: "[REDACTED]", status: 401 },
    })
  })
})
