// What the Vectorscope screen knows, held by the frame's feed (feeds/vectorscope.feed.ts) and not by the screen, so a
// review keeps running while the person works somewhere else in the window and its result is there when they return.
// Everything about pull requests and reviews is today's model (features/pull-requests); this adds what the Overview
// needs around it: which page shows, the recent runs, the review model card and the changed files.
import { batch, createEffect, createMemo, createResource, createSignal, on, onCleanup } from "solid-js"
import { mergeReviewConfig, REVIEW_CONFIG_PATH } from "@vectordevai/core/review/config"
import { ModelPlanStatus } from "@vectordevai/core/model-plan-status"
import { useModels } from "@/context/models"
import { useServerSDK } from "@/context/server-sdk"
import { useServerSync } from "@/context/server-sync"
import { useLocalStatus } from "@/features/local/use-local"
import {
  reviewCatalog,
  workingTreeFiles,
  workingTreeTotals,
  type ReviewOutcomeLite,
  type ReviewRequest,
  type WorkingTreeFile,
} from "@/features/pull-requests/ai-review"
import { pullRequestErrorMessage } from "@/features/pull-requests/pull-request-actions"
import {
  countOpenPullRequests,
  createPullRequests,
  type PullRequestsProps,
} from "@/features/pull-requests/pull-requests"
import { useProviders } from "@/hooks/use-providers"
import type { LiveSource } from "../../data/live-items"
import type { FrameContext } from "../../registry/context"
import { parsePlacePath, placeHref } from "../../registry/places"
import { historyBack, canBack } from "../../sidebar/top/history"
import { chooseReviewModel, countRules, displayName, sendsTo } from "./model-choice"
import { failedRun, finishedRun, type VectorscopeRun } from "./runs"
import { createRunsStore } from "./runs-store"

export const PLACE = "vectorscope"
const RULES_PATH = ".vector/RULES.md"

export type VectorscopeState = ReturnType<typeof createVectorscope>

const [current, setCurrent] = createSignal<VectorscopeState>()

/** The window's Vectorscope, once the frame runs its feed. */
export const useVectorscope = current

export function provideVectorscope(state: VectorscopeState) {
  setCurrent(() => state)
  onCleanup(() => setCurrent((value) => (value === state ? undefined : value)))
}

