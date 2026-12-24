import { homedir } from "node:os"
import { describe, expect, test } from "bun:test"
import { loggedAddress, redactPageLog, redactText, redactValue } from "./security-redaction"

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
      [...source.text.matchAll(/(?:writeLog|logger\.\w+)\([^]*?\n?\s*\)\n/g)].map(
        (call) => `${source.file}: ${call[0]}`,
      ),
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

test("a page's log text is masked by the shared rules, without this computer's own folder", () => {
  expect(redactPageLog(`token=s3cret1 in ${homedir()}/site`)).toBe("token=[REDACTED] in ~/site")
})

describe("a page's own logs", () => {
  test.each([
    ["cookie: theme=dark; sid=s3cret1; other=s3cret2"],
    ["Set-Cookie: a=s3cret1; Path=/; HttpOnly, b=s3cret2"],
    ['{"cookie":"a=s3cret1; b=s3cret2"}'],
    ['{\\"cookie\\":\\"a=s3cret1; b=s3cret2\\"}'],
    ["document.cookie='a=s3cret1; b=s3cret2'"],
    ["Authorization: token s3cret1"],
    ['Proxy-Authorization: Digest username="me", response="s3cret1"'],
    ["authorization = Bearer s3cret1"],
    ["password: my s3cret1 phrase"],
    ["passwd=s3cret1&user=me"],
    ['{"newPassword":"s3cret1 two"}'],
    ["signing in with password s3cret1"],
    ["the passcode is s3cret1"],
    ["got token s3cret1abc"],
    ["wss://me:s3cret1@example.test/live?key=s3cret2"],
    ["https://example.test/a?X-Amz-Signature=s3cret1&X-Amz-Security-Token=s3cret2"],
    ["https://example.test/cb#code=s3cret1&state=s3cret2"],
    ["/login?session_id=s3cret1"],
    ["sessionid=s3cret1"],
    ["jwt: s3cret1"],
  ])("%s keeps none of its secrets", (line) => {
    expect(redactPageLog(line)).not.toContain("s3cret")
    expect(redactPageLog(line)).toContain("REDACTED")
    // What was masked when it was logged is masked again when it is read.
    expect(redactPageLog(redactText(line))).not.toContain("s3cret")
  })

  test.each([
    ["Uncaught TypeError: Cannot read properties of undefined (reading 'label')"],
    ["Failed to load resource: the server responded with a status of 404 (Not Found)"],
    ["[DOM] Password field is not contained in a form"],
    ["http://localhost:4321/src/plan-card.ts?v=2:41"],
    ["Unexpected token < in JSON at position 0"],
    ["12 passed, 0 failed, 3 sessions"],
  ])("%s stays as it is", (line) => {
    expect(redactPageLog(line)).toBe(line)
  })
})

test("the app's log and the page's log hide the same keys and codes", () => {
  const long = "aB3dE5fG7hJ9kL2mN4pQ"
  const readers = [redactText, redactPageLog]
  ;[
    ...["ghp_", "github_pat_", "sk-", "sk-ant-", "sk_live_", "rk_test_", "whsec_", "glpat-", "npm_", "hf_", "npg_"],
    ...["xoxb-", "SG.aB3dE5fG7hJ9kL2mN4pQ.", "AIzaaB3dE5fG7hJ9", "eyJhbGciOiJIUzI1NiJ9."],
  ].forEach((start) =>
    readers.forEach((read) => {
      const shown = read(`connected with ${start}${long} in 12 ms`)
      expect(shown).not.toContain(long)
      expect(shown).toStartWith("connected with ")
      expect(shown).toEndWith(" in 12 ms")
    }),
  )
  ;[
    ...["AKIA", "ASIA"].map((start) => `${start}ABCDEFGHIJKLMNOP`),
    "-----BEGIN PRIVATE KEY-----\nleaked\n-----END PRIVATE KEY-----",
    "mnemonic: leaked leaked2 leaked3",
    'walletMnemonic = "leaked, leaked2"',
    '{"seedPhrase":"leaked leaked2","id":412}',
    "seed phrase: leaked leaked2",
    "Recovery code: 8F3K-22QP",
    "backup_codes: [leaked, 8F3K-22QP]",
  ].forEach((text) =>
    readers.forEach((read) => {
      expect(read(text)).toContain("[REDACTED]")
      expect(read(text)).not.toMatch(/leaked|8F3K|ABCDEFGH/)
    }),
  )
  ;["Wrote the backup: 12 files", "random seed: 42", "recovery took 12 ms", "status code: 200"].forEach((text) =>
    readers.forEach((read) => expect(read(text)).toBe(text)),
  )
  expect(redactValue({ recoveryCodes: ["8F3K"], mnemonic: "leaked", backup: "daily" })).toEqual({
    recoveryCodes: "[REDACTED]",
    mnemonic: "[REDACTED]",
    backup: "daily",
  })
  expect(JSON.parse(redactText('{"seedPhrase":"leaked leaked2","id":412}'))).toEqual({
    seedPhrase: "[REDACTED]",
    id: 412,
  })
})
