import { describe, expect, test } from "bun:test"
import { shortWithoutSecrets, withoutSecrets, withoutSecretsDeep } from "./without-secrets"

// Key-like samples are built from pieces, so nothing in this file looks like a key.
const letters = "abcdefghijklmnopqrstuvwxyz0123456789"
const from = (...parts: string[]) => parts.join("")

describe("withoutSecrets hides", () => {
  test.each([
    ["an environment variable", "OPENAI_API_KEY=value", "OPENAI_API_KEY=[redacted]"],
    ["any variable that ends in _KEY", "STRIPE_KEY=value next", "STRIPE_KEY=[redacted] next"],
    ["name=value", "password=value", "password=[redacted]"],
    ["name: value", "password: value", "password: [redacted]"],
    ["an object as code", "{ password: 'value' }", "{ password: '[redacted]' }"],
    ["an object without quotes", "{ password: value, port: 80 }", "{ password: [redacted], port: 80 }"],
    ["a key header", "x-api-key: value", "x-api-key: [redacted]"],
    ["every word after authorization", "Authorization: token value", "Authorization: [redacted]"],
    ["a digest header", 'Authorization: Digest username="u", response="abc"', "Authorization: [redacted]"],
    ["JSON", '{"accessToken":"abc","name":"vector"}', '{"accessToken":"[redacted]","name":"vector"}'],
    [
      "JSON inside a string",
      String.raw`{\"password\":\"value\",\"a\":1}`,
      String.raw`{\"password\":\"[redacted]\",\"a\":1}`,
    ],
    ["a value with a quote in it", String.raw`{"password":"a\"bcd"}`, '{"password":"[redacted]"}'],
    ["a quote that never closes", "password: 'value and more", "password: [redacted]"],
    ["a cloud secret", '"AWS_SECRET_ACCESS_KEY":"value"', '"AWS_SECRET_ACCESS_KEY":"[redacted]"'],
    ["a cookie", '"cookie":"sid=value; b=c"', '"cookie":"[redacted]"'],
    ["a cookie header", "Set-Cookie: sid=value; Path=/", "Set-Cookie: [redacted]"],
    ["a list", '"set-cookie": [\n  "sid=value"\n], "a": 1', '"set-cookie": [redacted], "a": 1'],
    ["a flag, --token", "tool --token value --verbose", "tool --token [redacted] --verbose"],
    ["a flag, --api-key", "tool --api-key value run", "tool --api-key [redacted] run"],
    ["a flag, --password", "tool --password 'two words' run", "tool --password '[redacted]' run"],
    ["a longer flag", "tool --github-token value", "tool --github-token [redacted]"],
    [
      "a bot's token in an address",
      `https://api.telegram.org/bot${["12345678", letters].join(":")}/send?x=1`,
      "https://api.telegram.org/bot[redacted]/send?x=1",
    ],
    ["a numbered variable", "DB_PASSWORD_2=value", "DB_PASSWORD_2=[redacted]"],
    ["a numbered key", "SERVICE_KEY_2=value", "SERVICE_KEY_2=[redacted]"],
    ["session=", "a=1; session=value; b=2", "a=1; session=[redacted]; b=2"],
    ["an account key", "AccountName=a;AccountKey=value==", "AccountName=a;AccountKey=[redacted]"],
    ["name => 'value'", "sessionToken => 'value'", "sessionToken => '[redacted]'"],
    ["a password that is no sentence", "password: hunter2", "password: [redacted]"],
    [
      "one that starts like a sentence",
      "password: not2day, password: 'must'",
      "password: [redacted], password: '[redacted]'",
    ],
    ["a plain word after =", "token=failed", "token=[redacted]"],
    ["a sign-in address under a telling name", "auth: https://a:b@localhost/x", "auth: [redacted]"],
    ["an address with a telling query", "auth: https://localhost/x?token=value", "auth: [redacted]"],
    ["an address that is itself the key", `secret: https://localhost/${letters}`, "secret: [redacted]"],
    ["?client_secret=", "/a?client_secret=value&b=1", "/a?client_secret=[redacted]&b=1"],
    ["?access-token=", "/a?access-token=value", "/a?access-token=[redacted]"],
    ["?auth_token=", "ws://127.0.0.1/pty?auth_token=abc&cols=80", "ws://127.0.0.1/pty?auth_token=[redacted]&cols=80"],
    ["&sig=", "/a?b=1&sig=value", "/a?b=1&sig=[redacted]"],
    ["&code=", "/a?b=1&code=value", "/a?b=1&code=[redacted]"],
    ["#auth_token=", "/a#auth_token=value", "/a#auth_token=[redacted]"],
    ["a sign-in in an address", "https://you:value@localhost/a", "https://[redacted]@localhost/a"],
    ["a password with an @", "https://u:p4ss@ord@host/a", "https://[redacted]@host/a"],
    ["a bearer token", "sent Bearer abc.def-123456 to it", "sent Bearer [redacted] to it"],
    ["a basic sign-in", "sent Basic eW91OnZhbHVl to it", "sent Basic [redacted] to it"],
  ])("%s", (_name, text, expected) => expect(withoutSecrets(text)).toBe(expected))

  test.each([
    ["sk-", from("sk", "-", "ant", "-", letters)],
    ["AIza", from("AI", "za", letters)],
    ["gsk_", from("gs", "k_", letters)],
    ["glpat-", from("gl", "pat-", letters)],
    ["sk_live_", from("sk", "_live_", letters)],
    ["a whole JWT", [from("ey", "J", letters), from("ey", "J", letters), letters].join(".")],
    ["a private key", ["-----BEGIN", "PRIVATE", "KEY-----\nabc\n-----END", "PRIVATE", "KEY-----"].join(" ")],
  ])("%s by its look", (_name, key) =>
    expect(withoutSecrets(`Refused ${key}, stopped`)).toBe("Refused [redacted], stopped"),
  )
})

