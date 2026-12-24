import { describe, expect, test } from "bun:test"
import { CommandFailure } from "@vectordevai/core/pty/command-failure"
import { CommandSecrets } from "@vectordevai/core/pty/command-secrets"

const size = { cols: 80, rows: 24 }
const output = (raw: string, env: Record<string, string | undefined> = {}) => CommandFailure.output(raw, size, env)
const command = (text: string, prompt: string, sure = false) =>
  CommandFailure.command({ command: text, sure, prompt, size, env: {} })

describe("which commands failed", () => {
  test("codes that say the user or a pipe ended the command are no failure", () => {
    expect([1, 2, 126, 127, 137, 143, 255, -1].filter((code) => !CommandFailure.failed("npm test", code))).toEqual([])
    expect(
      [0, 130, 141, 146, 148, -1073741510, 3221225786].filter((code) => CommandFailure.failed("npm test", code)),
    ).toEqual([])
  })

  test("a shell the user worked in is not blamed for the last command they ran there", () => {
    const shells = [
      "bash",
      "zsh -l",
      "sudo -i",
      "sudo su -",
      "su - deploy",
      "exec fish",
      "ssh build",
      "ssh -p 22 me@build",
    ]
    expect(shells.filter((shell) => CommandFailure.failed(shell, 1))).toEqual([])
    const commands = ["bash build.sh", "sh -c 'exit 1'", "sudo make", "ssh build make", "bash; false", "ssh"]
    expect(commands.filter((text) => !CommandFailure.failed(text, 1))).toEqual([])
    expect(CommandFailure.failed("ssh nowhere", 255)).toBe(true)
  })
})

describe("the name of the command", () => {
  test("one the shell is sure of is taken, with its secrets masked", () => {
    expect(command("npm test", "", true)).toBe("npm test")
    expect(command("API_KEY=hunter2hunter2 ./deploy", "", true)).toBe("API_KEY=[redacted] ./deploy")
  })

  test("the last one in the history is taken only when the terminal shows it was typed", () => {
    expect(command("npm test", "\x1b[32mme@host\x1b[0m:~$ npm test\r\n")).toBe("npm test")
    // An alias or a leading space kept this one out of the history, whose last entry is an older command.
    expect(command("npm test", "me@host:~$  false\r\n")).toBe("")
    expect(command("npm test", "me@host:~$  git pull && npm test\r\n")).toBe("")
  })
})

