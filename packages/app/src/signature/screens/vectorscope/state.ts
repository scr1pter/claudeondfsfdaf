// What the Vectorscope screen knows, held by the frame's feed (feeds/vectorscope.feed.ts) and not by the screen, so a
// review keeps running while the person works somewhere else in the window and its result is there when they return.
// Everything about pull requests and reviews is today's model (features/pull-requests); this adds what the Overview
// needs around it: which page shows, the recent runs, the review model card and the changed files.
import { batch, createEffect, createMemo, createSignal, on, onCleanup } from "solid-js"
import { unwrap } from "solid-js/store"
import { mergeReviewConfig, REVIEW_CONFIG_PATH } from "@vectordevai/core/review/config"
import { ModelPlanStatus } from "@vectordevai/core/model-plan-status"
import { getFilename } from "@vectordevai/core/util/path"
import { useModels } from "@/context/models"
import { ServerConnection } from "@/context/server"
import { useServerSDK } from "@/context/server-sdk"
import { useServerSync } from "@/context/server-sync"
import { useTabs } from "@/context/tabs"
import { useLocalStatus } from "@/features/local/use-local"
import {
  askAgentPrompt,
  keptDismissals,
  reviewCatalog,
  reviewSpendText,
  workingTreeFiles,
  workingTreeTotals,
  type ReviewEvent,
  type ReviewFindingView,
  type ReviewOutcomeLite,
  type ReviewRequest,
  type WorkingTreeFile,
} from "@/features/pull-requests/ai-review"
import { REMEMBER, REMEMBERED } from "@/features/pull-requests/finding-actions"
import { pullRequestErrorMessage } from "@/features/pull-requests/pull-request-actions"
import {
  countOpenPullRequests,
  createPullRequests,
  type PullRequestDetail,
  type PullRequestsProps,
  type ReviewDone,
} from "@/features/pull-requests/pull-requests"
import { useProviders } from "@/hooks/use-providers"
import { requestComposerPrompt } from "@/utils/composer-handoff"
import { ServerScope } from "@/utils/server-scope"
import { showToast } from "@/utils/toast"
import type { LiveSource } from "../../data/live-items"
import type { VxsKey } from "../../i18n"
import type { FrameContext } from "../../registry/context"
import { parsePlacePath, placeHref } from "../../registry/places"
import { canBack, historyBack, historyPath, lastPathWhere } from "../../sidebar/top/history"
import { chooseReviewModel, countRules, displayName, sendsTo } from "./model-choice"
import { codeAround, compareRun, findingsOf, type CodeLines, type Reviewed } from "./review/compare"
import { failedRun, finishedRun, type VectorscopeRun } from "./runs"
import { shownTitle } from "../../data/session-title"
import { createRunsStore } from "./runs-store"

export const PLACE = "vectorscope"
/** What follows it in the address when the running review is asked for. */
const RUNNING = "running"
const RULES_PATH = ".vector/RULES.md"