describe("withoutSecrets hides who it is", () => {
  const at = (name: string, host: string) => [name, host].join("@")
  test.each([
    ["an email address", `sent to ${at("first.last+x", "localhost.test")}, twice`, "sent to [redacted], twice"],
    ["one in an address", `/a?to=${at("you", "localhost.test").replace("@", "%40")}&b=1`, "/a?to=[redacted]&b=1"],
    ["a Mac home folder", "open '/Users/someone/vector/a.ts:12:3'", "open '/Users/[redacted]/vector/a.ts:12:3'"],
    ["a Mac one with a space", '"/Users/Some One/vector/a.ts"', '"/Users/[redacted]/vector/a.ts"'],
    ["a Linux home folder", "(file:///home/someone/a.ts:1:2)", "(file:///home/[redacted]/a.ts:1:2)"],
    ["the home folder itself", "cd /home/someone: no such folder", "cd /home/[redacted]: no such folder"],
    [
      "one served in development",
      "http://localhost/@fs/home/someone/a.ts:1:2",
      "http://localhost/@fs/home/[redacted]/a.ts:1:2",
    ],
    [
      "a Windows home folder",
      String.raw`C:\Users\Some One\vector\a.ts:1:2`,
      String.raw`C:\Users\[redacted]\vector\a.ts:1:2`,
    ],
    ["one inside JSON", String.raw`"C:\\Users\\someone\\a"`, String.raw`"C:\\Users\\[redacted]\\a"`],
    [
      "one in a request",
      "/session?directory=%2FUsers%2Fsomeone%2Fa&b=1",
      "/session?directory=%2FUsers%2F[redacted]%2Fa&b=1",
    ],
    ["an encoded Windows one", "?directory=C%3A%5CUsers%5Csomeone%5Ca", "?directory=C%3A%5CUsers%5C[redacted]%5Ca"],
  ])("%s", (_name, text, expected) => expect(withoutSecrets(text)).toBe(expected))
})

