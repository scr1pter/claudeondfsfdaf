import { describe, expect, test } from "bun:test"
import { LOG_TEXT_MAX, redactLogText } from "../../src/review/redact"

describe("text of a page's or a server's log", () => {
  test.each([
    ["API_KEY=s3cret"],
    ["SECRET=s3cret"],
    ["AUTH_SECRET=s3cret"],
    ["AWS_SECRET_ACCESS_KEY=s3cret"],
    ["PGPASSWORD=s3cret"],
    ["DB_PASS=s3cret"],
    ["client_secret=s3cret"],
    ["token=s3cret"],
    ["access_token: s3cret"],
    ['{"access_token":"s3cret.a","refresh_token":"s3cret"}'],
    ['"token"=>"s3cret"'],
    ["x-api-key: s3cret"],
    ["the api key: s3cret"],
    ["Bearer s3cretabcdef"],
    ["GET /cb?access_token=s3cret 200"],
    ["GET /cb?code=s3cret&state=s3cret 302"],
    ["STRIPE sk_live_s3cretaaaaaaaaaaaaaaaa"],
    ["glpat-s3crets3crets3cretaaaa"],
    ["npm_s3crets3crets3crets3crets3cretaaaaaa"],
    ["got eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiIxMjM0NTY3ODkwIn0.s3cret"],
    ["cookie: theme=dark; sid=s3cret; other=s3cret"],
    ["'set-cookie': ['a=s3cret; Path=/',\n 's3cret=b']"],
    ["  'remember_me=s3cret; Path=/',"],
    ["Authorization: Digest username=\"me\", response=\"s3cret\""],
    ["password: my s3cret phrase"],
    ["password: ab,s3cret"],
    ['{"password":"a\\"b s3cret"}'],
    // As masking it when it was logged can leave it.
    ['{"password":"[REDACTED]"b s3cret"}'],
    ["cookie: [REDACTED]; sid=s3cret"],
    ["session: s3cret"],
    ["sess=s3cret"],
    ["postgres://u:p@s3cret@h/db"],
    ["-----BEGIN RSA PRIVATE KEY-----\ns3cret\n-----END RSA PRIVATE KEY-----"],
  ])("%s keeps none of its secret", (line) => {
    expect(redactLogText(line)).not.toContain("s3cret")
    expect(redactLogText(line)).toContain("REDACTED")
    expect(redactLogText(redactLogText(line))).toBe(redactLogText(line))
  })

  test.each([["otp 482913"], ["otp: 4829"], ["code: 482913"], ["Your code is 4829"], ["verification_code=482913"]])(
    "%s keeps no code",
    (line) => expect(redactLogText(line)).not.toContain("4829"),
  )

  test.each([
    ["No cookie: request to /api failed with 401 at auth.ts:20"],
    ["Missing authorization: add a header, then retry at line 40"],
    ["useSession: credentials: include, mode: cors, status 500"],
    ["The password field: use autocomplete=new-password; see https://goo.gl/9p2vKq"],
    ["csrf-middleware: enabled for 4 routes"],
    ["Unexpected token 'a1' in JSON"],
    ["token === undefined"],
    ["total_tokens=500 max_tokens: 4096"],
    ["Error: exit code 1006, code: 'ECONNREFUSED', status code: 404"],
    ["https://unpkg.com/@scope/pkg@1.2.3/index.js"],
    ["src/auth.ts:20:4 bypass: true key: 3"],
  ])("%s stays as it is", (line) => expect(redactLogText(line)).toBe(line))

  test("a long text is cut, and a secret at the cut is never half shown", () => {
    const secret = "eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiIxMjM0NTY3ODkwIn0.s3cret"
    for (const before of [LOG_TEXT_MAX - 30, LOG_TEXT_MAX * 2 - 10, LOG_TEXT_MAX * 2 - 40]) {
      const shown = redactLogText(`${"a ".repeat(before / 2)}${secret} ${"b ".repeat(5_000)}`)
      expect(shown.length).toBeLessThanOrEqual(LOG_TEXT_MAX)
      expect(shown).not.toContain("eyJ")
    }
    // Masking makes a text shorter, which brings more of it into view.
    const many = redactLogText(`token=${"x".repeat(LOG_TEXT_MAX * 2 - 40)} ${secret} end`)
    expect(many).not.toContain("eyJ")
    expect(redactLogText("x".repeat(LOG_TEXT_MAX))).toHaveLength(LOG_TEXT_MAX)
  })

  test("a page cannot make it slow", () => {
    const parts = ["csrf", "x-amz-", "?token", "&", `password${" ".repeat(50)}`, "token ", "a.", "a://", "credential"]
    const more = ["\\", "signature.", "a=", "eyJ", "sk-", "[", '"', 'password:\\"', "a@", "-----BEGIN PRIVATE KEY-----"]
    const started = performance.now()
    ;[...parts, ...more].forEach((part) => redactLogText(part.repeat(1_000_000 / part.length)))
    expect(performance.now() - started).toBeLessThan(1_000)
  })
})
