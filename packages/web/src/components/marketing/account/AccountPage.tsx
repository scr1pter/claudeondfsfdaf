/** @jsxImportSource react */
import { LoaderCircle } from "lucide-react"
import { type SubmitEventHandler, useEffect, useState } from "react"
import vectorMark from "../../../assets/vector-mark.webp"
import {
  LINK_EXPIRED,
  accountLinkExpired,
  exchangeAccountCode,
  readAccountApiResponse,
  setAccountPassword,
  takeAccountReturnPath,
  vectorAccountClient,
} from "../../../lib/account-client"
import { cloudWorkspacesClient } from "../../../lib/cloud-workspaces-client"
import { FreeDownload } from "../download/FreeDownload"
import { CliLaunchPanel } from "./CliLaunchPanel"
import { ModelPlans } from "./ModelPlans"
import { GithubAgents } from "./GithubAgents"
import "../download/download.css"
import "./account.css"

type AccountState = {
  user: { id: string; email: string; name?: string }
  // Decided by api/account/status against the Design Lab's allowlist, so this page never carries anyone's address.
  // It only shows the Design tab; api/design-lab still decides who may open the lab.
  owner?: boolean
}

/**
 * /account — the signed-in page. One column, flat sections, no marketing.
 * Download, CLI, account.
 */
