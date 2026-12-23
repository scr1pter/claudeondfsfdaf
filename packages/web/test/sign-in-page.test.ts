import { afterEach, expect, test } from "bun:test"
import { createElement } from "react"
import { renderToStaticMarkup } from "react-dom/server"

// As in usage-page.test.ts: this package's tsconfig compiles JSX for Solid, and Astro builds the React islands
// itself, so the sign-in island is compiled here with React's automatic runtime, as Astro does.
const react = new Bun.Transpiler({
  loader: "tsx",
  autoImportJSX: true,
  tsconfig: { compilerOptions: { jsx: "react-jsx", jsxImportSource: "react" } },
})
Bun.plugin({
  name: "react islands",
  setup(build) {
    build.onLoad({ filter: /components\/marketing\/account\/[^/]+\.tsx$/ }, async (args) => ({
      contents: react.transformSync(await Bun.file(args.path).text()),
      loader: "js",
    }))
  },
})
const { AuthPage } = await import("../src/components/marketing/account/AuthPage")
const web = `${import.meta.dir}/../`

const visit = (search: string) => {
  Object.defineProperty(globalThis, "location", { value: { search }, configurable: true, writable: true })
  return renderToStaticMarkup(createElement(AuthPage))
}

afterEach(() => {
  Reflect.deleteProperty(globalThis, "location")
})

test("the sign-in form reads heading, Google, or, email, Continue, sign-up link, then the legal line", () => {
  const html = visit("")
  const order = [
    '<h1 id="auth-title">Log in</h1>',
    'class="signin-button signin-primary"',
    "Continue with Google",
    'class="signin-divider"',
    "<span>Email</span>",
    'type="email"',
    ">Continue</button>",
    "Don’t have an account?",
    ">Sign up</button>",
    'href="/legal/terms"',
    'href="/legal/privacy"',
  ]
  const positions = order.map((part) => html.indexOf(part))
  expect(order.filter((_, index) => positions[index] < 0)).toEqual([])
  expect(positions).toEqual([...positions].sort((a, b) => a - b))
  // Email comes first; Continue reveals the password in the same form.
  expect(html).not.toContain('type="password"')
  expect(html).not.toContain("auth-sub")
  // There is no refund policy page, so the legal line names only the two that exist.
  expect(html).not.toContain("Refund")
})

test("a sign-in before deleting the account still says why it is asked for", () => {
  const html = visit("?reauth=1&returnTo=%2Faccount%3Fconfirmed%3D1")
  expect(html).toContain('<h1 id="auth-title">Sign in again to confirm it is you</h1>')
  expect(html).toContain("Vector asks for a fresh sign-in before it deletes your account.")
})