export function createVectorscope(ctx: FrameContext) {
  const serverSDK = useServerSDK()
  const serverSync = useServerSync()
  const providers = useProviders()
  const models = useModels()
  const local = useLocalStatus()
  const runs = createRunsStore()
  const review = () => ctx.bridge.review

  // Where the window is, taken once a move to another address is over: a screen opens in a transition, and what is
  // worked out from the address in the middle of one can stay on screen after it. The repository is the last one the
  // screen showed while it is closed, so coming back to the same repository finds the screen as it was left.
  const [place, setPlace] = createSignal<{ open: boolean; repository?: string }>({ open: false })
  createEffect(() => {
    const open = parsePlacePath(ctx.pathname())?.id === PLACE
    const directory = ctx.bridge.repository()
    setPlace((last) => ({ open, repository: open ? directory : last.repository }))
  })
  const onScreen = createMemo(() => place().open)
  // A running review holds its repository: the person may open another one, and the review still ends where it began.
  const [held, setHeld] = createSignal<{ path?: string }>()
  // A memo, so that taking or letting go of the same repository tells nobody that it changed.
  const repository = createMemo(() => (held() ? held()!.path : place().repository))

  const [files, setFiles] = createSignal<WorkingTreeFile[]>()
  const [page, setPage] = createSignal<"overview" | "detail" | "automatic">("overview")
  const [row, setRow] = createSignal<"overview" | "changes">("overview")
  const [started, setStarted] = createSignal(0)
  const [checks, setChecks] = createSignal(0)

  const props: PullRequestsProps = {
    get open() {
      return onScreen() || held() !== undefined
    },
    get projectPath() {
      return repository()
    },
    onClose: () => leave(),
    onReview: (request) => record(request),
    get onChanges() {
      return review().onChanges ? readChanges : undefined
    },
    get localReview() {
      return review().localReview
    },
    get localFix() {
      return review().localFix
    },
    get factoryLocal() {
      return review().factoryLocal
    },
    automaticReviewModel: () => review().automaticReviewModel?.(),
    get onApplyFix() {
      return review().onApplyFix
    },
    get onAskAgent() {
      return review().onAskAgent
    },
  }
  const model = createPullRequests(props)

  const client = (directory: string) => serverSDK().createClient({ directory, throwOnError: true })

  // The files behind the totals, from the one read the totals come from.
  async function readChanges() {
    const directory = repository()
    if (!directory) return undefined
    setChecks((count) => count + 1)
    const list = await workingTreeFiles(client(directory), directory)
    if (repository() !== directory) return undefined
    setFiles(list)
    return list && workingTreeTotals(list)
  }
  createEffect(on(repository, () => setFiles(undefined), { defer: true }))

  // Held from the moment a review starts until its result has been written, which happens right after the run ends.
  createEffect(
    on(model.reviewRun, (run) => {
      if (run) {
        batch(() => {
          setStarted(Date.now())
          setHeld({ path: repository() })
        })
        return
      }
      queueMicrotask(() => {
        if (!model.reviewRun()) setHeld(undefined)
      })
    }),
  )

  const lookup = () => ({ providers: providers.all(), hosted: providers.hosted() })

  // Every review goes through here, so each one that ends leaves a line in the repository's recent runs. A review the
  // person never started (they turned the estimate down) leaves none.
  async function record(request: ReviewRequest): Promise<ReviewOutcomeLite | undefined> {
    const directory = repository()
    const scope = serverSDK().scope
    const picked = choice().model
    const began = Date.now()
    const names = (name: string) => displayName(name, lookup().providers)
    let sent = false
    const outcome = await review()
      .onReview({
        ...request,
        onProgress: (progress) => {
          if (progress.type === "session") sent = true
          request.onProgress?.(progress)
        },
      })
      .catch((cause: unknown) => {
        if (directory && !request.signal?.aborted)
          runs.add(
            scope,
            directory,
            failedRun({
              subject:
                "pr" in request
                  ? { pr: { number: request.pr.number, head: request.pr.headRefOid } }
                  : { changes: { files: files()?.length ?? 0 } },
              at: Date.now(),
              durationMs: Date.now() - began,
              ...(picked ? { model: names(picked) } : {}),
              sends: picked && sent ? [sendsTo(picked, lookup())] : [],
              reason: pullRequestErrorMessage(cause),
            }),
          )
        throw cause
      })
    if (outcome && directory)
      runs.add(
        scope,
        directory,
        finishedRun({
          outcome,
          previous: request.previous,
          at: Date.now(),
          names,
          sends: (name) => sendsTo(name, lookup()),
          model: picked,
        }),
      )
    return outcome
  }

  // The settings and rules files that decide the next review, read again whenever the changes are.
  const [settings] = createResource(
    () => {
      const directory = onScreen() ? repository() : undefined
      return directory ? { directory, checks: checks() } : undefined
    },
    async (source) => {
      const read = (path: string) =>
        client(source.directory)
          .file.read({ directory: source.directory, path })
          .then(
            (file) => (file.data?.type === "text" && file.data.content.trim() ? file.data.content : undefined),
            () => undefined,
          )
      const [json, rules] = await Promise.all([read(REVIEW_CONFIG_PATH), read(RULES_PATH)])
      return { directory: source.directory, json, rules: countRules(rules) }
    },
  )
  const readSettings = () => {
    const value = settings.latest
    return value && value.directory === repository() ? value : undefined
  }

  const localOn = () => local.status()?.policy.enabled === true
  const choice = createMemo(() => {
    const config = serverSync().data.config
    const text = readSettings()?.json
    return chooseReviewModel({
      chosen: onScreen() || held() ? review().automaticReviewModel?.()?.model : undefined,
      catalog: reviewCatalog(providers.connected()),
      ...lookup(),
      config: mergeReviewConfig({
        surface: "local",
        ...(config.review ? { global: config.review } : {}),
        json: { at: "working-tree", text },
        trigger: "desktop",
      }).config,
      role: config.agent?.review?.model,
      agent: [...models.recent.list().map((item) => `${item.providerID}/${item.modelID}`), config.model],
      defaults: providers
        .connected()
        .filter((provider) => provider.id !== ModelPlanStatus.PROVIDER_ID)
        .map((provider) => `${provider.id}/${providers.default()[provider.id]}`),
      localOn: localOn(),
    })
  })

  const history = () => {
    const directory = repository()
    return directory ? runs.list(serverSDK().scope, directory) : []
  }

  // The sidebar's count. While the screen is closed the open repository is asked once, quietly; the list the screen
  // loads replaces it.
  const [counts, setCounts] = createSignal<Record<string, number>>({})
  const asked = new Set<string>()
  createEffect(() => {
    const directory = repository()
    if (directory && model.status()?.authenticated && !model.busy())
      setCounts((all) => ({ ...all, [directory]: model.list().length }))
  })
  createEffect(() => {
    const directory = ctx.bridge.repository()
    if (!directory || onScreen() || asked.has(directory)) return
    asked.add(directory)
    void countOpenPullRequests(directory).then((count) => {
      if (count !== undefined) setCounts((all) => ({ [directory]: count, ...all }))
    })
  })
  const openCount = () => {
    const directory = ctx.bridge.repository()
    return directory === undefined ? undefined : counts()[directory]
  }

  const live = (): LiveSource[] => {
    const run = model.reviewRun()
    // On this screen the question is already in view; anywhere else it is what needs the person.
    if (!run || (model.estimate() && onScreen())) return []
    return [
      {
        key: "vectorscope-review",
        title: ctx.t("vxs.vectorscope.live", {
          subject: run.subject === "changes" ? ctx.t("vxs.vectorscope.changes") : `PR #${run.subject}`,
        }),
        state: model.estimate() ? "needs" : "running",
        kind: "scope",
        created: started(),
        updated: started(),
        href: placeHref(PLACE),
      },
    ]
  }

  const running = () => model.reviewRun()?.subject
  const localRunner = () => Boolean(review().factoryLocal && review().localReview)

  /** An unanswered estimate is turned down before anything else opens. Other reviews are left running. */
  const settle = async () => {
    if (!model.estimate()) return !model.reviewRun()
    model.stopReview()
    await Promise.resolve()
    for (let turn = 0; turn < 50 && model.reviewRun(); turn++) await new Promise((done) => setTimeout(done))
    return !model.reviewRun()
  }

  const overview = () => batch(() => (setPage("overview"), setRow("overview")))

  // While a pull request is on its way the detail has nothing to show yet, whatever else ends in the meantime.
  const [opening, setOpening] = createSignal(0)
  const load = async (number: number) => {
    batch(() => {
      setOpening((count) => count + 1)
      setPage("detail")
    })
    await model.openPr(number)
    setOpening((count) => count - 1)
  }

  /** Opens a pull request. One that is open already comes back as it was left; chosen again there, it is read again. */
  const openPullRequest = async (number: number) => {
    if (running() === number && !model.estimate()) return setPage("detail")
    if (model.selected()?.number === number && !model.panel.view && page() !== "detail") return setPage("detail")
    if (await settle()) await load(number)
  }

  const reviewPullRequest = async (number: number) => {
    await openPullRequest(number)
    if (model.selected()?.number === number) await model.runReview()
  }

  /** The row and its card: the last review's result when there is one, else the card itself. */
  const openChanges = () => {
    if (localRunner() || (model.review() && model.review()!.pr === undefined && !model.reviewRun())) {
      model.openChanges()
      batch(() => (setPage("detail"), setRow("changes")))
      return
    }
    batch(() => (setPage("overview"), setRow("changes")))
  }

  const reviewChanges = async () => {
    if (!(await settle())) return
    // Clears a pull request that is open, so this review's result is never read as that one's.
    model.openChanges()
    if (localRunner()) return setPage("detail")
    const began = repository()
    await model.reviewChanges()
    const done = model.review() && model.review()!.pr === undefined && model.panel.view === "changes"
    if (done && onScreen() && repository() === began && page() === "overview" && !model.createOpen()) setPage("detail")
  }

  const openRun = async (run: VectorscopeRun) => {
    if (!(await settle())) return
    if (run.pr) await load(run.pr.number)
    if (run.changes) {
      model.openChanges()
      batch(() => (setPage("detail"), setRow("changes")))
    }
    if (run.outcome) model.showReview(run.outcome)
  }

  /** A page of its own over the model's, so a running review, or one that waits for an answer, stays as it is. */
  const openAutomatic = () => setPage("automatic")

  const openLocalReviews = async () => {
    if (!(await settle())) return
    model.selectionRequests.invalidate()
    model.setCreateOpen(false)
    model.setPanel({ view: "local-reviews" })
    setPage("detail")
  }

  const toggleCreate = () => {
    const open = page() === "detail" || !model.createOpen()
    batch(() => {
      if (open) overview()
      // A new form starts as a draft, as the board has it; one that was closed half-written comes back as it was.
      if (open && !model.createTitle() && !model.createBody()) model.setCreateDraft(true)
      model.setCreateOpen(open)
    })
  }

  function leave() {
    if (canBack()) return historyBack(ctx.trigger)
    ctx.navigate("/")
  }

  // Another repository starts at its own Overview, and a detail whose subject is gone (a merged pull request) goes back.
  createEffect(on(repository, overview, { defer: true }))
  createEffect(
    on(
      () => page() === "detail" && !opening() && !model.selected() && !model.panel.view && !model.reviewRun(),
      (empty) => empty && setPage("overview"),
      { defer: true },
    ),
  )

  return {
    props,
    model,
    onScreen,
    repository,
    files,
    page,
    row,
    choice,
    /** Undefined until the files have been read. */
    settings: readSettings,
    history,
    openCount,
    live,
    localOn,
    localRunner,
    overview,
    openPullRequest,
    reviewPullRequest,
    openChanges,
    reviewChanges,
    openRun,
    openAutomatic,
    openLocalReviews,
    toggleCreate,
    leave,
  }
}