export function AccountPage(props: { preview?: AccountState; previewWorkspaces?: boolean; previewRecovery?: boolean }) {
  const [token, setToken] = useState("")
  // Set only when /account finished a password reset link: the page then asks for the new password first.
  const [recovery, setRecovery] = useState(props.previewRecovery === true)
  const [account, setAccount] = useState<AccountState | undefined>(props.preview)
  // Cloud workspaces are a closed pilot, off by default: their section and deletion copy appear only once the gateway
  // answers `enabled` for this account. The gateway and the host authorize every workspace request on their own.
  const [workspaces, setWorkspaces] = useState(props.preview ? props.previewWorkspaces === true : false)
  const [loading, setLoading] = useState(!props.preview)
  const [action, setAction] = useState("")
  const [error, setError] = useState("")
  const [deleting, setDeleting] = useState(false)
  const [confirmEmail, setConfirmEmail] = useState("")

  const loadAccount = (accessToken: string) =>
    fetch("/api/account/status", {
      headers: { accept: "application/json", authorization: `Bearer ${accessToken}` },
    }).then(async (response) => {
      const payload = await readAccountApiResponse(response, "Vector could not load your account.")
      if (!isAccountState(payload)) throw new Error("Vector could not load your account.")
      setAccount(payload)
    })

  useEffect(() => {
    // Design-preview mode (dev-only route) renders fixtures without auth.
    if (props.preview) return
    let unsubscribe: (() => void) | undefined
    void vectorAccountClient()
      .then(async (client) => {
        const listener = client.auth.onAuthStateChange((event, session) => {
          if (session) setToken(session.access_token)
          if (event === "SIGNED_OUT") location.replace("/login")
        })
        unsubscribe = () => listener.data.subscription.unsubscribe()
        const parameters = new URLSearchParams(location.search)
        const code = parameters.get("code")
        if (code) {
          const reset = await exchangeAccountCode(client.auth, code)
          const returnTo = takeAccountReturnPath()
          history.replaceState({}, "", "/account")
          // A reset link stays here until the new password is set.
          setRecovery(reset)
          if (!reset && returnTo !== "/account") {
            location.replace(returnTo)
            return
          }
        }
        const expired = !code && accountLinkExpired(location)
        if (expired) history.replaceState({}, "", "/account")
        const session = await client.auth.getSession()
        if (session.error) throw session.error
        if (!session.data.session && expired) {
          location.replace("/login?link=expired")
          return
        }
        if (!session.data.session) {
          location.replace(`/login?returnTo=${encodeURIComponent(`${location.pathname}${location.search}${location.hash}`)}`)
          return
        }
        const accessToken = session.data.session.access_token
        setToken(accessToken)
        if (expired) setError(`${LINK_EXPIRED} For a new one, sign out and choose Forgot password?`)
        await loadAccount(accessToken)
      })
      .catch((cause) => setError(cause instanceof Error ? cause.message : "Vector could not load your account."))
      .finally(() => setLoading(false))
    return () => unsubscribe?.()
  }, [])

  useEffect(() => {
    if (props.preview) return
    setWorkspaces(false)
    if (!token) return
    const controller = new AbortController()
    // Until it answers (or if it never does), the section stays hidden.
    void cloudWorkspacesClient(token)
      .list(controller.signal)
      .then((value) => {
        if (!controller.signal.aborted) setWorkspaces(value.enabled === true)
      })
      .catch(() => undefined)
    return () => controller.abort()
  }, [token, props.preview])

  const deleteAccount = () => {
    if (!token || !account) return
    setAction("delete")
    setError("")
    void fetch("/api/account/delete", {
      method: "POST",
      headers: {
        accept: "application/json",
        "content-type": "application/json",
        authorization: `Bearer ${token}`,
      },
      body: JSON.stringify({ confirm: confirmEmail }),
    })
      .then(async (response) => {
        await readAccountApiResponse(response, "Vector could not delete your account.")
        // The identity is gone; end the session before anything tries to use it.
        const client = await vectorAccountClient()
        await client.auth.signOut().catch(() => undefined)
        location.replace("/?deleted=1")
      })
      .catch((cause) => {
        setError(cause instanceof Error ? cause.message : "Vector could not delete your account.")
      })
      .finally(() => setAction(""))
  }

  const signOut = () => {
    setAction("signout")
    void vectorAccountClient()
      .then((client) => client.auth.signOut({ scope: "local" }))
      .finally(() => location.replace("/login"))
  }

  if (loading) {
    return (
      <main className="account-loading">
        <LoaderCircle size={28} />
        <p>Loading your Vector account…</p>
      </main>
    )
  }

  return (
    <main className="acct">
      <header className="acct-header">
        <div className="acct-header-inner">
          <a className="acct-brand" href="/" aria-label="Vector home">
            <img src={vectorMark.src} alt="" />
            <span>Vector</span>
          </a>
          <nav aria-label="Account navigation">
            {account?.owner === true && <a href="/design">Design</a>}
            <a href="/docs">Docs</a>
            <button type="button" onClick={signOut} disabled={Boolean(action)}>
              Sign out
            </button>
          </nav>
        </div>
      </header>

      <div className="acct-body">
        <h1>Account</h1>
        <p className="acct-meta">{account?.user.email}</p>

        {error && <p className="account-error">{error}</p>}

        {recovery && <NewPassword />}

        <ModelPlans accessToken={token} preview={props.preview ? true : undefined} />
        <GithubAgents accessToken={token} preview={props.preview ? { config: { enabled: false }, bindings: [] } : undefined} />

        <section className="acct-section">
          <h2>Download Vector</h2>
          <p>Installers for macOS, Windows, and Linux, free with your Vector account.</p>
          <FreeDownload accessToken={token} />
        </section>

        {account && workspaces && (
          <section className="acct-section">
            <h2>Cloud workspaces</h2>
            <p>Code with Vector in a GitHub repository and return to your saved cloud chats from another device.</p>
            <a className="acct-button acct-button-secondary" href="/workspaces">
              Open cloud workspaces
            </a>
          </section>
        )}

        <CliLaunchPanel
          accessToken={token}
          previewToken={props.preview ? "vct_eyJ2IjoxLCJzdWIiOiJwcmV2aWV3IiwiZXhwIjoxfQ.previewsignature0000000000000000000000" : undefined}
        />

        <section className="acct-section">
          <h2>Account</h2>
          <dl className="acct-rows">
            <div>
              <dt>Email</dt>
              <dd>{account?.user.email}</dd>
            </div>
            {account?.user.name && (
              <div>
                <dt>Name</dt>
                <dd>{account.user.name}</dd>
              </div>
            )}
          </dl>
          <button className="acct-button acct-button-secondary" type="button" onClick={signOut} disabled={Boolean(action)}>
            Sign out
          </button>

          <div className="acct-danger">
            <h3>Delete this account</h3>
            {deleting ? (
              <>
                <p className="acct-fine">
                  This cannot be undone. Vector deletes your account and sign-in and stops the CLI tokens this account
                  has issued. Any Vector Codium plan ends at once, and what is left of this month can no longer be used.
                  {workspaces &&
                    " Access to your Vector cloud workspaces closes immediately, and their files are queued for cleanup, which may take time."}{" "}
                  Repositories on your own machine are not touched, and neither is anything you have already published
                  to your own cloud accounts.
                </p>
                <label className="acct-danger-label" htmlFor="acct-delete-confirm">
                  Type <strong>{account?.user.email}</strong> to confirm
                </label>
                <input
                  id="acct-delete-confirm"
                  className="acct-danger-input"
                  type="email"
                  autoComplete="off"
                  spellCheck={false}
                  value={confirmEmail}
                  onChange={(event) => setConfirmEmail(event.target.value)}
                  placeholder={account?.user.email}
                />
                <div className="acct-danger-actions">
                  <button
                    className="acct-button acct-button-danger"
                    type="button"
                    onClick={deleteAccount}
                    disabled={
                      Boolean(action) ||
                      confirmEmail.trim().toLowerCase() !== (account?.user.email ?? "").trim().toLowerCase()
                    }
                  >
                    {action === "delete" ? "Deleting…" : "Delete my account"}
                  </button>
                  <button
                    className="acct-button acct-button-secondary"
                    type="button"
                    onClick={() => {
                      setDeleting(false)
                      setConfirmEmail("")
                    }}
                    disabled={Boolean(action)}
                  >
                    Keep my account
                  </button>
                </div>
              </>
            ) : (
              <>
                <p className="acct-fine">
                  {workspaces
                    ? "Deleting removes your sign-in, stops your CLI tokens and closes your cloud workspaces. Workspace files are queued for cleanup. It cannot be undone."
                    : "Deleting removes your sign-in and stops your CLI tokens. It cannot be undone."}
                </p>
                <button
                  className="acct-button acct-button-quiet"
                  type="button"
                  onClick={() => setDeleting(true)}
                  disabled={Boolean(action)}
                >
                  Delete account…
                </button>
              </>
            )}
          </div>
        </section>
      </div>
    </main>
  )
}

