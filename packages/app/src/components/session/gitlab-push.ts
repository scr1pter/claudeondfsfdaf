// Pushing a repository to GitLab: sign-in, the projects on the account, the choice and the push itself. Both push
// dialogs use it: today's (components/session-gitlab-push.tsx) and the Signature one
// (signature/screens/session-dialogs/gitlab-push.tsx).
import { createMemo, createSignal, onCleanup, onMount } from "solid-js"
import { messageOf } from "@/components/github-connect"
import { withChosen } from "@/components/github-connect-domain"
import { showToast } from "@/utils/toast"

export type GitlabPublishResult = {
  ok: boolean
  url?: string
  error?: string
  log: string
}

type GitlabAuthStatus = {
  configured: boolean
  authenticated: boolean
  login?: string
  avatarUrl?: string
}

type GitlabDeviceCode = {
  userCode: string
  verificationUri: string
  expiresIn: number
}

export type GitlabRepo = {
  id: number
  name: string
  pathWithNamespace: string
  private: boolean
  lastActivityAt?: string
  defaultBranch?: string
  webUrl: string
  httpUrl: string
}

type GitlabApi = {
  auth?: {
    status(): Promise<GitlabAuthStatus>
    start(): Promise<GitlabDeviceCode>
    openVerification(): Promise<void>
    complete(): Promise<{ ok: boolean; login?: string; error?: string }>
    cancel(): Promise<void>
    logout(): Promise<void>
  }
  repos?: {
    list(): Promise<GitlabRepo[]>
    create(input: { name: string; private: boolean; description?: string }): Promise<GitlabRepo>
  }
  pushOauth?(input: {
    projectPath: string
    repo?: { pathWithNamespace: string; httpUrl: string; webUrl?: string }
    createNew?: { name: string; private: boolean; description?: string }
    commitMessage?: string
  }): Promise<GitlabPublishResult>
}

type DialogMode = "checking" | "unavailable" | "signed-out" | "device-code" | "picker"

type RepoSelection = { kind: "repo"; repo: GitlabRepo } | { kind: "create" }

function gitlabApi() {
  return (globalThis.window as unknown as { api?: { gitlab?: GitlabApi } }).api?.gitlab
}