describe("withoutSecretsDeep", () => {
  test("cleans texts, names and what sits under a telling name", () => {
    expect(
      withoutSecretsDeep({ list: ["password=value", 1, null], token: "abc", "/home/someone/a": true, name: "a" }),
    ).toEqual({ list: ["password=[redacted]", 1, null], token: "[redacted]", "/home/[redacted]/a": true, name: "a" })
  })

  test("leaves out what cannot be read, and never throws", () => {
    const { proxy, revoke } = Proxy.revocable({}, {})
    revoke()
    const throwing = Object.defineProperty({ a: "b" }, "c", {
      enumerable: true,
      get() {
        throw new Error("no")
      },
    })
    const circular: Record<string, unknown> = { a: "b" }
    circular.self = circular
    expect(withoutSecretsDeep(proxy)).toBeUndefined()
    expect(withoutSecretsDeep(throwing)).toEqual({ a: "b" })
    circular.again = [circular]
    expect(withoutSecretsDeep(circular)).toEqual({ a: "b", again: [undefined] })
  })
})

describe("withoutSecrets keeps", () => {
  test.each([
    "Basic authentication failed",
    "basic configuration is wrong; bearer credentials missing",
    "Invalid bearer token.",
    "TypeError: x is not a function\n    at App (src/app.tsx:652:7)\n    at http://127.0.0.1:3000/src/a.ts?t=1:12:3",
    "    at http://127.0.0.1:3000/node_modules/.bun/@solidjs+router@0.15.4/node_modules/token.ts:12:3",
    "/node_modules/.bun/solid-js@1.9.10/node_modules/solid-js/dist/solid.js",
    "web@1.99.114, desktop@2.0.0-beta.local",
    "src/pages/home/index.tsx, https://localhost/home/settings",
    "@sentry/solid, @media print, a @ b",
    "    at readToken (src/token:12:3)",
    "code: ENOENT, errno: -2, syscall: open",
    "status code=500",
    "auth: failed to connect",
    "Invalid token: expected string",
    "secret: not found",
    "password: must be 8 characters",
    "token: missing, credentials: invalid.",
    "auth: https://example.com/login failed",
    "auth: https://example.com/login?next=home",
    "session: ses_abc123 not found",
    "/a?session=ses_abc123",
    "tool --token --verbose",
    "tool --token",
    "tool --token\nnext line",
    "--token is missing, --password or --api-key must be given",
    "tool --tokens 5 --max-token-count 12",
    "https://localhost/bot/12:3, src/bot12.ts:3:4",
    "key: value",
    "theme: dark, port: 4096, path: /tmp/a",
    "maxTokens: 500, token_count: 12",
    "SyntaxError: Unexpected token: }",
    "SyntaxError: Unexpected token '<', \"<!doctype \"... is not valid JSON",
    "password: undefined, token: null",
    "if (token === other) return",
  ])("%s", (text) => expect(withoutSecrets(text)).toBe(text))

  test.each([
    ["many kinds", `${"a".repeat(200_000)} ${'password:"'.repeat(2_000)} ${"://".repeat(20_000)}`],
    ["a long word after Bearer", `Bearer ${"a".repeat(200_000)}`],
    ["a long run of brackets", `token=${")".repeat(200_000)}x`],
    ["starts of a JWT", "eyJ-".repeat(50_000)],
  ])("its speed on long text: %s", (_name, text) => {
    const start = performance.now()
    withoutSecrets(text)
    expect(performance.now() - start).toBeLessThan(2_000)
  })
})

describe("shortWithoutSecrets", () => {
  test("leaves a text of ordinary length whole", () =>
    expect(shortWithoutSecrets("password=value at a.ts:1:2")).toBe("password=[redacted] at a.ts:1:2"))

  test("cuts a long one, without the start of a secret at the cut", () => {
    const key = ["sk", "ant", letters].join("-")
    // The cut falls inside the key at every one of these, from its first letter to its last.
    for (const before of Array.from({ length: key.length }, (_, index) => 32_000 - index)) {
      const text = shortWithoutSecrets(`${"a ".repeat(before).slice(0, before - 1)} ${key} ${"b ".repeat(100)}`)
      expect(text.length).toBeLessThan(32_020)
      expect(text).toEndWith(" [cut]")
      expect(text).not.toContain("sk")
    }
    expect(shortWithoutSecrets("a".repeat(40_000))).toBe(" [cut]")
  })
})
