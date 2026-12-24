import { expect, test } from "bun:test"
import path from "node:path"
import { createElement } from "react"
import { renderToStaticMarkup } from "react-dom/server"

// As in sign-in-page.test.ts: this package's tsconfig compiles JSX for Solid, and Astro builds the React islands
// itself, so the account island and the download panel it embeds are compiled here with React's automatic runtime.
const react = new Bun.Transpiler({
  loader: "tsx",
  autoImportJSX: true,
  tsconfig: { compilerOptions: { jsx: "react-jsx", jsxImportSource: "react" } },
})
Bun.plugin({
  name: "react islands",
  setup(build) {
    build.onLoad({ filter: /components[\\/]marketing[\\/](account|download)[\\/][^\\/]+\.tsx$/ }, async (args) => ({
      contents: react.transformSync(await Bun.file(args.path).text()),
      loader: "js",
    }))
  },
})
const { AccountPage } = await import("../src/components/marketing/account/AccountPage")

type Account = NonNullable<Parameters<typeof AccountPage>[0]["preview"]>
const page = (account: Account) => renderToStaticMarkup(createElement(AccountPage, { preview: account }))
const DESIGN_TAB = '<a href="/design">Design</a>'

test("the Design tab follows the server's owner answer, whatever the address", () => {
  const user = { id: "usr_preview", email: "owner@example.com", name: "Vector Owner" }
  expect(page({ user, owner: true })).toContain(DESIGN_TAB)
  expect(page({ user, owner: false })).not.toContain(DESIGN_TAB)
  // An answer without the field, as from a server that predates it, shows no owner links.
  expect(page({ user })).not.toContain(DESIGN_TAB)
  expect(page({ user: { ...user, email: "someone@example.com" }, owner: true })).toContain(DESIGN_TAB)
})

// Cloud workspaces are a closed pilot, off by default (api/cloud-workspaces answers `enabled: false` for everyone else),
// so the page neither invites an account into them nor describes them in its deletion copy until the gateway says yes.
test("cloud workspaces appear only for an account the gateway reports enabled", () => {
  const user = { id: "usr_preview", email: "someone@example.com" }
  const hidden = renderToStaticMarkup(createElement(AccountPage, { preview: { user } }))
  expect(hidden).not.toContain("Cloud workspaces")
  expect(hidden).not.toContain('href="/workspaces"')
  expect(hidden).not.toMatch(/workspace/i)
  expect(hidden).toContain("Deleting removes your sign-in and stops your CLI tokens. It cannot be undone.")
  const shown = renderToStaticMarkup(createElement(AccountPage, { preview: { user }, previewWorkspaces: true }))
  expect(shown).toContain("<h2>Cloud workspaces</h2>")
  expect(shown).toContain('href="/workspaces"')
  expect(shown).toContain("closes your cloud workspaces. Workspace files are queued for cleanup.")
  // Percentages-only: no credits, tokens or prices in the workspace copy either way.
  for (const html of [hidden, shown]) expect(html).not.toMatch(/credit|\$\d|per token/i)
})

// Who the owner is is the server's answer (api/account/status), so the browser code never needs to name anyone.
// Addresses at the reserved example domains are placeholders, and test files may hold any fixture.
test("the site's components and libraries carry no one's email address", async () => {
  const source = path.join(import.meta.dir, "../src")
  const address = /[A-Za-z0-9._%+-]+@[A-Za-z0-9-]+(?:\.[A-Za-z0-9-]+)*\.[A-Za-z]{2,}/g
  const placeholder = /(?:^|\.)(?:example\.(?:com|net|org)|example|test|invalid|localhost)$/
  const found: string[] = []
  let scanned = 0
  for (const directory of ["components", "lib"]) {
    for (const file of new Bun.Glob("**/*.{ts,tsx,js,mjs,astro}").scanSync({ cwd: path.join(source, directory) })) {
      if (/\.test\.[cm]?[jt]sx?$/.test(file)) continue
      scanned++
      const text = await Bun.file(path.join(source, directory, file)).text()
      for (const [match] of text.matchAll(address)) {
        if (!placeholder.test(match.slice(match.indexOf("@") + 1).toLowerCase())) found.push(`${directory}/${file}`)
      }
    }
  }
  expect(scanned).toBeGreaterThan(20)
  expect(found).toEqual([])
})

