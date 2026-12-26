import { describe, expect, test } from "bun:test"
import { LOG_TEXT_MAX, LOG_TEXT_RAW, redactLogText, redactLogWhole } from "../../src/review/redact-log"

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
    ['Authorization: Digest username="me", response="s3cret"'],
    ["password: my s3cret phrase"],
    ["password: ab,s3cret"],
    ['{"password":"a\\"b s3cret"}'],
    // As masking it when it was logged can leave it.
    ['{"password":"[REDACTED]"b s3cret"}'],
    ["cookie: [REDACTED]; sid=s3cret"],
    ["session: s3cret"],
    ["sess=s3cret"],
    ["postgres://u:p@s3cret@h/db"],
    ["postgres://u:p/s3cret?#@h/db"],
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
    // Any part of a name, whatever stands around it, and names run together.
    ["KEY_FOR_STRIPE=s3cret"],
    ["keyPath: 's3cret'"],
    ["queryKey: s3cret"],
    ["auth_url=s3cret"],
    ["SENTRY_DSN=s3cret"],
    ["passForDb: s3cret"],
    ["userCredentialsFile=s3cret"],
    ["DB_PWD_OLD=s3cret"],
    ["authtoken=s3cret"],
    ["masterkey=s3cret"],
    // What opens a wallet or an account without its password.
    ["mnemonic: legal winner s3cret year"],
    ["seedPhrase=s3cret"],
    ["Recovery code: s3cret-91"],
    ['{"backup_codes":["a1","s3cret"]}'],
    // By the look of it alone.
    ["key: aB3s3cretD4eF5gH6iJ7kL8mN9"],
    ['<Row key="s3cret9f8e7d6c5b4a39281706f5e4">'],
    ["got 9f8e7s3cret7d6c5b4a39281706f5e4"],
    ["GET /reset/Zk9s3cretQ2wE4rT6yU8iO1pA 200"],
    ["secret wJa1rXUtnFEMs3cret/K7MDENG/bPxRfiCYEX4MPLEK"],
    // Names in brackets, as forms send them.
    ["user[password]=s3cret"],
    ["user[token]=s3cret&user[name]=Ada"],
    ["form[0][api-key]: s3cret"],
    ["https://a.test/?user[password]=s3cret&b=1"],
    ["https://a.test/?user%5Bpassword%5D=s3cret&b=1"],
    ["registration_form[plainPassword][first]=s3cret"],
    ["user[password][]=s3cret"],
    ["user[credentials][pin]=s3cret"],
    ["registration_form%5BplainPassword%5D%5Bfirst%5D=s3cret"],
    ["user%5Bpassword%5D%5B%5D=s3cret"],
    ["user%5Bcredentials%5D%5Bpin%5D=s3cret"],
    // With a number right after the word.
    ['{"password1":"s3cret"}'],
    ["DB_PASSWORD2=s3cret"],
    ["API_KEY2=s3cret"],
    ["SECRET1=s3cret"],
    ["TOKEN2=s3cret"],
    ["apiKey1: s3cret"],
    ["pwd2: s3cret"],
    ["password1 s3cret"],
    ["password1 is: s3cret"],
    ["token2 s3cretabc"],
    ["Password (1): s3cret"],
    // What an object is stands before it.
    ["session: Session { id: 's3cret' }"],
    ["cookies: [Object: null prototype] { a: 's3cret' }"],
    // Signs written as escapes, elements and the parts of a form.
    ["{\\u0022password\\u0022:\\u0022s3cret\\u0022}"],
    ["?a=1\\u0026pass=s3cret"],
    ["{&quot;password&quot;:&quot;s3cret&quot;}"],
    ["<wsse:Password Type='text'>s3cret</wsse:Password>"],
    ["&lt;password&gt;s3cret&lt;/password&gt;"],
    ['Content-Disposition: form-data; name="user[password]"\r\n\r\ns3cret\r\n--x'],
    // In quotes, or after "is:".
    ['token "s3cret"'],
    ['password "s3cret"'],
    ["CREATE USER me WITH PASSWORD 's3cret two'"],
    ["Temporary password is: s3cret"],
    // On a line of its own.
    ["token:\ns3cret"],
    ["Cookies:\n  a=s3cret; b=s3cret"],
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
    ["connected with npg_s3cretaB12"],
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

  test("what the command masker knows is masked here too, and an id only under a secret's name", () => {
    const id = "3f2504e0-4f89-41d3-9a0c-0305e82c3301"
    expect(redactLogText("curl -u ada:hunter9 https://a.test")).not.toContain("hunter9")
    expect(redactLogText("paid with 4242 4242 4242 4242")).not.toContain("4242")
    expect(redactLogText(`request ${id}`)).toBe(`request ${id}`)
    expect(redactLogText(`token=${id}`)).not.toContain(id)
    expect(redactLogText(`accessToken: "${id}"`)).not.toContain(id)
  })

  test.each([
    ['{"message":"password hunter2","status":401}'],
    ["token hunter2, then more"],
    ["the secret is hunter2;"],
  ])("%s keeps no spoken value", (line) => expect(redactLogText(line)).not.toContain("hunter2"))

  test("a number in brackets after a name stays, and what it is given goes", () =>
    expect(redactLogText("Password (1): hunter9")).toBe("Password (1): [REDACTED]"))

  test("the id of a session's own access key is masked", () =>
    expect(redactLogText("using ASIAIOSFODNN7EXAMPLE now")).toBe("using [REDACTED] now"))

  test.each([
    ["otp 482913"],
    ["otp: 4829"],
    ["code: 482913"],
    ["Your code is 4829"],
    ["Your OTP is: 482913"],
    ["verification_code=482913"],
  ])("%s keeps no code", (line) => expect(redactLogText(line)).not.toContain("4829"))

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
    ["src/token.ts:41:7 loaded, at password-field.tsx:12"],
    ["tokens: { prompt: 12, completion: 30 }, total_tokens=42"],
    ["SyntaxError: Unexpected token: { in JSON at position 3"],
    ["AuthError: Token expired"],
    ["a \\u0022plain\\u0022 &amp; short &lt;b&gt;text&lt;/b&gt;, <b>text</b>"],
    ['form-data; name="title"\r\n\r\nHello'],
    ["prices[key][0]=3, Session { id: 3 }"],
    ["TokenException: none given, auth_error=expired"],
    ["Cookies:\nGET / 200"],
    ["Password:\n12:00:01 GET / 200"],
    ["user[name]=Ada, prices[key]=3"],
    ['Unexpected token "a1", token is: missing'],
    ["accessToken is missing, refreshToken expired"],
    ["{ name: 'Alice', value: 'blue' }"],
    ["https://a.test/in?redirect=https%3A%2F%2Fb.test%2F%3Fpage%3D2"],
    ["author: Ada, keyboard: qwerty, monkey=1, passed: 12, bypass=2, tokenizer: fast"],
    ['key: value, key=3, <Item key={index} key="todo-list-item-with-a-long-name-2">'],
    ["GET /src/signature/screens/browser/inspect/use-inspect.ts?v=2 200 in 4ms"],
    ["/home/me/projects/vector2/packages/app/node_modules/.vite/deps/chunk-EZWYHVNM.js:481:34"],
    ["GET http://localhost:3000/@vite/client 200, http://[::1]:4321/@fs/a"],
    ["HEAD is now at 1a2b3c4d5 fix(app): keep the focus"],
    ["commit 7f3a9c1e5b2d8f6a4c0e9b7d5f3a1c8e6b4d2f0a"],
    ["https://github.com/a/b/commit/7f3a9c1e5b2d8f6a4c0e9b7d5f3a1c8e6b4d2f0a"],
    ["/static/media/logo.6ce24c58023cc2f8fd88fe9d219db6c6.svg 200"],
    ["dist/assets/index-DkW8a9_xQz1vB7nM4kL2pR9.js 142.10 kB, gzip: 45.8 kB"],
    ["request 3f2504e0-4f89-41d3-9a0c-0305e82c3301 took 12ms at 2026-12-24T01:02:03.456Z"],
    ["TypeError: useInspectDrawerServerLogRows2 is not a function"],
    ["VITE_VECTOR_SERVER_HOST_NAME_2 UNEXPECTED_END_OF_JSON_INPUT_AT_1"],
    ['{"level":50,"msg":"jwt expired","time":1734998400000}'],
    ['{"message":"invalid token provided","status":401,"id":3}'],
    ["Bad password supplied',status:401"],
    ["token rotated,id=3 secret loaded;ms=12"],
    ["random seed: 42, backup: done, status code: 404, phrase: hello"],
    ["integrity sha512-Zk9pQ2wE4rT6yU8iO1pAaB3xD4eF5gH6iJ7kL8mN9oP0qR1sT2uV3wX4yZ5aB6cD7eF8gH9iJ0kL1mN2oP3qR=="],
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
    // Without any mask before it too, where the colours alone reach the limit.
    for (const left of [6, 9, 11, 60])
      expect(
        redactLogText(
          `${"\u001b[31m".repeat(LOG_TEXT_RAW / 5 - 20)}${"\u001b[0m".repeat(20)}`.slice(0, LOG_TEXT_RAW - left) +
            `ghp_${"s3cret".repeat(8)}`,
        ),
      ).not.toContain("gh")
    // Colours count for nothing, however many there are.
    const coloured = (text: string) => Array.from(text, (char) => `\u001b[38;2;120;130;140m${char}\u001b[39m`).join("")
    for (const before of [380, 400, 1_600, 1_640, 1_660])
      expect(redactLogText(coloured(`${"a".repeat(before)} ghp_${"s3cret".repeat(6)}`))).not.toContain("ghp_")
  })

  test("a mask that stands at the cut is kept with what is before it", () => {
    const random = Array.from({ length: 1_500 }, (_, index) => `aB3${"xK9mZ2pQ7r"[index % 10]}`).join("")
    expect(redactLogText(`Error: bad image data:image/png;base64,${random}`)).toBe(
      "Error: bad image data:image/png;base64,[REDACTED]…",
    )
    expect(redactLogText(`data:text/plain;base64,${random.slice(0, 5_000)}`)).toBe("data:text/plain;base64,[REDACTED]…")
    expect(redactLogText(`Login failed for user 7, status 500, session: {"a":"${"b, ".repeat(2_400)}"}`)).toBe(
      "Login failed for user 7, status 500, session: [REDACTED]…",
    )
    // What comes after it may be half a secret.
    expect(redactLogText(`Login failed, token=${"x".repeat(LOG_TEXT_MAX * 2 - 34)} ghp_s3cret${"a".repeat(40)}`)).toBe(
      "Login failed, token=[REDACTED]…",
    )
  })

  test("a page cannot make it slow", () => {
    const parts = ["csrf", "x-amz-", "?token", "&", `password${" ".repeat(50)}`, "token ", "a.", "a://", "credential"]
    const more = ["\\", "signature.", "a=", "eyJ", "sk-", "[", '"', 'password:\\"', "a@", "-----BEGIN PRIVATE KEY-----"]
    const wide = [
      "token={",
      "%3D",
      "%253D",
      "\u001b[",
      "\u001b]a",
      "--token ",
      "accessToken ",
      "aB",
      'value:"',
      '\\"',
      "TRUE / ",
      "-1.",
      "a[b]",
      'token "',
      "token is: ",
      "password:\n",
      "password (1",
      "a (1)",
      "token1 ",
      "a[b][",
      "a1",
      "password1",
      "\\\\u0022",
      "\\u0022token\\u0022:",
      "&quot;",
      "&amp;pass=",
      "<",
      "<password>",
      "<a ",
      "<token a",
      "form-data; ",
      'form-data; name="',
      'form-data; name="token"\n',
      "cookies: Session ",
      "token: [Object: ",
    ]
    const started = performance.now()
    ;[...parts, ...more, ...wide].forEach((part) => redactLogText(part.repeat(1_000_000 / part.length)))
    expect(performance.now() - started).toBeLessThan(1_000)
    // As much as a picked element's HTML is read at once.
    const whole = performance.now()
    ;[...parts, ...more, ...wide].forEach((part) => redactLogWhole(part.repeat(12_002 / part.length)))
    expect(performance.now() - whole).toBeLessThan(2_000)
    // Alone this took 50 ms, a hundred times its share of the above.
    const flags = performance.now()
    Array.from({ length: 10 }, () => redactLogText("-1.".repeat(1_333)))
    expect(performance.now() - flags).toBeLessThan(100)
  })
})
