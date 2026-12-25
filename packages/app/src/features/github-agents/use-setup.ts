// The setup card's state and its calls to GitHub, shared by today's card and the Signature GitHub page.
import { createEffect, createMemo, on } from "solid-js"
import { createStore } from "solid-js/store"
import { agentsApi, agentsView, type AgentsStatus, type AgentSetupPreview } from "./agents-model"
import { useAgentsStatus } from "./use-status"

/** `vector github install` names no secret for Amazon Bedrock, and the workflow has Vector's own token in every job. */
const KEYLESS = ["amazon-bedrock", "vector"]

export function useAgentsSetup(props: {
  cwd?: string
  model?: string
  keys?: string[]
  onStatus?: (status: AgentsStatus | undefined) => void
  /** A provider's secret has to be named before the workflow can be previewed, where the provider needs one. */
  named?: boolean
}) {
  const empty = { model: props.model ?? "", keys: props.keys?.join(", ") ?? "", autoReview: false, share: false }
  const [state, setState] = createStore<{
    mode: "own-key" | "codium"
    model: string
    keys: string
    autoReview: boolean
    share: boolean
    preview?: AgentSetupPreview
    previewKey?: string
    opened?: string
    /** What was opened holds workflow changes to merge, and is not a run. */
    merge?: boolean
    error?: string
    busy: boolean
    operationId: string
    bindOperationId: string
    signingIn: boolean
    run: boolean
  }>({
    mode: "own-key",
    ...empty,
    busy: false,
    operationId: crypto.randomUUID(),
    bindOperationId: crypto.randomUUID(),
    signingIn: false,
    run: false,
  })
  let revision = 0
  const status = useAgentsStatus(
    () => props.cwd,
    () => {
      revision += 1
      setState({
        preview: undefined,
        previewKey: undefined,
        opened: undefined,
        error: undefined,
        busy: false,
        signingIn: false,
        run: false,
      })
      props.onStatus?.(undefined)
    },
  )
  const view = createMemo(() => agentsView(status.state.status))
  const input = createMemo(() => ({
    cwd: props.cwd ?? "",
    mode: state.mode,
    ...(state.mode === "own-key"
      ? {
          model: state.model.trim(),
          keys: state.keys
            .split(",")
            .map((key) => key.trim())
            .filter(Boolean),
        }
      : {}),
    autoReview: state.mode === "own-key" && state.autoReview,
    share: state.mode === "own-key" && state.share,
  }))
  const key = createMemo(() =>
    JSON.stringify({
      input: input(),
      authority: {
        epoch: status.state.authorityEpoch,
        authorityId: status.state.status?.authorityId,
        repositoryId: status.state.status?.repositoryId,
        repository: status.state.status?.repo,
        defaultBranch: status.state.status?.defaultBranch,
        publicRepository: status.state.status?.publicRepository,
        workflow: status.state.status?.workflow,
        bound: status.state.status?.bound,
        binding: status.state.status?.binding,
      },
    }),
  )
  const named = () => {
    if (!props.named || state.keys.trim()) return true
    const provider = state.model.trim().split("/")[0]!
    const installed = status.state.status?.options
    // What runs without a secret today may be changed without one.
    if (installed?.mode === "own-key" && installed.provider === provider && installed.keys.length === 0) return true
    return KEYLESS.includes(provider)
  }
  const allowed = createMemo(
    () =>
      !!props.cwd &&
      !!status.state.status?.signedIn &&
      !!status.state.status.repositoryId &&
      !!status.state.status.authorityId &&
      !!status.state.status.canDispatch &&
      view().kind !== "update-cli" &&
      view().setup &&
      (state.mode === "own-key" || view().codium) &&
      (state.mode !== "own-key" ||
        (!!state.model.trim() &&
          named() &&
          state.keys
            .split(",")
            .filter((value) => value.trim())
            .every((value) => /^[A-Z_][A-Z0-9_]*$/.test(value.trim())))),
  )
  createEffect(() => {
    key()
    revision += 1
    setState({
      preview: undefined,
      previewKey: undefined,
      opened: undefined,
      error: undefined,
      busy: false,
      operationId: crypto.randomUUID(),
      bindOperationId: crypto.randomUUID(),
    })
  })
  createEffect(() => {
    const next = status.state.status
    props.onStatus?.(next)
    if (!view().codium && state.mode === "codium") setState("mode", "own-key")
  })
  // The fields start with what the repository's own workflow says: a setup without it would drop that from the workflow.
  // What the person changed stays, until they turn to another repository.
  const filled = { ...empty }
  const fill = (next: typeof empty) => {
    setState({
      model: state.model === filled.model ? next.model : state.model,
      keys: state.keys === filled.keys ? next.keys : state.keys,
      autoReview: state.autoReview === filled.autoReview ? next.autoReview : state.autoReview,
      share: state.share === filled.share ? next.share : state.share,
    })
    Object.assign(filled, next)
  }
  createEffect(
    on(
      () => props.cwd,
      () => {
        setState(empty)
        Object.assign(filled, empty)
      },
      { defer: true },
    ),
  )
  createEffect(
    on(
      () => status.state.status,
      (current) => {
        if (!current) return
        const options = current.options
        if (options?.mode !== "own-key") return fill(empty)
        fill({
          model: `${options.provider}/${options.model}`,
          keys: options.keys.join(", "),
          autoReview: options.autoReview,
          share: options.share === true,
        })
      },
    ),
  )
  const preview = async () => {
    const api = agentsApi()
    if (!api || !allowed() || state.busy) return
    const token = ++revision
    const request = input()
    const requestedKey = key()
    setState({ busy: true, error: undefined, opened: undefined })
    await api
      .preview(request)
      .then((value) => {
        if (revision === token && requestedKey === key()) setState({ preview: value, previewKey: requestedKey })
      })
      .catch(() => {
        if (revision === token)
          setState("error", "Could not prepare the workflow. Check your GitHub access and try again.")
      })
    if (revision === token) setState("busy", false)
  }
  const setup = async () => {
    const api = agentsApi()
    const expectedRepositoryId = status.state.status?.repositoryId
    const authorityId = status.state.status?.authorityId
    if (
      !api ||
      !expectedRepositoryId ||
      !authorityId ||
      !allowed() ||
      state.busy ||
      !state.preview ||
      state.previewKey !== key()
    )
      return
    const token = ++revision
    setState({ busy: true, error: undefined })
    await api
      .setup({ ...input(), expectedRepositoryId, authorityId, operationId: state.operationId })
      .then((value) => {
        if (revision === token) setState({ opened: value.url, merge: true, preview: undefined, previewKey: undefined })
      })
      .catch(() => {
        if (revision === token)
          setState(
            "error",
            "The setup result may be uncertain. Check open pull requests before continuing. Vector does not resend automatically.",
          )
      })
    if (revision === token) setState("busy", false)
  }
  const bind = async () => {
    const api = agentsApi()
    const cwd = props.cwd
    const expectedRepositoryId = status.state.status?.repositoryId
    const authorityId = status.state.status?.authorityId
    if (
      !api ||
      !cwd ||
      !expectedRepositoryId ||
      !authorityId ||
      state.busy ||
      !status.state.status?.canDispatch ||
      !view().codium
    )
      return
    const token = ++revision
    setState({ busy: true, error: undefined })
    await api
      .bind({ cwd, expectedRepositoryId, authorityId, operationId: state.bindOperationId })
      .then((value) => {
        if (revision !== token) return
        // Checking again clears the answer and its link, so for these two it is the person's own step.
        if (value.state === "bound") return status.reload()
        if (value.state === "failed") setState("error", "Binding did not complete. Check the workflow and try again.")
        if (value.state === "pending")
          setState("error", "Binding is still pending. Check the Actions run, then check again.")
        if (value.runUrl || value.workflowUpdate)
          setState({ opened: value.runUrl ?? value.workflowUpdate, merge: !value.runUrl })
      })
      .catch(() => {
        if (revision === token)
          setState(
            "error",
            "The connection result may be uncertain. Check its Actions run and refresh your bindings before continuing. Vector does not resend automatically.",
          )
      })
    if (revision === token) setState("busy", false)
  }
  return { state, setState, status, view, key, allowed, preview, setup, bind }
}