/** Waits for something the next turns bring: true once `done` holds, false when it does not within two seconds. */
async function until(done: () => boolean) {
  const end = Date.now() + 2_000
  while (!done()) {
    if (Date.now() >= end) return false
    await new Promise((next) => setTimeout(next, 16))
  }
  return true
}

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
  const tabs = useTabs()
  const serverSync = useServerSync()
  const providers = useProviders()
  const models = useModels()
  const local = useLocalStatus()
  const runs = createRunsStore()
  const review = () => ctx.bridge.review

  // The folder a review reads and a fix writes to, from the one place that knows it, so that the screen never names
  // another. `bridge.repository` is not it: for a task in a worktree it names the repository the worktree is of.
  const openRepository = () => ctx.bridge.reviewFolder()

  // Where the window is, taken once a move to another address is over: a screen opens in a transition, and what is
  // worked out from the address in the middle of one can stay on screen after it. The repository is the last one the
  // screen showed while it is closed, so coming back to the same repository finds the screen as it was left.
  const [place, setPlace] = createSignal<{ open: boolean; repository?: string }>({ open: false })
  createEffect(() => {
    const open = parsePlacePath(ctx.pathname())?.id === PLACE
    const directory = openRepository()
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
  const [stopping, setStopping] = createSignal(false)
  const [checks, setChecks] = createSignal(0)

  const props: PullRequestsProps = {
    get open() {
      return onScreen() || held() !== undefined
    },
    get projectPath() {
      return repository()
    },
    // The model closes the panel once it has handed a finding on. Here the new task, or the launcher, takes the window
    // over by itself, and a step back at the same time could undo it.
    onClose: () => {},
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
    // Asked through the box (`ask` below), which sends the message itself.
    get onAskAgent() {
      return review().onAskAgent
    },
  }
  const model = createPullRequests(props)

  const client = (directory: string) => serverSDK().createClient({ directory, throwOnError: true })

  // The files behind the totals, from the one read the totals come from.
  const [unread, setUnread] = createSignal(false)
  async function readChanges() {
    const directory = repository()
    if (!directory) return undefined
    setChecks((count) => count + 1)
    const list = await workingTreeFiles(client(directory), directory).catch(() => undefined)
    if (repository() !== directory) return undefined
    setFiles(list)
    setUnread(!list)
    return list && workingTreeTotals(list)
  }
  createEffect(on(repository, () => batch(() => (setFiles(undefined), setUnread(false))), { defer: true }))

  // Held from the moment a review starts until its result has been written, which happens right after the run ends.
  createEffect(
    on(model.reviewRun, (run) => {
      if (run) {
        batch(() => {
          setStarted(Date.now())
          setStopping(false)
          setHeld({ path: repository() })
        })
        // Stop takes a moment: the review still hands over what it has found.
        run.controller.signal.addEventListener("abort", () => setStopping(true), { once: true })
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
    const sends = choice().sends
    const names = (name: string) => displayName(name, lookup().providers)
    const after = request.previous ? shownId() : undefined
    const away = () => openRepository() !== directory
    let sent = false
    // The bridge reviews in the repository that is open now. A pull request's diff is read first, and the person may
    // have opened another repository since: its rules, model and files are not this review's.
    const start = async () => {
      if (away()) throw new Error(ctx.t("vxs.vectorscope.review.away"))
      return review().onReview({
        ...request,
        onProgress: (progress) => {
          if (progress.type === "session") sent = true
          request.onProgress?.(progress)
        },
      })
    }
    const outcome = await start().catch((cause: unknown) => {
      if (request.signal?.aborted) throw cause
      const reason = pullRequestErrorMessage(cause)
      if (directory)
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
            sends: sent ? sends : [],
            reason,
          }),
        )
      if (away()) tell("vxs.vectorscope.away.failed", directory, request, reason)
      throw cause
    })
    if (!outcome || !directory) return outcome
    const last = runs.list(scope, directory).find((item) => item.id === after)
    const run = finishedRun({
      outcome,
      previous: request.previous,
      at: Date.now(),
      names,
      sends: (name) => sendsTo(name, lookup()),
      model: picked,
      after,
      dismissed: keptDismissals(last?.done?.dismissed ?? {}, outcome, request.previous),
    })
    // Known before its line is there, so the list never has the line without the review.
    unsaved.set(run.id, run.outcome!)
    if (runs.add(scope, directory, run)) unsaved.delete(run.id)
    setShownId(run.id)
    // Where the repository holds secrets back from the reviewers, the lines around a finding are not kept either: the
    // review's own lines, which it already took them out of, show instead.
    if (readSettings() && config().holdback !== "secrets")
      void readCode(directory, outcome, last?.code).then((code) => runs.change(scope, directory, run.id, { code }))
    // The screen follows the person to the repository they opened meanwhile, so this says where the review went.
    if (away()) tell("vxs.vectorscope.away.done", directory, request, ctx.t("vxs.vectorscope.away.where"))
    return outcome
  }

  const tell = (title: VxsKey, directory: string | undefined, request: ReviewRequest, text: string) =>
    showToast({
      title: ctx.t(title, {
        subject: "pr" in request ? `PR #${request.pr.number}` : ctx.t("vxs.vectorscope.changes"),
        name: directory ? getFilename(directory) : "",
      }),
      description: text,
    })

  // The code around each finding, read while the files are still what was reviewed. A finding that was carried over
  // keeps the lines from the review that read it.
  async function readCode(directory: string, outcome: ReviewOutcomeLite, before: Record<string, CodeLines> = {}) {
    const found = findingsOf(outcome).filter((finding) => outcome.anchored[finding.id])
    const rebuilt = outcome.checkout.mode === "rebuilt"
    const files = new Map(
      await Promise.all(
        [...new Set(found.map((finding) => finding.path))].map(
          async (path) =>
            [
              path,
              rebuilt
                ? outcome.checkout.headFiles.find((file) => file.path === path && file.exact)?.text
                : await readFile(directory, path),
            ] as const,
        ),
      ),
    )
    return Object.fromEntries(
      found.flatMap((finding) => {
        const file = files.get(finding.path)
        const code =
          (file === undefined ? undefined : codeAround(file, finding.line, outcome.anchored[finding.id]!)) ??
          before[finding.id]
        return code ? [[finding.id, code] as const] : []
      }),
    )
  }

  const readFile = (directory: string, path: string) =>
    client(directory)
      .file.read({ directory, path })
      .then(
        (file) => (file.data?.type === "text" ? file.data.content : undefined),
        () => undefined,
      )

  // The settings and rules files that decide the next review, read again whenever the changes are.
  // A signal and not a resource: the screen opens in a transition, which would wait for a resource's first read.
  const [settings, setSettings] = createSignal<{ directory: string; json?: string; rules?: number }>()
  createEffect(
    on([() => (onScreen() ? repository() : undefined), checks], ([directory, count]) => {
      if (!directory) return
      const read = (path: string) => readFile(directory, path).then((text) => (text?.trim() ? text : undefined))
      void Promise.all([read(REVIEW_CONFIG_PATH), read(RULES_PATH)]).then(([json, rules]) => {
        if (checks() === count) setSettings({ directory, json, rules: countRules(rules) })
      })
    }),
  )
  const readSettings = () => (settings()?.directory === repository() ? settings() : undefined)

  const localOn = () => local.status()?.policy.enabled === true
  const config = createMemo(() => {
    const global = serverSync().data.config.review
    return mergeReviewConfig({
      surface: "local",
      ...(global ? { global } : {}),
      json: { at: "working-tree", text: readSettings()?.json },
      trigger: "desktop",
    }).config
  })
  const choice = createMemo(() => {
    const own = serverSync().data.config
    return chooseReviewModel({
      chosen: onScreen() || held() ? review().automaticReviewModel?.()?.model : undefined,
      catalog: reviewCatalog(providers.connected()),
      ...lookup(),
      config: config(),
      role: own.agent?.review?.model,
      agent: [...models.recent.list().map((item) => `${item.providerID}/${item.modelID}`), own.model],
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

  // The run on screen, among the finished reviews of what the page is about. The model holds one review; the runs before
  // it are kept, and one too long to keep stays for as long as the window does.
  const [shownId, setShownId] = createSignal<string>()
  const unsaved = new Map<string, ReviewOutcomeLite>()
  // The plain object behind the store's proxy: posting hands parts of it to the desktop, which copies what it gets.
  const outcomeOf = (run: VectorscopeRun) => (run.outcome ? unwrap(run.outcome) : unsaved.get(run.id))
  /** A pull request's review that shows by itself, because GitHub did not give the pull request. It is read only. */
  const kept = createMemo(() => {
    if (model.selected() || model.panel.view || model.reviewRun()) return undefined
    return model.review()?.pr === undefined ? undefined : model.review()
  })
  const subject = () =>
    model.panel.view === "changes" ? ("changes" as const) : (model.selected()?.number ?? kept()?.pr)
  /** Oldest first, as "Run 2 of 2" counts them. */
  const subjectRuns = createMemo(() => {
    const about = subject()
    if (about === undefined) return []
    return history()
      .filter((run) => (about === "changes" ? run.changes : run.pr?.number === about) && outcomeOf(run))
      .toReversed()
  })
  const latestRun = () => subjectRuns().at(-1)
  const shownRun = createMemo(() => (model.review() ? subjectRuns().find((run) => run.id === shownId()) : undefined))
  /** An older run than the newest one: read, and nothing more. */
  const earlier = () => shownRun() !== undefined && shownRun() !== latestRun()
  /** Nothing can be posted from it, dismissed or fixed. */
  const readOnly = () => earlier() || kept() !== undefined
  const comparison = createMemo(() => {
    const run = shownRun()
    if (!run) return undefined
    const reviewed = (id: string): Reviewed | undefined => {
      const found = subjectRuns().find((item) => item.id === id)
      const outcome = found && outcomeOf(found)
      return outcome && { id, ...(found.after ? { after: found.after } : {}), outcome }
    }
    return compareRun(reviewed(run.id)!, reviewed, earlier() ? undefined : model.selected()?.headRefOid || undefined)
  })

  // "Ask the agent" opens a box with the message that goes with the finding. What was written there stays with the
  // finding until it is sent, however the box is closed, also when the review is run again and finds the same.
  type Asked = { draft: string; context: boolean }
  const [asks, setAsks] = createSignal<Record<string, Asked>>({})
  const [asking, setAsking] = createSignal<string>()
  // A finding's id is made from what it says, so the same one has it again.
  const draftKey = (finding: ReviewFindingView) => [repository(), subject(), finding.id].join("\n")
  // The page of the review goes while it runs: a box that came back by itself would take the keyboard.
  createEffect(on(model.reviewing, (running) => running && setAsking(undefined)))
  /** `newest`: the person's last message in the task before this one. Older ones can still be read in later. */
  type Sent = { id: string; title: string; path: string; text: string; newest: string }
  const [sent, setSent] = createSignal<Record<string, Sent>>({})
  const sentKey = (id: string) => `${shownId() ?? ""}:${id}`
  const said = (id: string) =>
    (serverSync().session.data.message[id] ?? []).filter((message) => message.role === "user").map(({ id }) => id)
  /** The page before this one, when it is a task that works in the folder that was reviewed: a finding goes there. */
  const openTask = () => {
    const path = canBack() && openRepository() === repository() ? lastPathWhere(() => true) : undefined
    const id = path?.match(/\/session\/([^/?#]+)/)?.[1]
    const session = id ? serverSync().session.get(id) : undefined
    // A helper's conversation takes no messages.
    return path && id && session && !session.parentID
      ? {
          id,
          path,
          title: shownTitle(session.title, ctx.t("vxs.frame.newSession")),
          working: serverSync().session.data.session_working(id),
        }
      : undefined
  }
  const askOpen = createMemo(() => {
    const id = asking()
    const outcome = model.review()
    if (!id || !outcome || !props.onAskAgent || readOnly() || page() !== "detail" || model.dismissed()[id])
      return undefined
    const finding = findingsOf(outcome).find((item) => item.id === id && item.ask)
    const written = finding && asks()[draftKey(finding)]
    return finding && written ? { finding, ...written } : undefined
  })
  const ask = {
    open: askOpen,
    task: openTask,
    /** Where a finding went, once the message stands there: the task's message box can still turn it down. */
    sent: (id: string) => {
      const went = sent()[sentKey(id)]
      if (!went) return undefined
      const session = serverSync().session
      const shown = said(went.id).some(
        (message) =>
          message > went.newest &&
          (session.data.part[message] ?? []).some((part) => part.type === "text" && part.text.includes(went.text)),
      )
      return shown ? { ...went, title: session.get(went.id)?.title ?? went.title } : undefined
    },
    start(finding: ReviewFindingView) {
      const pr = model.panel.view === "changes" ? undefined : model.selected()
      const title = finding.title.replaceAll("`", "").replace(/\s+/g, " ").trim().replace(/\.$/, "")
      const draft = pr
        ? ctx.t("vxs.vectorscope.ask.draft", { number: pr.number, title })
        : ctx.t("vxs.vectorscope.ask.draft.changes", { title })
      batch(() => {
        setAsks((all) => ({ [draftKey(finding)]: { draft, context: true }, ...all }))
        setAsking(finding.id)
      })
    },
    write: (change: Partial<Asked>) => {
      const now = askOpen()
      if (!now) return
      const key = draftKey(now.finding)
      setAsks((all) => ({ ...all, [key]: { ...all[key]!, ...change } }))
    },
    close: () => setAsking(undefined),
    send() {
      const now = askOpen()
      const directory = repository()
      if (!now || !directory) return
      const key = draftKey(now.finding)
      const run = sentKey(now.finding.id)
      const task = openTask()
      const server = ServerConnection.key(serverSDK().server)
      const pr = model.panel.view === "changes" ? undefined : model.selected()
      const text = [now.draft.trim(), ...(now.context ? [askAgentPrompt(pr, now.finding)] : [])].join("\n\n")
      setAsking(undefined)
      const gone = () => setAsks((all) => Object.fromEntries(Object.entries(all).filter(([id]) => id !== key)))
      // As the box said. No message box on screen is asked: it can be another conversation's.
      const fresh = async () => {
        const draft = tabs.newDraft({ server, directory }, text, { send: true })
        // A click right after can keep the new task from opening: the words then stay with the finding.
        if (await until(() => Boolean(historyPath()?.includes(draft)))) gone()
      }
      if (!task) return void fresh()
      void backTo(task.id).then((there) => {
        const newest = said(task.id).at(-1) ?? ""
        // The task's message box takes it, unless it holds unsent words or waits for an answer.
        if (!there || !requestComposerPrompt({ text, send: true })) {
          void fresh()
          return void showToast({
            title: ctx.t("vxs.vectorscope.ask.other"),
            description: ctx.t("vxs.vectorscope.ask.other.why", { title: task.title }),
          })
        }
        batch(() => {
          gone()
          setSent((all) => ({ ...all, [run]: { ...task, text: text.split("\n")[0]!, newest } }))
        })
      })
    },
  }
  /**
   * Leaves this screen for the task it was opened over. True once its message box is there: the person may have opened
   * another one meanwhile.
   */
  async function backTo(task: string) {
    historyBack(ctx.trigger)
    const there = () => !onScreen() && document.querySelector('[data-component="prompt-input"]') !== null
    return (await until(there)) && ctx.pathname().match(/\/session\/([^/?#]+)/)?.[1] === task
  }

  // What the person does with a run is kept with it, so it is as they left it when they come back. A rule that was
  // saved can be taken back only by the window that saved it.
  const fixes = new Map<string, ReviewDone["applied"]>()
  const rules = new Set<string>()
  createEffect(
    on(
      [model.dismissed, model.posted, model.postedNote, model.applied],
      ([dismissed, posted, note, applied]) => {
        const run = shownRun()
        const directory = repository()
        if (!run || !directory || model.reviewRun()) return
        fixes.set(run.id, applied)
        Object.keys(dismissed)
          .filter((id) => dismissed[id] === REMEMBER)
          .forEach((id) => rules.add(id))
        const done = { dismissed, ...(posted ? { posted: { ...(note ? { note } : {}) } } : {}) }
        if (JSON.stringify(done) !== JSON.stringify(run.done ?? { dismissed: {} }))
          runs.change(serverSDK().scope, directory, run.id, { done })
      },
      { defer: true },
    ),
  )
  const canRestore = (id: string) => model.dismissed()[id] !== REMEMBERED || rules.has(id)

  // A fix or a rule that is being written reports to the review on screen, so nothing else opens until it has: a
  // moment, and two seconds at most. After that its result is kept with its run all the same.
  const writes = new Set<Promise<unknown>>()
  const write = <T>(work: Promise<T>) => {
    writes.add(work)
    return work.finally(() => writes.delete(work))
  }
  // Every click that goes somewhere counts, so one that had to wait for a rule or a fix gives way to a later one.
  let clicks = 0
  const mayGo = async () => {
    const click = ++clicks
    if (writes.size) await until(() => !writes.size)
    return click === clicks
  }
  const runOf = (scope: ServerScope, directory: string, id: string) =>
    runs.list(scope, directory).find((run) => run.id === id)

  const dismiss = async (finding: ReviewFindingView, reason: string) => {
    const run = shownRun()
    const directory = repository()
    const scope = serverSDK().scope
    const result = await write(model.dismiss(finding, reason))
    const done = run && directory ? runOf(scope, directory, run.id)?.done : undefined
    if (!done || done.dismissed[finding.id] !== REMEMBER || result === REMEMBER) return
    runs.change(scope, directory!, run!.id, {
      done: { ...done, dismissed: { ...done.dismissed, [finding.id]: result } },
    })
  }

  const applyFix = async (finding: ReviewFindingView) => {
    const run = shownRun()
    const result = await write(model.applyFix(finding))
    if (run && result) fixes.set(run.id, { ...fixes.get(run.id), [finding.id]: result })
  }

  // The runs whose review is on its way to GitHub. The person may read something else meanwhile, or close the screen:
  // what came of it is kept with the run it was posted from, and until then that run cannot be posted again.
  const [posting, setPosting] = createSignal<readonly string[]>([])
  const isPosting = () => posting().includes(shownRun()?.id ?? "")
  const post = async (event: ReviewEvent) => {
    const run = shownRun()
    const directory = repository()
    const scope = serverSDK().scope
    if (!run || !directory || isPosting()) return
    setPosting((ids) => [...ids, run.id])
    // What GitHub refuses comes back as an answer. This is a review that could not be put together.
    const result = await model.postReview(event).catch((cause: unknown) => ({
      posted: false,
      note: undefined,
      failure: pullRequestErrorMessage(cause),
      shown: false,
    }))
    batch(() => {
      setPosting((ids) => ids.filter((id) => id !== run.id))
      if (!result || result.shown) return
      if (!result.posted)
        return void showToast({
          title: ctx.t("vxs.vectorscope.post.failed", { number: run.pr?.number ?? "" }),
          description: result.failure,
        })
      const dismissed = runOf(scope, directory, run.id)?.done?.dismissed ?? {}
      runs.change(scope, directory, run.id, {
        done: { dismissed, posted: { ...(result.note ? { note: result.note } : {}) } },
      })
    })
    const shown = shownRun()
    if (shown?.id === run.id && shown.done?.posted && !model.posted()) showRun(shown)
  }

  // GitHub can take a moment to say that a pull request is merged, so what was merged here is known here.
  const [merged, setMerged] = createSignal<Record<number, "merge" | "squash" | "rebase">>({})
  const merge = async () => {
    const pr = model.selected()
    const directory = repository()
    if (!pr) return
    const strategy = model.mergeStrategy()
    const turn = ++loads
    setOpening((count) => count + 1)
    const done = await model.mergePr()
    if (done && repository() === directory) setMerged((all) => ({ ...all, [pr.number]: strategy }))
    // Its page comes back as merged, unless the person went on to something else.
    if (done && turn === loads && onScreen() && page() === "detail" && !model.selected() && !model.panel.view)
      await load(pr.number)
    setOpening((count) => count - 1)
  }
  const pullState = (pr: PullRequestDetail) => {
    if (merged()[pr.number] || pr.state === "MERGED") return "merged"
    return pr.state === "CLOSED" ? "closed" : "open"
  }

  const showRun = (run: VectorscopeRun) => {
    const outcome = outcomeOf(run)
    if (!outcome || model.reviewRun()) return
    batch(() => {
      setNotice(undefined)
      setShownId(run.id)
      model.showReview(outcome, {
        // One whose rule was still being saved when the window closed is dismissed, and the rule may not be there.
        dismissed: Object.fromEntries(
          Object.entries(run.done?.dismissed ?? {}).map(([id, reason]) => [
            id,
            reason === REMEMBER && !rules.has(id) ? "Dismissed" : reason,
          ]),
        ),
        applied: fixes.get(run.id) ?? {},
        posted: run.done?.posted !== undefined,
        postedNote: run.done?.posted?.note,
      })
    })
  }

  /** Another run of what is open. Not while something is posted or merged: that ends on the review it began with. */
  const switchRun = async (run: VectorscopeRun | undefined) => {
    if ((await mayGo()) && run && !model.busy()) showRun(run)
  }

  // A review that was stopped or failed leaves nothing to show, so the run before it comes back, with a line that says
  // what happened. Only on the page itself: the Overview's card says it in its own words.
  const [notice, setNotice] = createSignal<string>()
  createEffect(
    on(model.reviewRun, (run, last) => {
      if (run) return void setNotice(undefined)
      if (!last) return
      queueMicrotask(() => {
        const back = latestRun()
        if (model.reviewRun() || model.review() || page() !== "detail" || !back) return
        const spend = model.liveSpend()
        const failed = model.reviewFailed()
        showRun(back)
        if (!failed && !spend) return
        setNotice(
          [
            ctx.t(failed ? "vxs.vectorscope.review.failed" : "vxs.vectorscope.review.stopped"),
            ...(spend ? [reviewSpendText(spend)] : []),
            ctx.t("vxs.vectorscope.review.before"),
          ].join(" · "),
        )
      })
    }),
  )

  /** A run that left no review to show: why, over the newest one that did, if there is any. */
  const showInstead = (run: VectorscopeRun, latest = latestRun()) => {
    if (latest) showRun(latest)
    setNotice(
      [
        run.verdict === "not-reviewed"
          ? ctx.t("vxs.vectorscope.review.opened.failed", { reason: run.note ?? "" })
          : ctx.t(run.unread ? "vxs.vectorscope.review.opened.unread" : "vxs.vectorscope.review.opened.unkept"),
        ...(latest ? [ctx.t("vxs.vectorscope.review.opened.latest")] : []),
      ].join(" "),
    )
  }

  /** Goes on from the newest run, so only what changed since is read again. `fresh` reads everything. */
  const reviewAgain = async (fresh = false) => {
    // It was asked for, so it starts as well when the person went to the Overview while a rule was being saved.
    // Another pull request that was chosen meanwhile comes before it.
    const about = subject()
    const turn = settles
    if (writes.size) await until(() => !writes.size)
    if (subject() !== about || turn !== settles || !onScreen()) return
    const latest = latestRun()
    if (latest && earlier()) showRun(latest)
    await (subject() === "changes" ? model.reviewChanges(fresh) : model.runReview(fresh))
  }

  // The sidebar's count. While the screen is closed the open repository is asked once, quietly; the list the screen
  // loads replaces it.
  const [counts, setCounts] = createSignal<Record<string, number>>({})
  const asked = new Set<string>()
  // Only a list that was read counts: the model also empties it when the screen closes, when the read fails and when
  // another repository opens.
  createEffect(
    on(
      model.list,
      (list) => {
        const directory = repository()
        if (directory && model.busy() === "Loading pull requests…" && !model.error())
          setCounts((all) => ({ ...all, [directory]: list.length }))
      },
      { defer: true },
    ),
  )
  createEffect(() => {
    const directory = openRepository()
    if (!directory || onScreen() || asked.has(directory)) return
    asked.add(directory)
    void countOpenPullRequests(directory).then((count) => {
      if (count !== undefined) setCounts((all) => ({ [directory]: count, ...all }))
    })
  })
  const openCount = () => {
    const directory = openRepository()
    return directory === undefined ? undefined : counts()[directory]
  }

  /** Whether the page on screen is where the running review shows itself, with its question or its progress. */
  const inView = () => {
    const run = model.reviewRun()
    if (!run || !onScreen()) return false
    if (run.subject === "changes")
      return page() === "overview" || (page() === "detail" && model.panel.view === "changes")
    return page() === "detail" && !model.panel.view
  }
  const showRunning = () => (model.reviewRun()?.subject === "changes" ? overview() : go("detail"))

  const live = (): LiveSource[] => {
    const run = model.reviewRun()
    // Where the question is in view nothing more needs to ask for it; anywhere else it is what needs the person.
    if (!run || (model.estimate() && inView())) return []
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
        href: placeHref(PLACE, RUNNING),
      },
    ]
  }

  // The row leads to the review, not to whatever page was on screen last.
  createEffect(
    on(
      () => {
        const at = parsePlacePath(ctx.pathname())
        return onScreen() && at?.id === PLACE && at.rest === RUNNING
      },
      (asked) => asked && model.reviewRun() && showRunning(),
    ),
  )

  const running = () => model.reviewRun()?.subject
  const localRunner = () => Boolean(review().factoryLocal && review().localReview)

  const go = (to: "overview" | "detail" | "automatic") => {
    clicks++
    setPage(to)
  }

  let settles = 0
  /** An unanswered estimate is turned down before anything else opens. Other reviews are left running. */
  const settle = async () => {
    settles++
    if (!(await mayGo())) return false
    if (!model.estimate()) return !model.reviewRun()
    const click = clicks
    model.stopReview()
    await until(() => !model.reviewRun())
    return click === clicks && !model.reviewRun()
  }

  const overview = () => batch(() => (go("overview"), setRow("overview"), setNotice(undefined)))

  // While a pull request is on its way the detail has nothing to show yet, whatever else ends in the meantime.
  const [opening, setOpening] = createSignal(0)
  let loads = 0
  let loading: { number: number; run?: VectorscopeRun; directory?: string } | undefined
  const load = async (number: number, run?: VectorscopeRun) => {
    const turn = ++loads
    loading = { number, run, directory: repository() }
    batch(() => {
      setOpening((count) => count + 1)
      setPage("detail")
      setNotice(undefined)
    })
    await model.openPr(number)
    if (turn === loads) loading = undefined
    if (turn === loads && onScreen() && !model.review()) {
      // A pull request that was reviewed before opens with its newest run, or with the one that was chosen last.
      const shown = run ?? latestRun()
      if (model.selected()?.number === number && shown) {
        if (outcomeOf(shown)) showRun(shown)
        if (!outcomeOf(shown)) showInstead(shown)
      }
      // GitHub did not give it (the error says why): what was kept of it can be read all the same.
      if (!model.selected() && !model.panel.view) {
        const back = [...(run ? [run] : []), ...history().filter((item) => item.pr?.number === number)].find(outcomeOf)
        if (back && (!run || back === run)) showRun(back)
        if (back && run && back !== run) showInstead(run, back)
      }
    }
    setOpening((count) => count - 1)
  }
  // Closing the screen cuts a load short in the model, so what was on its way is asked for again when it opens.
  createEffect(
    on(
      onScreen,
      (open) => {
        clicks++
        if (!open) return void loads++
        const cut = loading
        loading = undefined
        // Another repository can have opened in the meantime, with a pull request of the same number.
        if (cut?.directory !== repository() || page() !== "detail" || model.selected() || model.panel.view) return
        if (cut) void load(cut.number, cut.run)
      },
      { defer: true },
    ),
  )

  /** Opens a pull request. One that is open already comes back as it was left; chosen again there, it is read again. */
  const openPullRequest = async (number: number) => {
    const open = model.selected()?.number === number && !model.panel.view && page() !== "detail"
    if (open || running() === number) {
      model.setCreateOpen(false)
      go("detail")
      return true
    }
    if (!(await settle())) return false
    await load(number)
    return true
  }

  const reviewPullRequest = async (number: number) => {
    if ((await openPullRequest(number)) && model.selected()?.number === number) await model.runReview()
  }

  /** The row and its card: the last review's result when there is one, else the card itself. */
  const openChanges = async () => {
    if (!(await mayGo())) return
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
    // It goes on from the newest run, and not from an older one that was left open.
    const latest = latestRun()
    if (latest && shownRun() !== latest) showRun(latest)
    const began = repository()
    await model.reviewChanges()
    const done = model.review() && model.review()!.pr === undefined && model.panel.view === "changes"
    if (done && onScreen() && repository() === began && page() === "overview" && !model.createOpen())
      batch(() => (setPage("detail"), setRow("changes")))
  }

  const openRun = async (run: VectorscopeRun) => {
    if (!(await settle())) return
    if (run.pr) return load(run.pr.number, run)
    if (!run.changes) return
    model.openChanges()
    batch(() => (setPage("detail"), setRow("changes")))
    if (outcomeOf(run)) return showRun(run)
    showInstead(run)
  }

  /** A page of its own over the model's, so a running review, or one that waits for an answer, stays as it is. */
  const openAutomatic = () => go("automatic")

  const openLocalReviews = async () => {
    if (!(await settle())) return
    model.selectionRequests.invalidate()
    model.setCreateOpen(false)
    model.setPanel({ view: "local-reviews" })
    setPage("detail")
  }

  /** Whether the form of a new pull request has a place on this page: the Overview, and over an open pull request. */
  const canCreate = () =>
    page() === "overview" || (page() === "detail" && !model.panel.view && Boolean(model.selected()))

  const toggleCreate = () => {
    const open = !canCreate() || !model.createOpen()
    batch(() => {
      if (!canCreate()) overview()
      // A new form starts as its board has it, a draft on the Overview; one that was closed half-written comes back as
      // it was.
      if (open && !model.createTitle() && !model.createBody()) model.setCreateDraft(page() === "overview")
      model.setCreateOpen(open)
    })
  }

  // A merge that was asked for is asked for again when its page comes back, and a menu closes with its page.
  createEffect(
    on(
      page,
      () => {
        model.setConfirmingMerge(false)
        model.setMenuFor(undefined)
      },
      { defer: true },
    ),
  )
  // Signed out, a pull request and its automatic reviews are out of reach.
  createEffect(
    on(
      () => model.status()?.authenticated,
      (signedIn, before) => {
        if (before && !signedIn && page() !== "overview" && !model.panel.view) overview()
      },
      { defer: true },
    ),
  )
  // Another repository starts at its own Overview, and a detail whose subject is gone goes back.
  createEffect(on(repository, () => batch(() => (overview(), setMerged({}))), { defer: true }))
  createEffect(
    on(
      () =>
        page() === "detail" && !opening() && !model.selected() && !model.panel.view && !model.reviewRun() && !kept(),
      (empty) => empty && !loading && setPage("overview"),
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
    subjectRuns,
    shownRun,
    earlier,
    comparison,
    notice,
    inView,
    showRunning,
    opening: () => opening() > 0,
    modelName: (name: string) => displayName(name, lookup().providers),
    switchRun,
    showLatest: () => switchRun(latestRun()),
    kept,
    readOnly,
    stopping,
    /** The last read of the uncommitted changes failed. */
    unread: () => unread() && !model.panel.changes && !model.panel.checking,
    dismiss,
    applyFix,
    post,
    isPosting,
    merge,
    pullState,
    /** How it was merged, when that happened here. */
    mergedAs: (number: number) => merged()[number],
    reviewAgain,
    canRestore,
    ask,
    /** Rules and workspaces are made by the desktop app, on this computer: not for a repository on another server. */
    thisComputer: () => serverSDK().scope === ServerScope.local,
    canCreate,
    openAutomatic,
    openLocalReviews,
    toggleCreate,
  }
}
