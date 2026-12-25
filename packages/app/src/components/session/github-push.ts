// Pushing a repository to GitHub: the checks, the account and its repositories, the choice and the push itself. Both push
// dialogs use it: today's (components/session-github-push.tsx) and the Signature one
// (signature/screens/session-dialogs/github-push.tsx).
import { createMemo, createSignal, onMount } from "solid-js"
import {
  githubApi,
  messageOf,
  type GithubAuthStatus,
  type GithubPublishResult,
  type GithubRepo,
  type GithubStatus,
} from "@/components/github-connect"
import { filterGithubRepos, withChosen } from "@/components/github-connect-domain"
import { showToast } from "@/utils/toast"

type DialogMode = "checking" | "legacy" | "signed-out" | "picker"

type RepoSelection = { kind: "repo"; repo: GithubRepo } | { kind: "create" }

export function createGithubPush(props: { projectPath: string }) {
  const api = githubApi()
  const projectName = () => props.projectPath.split(/[\\/]/).filter(Boolean).at(-1) || "vector-app"

  const [mode, setMode] = createSignal<DialogMode>("checking")

  // Legacy gh-CLI flow state.
  const [status, setStatus] = createSignal<GithubStatus>()
  const [checking, setChecking] = createSignal(true)
  const [publishing, setPublishing] = createSignal(false)
  const [name, setName] = createSignal(projectName())
  const [description, setDescription] = createSignal("")
  const [commitMessage, setCommitMessage] = createSignal("Update from Vector")
  const [isPrivate, setPrivate] = createSignal(true)
  const [result, setResult] = createSignal<GithubPublishResult>()

  // OAuth flow state.
  const [authStatus, setAuthStatus] = createSignal<GithubAuthStatus>()
  const [repos, setRepos] = createSignal<GithubRepo[]>()
  const [repoError, setRepoError] = createSignal<string>()
  const [search, setSearch] = createSignal("")
  const [selection, setSelection] = createSignal<RepoSelection>()
  const [pushing, setPushing] = createSignal(false)

  const ready = createMemo(() => Boolean(api && name().trim() && !publishing()))
  const stateLabel = createMemo(() => {
    if (!api) return "Desktop app required"
    if (checking()) return "Checking GitHub…"
    if (status()?.authenticated) return status()?.login ? `Connected as ${status()?.login}` : "GitHub connected"
    return status()?.ghInstalled ? "GitHub CLI is signed out" : "GitHub CLI is not installed"
  })

  const oauthReady = createMemo(() => {
    const current = selection()
    if (!current || pushing()) return false
    if (current.kind === "create") return Boolean(name().trim())
    return true
  })

  const selectedRepo = createMemo(() => {
    const current = selection()
    return current?.kind === "repo" ? current.repo.fullName : undefined
  })

  /** The repositories that match the search; undefined while they load. */
  const shownRepos = createMemo(() => {
    const list = repos()
    const current = selection()
    return list && withChosen(filterGithubRepos(list, search()), current?.kind === "repo" ? current.repo : undefined)
  })

  const dialogDescription = createMemo(() => {
    switch (mode()) {
      case "legacy":
        return "Commit your changes, then push to the existing origin or create a new repository with your local GitHub login."
      case "signed-out":
        return "Connect your GitHub account to commit and push this repository."
      case "picker":
        return "Commit your changes and push them to a repository on your GitHub account."
      default:
        return "Checking your GitHub connection."
    }
  })

  async function initialize() {
    if (api?.auth && api.pushOauth) {
      try {
        const auth = await api.auth.status()
        if (auth.configured) {
          setAuthStatus(auth)
          if (auth.authenticated) {
            setMode("picker")
            void loadRepos()
          } else {
            setMode("signed-out")
          }
          return
        }
      } catch {
        // OAuth bridge unavailable — fall back to the gh-CLI flow below.
      }
    }
    setMode("legacy")
    await detect()
  }

  // refresh is the user's "Check again": main re-reads the shell PATH, so a gh installed since launch is found.
  async function detect(refresh = false) {
    if (!api) {
      setChecking(false)
      return
    }
    setChecking(true)
    try {
      setStatus(await api.detect({ refresh }))
    } catch (error) {
      showToast({ variant: "error", title: "GitHub check failed", description: messageOf(error) })
    }
    setChecking(false)
  }

  async function publish() {
    if (!api || !ready()) return
    setPublishing(true)
    setResult(undefined)
    let next: GithubPublishResult
    try {
      next = await api.publish({
        projectPath: props.projectPath,
        name: name().trim(),
        private: isPrivate(),
        description: description().trim() || undefined,
        commitMessage: commitMessage().trim() || undefined,
      })
    } catch (error) {
      next = { ok: false, error: messageOf(error), log: "" }
    }
    setResult(next)
    setPublishing(false)
    if (!next.ok) {
      showToast({
        variant: "error",
        title: "GitHub push failed",
        description: next.error || "GitHub did not accept the push.",
      })
      return
    }
    showToast({
      variant: "success",
      title: "Pushed to GitHub",
      description: "Your repository's files are committed and available on GitHub.",
    })
  }

  function connected(login?: string) {
    setAuthStatus({ configured: true, authenticated: true, login })
    showToast({
      variant: "success",
      title: login ? `Connected as ${login}` : "GitHub connected",
      description: "Pick a GitHub repository to push to.",
    })
    setMode("picker")
    void loadRepos()
  }

  async function loadRepos() {
    setRepoError(undefined)
    setRepos(undefined)
    try {
      // The list includes organization repositories the user may only read, which can't take a push.
      setRepos(api?.repos ? (await api.repos.list()).filter((repo) => repo.canPush !== false) : [])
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
    let next: GithubPublishResult
    try {
      next = await api.pushOauth({
        projectPath: props.projectPath,
        repo: current.kind === "repo" ? { owner: current.repo.owner, name: current.repo.name } : undefined,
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
        title: "GitHub push failed",
        description: next.error || "GitHub did not accept the push.",
      })
      return
    }
    showToast({
      variant: "success",
      title: "Pushed to GitHub",
      description: "Your repository's files are committed and available on GitHub.",
    })
  }

  onMount(() => void initialize())

  return {
    /** The desktop app's bridge; missing in the web app. */
    desktop: Boolean(api),
    mode,
    status,
    checking,
    detect,
    stateLabel,
    dialogDescription,
    ready,
    publishing,
    publish,
    name,
    setName,
    description,
    setDescription,
    commitMessage,
    setCommitMessage,
    isPrivate,
    setPrivate,
    result,
    authStatus,
    connected,
    signOut,
    shownRepos,
    repoError,
    loadRepos,
    search,
    setSearch,
    selection,
    setSelection,
    selectedRepo,
    oauthReady,
    pushing,
    pushViaOauth,
  }
}