test("/login is two panels: Vector's art and logo beside the form, with the loading fallback in the form's place", async () => {
  const page = await Bun.file(`${web}src/pages/login.astro`).text()
  expect(page).toContain('<a class="signin-logo" href="/" aria-label="Vector home">')
  expect(page).toContain('<div class="signin-art" aria-hidden="true"></div>')
  expect(page).toContain('<main class="signin-panel">')
  expect(page).toContain('<AuthPage client:only="react">')
  expect(page).toContain('role="status">Loading sign-in…</div>')
  // The art panel replaced the full-page rain on this page.
  expect(page).not.toContain("MatrixRain")
  const css = await Bun.file(`${web}src/components/marketing/account/account.css`).text()
  expect(css).toMatch(/\.signin-form \{[^}]*width: min\(384px, 100%\);/)
  // The art panel hides inside the phone-width block itself, not in some later rule.
  const start = css.indexOf("@media (max-width: 767px) {")
  expect(start).toBeGreaterThan(-1)
  let depth = 0
  let end = start
  for (let index = css.indexOf("{", start); index < css.length; index++) {
    if (css[index] === "{") depth++
    if (css[index] === "}" && --depth === 0) {
      end = index
      break
    }
  }
  expect(css.slice(start, end)).toMatch(/\.signin-art \{\s*display: none;/)
})

test("Continue asks for the email first, then the same form signs in or creates the account as before", async () => {
  const source = await Bun.file(`${web}src/components/marketing/account/AuthPage.tsx`).text()
  const guard = source.indexOf("if (!revealed) {")
  expect(guard).toBeGreaterThan(-1)
  expect(source.indexOf("setRevealed(true)", guard)).toBeGreaterThan(guard)
  // The guard returns before any account call, and the second submit makes the same calls the old page made.
  expect(source.indexOf("signInWithPassword({ email, password })")).toBeGreaterThan(guard)
  expect(source.indexOf("client.auth.signUp(")).toBeGreaterThan(guard)
  expect(source).toContain("emailRedirectTo: `${location.origin}/account`")
  // A fresh sign-in before account deletion still makes Google ask which account.
  expect(source).toContain('...(reauth ? { queryParams: { prompt: "select_account" } } : {})')
})

test("Forgot password sends a reset link back to /account and answers the same whatever Supabase says", async () => {
  const { PASSWORD_RESET_NOTICE, requestPasswordReset } = await import("../src/lib/account-client")
  const calls: { email: string; redirectTo: string }[] = []
  const answers = [
    { data: {}, error: null },
    // An unknown address or a per-address rate limit must not change what the page says.
    { data: null, error: new Error("User not found") },
    {
      data: null,
      error: Object.assign(new Error("For security purposes, you can only request this once"), { status: 429 }),
    },
  ]
  for (const answer of answers) {
    const notice = await requestPasswordReset(
      {
        resetPasswordForEmail: async (email, options) => {
          calls.push({ email, redirectTo: options.redirectTo })
          return answer
        },
      },
      "someone@example.com",
      "https://vectordev.ai",
    )
    expect(notice).toBe(PASSWORD_RESET_NOTICE)
  }
  expect(PASSWORD_RESET_NOTICE).toBe(
    "If an account uses this email, a reset link is on its way. Open it in this browser to choose a new password.",
  )
  // Exactly /account, with no query string, so the link matches the project's allowed redirect URLs.
  expect(calls).toEqual(
    answers.map(() => ({ email: "someone@example.com", redirectTo: "https://vectordev.ai/account" })),
  )
})

// The website's own Supabase client over a fetch that fails or answers as the auth service would, for the sign-in form's
// reset request.
const reset = async (fetcher: () => Promise<Response>) => {
  const { createClient } = await import("@supabase/supabase-js")
  const { requestPasswordReset } = await import("../src/lib/account-client")
  const requests: string[] = []
  const client = createClient("https://auth.example.com", "sb_publishable_test", {
    auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false, flowType: "pkce" },
    global: {
      fetch: Object.assign(
        async (input: string | URL | Request) => {
          requests.push(new URL(String(input)).pathname)
          return fetcher()
        },
        { preconnect: () => {} },
      ),
    },
  })
  const answer = await requestPasswordReset(client.auth, "someone@example.com", "https://vectordev.ai").then(
    (notice) => ({ notice }),
    (error: Error) => ({ error: error.message }),
  )
  expect(requests).toEqual(["/auth/v1/recover"])
  return answer
}

test("a reset request that never reached the auth service says so", async () => {
  const unreachable = { error: "Vector could not ask for a reset link. Check your connection and try again." }
  expect(await reset(() => Promise.reject(new TypeError("Failed to fetch")))).toEqual(unreachable)
  expect(await reset(async () => new Response("Bad gateway", { status: 502 }))).toEqual(unreachable)
  expect(await reset(async () => new Response("Unavailable", { status: 503 }))).toEqual(unreachable)
})

test("an answer that depends on the address keeps the neutral notice, so it reveals no account", async () => {
  const { PASSWORD_RESET_NOTICE } = await import("../src/lib/account-client")
  const answers: [number, object][] = [
    [200, {}],
    [429, { error_code: "over_email_send_rate_limit", msg: "For security purposes, you can only request this once" }],
    // Mail is sent only for an account that exists, so its failure or timeout would tell that it does.
    [500, { error_code: "unexpected_failure", msg: "Error sending recovery email" }],
    [504, { error_code: "request_timeout", msg: "Processing this request timed out" }],
  ]
  for (const [status, body] of answers)
    expect(await reset(async () => Response.json(body, { status }))).toEqual({ notice: PASSWORD_RESET_NOTICE })
})

test("an expired email link says so on the sign-in form, and how to get a new one", () => {
  const words = "That email link has expired or was already used."
  expect(visit("?link=expired")).toContain(
    `<p class="auth-notice" role="status">${words} Log in, or enter your email and choose Forgot password? for a new one.</p>`,
  )
  expect(visit("")).not.toContain(words)
  // Words in the address are never shown.
  expect(visit("?link=Call+this+number")).not.toContain("Call this number")
})

test("the password step offers Forgot password while logging in, and it never signs in or signs up", async () => {
  const source = await Bun.file(`${web}src/components/marketing/account/AuthPage.tsx`).text()
  const button = source.indexOf('{revealed && mode === "signin" && (\n          <p className="signin-forgot">')
  expect(button).toBeGreaterThan(-1)
  expect(source.indexOf("onClick={forgot}", button)).toBeGreaterThan(button)
  const forgot = source.slice(source.indexOf("const forgot = () => {"), source.indexOf("const switchMode = () => {"))
  expect(forgot).toContain("requestPasswordReset(client.auth, email.trim(), location.origin)")
  expect(forgot).not.toContain("signInWithPassword")
  expect(forgot).not.toContain("signUp")
})
