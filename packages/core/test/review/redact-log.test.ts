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
    // A secret's word anywhere in the name, and a name that ends in KEY.
    ["STRIPE_KEY=s3cret"],
    ["OPENAI_KEY=s3cret"],
    ["SUPABASE_SERVICE_ROLE_KEY=s3cret"],
    ["NEXT_PUBLIC_ANON_KEY=s3cret"],
    ["SECRET_KEY_BASE=s3cret"],
    ["DATABASE_PASSWORD_PROD=s3cret"],
    ["TOKEN_GITHUB=s3cret"],
    ["SECRET_TOKEN_V2: s3cret"],
    ["apikeyProd=s3cret"],
    ["stripeKey: 's3cret'"],
    ["secrets: s3cret"],
    // Cookies as a jar's file and as an object have them.
    ["localhost\tFALSE\t/\tTRUE\t0\tconnect.sid\ts3cret"],
    ["{ name: 'sid', value: 's3cret' }"],
    ["{ value: 's3cret', name: 'sid' }"],
    ["Cookie { name: 'theme', value: 's3cret' }"],
    // Inside what a secret's name is given.
    ["{ token: { value: 's3cret', type: 'x' } }"],
    ['{"tokens":["a1","s3cret"]}'],
    ['{"credentials":{"user":"me","pin":["s3cret"]}}'],
    ['token = """a s3cret"""'],
    ["password: |\n  a\n  s3cret"],
    ['session_token":"s3cret'],
    // As commands and prose give them.
    ["--token s3cret"],
    ["--password 'a s3cret'"],
    ["curl -u admin:s3cret"],
    ["accessToken s3cretabc"],
    ["SG.s3crets3crets3cret.s3crets3crets3cret"],
    ["hf_s3crets3crets3crets3cret"],
    ["https://hooks.slack.com/services/T0/B0/s3cret"],
    ["https://a.test/in?redirect=https%3A%2F%2Fb.test%2F%3Ftoken%3Ds3cret"],
    ["https://a.test/in?to=%252Fcb%253Ftoken%253Ds3cret&x=1"],
    ["password%5B%5D=s3cret"],
    ["-----BEGIN PGP PRIVATE KEY BLOCK-----\ns3cret\n-----END PGP PRIVATE KEY BLOCK-----"],
    // Colours inside the name, the separator and the secret.
    ["\u001b[32mtoken\u001b[39m=\u001b[33ms3cret\u001b[39m"],
    ["pass\u001b[1mword: s3\u001b[0mcret"],
  ])("%s keeps none of its secret", (line) => {
    expect(redactLogText(line)).not.toContain("s3cret")
    expect(redactLogText(line)).toContain("REDACTED")
    expect(redactLogText(redactLogText(line))).toBe(redactLogText(line))
  })

  test("the id of a session's own access key is masked", () =>
    expect(redactLogText("using ASIAIOSFODNN7EXAMPLE now")).toBe("using [REDACTED] now"))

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
    ['<Row key="row-1" key={item.id}>'],
    ["key: value"],
    ['queryKey: ["todos", 1] cache-key: users'],
    ["src/token.ts:41:7 loaded, at password-field.tsx:12"],
    ["tokens: { prompt: 12, completion: 30 }, total_tokens=42"],
    ["SyntaxError: Unexpected token: { in JSON at position 3"],
    ["accessToken is missing, refreshToken expired"],
    ["{ name: 'Alice', value: 'blue' }"],
    ["https://a.test/in?redirect=https%3A%2F%2Fb.test%2F%3Fpage%3D2"],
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
    // Half of one is too short for its pattern: it is there to see unless what is left at the cut is dropped.
    const half = redactLogText(`token=${"x".repeat(LOG_TEXT_MAX * 2 - 22)} ghp_s3cret${"a".repeat(40)}`)
    expect(half).toStartWith("token=[REDACTED]".slice(0, half.length - 1))
    expect(half).not.toContain("ghp_")
    expect(redactLogText(`token=${"x".repeat(100)} ghp_s3cret`, true)).not.toContain("ghp_")
    // Colours count for nothing, however many there are.
    const coloured = (text: string) => Array.from(text, (char) => `\u001b[38;2;120;130;140m${char}\u001b[39m`).join("")
    for (const before of [380, 400, 1_600, 1_640, 1_660])
      expect(redactLogText(coloured(`${"a".repeat(before)} ghp_${"s3cret".repeat(6)}`))).not.toContain("ghp_")
  })

  test("a page cannot make it slow", () => {
    const parts = ["csrf", "x-amz-", "?token", "&", `password${" ".repeat(50)}`, "token ", "a.", "a://", "credential"]
    const more = ["\\", "signature.", "a=", "eyJ", "sk-", "[", '"', 'password:\\"', "a@", "-----BEGIN PRIVATE KEY-----"]
    const wide = ["token={", "%3D", "%253D", "\u001b[", "\u001b]a", "--token ", "accessToken ", "aB", "value:\"", "\\\"", "TRUE / "]
    const started = performance.now()
    ;[...parts, ...more, ...wide].forEach((part) => redactLogText(part.repeat(1_000_000 / part.length)))
    expect(performance.now() - started).toBeLessThan(1_000)
  })
})