test("a password reset link asks for a new password on /account, and only then", async () => {
  const user = { id: "usr_preview", email: "someone@example.com" }
  const plain = page({ user })
  expect(plain).not.toContain("Set a new password")
  expect(plain).not.toContain('autoComplete="new-password"')
  const recovering = renderToStaticMarkup(createElement(AccountPage, { preview: { user }, previewRecovery: true }))
  expect(recovering).toContain('<h2 id="acct-new-password">Set a new password</h2>')
  expect(recovering).toMatch(/<input id="acct-new-password-input"[^>]*type="password"[^>]*minLength="8"/i)
  expect(recovering).toContain(">Save new password</button>")
  // The page sets the form's state only from the code exchange's answer, never from the URL or storage.
  const source = await Bun.file(
    path.join(import.meta.dir, "../src/components/marketing/account/AccountPage.tsx"),
  ).text()
  expect(source.match(/setRecovery\(/g)).toHaveLength(1)
  expect(source).toContain("const reset = await exchangeAccountCode(client.auth, code)")
  expect(source).toContain("setRecovery(reset)")
  expect(source).toContain('if (!reset && returnTo !== "/account") {')
})

test("the CLI section offers to sign out every terminal and app, and says a GitHub secret stops working", () => {
  const html = page({ user: { id: "usr_preview", email: "someone@example.com" } })
  expect(html).toContain('<h3 class="acct-subhead">Sign out all terminals and apps</h3>')
  expect(html).toContain(">Sign out all terminals and apps</button>")
  expect(html).toContain("<code>VECTOR_CLI_TOKEN</code> secret on GitHub, which then stops working in your workflows")
  // From the next CLI release `vector logout` revokes its token, so a copy saved as the GitHub secret stops too. The
  // page is live before that release, so it says when.
  expect(html).toContain(
    "<code>vector logout</code> signs out the terminal you run it in. From the next CLI release it also stops its token, so a copy of that token saved as a <code>VECTOR_CLI_TOKEN</code> secret stops working too.",
  )
  // Nothing is signed out until the second click confirms it.
  expect(html).not.toContain(">Sign out terminals and apps</button>")
})

test("signing out terminals and apps claims only what it does: the phone app and the website stay signed in", async () => {
  const html = page({ user: { id: "usr_preview", email: "someone@example.com" } })
  expect(html).toContain("The Vector phone app and this website stay signed in.")
  const source = (
    await Bun.file(path.join(import.meta.dir, "../src/components/marketing/account/CliLaunchPanel.tsx")).text()
  ).replace(/\s+/g, " ")
  expect(source).toMatch(/onClick=\{signOutTerminals\}> Sign out terminals and apps <\/button>/)
  expect(source).toContain(
    "Every CLI token made before now is stopped. Terminals and the desktop app have to sign in again; the phone app and this website stay signed in.",
  )
  expect(source).not.toMatch(/sign out everywhere|every terminal and app is signed out/i)
})

test("an email link that no longer works is told apart from a sign-in that was stopped, by its code alone", async () => {
  const { accountLinkExpired } = await import("../src/lib/account-client")
  const words = "error=access_denied&error_code=otp_expired&error_description=Email+link+is+invalid+or+has+expired"
  // The auth service puts the error in the query, the hash or both.
  expect(accountLinkExpired({ search: `?${words}`, hash: "" })).toBe(true)
  expect(accountLinkExpired({ search: "", hash: `#${words}` })).toBe(true)
  expect(accountLinkExpired({ search: `?${words}`, hash: `#${words}&sb=` })).toBe(true)
  expect(accountLinkExpired({ search: "", hash: "" })).toBe(false)
  expect(accountLinkExpired({ search: "?code=one-use-code", hash: "" })).toBe(false)
  // Closing Google's window is not an expired link, and neither is a description anyone can write.
  expect(
    accountLinkExpired({ search: "?error=access_denied&error_description=Email+link+has+expired", hash: "" }),
  ).toBe(false)
  // The page never reads the description.
  const source = await Bun.file(
    path.join(import.meta.dir, "../src/components/marketing/account/AccountPage.tsx"),
  ).text()
  expect(source).toContain('location.replace("/login?link=expired")')
  expect(source).not.toContain("error_description")
})

test("only a reset link's exchange counts as a recovery, and the new password is set once it has", async () => {
  const { exchangeAccountCode, setAccountPassword } = await import("../src/lib/account-client")
  const exchange = (redirectType: unknown, error: Error | null = null) => ({
    exchangeCodeForSession: async (code: string) => {
      expect(code).toBe("one-use-code")
      return { data: { user: {}, session: {}, redirectType }, error }
    },
  })
  expect(await exchangeAccountCode(exchange("PASSWORD_RECOVERY"), "one-use-code")).toBe(true)
  expect(await exchangeAccountCode(exchange("recovery"), "one-use-code")).toBe(true)
  expect(await exchangeAccountCode(exchange(null), "one-use-code")).toBe(false)
  expect(await exchangeAccountCode(exchange(undefined), "one-use-code")).toBe(false)
  await expect(exchangeAccountCode(exchange(null, new Error("code expired")), "one-use-code")).rejects.toThrow(
    "code expired",
  )

  const updates: { password: string }[] = []
  const auth = (error: Error | null = null) => ({
    updateUser: async (attributes: { password: string }) => {
      updates.push(attributes)
      return { error }
    },
  })
  await expect(setAccountPassword(auth(), "short")).rejects.toThrow("Use at least 8 characters.")
  expect(updates).toEqual([])
  await setAccountPassword(auth(), "a new long password")
  expect(updates).toEqual([{ password: "a new long password" }])
  await expect(
    setAccountPassword(auth(new Error("New password should be different")), "a new long password"),
  ).rejects.toThrow("New password should be different")
})