/** The form a password reset link opens on /account, once its sign-in has finished. */
function NewPassword() {
  const [password, setPassword] = useState("")
  const [state, setState] = useState<"editing" | "saving" | "saved">("editing")
  const [error, setError] = useState("")

  const save: SubmitEventHandler<HTMLFormElement> = (event) => {
    event.preventDefault()
    setError("")
    setState("saving")
    void vectorAccountClient()
      .then((client) => setAccountPassword(client.auth, password))
      .then(() => {
        setPassword("")
        setState("saved")
      })
      .catch((cause) => {
        setError(cause instanceof Error ? cause.message : "Vector could not set your new password.")
        setState("editing")
      })
  }

  if (state === "saved")
    return (
      <section className="acct-section" aria-labelledby="acct-new-password">
        <h2 id="acct-new-password">Password updated</h2>
        <p>Use your new password the next time you log in.</p>
      </section>
    )

  return (
    <section className="acct-section" aria-labelledby="acct-new-password">
      <h2 id="acct-new-password">Set a new password</h2>
      <p>You opened a password reset link. Choose a new password for this account.</p>
      <form className="acct-new-password" onSubmit={save} aria-busy={state === "saving"}>
        <label className="acct-input-label" htmlFor="acct-new-password-input">
          New password
        </label>
        <input
          id="acct-new-password-input"
          className="acct-input"
          type="password"
          autoComplete="new-password"
          minLength={8}
          placeholder="At least 8 characters"
          value={password}
          onChange={(event) => setPassword(event.target.value)}
          required
        />
        {error && <p className="account-error">{error}</p>}
        <div className="acct-actions">
          <button className="acct-button" disabled={state === "saving" || password.length < 8}>
            {state === "saving" ? "Saving…" : "Save new password"}
          </button>
        </div>
      </form>
    </section>
  )
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value && typeof value === "object" && !Array.isArray(value))
}

function isAccountState(value: Record<string, unknown>): value is AccountState {
  if (!isRecord(value.user)) return false
  if (typeof value.user.id !== "string" || typeof value.user.email !== "string") return false
  if (value.owner !== undefined && typeof value.owner !== "boolean") return false
  return value.user.name === undefined || typeof value.user.name === "string"
}