export function createGitlabPush(props: { projectPath: string }) {
  const api = gitlabApi()
  const projectName = () => props.projectPath.split(/[\\/]/).filter(Boolean).at(-1) || "vector-app"

  const [mode, setMode] = createSignal<DialogMode>("checking")
  // Why the picker/sign-in isn't available (no desktop bridge vs no client ID).
  const [unavailableReason, setUnavailableReason] = createSignal<string>()

  const [name, setName] = createSignal(projectName())
  const [description, setDescription] = createSignal("")
  const [commitMessage, setCommitMessage] = createSignal("Update from Vector")
  const [isPrivate, setPrivate] = createSignal(true)
  const [result, setResult] = createSignal<GitlabPublishResult>()

  // OAuth flow state.
  const [authStatus, setAuthStatus] = createSignal<GitlabAuthStatus>()
  const [deviceCode, setDeviceCode] = createSignal<GitlabDeviceCode>()
  const [authError, setAuthError] = createSignal<string>()
  const [starting, setStarting] = createSignal(false)
  const [copied, setCopied] = createSignal(false)
  const [repos, setRepos] = createSignal<GitlabRepo[]>()
  const [repoError, setRepoError] = createSignal<string>()
  const [search, setSearch] = createSignal("")
  const [selection, setSelection] = createSignal<RepoSelection>()
  const [pushing, setPushing] = createSignal(false)

  let disposed = false
  let waiting = false
  let copyTimer: ReturnType<typeof setTimeout> | undefined
  onCleanup(() => {
    disposed = true
    if (copyTimer) clearTimeout(copyTimer)
    if (waiting) void api?.auth?.cancel().catch(() => {})
  })

  const oauthReady = createMemo(() => {
    const current = selection()
    if (!current || pushing()) return false
    if (current.kind === "create") return Boolean(name().trim())
    return true
  })

  const filteredRepos = createMemo(() => {
    const query = search().trim().toLowerCase()
    const list = repos() ?? []
    const current = selection()
    if (!query) return list
    return withChosen(
      list.filter((repo) => repo.pathWithNamespace.toLowerCase().includes(query)),
      current?.kind === "repo" ? current.repo : undefined,
    )
  })

  const dialogDescription = createMemo(() => {
    switch (mode()) {
      case "signed-out":
      case "device-code":
        return "Connect your GitLab account to commit and push this repository."
      case "picker":
        return "Commit your changes and push them to a GitLab project on your account."
      case "unavailable":
        return "GitLab publishing isn't available here."
      default:
        return "Checking your GitLab connection."
    }
  })

  async function initialize() {
    if (!api?.auth || !api.pushOauth) {
      setUnavailableReason("Open this repository in the Vector desktop app to push to GitLab.")
      setMode("unavailable")
      return
    }
    try {
      const auth = await api.auth.status()
      if (!auth.configured) {
        setUnavailableReason(
          "GitLab sign-in isn't set up in this build of Vector yet. Add a GitLab Application ID to enable it.",
        )
        setMode("unavailable")
        return
      }
      setAuthStatus(auth)
      if (auth.authenticated) {
        setMode("picker")
        void loadRepos()
      } else {
        setMode("signed-out")
      }
    } catch (error) {
      setUnavailableReason(messageOf(error))
      setMode("unavailable")
    }
  }

  async function startAuth() {
    const auth = api?.auth
    if (!auth || starting()) return
    setStarting(true)
    setAuthError(undefined)
    // The last one has expired or was refused.
    setDeviceCode(undefined)
    setMode("signed-out")
    try {
      const code = await auth.start()
      // Closed meanwhile: nobody has seen the code, and only waiting for it asks GitLab again and again.
      if (disposed) return
      setDeviceCode(code)
      setMode("device-code")
      void waitForAuthorization()
    } catch (error) {
      if (disposed) return
      setAuthError(messageOf(error))
      showToast({ variant: "error", title: "Could not reach GitLab", description: messageOf(error) })
    }
    setStarting(false)
  }

  async function waitForAuthorization() {
    const auth = api?.auth
    if (!auth) return
    waiting = true
    const outcome = await auth
      .complete()
      .catch((error: unknown) => ({ ok: false, login: undefined, error: messageOf(error) }))
    waiting = false
    if (disposed) return
    if (!outcome.ok) {
      setAuthError(outcome.error || "GitLab did not authorize this device.")
      return
    }
    setAuthStatus({ configured: true, authenticated: true, login: outcome.login })
    showToast({
      variant: "success",
      title: outcome.login ? `Connected as ${outcome.login}` : "GitLab connected",
      description: "Pick a GitLab project to push to.",
    })
    setMode("picker")
    void loadRepos()
  }

  async function openVerification() {
    try {
      await api?.auth?.openVerification()
    } catch (error) {
      showToast({ variant: "error", title: "Could not open GitLab", description: messageOf(error) })
    }
  }

  async function copyCode() {
    const code = deviceCode()?.userCode
    if (!code) return
    try {
      await navigator.clipboard.writeText(code)
      setCopied(true)
      if (copyTimer) clearTimeout(copyTimer)
      copyTimer = setTimeout(() => setCopied(false), 2000)
    } catch (error) {
      showToast({ variant: "error", title: "Copy failed", description: messageOf(error) })
    }
  }

  async function loadRepos() {
    setRepoError(undefined)
    setRepos(undefined)
    try {
      setRepos(api?.repos ? await api.repos.list() : [])
    } catch (error) {
      setRepos([])
      setRepoError(messageOf(error))
    }
  }

  async function signOut() {
    const auth = api?.auth
    if (!auth) return
    try {
      await auth.logout()
    } catch (error) {
      showToast({ variant: "error", title: "Sign out failed", description: messageOf(error) })
      return
    }
    setAuthStatus({ configured: true, authenticated: false })
    setRepos(undefined)
    setRepoError(undefined)
    setSelection(undefined)
    setResult(undefined)
    setSearch("")
    setMode("signed-out")
  }

  async function pushViaOauth() {
    const current = selection()
    if (!api?.pushOauth || !current || !oauthReady()) return
    setPushing(true)
    setResult(undefined)
    let next: GitlabPublishResult
    try {
      next = await api.pushOauth({
        projectPath: props.projectPath,
        repo:
          current.kind === "repo"
            ? {
                pathWithNamespace: current.repo.pathWithNamespace,
                httpUrl: current.repo.httpUrl,
                webUrl: current.repo.webUrl,
              }
            : undefined,
        createNew:
          current.kind === "create"
            ? { name: name().trim(), private: isPrivate(), description: description().trim() || undefined }
            : undefined,
        commitMessage: commitMessage().trim() || undefined,
      })
    } catch (error) {
      next = { ok: false, error: messageOf(error), log: "" }
    }
    setResult(next)
    setPushing(false)
    if (!next.ok) {
      showToast({
        variant: "error",
        title: "GitLab push failed",
        description: next.error || "GitLab did not accept the push.",
      })
      return
    }
    showToast({
      variant: "success",
      title: "Pushed to GitLab",
      description: "Your repository's files are committed and available on GitLab.",
    })
  }

  onMount(() => void initialize())

  return {
    mode,
    unavailableReason,
    dialogDescription,
    authStatus,
    deviceCode,
    authError,
    starting,
    startAuth,
    copied,
    copyCode,
    openVerification,
    signOut,
    repos,
    filteredRepos,
    repoError,
    loadRepos,
    search,
    setSearch,
    selection,
    setSelection,
    name,
    setName,
    description,
    setDescription,
    commitMessage,
    setCommitMessage,
    isPrivate,
    setPrivate,
    result,
    oauthReady,
    pushing,
    pushViaOauth,
  }
}
