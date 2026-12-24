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

  test("hides the secret in every kind of address, in a signed link and after the #", () => {
    for (const [address, secret] of [
      ["wss://live.example/socket?key=wskey123456&room=4", "wskey123456"],
      ["postgres://app:hunter22@db.example:5432/main", "hunter22"],
      ["mongodb+srv://app:hunter22@cluster.example/main", "hunter22"],
      ["https://bucket.example/file.zip?X-Amz-Date=20261224&X-Amz-Signature=9f8e7d6c5b", "9f8e7d6c5b"],
      ["https://storage.example/file.zip?x-goog-credential=svc%40example", "svc%40example"],
      ["https://app.example/callback#access_token=abcd1234&state=7", "abcd1234"],
      ["https://screen.example/#vt=vvt1.one.two", "vvt1.one.two"],
    ] as const) {
      const value = redactText(`could not open ${address}, trying again`)
      expect(value).not.toContain(secret)
      expect(value).toContain("REDACTED")
      expect(value).toEndWith("trying again")
    }
  })

  test("hides a token named in words, whatever kind the header says", () => {
    expect(redactText("Authorization: token 3f9c1b2a")).toBe("Authorization: [REDACTED]")
    expect(redactText('{"authorization":"token 3f9c1b2a","status":401}')).not.toContain("3f9c1b2a")
    expect(redactText("refused token 3f9c1b2a7d6e5f4a3b2c for the host")).toBe("refused token [REDACTED] for the host")
  })

  test("leaves an address and a sentence without a secret as they are", () => {
    for (const text of [
      "GET https://example.com/a/b?tab=logs#L20",
      "git+ssh://host.example/repo.git",
      "file:///tmp/one.txt",
      "vector://renderer/index.html",
      "the token expired yesterday",
      "a token count of 128000 is too much",
    ])
      expect(redactText(text)).toBe(text)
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