describe("the output of a failed command", () => {
  test("is its last 50 lines", () => {
    const text = Array.from({ length: 80 }, (_, index) => `line ${index}`)
    expect(output(`${text.join("\r\n")}\r\n`)).toEqual({ output: text.slice(30).join("\n"), truncated: true })
    expect(output("only\r\n")).toEqual({ output: "only", truncated: false })
    expect(output("")).toEqual({ output: "", truncated: false })
  })

  test("is cut to a size a prompt can carry", () => {
    const long = output(`${"x".repeat(300_000)}\r\n`)
    expect(long.output).toHaveLength(1_001)
    expect(long.truncated).toBe(true)
    const wide = output(Array.from({ length: 60 }, () => "word ".repeat(300)).join("\r\n"))
    expect(wide.output.length).toBeLessThanOrEqual(16_000)
    expect(wide.output.split("\n").length).toBeGreaterThan(10)
  })

  test("of a long run starts at a line, and never inside a full-screen program", () => {
    const filler = "drawn by the editor ".repeat(20_000)
    expect(output(`\x1b[?1049h${filler}\x1b[?1049lE212: cannot write\r\n`).output).toBe("E212: cannot write")
    expect(output(`${"noise ".repeat(60_000)}\r\nlast\r\n`).output).toBe("last")
  })

  test("leaves out the mark zsh ends an unfinished line with, and what the prompt printed", () => {
    const prompt = `\x1b[1m\x1b[7m%\x1b[27m\x1b[1m\x1b[0m${" ".repeat(79)}\r \r`
    expect(output(`no line break${prompt}~/work took 3s\r\n`).output).toBe("no line break")
  })

  test("masks secrets and keeps what it takes to read an error", () => {
    const key = [
      "-----BEGIN PRIVATE KEY-----",
      "MIIEvQIBADANBgkqhkiG9w0BAQEFAASC",
      "Zm9vYmFyYmF6cXV4",
      "-----END PRIVATE KEY-----",
    ]
    const text = output(
      [
        "FAIL src/login.test.ts > rejects a bad password",
        "    at /work/node_modules/.pnpm/vitest@3.0.1_jiti@2.4.2/node_modules/vitest/dist/chunks/index.68735LiX.js:12:3",
        "DATABASE_URL=postgres://app:S3cretPassw0rd@db:5432/app",
        "authorization: Bearer abcdefghijklmnop1234",
        "using value-of-a-variable",
        ...key,
        "hidden\u200b text",
      ].join("\r\n"),
      { DEPLOY_TOKEN: "value-of-a-variable" },
    ).output
    expect(text).toContain("FAIL src/login.test.ts > rejects a bad password")
    expect(text).toContain("vitest/dist/chunks/index.68735LiX.js:12:3")
    expect(text).toContain("using [redacted]")
    expect(text).toContain("hidden text")
    for (const secret of ["S3cretPassw0rd", "abcdefghijklmnop1234", "value-of-a-variable", key[1], key[2]])
      expect(text).not.toContain(secret)
  })

  test("masks a secret given to a command, whatever the option is called", () => {
    const given = (text: string) => command(text, "", true)
    expect(given("docker login -u me --password hunter2hunter2 ghcr.io")).toBe(
      "docker login -u me --password [redacted] ghcr.io",
    )
    expect(given("docker login ghcr.io -u me -p swordfish")).toBe("docker login ghcr.io -u me -p [redacted]")
    expect(given("deploy --auth-token 'a b c' --env prod")).toBe("deploy --auth-token [redacted] --env prod")
    expect(given('curl -sSu "admin:S3cretPw99" https://example.com/a')).toBe(
      'curl -sSu "admin:[redacted]" https://example.com/a',
    )
    expect(given("curl --proxy-user me:proxypw --cookie sid=abc https://example.com")).toBe(
      "curl --proxy-user me:[redacted] --cookie [redacted] https://example.com",
    )
    expect(given(`curl -H "Authorization: Bearer abc123" -H 'Cookie: a=1; b=2' https://example.com`)).toBe(
      `curl -H "Authorization: Bearer [redacted]" -H 'Cookie: [redacted]' https://example.com`,
    )
    expect(given("mysqldump -h db -u app -pswordfish shop")).toBe("mysqldump -h db -u app -p[redacted] shop")
    expect(given("sshpass -p swordfish ssh me@build make")).toBe("sshpass -p [redacted] ssh me@build make")
    expect(given("redis-cli -h cache -a swordfish ping")).toBe("redis-cli -h cache -a [redacted] ping")
    expect(given("curl -sS \\\n  -u admin:S3cretPw99 \\\n  https://example.com/a")).toBe(
      "curl -sS \\\n  -u admin:[redacted] \\\n  https://example.com/a",
    )
    expect(given("deploy --token \\\n  swordfish --env prod")).toBe("deploy --token \\\n  [redacted] --env prod")
  })

  test("leaves a command and an error about its options alone where no secret is given", () => {
    const same = [
      "docker login --password-stdin ghcr.io",
      "deploy --token $DEPLOY_TOKEN --env prod",
      "docker run -u 1000:1000 -p 8080:80 nginx",
      "docker run --name mysql -p3306:3306 mysql",
      "mysql -u app -p shop",
      "curl -XPUT -o out.json https://example.com:8443/a",
      "tsc -p tsconfig.json",
    ]
    expect(same.map((text) => command(text, "", true))).toEqual(same)
    const printed = [
      "error: option --token requires a value",
      "  -p, --password string   Password",
      "missing --api-key <key>",
      "Invalid cookie: expired",
      "Authorization: required",
    ]
    expect(output(printed.join("\r\n")).output.split("\n")).toEqual(printed)
  })

  test("masks the whole of a secret, however the shell's quotes write it", () => {
    const written = [
      String.raw`FOO_TOKEN=$'Zq81Hunter9' deploy`,
      String.raw`FOO_TOKEN='it'\''s Zq81Hunter9' deploy`,
      String.raw`FOO_TOKEN="a\"Zq81Hunter9" deploy`,
      'FOO_TOKEN="first line\nZq81Hunter9" deploy',
      "deploy --password '$Zq81Hunter9'",
      'deploy --password "$PREFIX"Zq81Hunter9',
      String.raw`deploy --password "a\"Zq81Hunter9"`,
      "curl -u 'me:two Zq81Hunter9' https://example.com",
      `curl -u "me":"Zq81Hunter9" https://example.com`,
      "curl -u me:'Zq81Hunter9' https://example.com",
      String.raw`curl -H Authorization:\ Bearer\ Zq81Hunter9 https://example.com`,
    ]
    expect(written.filter((text) => command(text, "", true).includes("Zq81Hunter9"))).toEqual([])
    // What stands for a value stays: the shell fills it in, or a person has to.
    const same = [
      'deploy --token "$DEPLOY_TOKEN" --env prod',
      "sh -c 'deploy --token $DEPLOY_TOKEN'",
      "deploy --token $(cat token.txt) --env prod",
      "deploy --token <token>",
    ]
    expect(same.map((text) => command(text, "", true))).toEqual(same)
  })

  test("masking takes time in proportion to the text, however its parts repeat", () => {
    const units = [
      ...["a", "A_", "a-", "token", "-u", "u", "'", '"', "\\", '\\"', "$(", "$'", "https://", "?key=", "&sig=1"],
      ...["A_KEY=", "x_token='", "echo a|", "login a password ", "| password ", "set a_token ", "a/", "Aa1/", "<token"],
      ...["'--token', ", "FOO_KEY  ", "password:", "\\\n", "-----END PRIVATE KEY-----\n"],
      ...[
        "password=echo a|'--token','",
        "Cookie: ",
        "value='token=[",
        "token = a(",
        "https://a/reset/",
        "token:\n  a\n",
      ],
      ...["sk-", "glpat-", "tokens: {", "tokens: [1,", "PWD=/", "No cookie: ", "PASS: ", "-aa -bb ", "'aa', '"],
    ]
    const texts = units.map((unit) => unit.repeat(Math.ceil(50_000 / unit.length)))
    for (const text of [...texts, `curl -${"u".repeat(50_000)}`]) {
      const started = performance.now()
      command(text, "", true)
      expect(performance.now() - started, text.slice(0, 40)).toBeLessThan(1_000)
    }
  })

  test.each(["'", '"', "=", "-", "\\", "aB3/", "password", "password=", "sk-", "tokens: {"])(
    "masking a megabyte of %s is done soon",
    (unit) => {
      const started = performance.now()
      command(unit.repeat(1_000_000 / unit.length), "", true)
      expect(performance.now() - started).toBeLessThan(4_000)
    },
  )

  test("masks a value whose name says it is a key, a credential or several secrets", () => {
    const written = [
      "ENCRYPTION_KEY=Zq81Hunter9 node x",
      "SECRET_KEY_BASE=Zq81Hunter9 rails s",
      "STRIPE_KEY=Zq81Hunter9 node x",
      "APP_CREDENTIALS=Zq81Hunter9 node x",
      "JWT=Zq81Hunter9 node x",
      "API_KEYS='Zq81Hunter9' node x",
      "TOKEN+=Zq81Hunter9",
      "NPM_AUTH=Zq81Hunter9 npm publish",
      "app --set encryptionKey=Zq81Hunter9",
      "deploy --account-key Zq81Hunter9",
      "deploy --session-key=Zq81Hunter9",
      "deploy --credential Zq81Hunter9",
      "curl --oauth2-bearer Zq81Hunter9 https://example.com",
      "az x --connection-string 'AccountName=a;AccountKey=Zq81Hunter9==;EndpointSuffix=b'",
      "deploy --otp 884211",
    ]
    expect(written.filter((text) => /Zq81Hunter9|884211/.test(command(text, "", true)))).toEqual([])
    const printed = ["ENCRYPTION_KEY=Zq81Hunter9", "STRIPE_KEY: Zq81Hunter9", 'declare -x FOO_KEY="Zq81Hunter9"']
    expect(output(printed.join("\r\n")).output).not.toContain("Zq81Hunter9")
    const same = [
      "KEYBOARD=us MONKEY=1 make",
      "make KEY=value",
      "PRIMARY_KEY=id SORT_KEY=created_at node x",
      "MAX_TOKENS=8192 node x",
      "deploy --key ./server.key --key-id 12",
      "deploy --max-tokens 4096 --bypass all",
      "ssh -i ~/.ssh/id_rsa -p 8080 build make",
    ]
    expect(same.map((text) => command(text, "", true))).toEqual(same)
    const kept = [
      "tokens=4096 max_tokens=8192 total_tokens: 200",
      "primary_key=id foreign_key=user_id sort_key: name",
      "key: value",
      "name: app",
      "FOO_KEY: undefined",
      "Duplicate entry '12' for key 'users.PRIMARY'",
    ]
    expect(output(kept.join("\r\n")).output.split("\n")).toEqual(kept)
  })

  test("masks a secret an address carries without a user name, alone, or in its query", () => {
    const written = [
      "redis-cli -u redis://:Zq81Hunter9@cache:6379 ping",
      "git clone https://Zq81Hunter9@github.com/a/b.git",
      "SENTRY_DSN=https://Zq81Hunter9@o1.example.com/1 node x",
      "curl 'https://example.com/a?key=Zq81Hunter9&b=1'",
      "curl 'https://example.com/a?b=1&sig=Zq81Hunter9'",
      "curl 'https://example.com/cb?code=Zq81Hunter9'",
    ]
    expect(written.filter((text) => command(text, "", true).includes("Zq81Hunter9"))).toEqual([])
    expect(output("fatal: unable to access 'https://Zq81Hunter9@github.com/a/b/': 403").output).toBe(
      "fatal: unable to access 'https://[redacted]@github.com/a/b/': 403",
    )
    const same = [
      "curl http://localhost:8080/health",
      "git clone https://git@github.com/a/b.git",
      "psql postgres://app@localhost:5432/shop",
      "curl https://example.com/users/me2026@example.com/keys",
      "curl 'https://example.com/a?key=value&code=404'",
      "npm install left-pad@1.3.0 https://example.com/pkg@2.0.0.tgz",
    ]
    expect(same.map((text) => command(text, "", true))).toEqual(same)
  })

  test("masks a secret where the program at hand takes one", () => {
    const written = [
      "docker login -u me -pZq81Hunter9 ghcr.io",
      "aws configure set aws_secret_access_key Zq81Hunter9",
      "npm config set //registry.npmjs.org/:_authToken Zq81Hunter9",
      "set -gx GITHUB_TOKEN Zq81Hunter9; deploy",
      "setenv API_KEY Zq81Hunter9",
      "zip -P Zq81Hunter9 a.zip b",
      "7z x -pZq81Hunter9 a.7z",
      "sqlcmd -S db -U sa -P Zq81Hunter9",
      "mongosh -u me -p Zq81Hunter9",
      "ldapsearch -D cn=x -w Zq81Hunter9",
      "smbclient //host/share -U me%Zq81Hunter9",
      "az login --service-principal -u app -p Zq81Hunter9 --tenant t",
      "ssh-keygen -N Zq81Hunter9 -f key",
      "http -a me:Zq81Hunter9 example.com",
      "vercel -t Zq81Hunter9 deploy",
      "gh secret set FOO --body Zq81Hunter9",
      "echo Zq81Hunter9 | sudo -S make install",
      "echo Zq81Hunter9 | docker login -u me --password-stdin",
      "echo 'me:Zq81Hunter9' | chpasswd",
      "docker login -u me --password-stdin <<< Zq81Hunter9",
      "printf 'machine a login me password Zq81Hunter9' > ~/.netrc; false",
      "curl -H 'X-Auth: Zq81Hunter9' https://example.com",
      "curl -H 'authorization: hunterabcdef' https://example.com",
    ]
    expect(written.filter((text) => /Zq81Hunter9|hunterabcdef/.test(command(text, "", true)))).toEqual([])
    const same = [
      "scp -P 2222 a.zip build: && unzip a.zip",
      "zip -r a.zip b",
      "docker run -p 8080:80 nginx",
      "docker compose -p shop up",
      "echo done | tee log.txt",
      "npm config set registry https://registry.npmjs.org",
      "git config user.name me",
      "az group list -o table",
      "http example.com -v",
      "curl -H 'Content-Type: application/json' https://example.com",
      "vitest -t 'signs in'",
    ]
    expect(same.map((text) => command(text, "", true))).toEqual(same)
  })

  test("masks a secret inside quoted JSON, markup and an argument list", () => {
    expect(
      command(String.raw`curl -d "{\"user\":\"me\",\"password\":\"Zq81Hunter9\"}" https://example.com`, "", true),
    ).toBe(String.raw`curl -d "{\"user\":\"me\",\"password\":\"[redacted]\"}" https://example.com`)
    const printed = [
      String.raw`{"user":"me","password":"a\"Zq81Hunter9"}`,
      String.raw`body: "{\"token\": \"Zq81Hunter9\"}"`,
      `{:password=>"Zq81Hunter9"}`,
      "<password>Zq81Hunter9</password>",
      `<add key="password" value="Zq81Hunter9" />`,
      "Command '['curl', '-u', 'me:Zq81Hunter9', 'https://example.com']' returned non-zero exit status 22.",
      "Command '['deploy', '--password', 'Zq81Hunter9']' returned non-zero exit status 1.",
      `  spawnargs: [ "--token", "Zq81Hunter9" ],`,
      "Your token is: Zq81Hunter9",
      "machine example.com login me password Zq81Hunter9",
      "> X-Auth: Zq81Hunter9",
      "DB_PASSWORD   Zq81Hunter9",
      "| password | Zq81Hunter9 |",
    ]
    expect(printed.filter((text) => output(text).output.includes("Zq81Hunter9"))).toEqual([])
    const kept = [
      `<input type="password" name="password">`,
      "| password | varchar |",
      "Command '['docker', 'run', '-u', '1000:1000']' returned non-zero exit status 1.",
      "Command '['git', 'log', '--oneline', 'v2.0.1']' returned non-zero exit status 1.",
      "x: error: argument --token: expected one argument",
      "Error: the key is: undefined",
    ]
    expect(output(kept.join("\r\n")).output.split("\n")).toEqual(kept)
  })

  test("masks every line of a private key that is cut, numbered or prefixed, and any other long random run", () => {
    // Long letters-only stretches between slashes, which read like the words of a path.
    const lines = [
      "xKwmkSEBuQ/U0Jf+4fO6cjSbGuqmqHsEF++IZlfcyL/peAwnCWrVkDuvvcGMkBDn",
      "wJalrXUtnFEMI/K7MDENG/bPxRfiCYEXAMPLEKEYab/cdEFghIJklMNopQRstUVw",
      "QyNTUxOQ==",
    ]
    const end = "-----END PRIVATE KEY-----"
    const shown = (text: string[]) => lines.filter((line) => output(text.join("\r\n")).output.includes(line))
    expect(shown([...lines, end])).toEqual([])
    expect(shown(["-----BEGIN PRIVATE KEY-----", ...lines, end].map((line, index) => `${index + 1}  ${line}`))).toEqual(
      [],
    )
    expect(shown(["-----BEGIN PRIVATE KEY-----", ...lines, end].map((line) => `id_rsa:${line}`))).toEqual([])
    expect(output(`aws said ${lines[1].slice(0, 40)}`).output).toBe("aws said [redacted]")
    const kept = [
      "  at run (/work/packages/app/src/components/PromptInput/useAttachments2.tsx:12:3)",
      "GET /api/users/2026/orders/17/items 500 in 12ms",
      "error in /var/folders/zz/zyxvpxvq6csfxvn_n0000000000000/T/build",
      "commit 8e22ed0c7f2a6b1d4c3e5f7a9b0c1d2e3f4a5b6c",
    ]
    expect(output(kept.join("\r\n")).output.split("\n")).toEqual(kept)
  })

  test("masks whatever a name that smells of a secret is given, however it is quoted and wherever it stands", () => {
    const written = [
      "deploy --auth Zq81Hunter9",
      "deploy --key Zq81Hunter9",
      "deploy --password -Zq81Hunter9",
      "deploy --token=(Zq81Hunter9)",
      "SESSION_SALT=Zq81Hunter9 node x",
      "PASS_FOR_DB=Zq81Hunter9 node x",
      "authtoken=Zq81Hunter9 node x",
      "curl 'https://example.com/a?to=%2Fcb%3Ftoken%3DZq81Hunter9'",
      `curl -d '{"card":"4242 4242 4242 4242","cvc":"731"}' https://example.com`,
      "kubectl create secret generic db --from-literal=dsn=Zq81Hunter9",
      "vault login Zq81Hunter9",
      "htpasswd -b .htpasswd me Zq81Hunter9",
      "openssl enc -aes-256-cbc -k Zq81Hunter9 -in a",
      "unrar x -pZq81Hunter9 a.rar",
      "TOKEN=$(echo Zq81Hunter9) deploy",
      "node -e \"const password = await login('Zq81Hunter9')\"",
    ]
    expect(written.filter((text) => /Zq81Hunter9|4242|731/.test(command(text, "", true)))).toEqual([])
    const printed = [
      "auth: Zq81Hunter9",
      `{"auths":{"example.com":{"auth":"Zq81Hunter9"}}}`,
      `{"tokens":["a1","Zq81Hunter9"]}`,
      "tokens:\r\n  - Zq81Hunter9",
      "password: |\r\n  Zq81Hunter9",
      "apiVersion: v1\r\nkind: Secret\r\ndata:\r\n  db: Zq81Hunter9",
      "Token created:\r\nZq81Hunter9",
      "A temporary password is generated for root@localhost: Zq81Hunter9",
      "Your one-time code is Zq81Hunter9",
      "subprocess.CalledProcessError: Command '['mysql', '-ume', '-pZq81Hunter9', 'shop']' returned non-zero",
      "db:5432:shop:me:Zq81Hunter9",
      "example.com\tFALSE\t/\tTRUE\t0\tsid2\tZq81Hunter9",
      "const password = await login('me', 'Zq81Hunter9')",
      "const token = sign(payload, 'Zq81Hunter9')",
      "POST https://example.com/webhooks/Zq81Hunter9-abc 404",
    ]
    expect(printed.filter((text) => output(text).output.includes("Zq81Hunter9"))).toEqual([])
    const kept = [
      "MONKEY=banana COMPASS=north AUTHOR=me BYPASS=all",
      "passed: 12, tokenizer: fast",
      "src/token.ts:41:7 - error TS2322",
      "ID       STATUS   NAME",
    ]
    expect(output(kept.join("\r\n")).output.split("\n")).toEqual(kept)
  })

  test("masks a token by its shape, also one that a program broke over two lines", () => {
    const tokens = [
      "gldt-abcdefghijklmnopqrs1",
      "xapp-1-A111-222-abcdef0123",
      "SG.abcdefghijklmnopqrstuv.abcdefghijklmnopqrstuv",
      "whsec_abcdefghijklmnopqrstuvwx",
      "ya29.a0AfH6SMBabcdefghijklmno",
      "dckr_pat_abcdefghijklmnopqrst",
      "hvs.CAESIJabcdefghijklmnop",
      `AGE-SECRET-KEY-1${"Q".repeat(58)}`,
    ]
    expect(tokens.filter((token) => output(`got ${token}`).output.includes(token))).toEqual([])
    expect(tokens.filter((token) => command(`x ${token}`, "", true).includes(token))).toEqual([])
    expect(output("got ghp_aB3dE5fG7haB3dE\r\n5fG7haB3dE5fG7haB3dE5\r\ndone").output).toBe("got [redacted]\ndone")
  })

  test("masks what the terminal's environment gives away, also under other names, short or in another spelling", () => {
    const env = {
      PGPASSWORD: "swordfish/harbour",
      DB_PASS: "sw0rdf1sh",
      DATABASE_URL: "postgres://app:lantern-harbour@db/shop",
      PWD: "/work/shop-frontend",
    }
    const text = "tried swordfish/harbour swordfish%2Fharbour c3dvcmRmaXNoL2hhcmJvdXI= sw0rdf1sh lantern-harbour"
    expect(output(`${text} in /work/shop-frontend`, env).output).toBe(
      "tried [redacted] [redacted] [redacted]= [redacted] [redacted] in /work/shop-frontend",
    )
  })

  test("keeps a checksum with its kind, an id in a path and code that asks for a secret, and masks a secret beside them", () => {
    const hex = "0123456789abcdef".repeat(4)
    const integrity = "sha512-6dyWvY2v7v4KqgWvWc1w1ZpYkY9m2w5w8q3fJ0GqCw0q3m1Z5b2o8uV2lT8c4p7o9sX1nRkqPzQeYtJhGfDsAA=="
    const id = "3f2504e0-4f89-41d3-9a0c-0305e82c3301"
    const kept = [
      `manifest for app@sha256:${hex} not found`,
      `npm error integrity ${integrity}`,
      `GET /api/users/${id} 500 in 12ms`,
      "const password = await prompt('Password')",
      "const token = getToken()",
      "FAILED tests/test_password.py::TestPassword::test_reset - assert 1 == 2",
      "test auth::password::tests::it_asks ... FAILED",
      "error[E0425]: cannot find function `check` in module `crate::api_key`, did you mean `Token::check`?",
      "verifying github.com/acme/app@v1.2.3: go.sum: h1:4DBwDE0NGyQoBHbLQYPwSUPoCMWR5BEzIk/f1lZbAQM=",
    ]
    expect(output(kept.join("\r\n")).output.split("\n")).toEqual(kept)
    // A switch of the environment is no secret to look for, whatever its name says.
    expect(output(kept.join("\r\n"), { SSO_AUTH: "1", ASK_PASS: "0" }).output.split("\n")).toEqual(kept)
    expect(command("TOKEN=$(cat token) deploy", "", true)).toBe("TOKEN=$(cat token) deploy")
    expect(output(`app@sha256:${hex} TOKEN=Zq81Hunter9`).output).toBe(`app@sha256:${hex} TOKEN=[redacted]`)
    expect(output(`GET /api/users/${id}?token=Zq81Hunter9`).output).toBe(`GET /api/users/${id}?token=[redacted]`)
    const given = [
      `the value ${hex}`,
      `API_KEY=sha256:${hex}`,
      `API_KEY=${id}`,
      `Authorization: Bearer ${id}`,
      `the id ${id}`,
      `POST https://example.com/webhooks/${id}`,
      `sha512-${integrity.slice(20, 60)}`,
      "const password = await prompt('Password', 'swordfish')",
      "const token = getToken('swordfish')",
      "TOKEN=$(echo swordfish) deploy",
      "password: swordfish(a)",
      "password: :swordfish",
      "PASSWORD=swordfish::harbour",
      "https://me:swordfish::harbour@example.com",
      "password::swordfish-7",
      "API_KEY::swordfish7",
      "Secret::DEFAULT=swordfish",
    ]
    const shown = [hex, id, integrity.slice(20, 60), "swordfish"]
    expect(given.filter((text) => shown.some((value) => output(text).output.includes(value)))).toEqual([])
    expect(output(`GET /hooks/${id} 500`, { HOOK_SECRET: id }).output).toBe("GET /hooks/[redacted] 500")
  })

  test("the folder it ran in is given with what looks like a secret masked", () => {
    expect(CommandSecrets.folder("/work/ghp_abcdefghijklmnopqrstuvwxyz0123456789/app", {})).toBe("/work/[redacted]/app")
    expect(CommandSecrets.folder("/work/swordfish-harbour/app", { DEPLOY_TOKEN: "swordfish-harbour" })).toBe(
      "/work/[redacted]/app",
    )
    const folder = "/var/folders/zz/zyxvpxvq6csfxvn_n0000000000000/T/token-service"
    expect(CommandSecrets.folder(folder, {})).toBe(folder)
  })

  test("masks a cookie, a digest, a key by two words, a mixed run and a value that only its look gives away", () => {
    const printed = [
      "the api key: Zq81Hunter9",
      "'set-cookie': ['a=Zq81Hunter9; Path=/']",
      "  'remember_me=Zq81Hunter9; Path=/',",
      "Cookie { name: 'theme', value: 'Zq81Hunter9' }",
      `Authorization: Digest username="me", response="Zq81Hunter9"`,
      "session: Zq81Hunter9",
      "queryKey: Zq81Hunter9",
      "accessToken Zq81Hunter9",
      `<Row key="Zq81Hunter9f8e7d6c5b4a39281706f5e4">`,
      "got 9f8e7Zq81Hunter9d6c5b4a39281706f5e4",
      "hf_Zq81Hunter9Zq81Hunter9",
      "password: the Zq81Hunter9 hill",
      "password: no Zq81Hunter9",
    ]
    expect(printed.filter((text) => output(text).output.includes("Zq81Hunter9"))).toEqual([])
  })

  test("keeps the plain words after such a name, and the hash of a commit and of a built file", () => {
    const kept = [
      "No cookie: request to /api failed with 401 at auth.ts:20",
      "Missing authorization: add a header, then retry at line 40",
      "useSession: credentials: include, mode: cors, status 500",
      "token === undefined",
      "PASS=1 requires-token: yes useToken: enabled",
      "tokens: { prompt: 12, completion: 30 }, total_tokens=42",
      "SyntaxError: Unexpected token: { in JSON at position 3",
      "Unexpected token = in line 4",
      `<Row key="row-1" key={item.id}>`,
      "https://github.com/a/b/commit/7f3a9c1e5b2d8f6a4c0e9b7d5f3a1c8e6b4d2f0a",
      "/static/media/logo.6ce24c58023cc2f8fd88fe9d219db6c6.svg 200",
      "at chunk-a1b2c3d4e5f6a7b8c9d0e1f2a3b4c5d6.js:1:2",
    ]
    expect(output(kept.join("\r\n")).output.split("\n")).toEqual(kept)
    const given = [
      "No cookie: sid=Zq81Hunter9",
      "token = undefinedZq81Hunter9",
      "password: on Zq81Hunter9",
      "PASS=1Zq81Hunter9",
      `tokens: { github: "Zq81Hunter9" }`,
      "https://example.com/7f3a9c1e5b2d8f6a4c0e9b7d5f3a1c8e6b4d2f0a token=Zq81Hunter9",
    ]
    expect(given.filter((text) => output(text).output.includes("Zq81Hunter9"))).toEqual([])
  })

  test("masks the headers curl -v prints", () => {
    const printed = output(
      [
        "> authorization: Basic YWRt",
        "> cookie: session=9f8e7d; theme=dark",
        "< HTTP/2 401",
        "< set-cookie: session=1a2b3c; Path=/; HttpOnly",
        "< content-type: application/json",
      ].join("\r\n"),
    ).output
    expect(printed.split("\n")).toEqual([
      "> authorization: Basic [redacted]",
      "> cookie: [redacted]",
      "< HTTP/2 401",
      "< set-cookie: [redacted]",
      "< content-type: application/json",
    ])
  })

  test("masks a secret after a second option, in brackets, in an argument, in SQL and as a default", () => {
    const written = [
      "keytool -genkey -storepass Zq81Hunter9",
      "app -no-prompt -token Zq81Hunter9",
      `python -c "import os; os.environ['API_KEY']='Zq81Hunter9'"`,
      `node -e 'process.env["API_KEY"] = "Zq81Hunter9"'`,
      `node -e "headers.set('X-Api-Key', 'Zq81Hunter9')"`,
      `python -c "requests.get(u, auth=('me', 'Zq81Hunter9'))"`,
      `[Environment]::SetEnvironmentVariable("API_KEY","Zq81Hunter9","User")`,
      `ConvertTo-SecureString "Zq81Hunter9" -AsPlainText -Force`,
      `psql -c "ALTER USER me WITH PASSWORD 'Zq81Hunter9'"`,
      `mysql -e "CREATE USER me IDENTIFIED BY 'Zq81Hunter9'"`,
      "redis-cli AUTH Zq81Hunter9",
      "redis-cli CONFIG SET requirepass Zq81Hunter9",
      "cargo login Zq81Hunter9",
      "npx snyk auth Zq81Hunter9",
      "twine upload -u me -p Zq81Hunter9 dist/a.whl",
      "GITHUB_PAT=Zq81Hunter9 node x",
      'TOKEN="${TOKEN:-Zq81Hunter9}" node x',
      `node -e "const token = process.env.API_TOKEN ?? 'Zq81Hunter9'"`,
    ]
    expect(written.filter((text) => command(text, "", true).includes("Zq81Hunter9"))).toEqual([])
    const printed = [
      "[password] => Zq81Hunter9",
      `$config['db_password'] = 'Zq81Hunter9';`,
      "Set-Cookie: JSESSIONID=Zq81Hunter9",
      "dial me:Zq81Hunter9@tcp(127.0.0.1:3306)/shop: refused",
      "Invalid token Zq81Hunter9",
      `password "Zq81Hunter9" is too weak`,
      "api key Zq81Hunter9 is invalid",
      `const apiKey = process.env.OPENAI_API_KEY || "Zq81Hunter9"`,
      "PASS: aB3/Zq81Hunter9",
      "PASS: test1Zq81Hunter9",
    ]
    expect(printed.filter((text) => output(text).output.includes("Zq81Hunter9"))).toEqual([])
  })

  test("keeps what a shell, a test runner and an error say after such a name, and where code reads a secret from", () => {
    const kept = [
      "bash: TOKEN: unbound variable",
      "sh: 1: TOKEN: not found",
      "bash: pass: command not found",
      "cat: server.key: Permission denied",
      "./get-token.sh: line 12: jq: command not found",
      "--- PASS: TestToken (0.00s)",
      "PASS: test_auth",
      "PASS: tests/unit/token.sh",
      "FAILED tests/test_auth.py::TestToken::test_expired",
      "note: required by Token::new",
      "TokenExpiredError: jwt expired",
      "jwt.exceptions.ExpiredSignatureError: Signature has expired",
      "auth: reject expired tokens",
      "  apiKey: process.env.OPENAI_API_KEY,",
      `  token = os.environ["API_TOKEN"]`,
      `  if (event.key === "Enter") return`,
      "NEXT_PUBLIC_AUTH_URL=http://localhost:3000 JWT_EXPIRES_IN=7d COOKIE_DOMAIN=localhost",
      `{"usage":{"input_tokens":1200,"output_tokens":340},"message":"context too long"}`,
      "Token count: 1200",
      "Setting pad_token_id: 128009",
      "  -p, --password        prompt for a password",
    ]
    expect(output(kept.join("\r\n")).output.split("\n")).toEqual(kept)
    const same = [
      `curl -H "Authorization: Bearer $TOKEN" https://example.com`,
      `curl -H "Authorization: Bearer \${API_TOKEN}" https://example.com`,
      "ssh -i ~/.ssh/key.pem ubuntu@example.com",
      "vercel env add API_KEY production",
      "docker run --env-file=.env app",
      `git commit -m "auth: reject expired tokens"`,
      "pytest tests/test_auth.py::TestToken::test_expired",
      "gpg --export-secret-keys me@example.com",
    ]
    expect(same.map((text) => command(text, "", true))).toEqual(same)
  })
})
