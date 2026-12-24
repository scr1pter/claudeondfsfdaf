import { useDialog } from "@vectordevai/ui/context/dialog"
import { Dialog } from "@vectordevai/ui/dialog"
import { ZDR_STICKY_METADATA } from "@vectordevai/core/review/session-admission"
import { toaster } from "@vectordevai/ui/toast"
import { ButtonV2 } from "@vectordevai/ui/v2/button-v2"
import {
  createEffect,
  createMemo,
  createResource,
  createRoot,
  createSignal,
  For,
  getOwner,
  mapArray,
  on,
  onCleanup,
  Show,
  Suspense,
} from "solid-js"
import { useGlobal } from "@/context/global"
import { useLanguage } from "@/context/language"
import { usePlatform } from "@/context/platform"
import { useSDK } from "@/context/sdk"
import { ServerConnection } from "@/context/server"
import { useServerSDK } from "@/context/server-sdk"
import { useCloudInLocal } from "@/features/local/use-cloud-in-local"
import { useZdrStatus } from "@/features/zdr/use-zdr"
import { useSignature } from "@/signature/flag"
import { hasDoor, openDoor } from "@/signature/frame/doors"
import { onCodiumChange } from "@/vector-account"
import { held } from "@/utils/resource"
import { isPassingError } from "@/utils/server-errors"
import { showToast } from "@/utils/toast"
import {
  accessLine,
  canStart,
  ceilingLine,
  COMPOSER_ACTION,
  computerShown,
  decodeApprove,
  decodeEstimate,
  decodeJobAnswer,
  decodeJobs,
  decodeSessionAnswer,
  defaultDeliverBy,
  DELIVER_LABEL,
  deliverByFromTime,
  DOWNLOAD_CONFIRM,
  DOWNLOAD_STARTED,
  handoffLine,
  HOSTED_LINE,
  hostedErrorText,
  hoursLine,
  isLive,
  jobReasonLine,
  jobStateLabel,
  KEPT_TITLE,
  keptCandidate,
  keptLabels,
  keptLine,
  keptNote,
  keptView,
  linkLine,
  minuteChoices,
  minutesLabel,
  overnightShown,
  queueLine,
  rampLine,
  sessionControls,
  sessionLine,
  SIZE_LABELS,
  stateLabel,
  takeoverLine,
  timeInputValue,
  verdictLine,
  type HostedJob,
  type HostedSession,
} from "./hosted-model"
import { chatOf, linkHostedRun, loadHostedLinks, runFor } from "./hosted-link"
import { settled } from "./hosted-pane-model"
import {
  putSession,
  sharedFailure,
  sharedStatus,
  UNREACHABLE,
  UNREADABLE,
  useHostedReading,
  type Answer,
} from "./hosted-reading"
import { cleanCriteria, cleanTitle, LIMITS, type HostedSize, type HostedWords } from "./hosted-requests"
import { SignatureHostedBar } from "./signature-hosted-bar"
import "./hosted.css"

// The cloud computer in the desktop's composer (WP A56): the "Run on my cloud computer" button and its dialog with the
// pre-start ceiling from the estimate, the purple-edged bar above the composer that says "Vector is using its cloud
// computer" with Watch, Take over and Stop, and Done by Morning's jobs and reports. The main process holds the account
// token and asks vectordev.ai (platform.hosted); the live view opens in its own sandboxed window. Everything shows only
// when `computer` is listed and in the plan (H1); vectordev.ai decides every start, take-over and stop (S1).
//
// After a plan ends, or no longer includes a cloud computer, the bar offers the kept disks' files instead (H1c): for a
// customer with `computer` listed, the status is read every 10 minutes, and while it carries `kept` a quiet line says
// how many days the files are kept, with "Download your files" (confirmed first: it starts the computer once) and,
// once they are packed, "Open the download". The download-only session shows as a live session while it packs.

type Result = { ok: true } | { ok: false; status?: number; code?: string; message: string }
/** The notice and busy key of the kept disks' offer (sessions use their ids). */
const KEPT = "kept"

const when = (at: number) =>
  new Date(at).toLocaleString(undefined, { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" })

// This app can show the computer's screen beside the chat (the desktop's `hosted.pane`).
const [panes, setPanes] = createSignal(false)
// The kept disks' offer hidden with "Not now", until the deletion date it was hidden for changes or the app restarts.
const [keptHidden, setKeptHidden] = createSignal<number>()
/**
 * The chat's newest linked run while it is live and this app can show its screen beside the chat. None while signed out
 * or with Vector Local on: the pane is closed to it then.
 */
export function hostedRunFor(server: string | undefined, session: string | undefined) {
  const run = panes() && !settled(sharedFailure()) ? runFor(server, session) : undefined
  return run ? sharedStatus()?.sessions.find((item) => item.id === run && isLive(item)) : undefined
}

/** The cloud computer for one composer: whether it shows, the window's shared status, and requests. */
export function useHostedComputer(sessionID: () => string | undefined) {
  const platform = usePlatform()
  const sdk = useSDK()
  const serverSDK = useServerSDK()
  const signature = useSignature()
  if (platform.hosted?.pane) setPanes(true)
  const [plan, { refetch: refetchPlan }] = createResource(
    () => Boolean(platform.hosted && platform.vectorAccount?.codium),
    () => platform.vectorAccount?.codium?.().catch(() => undefined),
  )
  onCleanup(onCodiumChange(() => void refetchPlan()))
  const shown = createMemo(() => Boolean(platform.hosted) && computerShown(held(plan)))
  const overnight = createMemo(() => shown() && overnightShown(held(plan)))
  // An ended plan's kept disks (H1c): asked about only for a customer with `computer` listed and not in the plan.
  const candidate = createMemo(() => Boolean(platform.hosted) && !shown() && keptCandidate(held(plan)))
  const mode = createMemo(() => (shown() ? "computer" : candidate() ? "kept" : undefined))
  const reading = useHostedReading(mode)
  const request = reading.request
  const status = reading.status
  const server = () => ServerConnection.key(serverSDK().server)
  const chat = useHostedChat(sessionID)
  const kept = createMemo(() => keptView(status()))
  const [linked, { refetch: reconnect }] = createResource(
    () => shown() && sessionID() ? { client: sdk().client, sessionID: sessionID()! } : undefined,
    async (input) => input.client.experimental.hosted.jobs({ sessionID: input.sessionID }, { throwOnError: true })
      .then((answer) => answer.data).catch(() => undefined),
  )
  const prepareReturn = async (id = sessionID(), client = sdk().client) => {
    if (!id) throw new Error("Start a conversation first so the hosted report can return here.")
    await client.experimental.hosted.jobs({ sessionID: id }, { throwOnError: true })
    // Capture both conversation and directory-scoped client before the remote queue request. Navigation while it is
    // in flight must never redirect a finished job into another conversation.
    return async (jobID: string) => {
      await client.experimental.hosted.attach({ sessionID: id, jobID }, { throwOnError: true })
      if (sessionID() === id) void reconnect()
    }
  }
  // Reports the engine took for a chat. `linked` is read again after that, and until then would offer them once more.
  const [returned, setReturned] = createSignal<readonly { session: string; job: string }[]>([])
  const returnHere = async (jobID: string) => {
    const id = sessionID()
    if (!id) throw new Error("Open the conversation where this hosted report should return.")
    await sdk().client.experimental.hosted.attach({ sessionID: id, jobID }, { throwOnError: true })
    setReturned((all) => [...all, { session: id, job: jobID }])
    void reconnect()
  }
  return {
    platform,
    /** The server this chat runs on. */
    sdk: serverSDK,
    /** The engine's client for this chat's repository. */
    client: () => sdk().client,
    shown,
    /** The plan was read, so `shown` is an answer and not only "not yet". */
    settled: () => plan.state === "ready" || plan.state === "errored",
    candidate,
    overnight,
    status,
    /** Why the status could not be read, while that lasts. */
    failure: reading.failure,
    live: reading.live,
    kept,
    /** This chat's newest run started here, live or not. */
    run: () => runFor(server(), sessionID()),
    /** The live run this chat started, the newest of several. None while signed out or with Vector Local on. */
    running: () => {
      if (settled(reading.failure())) return undefined
      const own = reading.live().filter((item) => {
        const link = chatOf(item.id)
        return link !== undefined && link.session === sessionID() && link.server === server()
      })
      return own.find((item) => item.id === runFor(server(), sessionID())) ?? own[0]
    },
    /** Remembers which chat started a run (the service does not know the chat). */
    link: (run: HostedSession, session: string | undefined) => {
      if (!session) return
      linkHostedRun({ run: run.id, server: server(), session, startedAt: Date.now() })
      // The pane can open at once, before the next status read names the run.
      if (signature()) putSession(run)
    },
    refresh: reading.refresh,
    request,
    /**
     * Sends a job: the only requests with the person's words in them, so `useHostedStart` calls this right after its last
     * question. The main process asks its own engine too, by the conversation's ID.
     */
    send: async (job: HostedWords, session: string | undefined): Promise<Answer> =>
      platform.hosted
        ? platform.hosted.request(session ? { ...job, session } : job).catch(() => UNREACHABLE)
        : UNREACHABLE,
    sessionID,
    chat,
    linked,
    prepareReturn,
    returnHere,
    /** The engine took this job's report for this chat, whether or not `linked` says so yet. */
    returned: (jobID: string) => returned().some((item) => item.session === sessionID() && item.job === jobID),
  }
}

export type HostedComputer = ReturnType<typeof useHostedComputer>

/** A chat, and its server's key. */
type Chat = { server: string; session: string | undefined }

/** The chat that started a run, or `here`: without a run, and when this computer does not know. */
export function useHostedChat(sessionID: () => string | undefined) {
  const serverSDK = useServerSDK()
  if (usePlatform().hosted) loadHostedLinks()
  return (
    run?: string,
    here: Chat = { server: ServerConnection.key(serverSDK().server), session: sessionID() },
  ): Chat => (run === undefined ? undefined : chatOf(run)) ?? here
}

/** How long a person waits for zero data retention to be read, and how long the last answer stands without a new one. */
const RETENTION_WAIT_MS = 5_000
const RETENTION_AGAIN_MS = 3_000
/** Control goes back to Vector by then, whatever the person does. */
const CONTROL_MS = 30 * 60_000

/**
 * Zero data retention for a chat, asked of its own server, for whatever would send something new to the cloud computer:
 * a job, and what a person types or pastes in control. "unknown" counts as on.
 */
function useRetention(chat: () => Chat) {
  const global = useGlobal()
  // None once that server has been taken out of the app.
  const connection = () => global.servers.list().find((item) => ServerConnection.key(item) === chat().server)
  const zdr = useZdrStatus({ server: connection })
  const [missing, setMissing] = createSignal<string>()
  // The chat began under it, which it keeps. Undefined until the chat is read.
  const retained = () => {
    const server = connection()
    const session = chat().session
    if (!server) return undefined
    if (!session) return false
    const info = global.ensureServerCtx(server).sync.session.get(session)
    return info && info.metadata?.[ZDR_STICKY_METADATA] !== undefined
  }
  const readChat = async () => {
    const server = connection()
    const session = chat().session
    if (!server || !session || retained() !== undefined) return
    await global
      .ensureServerCtx(server)
      .sync.session.resolve(session)
      .catch((error: unknown) => void setMissing(isPassingError(error) ? undefined : session))
  }
  createEffect(() => void readChat())
  const verdict = () => zdr.hold(retained) ?? ("off" as const)
  return {
    verdict,
    /** Nothing new would come of asking again: the server is gone, or the chat on it, or a guest may not read it. */
    final: () => !connection() || (retained() === undefined && missing() === chat().session) || zdr.guest(),
    /**
     * The answer to act on: read again first what is not known, then asked of the engine itself, which may know of a
     * change that the app has not heard of.
     */
    ask: async () => {
      const over = () => new Promise<"unknown">((resolve) => setTimeout(() => resolve("unknown"), RETENTION_WAIT_MS))
      await Promise.all([zdr.ensure(RETENTION_WAIT_MS), Promise.race([readChat(), over()])])
      if (verdict() !== "off") return verdict()
      return (await Promise.race([zdr.holdNow(retained), over()])) ?? ("off" as const)
    },
  }
}

/** Whether the person may drive one run: what is typed and pasted in control goes to it, and watching sends nothing. */
function useHostedControl(chat: () => Chat) {
  const language = useLanguage()
  const retention = useRetention(chat)
  type Verdict = ReturnType<typeof retention.verdict>
  // While there is no new answer the last one stands for a moment, so a read that fails once ends nobody's control. It
  // is asked again until there is one.
  const [verdict, setVerdict] = createSignal<Verdict>()
  // Only a change counts: every read on the way would start the wait for the next one anew.
  const current = createMemo(retention.verdict)
  const final = createMemo(retention.final)
  const [asked, setAsked] = createSignal(0)
  let lost: number | undefined
  let busy = false
  const askAgain = () => {
    if (busy) return
    busy = true
    void retention.ask().finally(() => {
      busy = false
      setAsked((count) => count + 1)
    })
  }
  createEffect(() => {
    asked()
    const now = current()
    if (now !== "unknown") {
      lost = undefined
      return void setVerdict(now)
    }
    lost ??= performance.now()
    const late = setTimeout(() => setVerdict("unknown"), RETENTION_WAIT_MS - (performance.now() - lost))
    const again = final() ? undefined : setTimeout(askAgain, RETENTION_AGAIN_MS)
    onCleanup(() => {
      clearTimeout(late)
      clearTimeout(again)
    })
  })
  const why = (now: Verdict | undefined) => {
    if (!now || now === "off") return undefined
    return language.t(now === "unknown" ? "vxs.cloud.zdr.unread" : "vxs.cloud.zdr")
  }
  return {
    held: () => why(verdict()),
    asking: () => verdict() === undefined,
    ask: async () => why(await retention.ask()),
  }
}

/** What ends the watch over a window that can type, by run. */
const drivers = new Map<string, () => void>()

/**
 * Who may drive which run, for every place that offers it. Each run is judged by the chat that started it, or by the one
 * on screen when this computer does not know.
 */
export function useHostedControls(computer: Pick<HostedComputer, "platform" | "chat">, runs: () => string[]) {
  const language = useLanguage()
  // The bar's contexts without the bar: what still hangs from a component misses the updates of the page change that
  // takes that component away.
  const detached = { owned: null, cleanups: null, owner: null, context: getOwner()?.context ?? null }
  /** Closes the run's window, if it can type, once the person may only watch. */
  const closeOn = (run: string, held: () => string | undefined) =>
    createEffect(() => {
      const sentence = held()
      if (!sentence) return
      const ended = computer.platform.hosted?.endControl?.(run).catch(() => false)
      void ended?.then((closed) => closed && showToast({ title: sentence }))
    })
  const all = createMemo(
    mapArray(runs, (run) => {
      const control = useHostedControl(() => computer.chat(run))
      // A reload of the page ends `watchOver` and not the window, so whoever offers the run sees to it too. Only of a
      // run without a known chat can `watchOver` know better: see `from`.
      closeOn(run, () => (drivers.has(run) && !chatOf(run) ? undefined : control.held()))
      return { run, control }
    }),
  )
  const of = (run: string) => all().find((item) => item.run === run)?.control
  const ask = async (run: string) => {
    const control = of(run)
    return control ? control.ask() : language.t("vxs.cloud.zdr.unread")
  }
  // The window outlives the bar that opened it, and so does this. `from` is the chat it was opened from, which judges a
  // run this computer has no chat for: the one on screen may be another by then.
  const watchOver = (run: string, from: Chat) => {
    drivers.get(run)?.()
    createRoot((dispose) => {
      const end = () => {
        clearTimeout(timer)
        if (drivers.get(run) === end) drivers.delete(run)
        dispose()
      }
      const timer = setTimeout(end, CONTROL_MS)
      drivers.set(run, end)
      const Watch = () => {
        const control = useHostedControl(() => computer.chat(run, from))
        closeOn(run, control.held)
        createEffect(() => control.held() && queueMicrotask(end))
        return null
      }
      // Its own boundary: in the page's, every effect would wait for whatever the page waits for, and go with it.
      return (
        <Suspense>
          <Watch />
        </Suspense>
      )
    }, detached)
  }
  return {
    /** Why the person can only watch: zero data retention is on, or cannot be read. */
    held: (run: string) => of(run)?.held(),
    /** Whether they can is not known yet. */
    asking: (run: string) => of(run)?.asking() ?? true,
    /** `held` to act on: read again first when it is not known. */
    ask,
    /** Opens the run's own window: to watch, when control is wanted and may not be had. */
    open: async (session: HostedSession, wanted: "view" | "control") => {
      const from = computer.chat()
      const mode = wanted === "control" && (await ask(session.id)) ? "view" : wanted
      const answer = await computer.platform.hosted!.liveView({ id: session.id, mode })
      if (answer.ok && mode === "control") watchOver(session.id, from)
      return answer
    },
  }
}

// ── The bar above the composer ─────────────────────────────────────────────────────────────────────────────────────

export type HostedNotice = {
  id: string
  about: "watch" | "takeover" | "release" | "stop" | "files" | "download"
  text: string
  detail?: string
  error?: boolean
}

/**
 * What is on its way, by computer: one action at a time for each, and none waits for another computer's. Stop waits
 * only for a Stop, so a slow answer never keeps a computer running. The bar, the pane and the cards share it.
 */
const [running, setRunning] = createSignal<readonly string[]>([])
const stopping = (id: string) => running().includes(`stop ${id}`)
const busy = (id: string) => running().includes(id) || stopping(id)
/** The runs that Stop ended. None of them comes back: another start is another run. */
const stopped = new Set<string>()
/**
 * Stop is on its way or done: who has the computer no longer matters. Not asked of the status, which a component that
 * went away reads no more, and which can be older than Stop.
 */
const over = (id: string) => stopping(id) || stopped.has(id)
/** Takes the computer for an action and answers what ends it, or nothing while the action has to wait. */
const begin = (id: string, stop: boolean) => {
  if (stop ? stopping(id) : busy(id)) return
  const key = stop ? `stop ${id}` : id
  setRunning((all) => [...all, key])
  return () => setRunning((all) => all.filter((item) => item !== key))
}

/**
 * What the person can do with a run, and what came of it, for today's bar, the Signature bar, the pane beside the chat
 * and the cards in Tasks. The screen opens in the live view's own window unless `show` has a place for it. `runs`: see
 * `useHostedControls`.
 */
export function useHostedActions(
  computer: HostedComputer,
  show?: (session: HostedSession) => boolean,
  runs?: () => string[],
) {
  const signature = useSignature()
  const [confirming, setConfirming] = createSignal<string>()
  const [notices, setNotices] = createSignal<HostedNotice[]>([])
  // Every action starts without notices, so what Stop said is newer than whatever comes in after it.
  const setNotice = (notice: HostedNotice) =>
    setNotices((all) =>
      all.some((item) => item.id === notice.id && item.about === "stop")
        ? all
        : [...all.filter((item) => item.id !== notice.id), notice],
    )
  // The kept disks' question names a computer; every other one is about the run it is named for.
  const asked = (key: string) => (key === KEPT ? Boolean(confirming()?.startsWith("start-")) : confirming() === key)
  const controls = useHostedControls(computer, runs ?? (() => computer.live().map((session) => session.id)))
  const hosted = () => computer.platform.hosted
  const open = async (session: HostedSession, mode: "view" | "control"): Promise<Result> => {
    if (show?.(session)) return { ok: true }
    const answer = await controls.open(session, mode)
    // The link can take longer than Stop: its window would say the person has control of a computer that is going.
    if (mode === "control" && over(session.id)) await hosted()?.endControl?.(session.id).catch(() => false)
    return answer
  }

  const act = async (about: HostedNotice["about"], key: string, label: string, run: () => Promise<Result>) => {
    // A question put while this is on its way stays open when it ends.
    const answered = asked(key)
    const end = begin(key, about === "stop")
    if (!end) return
    try {
      setNotices([])
      const answer: Result = await run().catch(() => UNREACHABLE)
      if (["watch", "takeover", "release"].includes(about) && over(key)) return void (await computer.refresh())
      if (!answer.ok) setNotice({ id: key, about, text: hostedErrorText(answer), error: true })
      else if (label) setNotice({ id: key, about, text: label })
      await computer.refresh()
    } finally {
      end()
      if (answered && asked(key)) setConfirming(undefined)
    }
  }

  return {
    busy,
    stopping,
    confirming,
    setConfirming,
    /** What the last action about a run, or about the kept disks, ended with. */
    notice: (id: string) => notices().find((item) => item.id === id),
    /** The newest of them. */
    news: () => notices().at(-1),
    held: controls.held,
    asking: controls.asking,
    watch: (session: HostedSession, mode: "view" | "control") =>
      act("watch", session.id, "", () => open(session, mode)),
    takeover: (session: HostedSession) =>
      act("takeover", session.id, "You have control. Vector waits until you give it back.", async () => {
        const held = await controls.ask(session.id)
        if (held) return { ok: false, message: held }
        if (over(session.id)) return { ok: true }
        const answer = await computer.request({ kind: "takeover", id: session.id })
        if (!answer.ok || over(session.id)) return answer
        // The pane shows what the status allows, and a link works once: it must not ask for a watching one first.
        const taken = show && decodeSessionAnswer(answer.body)
        if (taken) putSession(taken)
        // Control links are issued only during a take-over, so the window opens once the server agreed.
        return open(session, "control")
      }),
    release: (session: HostedSession) =>
      act("release", session.id, "Vector has the computer again.", () =>
        computer.request({ kind: "release", id: session.id }),
      ),
    stop: (session: HostedSession) =>
      act("stop", session.id, "Vector is saving the computer's disk and stopping it.", async () => {
        const answer = await computer.request({ kind: "stop", id: session.id })
        // The service can take a Stop it could not write down, and answers with the run as it still is.
        const now = answer.ok ? decodeSessionAnswer(answer.body) : undefined
        if (now && !sessionControls(now).stop) stopped.add(session.id)
        // It goes on using the plan's hours then, so the person has to know. Today's design keeps its one sentence.
        if (now && sessionControls(now).stop && signature())
          return { ok: false, message: "Vector could not stop the cloud computer. It is still running. Try again." }
        return answer
      }),
    // The link's own end: 24 hours at most, and never past the disks' deletion date (H1a).
    files: (id: string, key = id) =>
      act("files", key, "", async () => {
        const answer = await hosted()!.files({ id })
        if (!answer.ok) return answer
        setNotice(
          answer.ready === false
            ? { id: key, about: "files", text: "The computer is packing the files. Ask again in a minute." }
            : {
                id: key,
                about: "files",
                text: "The download opened in your browser.",
                detail: linkLine(answer.expiresAt, when),
              },
        )
        return { ok: true }
      }),
    // A download-only start (H1c), sent only once the person confirmed it; a refusal shows vectordev.ai's own words.
    startDownload: (computerNumber: number) =>
      act("download", KEPT, DOWNLOAD_STARTED, async () => {
        const answer = await computer.request({ kind: "download-start", computer: computerNumber })
        if (!answer.ok) return answer
        return decodeSessionAnswer(answer.body) ? { ok: true } : UNREADABLE
      }),
  }
}

export type HostedActions = ReturnType<typeof useHostedActions>

export const noticeText = (notice: HostedNotice) => [notice.text, notice.detail].filter(Boolean).join(" ")

/** The kept disks' offer (H1c) for the bar, until "Not now" hides it. */
export const keptOffer = (computer: HostedComputer) => {
  const view = computer.kept()
  return view && keptHidden() !== view.until ? view : undefined
}
export const hideKeptOffer = (until: number) => setKeptHidden(until)

/**
 * One purple-edged line per live session: who has the computer, why it needs the person, and what they can do; and,
 * while an ended plan's disks are kept (H1c), a quiet line offering their files.
 */
export function HostedBar(props: { computer: HostedComputer }) {
  const signature = useSignature()
  return (
    <Show when={signature()} fallback={<ClassicHostedBar computer={props.computer} />}>
      <SignatureHostedBar computer={props.computer} />
    </Show>
  )
}

function ClassicHostedBar(props: { computer: HostedComputer }) {
  const dialog = useDialog()
  const { confirming, setConfirming, notice, held, watch, takeover, release, stop, files, startDownload } =
    useHostedActions(props.computer)
  const kept = () => keptOffer(props.computer)

  return (
    <Show when={props.computer.live().length > 0 || kept()}>
      <div class="hosted-bar-stack">
        <For each={props.computer.live()}>
          {(session) => {
            const actions = () => sessionControls(session)
            return (
              <div
                class="hosted-bar"
                classList={{ "hosted-bar--needs-you": Boolean(session.handoff), "hosted-bar--control": session.state === "takeover" }}
                role="status"
                data-component="hosted-bar"
              >
                <div class="hosted-bar-text">
                  <strong>{sessionLine(session)}</strong>
                  <span class="hosted-bar-meta">
                    {session.title ?? `Cloud computer ${session.computer}`} · {stateLabel(session)}
                  </span>
                  <Show when={handoffLine(session.handoff)}>{(line) => <span class="hosted-bar-alert">{line()}</span>}</Show>
                  <Show when={takeoverLine(session)}>{(line) => <span class="hosted-bar-meta">{line()}</span>}</Show>
                  <Show when={actions().control ? held(session.id) : undefined}>
                    {(line) => <span class="hosted-bar-meta">{line()}</span>}
                  </Show>
                  <Show when={notice(session.id)}>
                    {(shown) => (
                      <span classList={{ "hosted-bar-meta": !shown().error, "hosted-bar-error": Boolean(shown().error) }}>
                        {noticeText(shown())}
                      </span>
                    )}
                  </Show>
                </div>
                <div class="hosted-bar-actions">
                  <Show when={actions().watch}>
                    <ButtonV2 variant="ghost" disabled={busy(session.id)} onClick={() => void watch(session, "view")}>
                      Watch
                    </ButtonV2>
                  </Show>
                  <Show when={actions().takeover}>
                    <ButtonV2 variant="contrast" disabled={busy(session.id)} onClick={() => void takeover(session)}>
                      Take over
                    </ButtonV2>
                  </Show>
                  <Show when={actions().control}>
                    <ButtonV2 variant="ghost" disabled={busy(session.id)} onClick={() => void watch(session, "control")}>
                      {held(session.id) ? "Watch" : "Open control"}
                    </ButtonV2>
                  </Show>
                  <Show when={actions().release}>
                    <ButtonV2 variant="contrast" disabled={busy(session.id)} onClick={() => void release(session)}>
                      Give back
                    </ButtonV2>
                  </Show>
                  <Show when={actions().files}>
                    <ButtonV2 variant="ghost" disabled={busy(session.id)} onClick={() => void files(session.id)}>
                      Files
                    </ButtonV2>
                  </Show>
                  <Show when={actions().stop}>
                    <Show
                      when={confirming() === session.id}
                      fallback={
                        <ButtonV2 variant="ghost" disabled={stopping(session.id)} onClick={() => setConfirming(session.id)}>
                          Stop
                        </ButtonV2>
                      }
                    >
                      {/* The second click of a double click is no answer: nobody has read the question yet. */}
                      <ButtonV2
                        variant="danger"
                        disabled={stopping(session.id)}
                        onClick={(event: MouseEvent) => event.detail < 2 && void stop(session)}
                      >
                        Stop now
                      </ButtonV2>
                    </Show>
                  </Show>
                </div>
              </div>
            )
          }}
        </For>
        <Show when={kept()}>
          {(view) => {
            const many = () => view().computers.length > 1
            const offered = () => view().computers.filter((item) => !item.busy)
            const confirmingStart = () => offered().some((item) => confirming() === `start-${item.computer}`)
            return (
              <div class="hosted-bar hosted-bar--quiet" role="status" data-component="hosted-kept">
                <div class="hosted-bar-text">
                  <strong>{KEPT_TITLE}</strong>
                  <span class="hosted-bar-meta">{keptLine(view())}</span>
                  <Show when={keptNote(view())}>{(line) => <span class="hosted-bar-meta">{line()}</span>}</Show>
                  <For each={offered().filter((item) => item.ended)}>
                    {(item) => (
                      <span class="hosted-bar-meta">
                        {many() ? `Computer ${item.computer}: ` : ""}
                        {item.ended}
                      </span>
                    )}
                  </For>
                  <Show when={confirmingStart()}>
                    <span class="hosted-bar-meta">{DOWNLOAD_CONFIRM}</span>
                  </Show>
                  <Show when={notice(KEPT)}>
                    {(shown) => (
                      <span
                        classList={{ "hosted-bar-meta": !shown().error, "hosted-bar-error": Boolean(shown().error) }}
                      >
                        {noticeText(shown())}
                      </span>
                    )}
                  </Show>
                </div>
                <div class="hosted-bar-actions">
                  <For each={offered()}>
                    {(item) => {
                      const labels = () => keptLabels(item, many())
                      return (
                        <>
                          <Show when={item.ready}>
                            {(id) => (
                              <ButtonV2
                                variant="ghost"
                                disabled={busy(KEPT)}
                                onClick={() => void files(id(), KEPT)}
                              >
                                {labels().open}
                              </ButtonV2>
                            )}
                          </Show>
                          <Show when={item.start}>
                            <Show
                              when={confirming() === `start-${item.computer}`}
                              fallback={
                                <ButtonV2
                                  variant="ghost"
                                  disabled={busy(KEPT)}
                                  onClick={() => setConfirming(`start-${item.computer}`)}
                                >
                                  {labels().start}
                                </ButtonV2>
                              }
                            >
                              <ButtonV2
                                variant="contrast"
                                disabled={busy(KEPT)}
                                onClick={(event: MouseEvent) => event.detail < 2 && void startDownload(item.computer)}
                              >
                                Start the computer
                              </ButtonV2>
                            </Show>
                          </Show>
                        </>
                      )
                    }}
                  </For>
                  <Show
                    when={confirmingStart()}
                    fallback={
                      <ButtonV2
                        variant="ghost"
                        onClick={(event: MouseEvent) => event.detail < 2 && hideKeptOffer(view().until)}
                      >
                        Not now
                      </ButtonV2>
                    }
                  >
                    <ButtonV2 variant="ghost" onClick={() => setConfirming(undefined)}>
                      Cancel
                    </ButtonV2>
                  </Show>
                </div>
              </div>
            )
          }}
        </Show>
        <Show when={props.computer.overnight()}>
          <div class="hosted-bar-jobs">
            <button
              type="button"
              class="hosted-bar-link"
              onClick={() => dialog.show(() => <DialogHostedJobs computer={props.computer} />)}
            >
              Done by Morning: jobs and reports
            </button>
          </div>
        </Show>
      </div>
    </Show>
  )
}

// ── "Run on my cloud computer" ─────────────────────────────────────────────────────────────────────────────────────

/**
 * The composer's button: shown only when the cloud computer is listed and in the plan. `off` is why zero data retention
 * keeps it off; a press asks again and says so.
 */
export function HostedRunButton(props: { computer: HostedComputer; onRun(): void; off?: string; class?: string }) {
  return (
    <Show when={props.computer.shown()}>
      <button
        data-action="prompt-hosted"
        type="button"
        class={`hosted-run-button ${props.class ?? ""}`}
        title={props.off ?? COMPOSER_ACTION}
        aria-label={COMPOSER_ACTION}
        onClick={() => props.onRun()}
      >
        <svg viewBox="0 0 16 16" class="size-4" aria-hidden="true">
          <path
            d="M2.5 4.25A1.25 1.25 0 0 1 3.75 3h8.5a1.25 1.25 0 0 1 1.25 1.25v5.5A1.25 1.25 0 0 1 12.25 11h-8.5A1.25 1.25 0 0 1 2.5 9.75v-5.5ZM6 13.5h4M8 11v2.5"
            fill="none"
            stroke="currentColor"
            stroke-width="1.2"
            stroke-linecap="round"
            stroke-linejoin="round"
          />
        </svg>
      </button>
    </Show>
  )
}

type Mode = "now" | "morning"

/**
 * A job for the cloud computer before it is sent: the words, the size and length inside what the plan allows, the
 * pre-start ceiling, and Start or Queue. Today's dialog and the Signature shell's form (signature/overlays) both use it.
 */
export function useHostedStart(
  computer: HostedComputer,
  input: {
    prompt: string
    mode: Mode
    size?: HostedSize
    minutes?: number
    /** Says how it went. Default: a toast. */
    toast?: typeof showToast
    /** How a delivery time reads in that toast. */
    time?: (at: number) => string
    /** Asked before a job is sent: true, once the person has been told, when nothing may be sent. `again` is Start pressed again. */
    shut?: (again: () => void) => Promise<boolean>
    /** The job started or is queued. `cut` when the prompt was longer than a job can hold, so its end was not sent. */
    onStarted?: (cut: boolean) => void
    /** The form was closed before the answer: the job was refused (`problem` says why), or it was never sent. */
    onLate?: () => void
    close: () => void
  },
) {
  const language = useLanguage()
  const signature = useSignature()
  const toast = input.toast ?? showToast
  const time = input.time ?? when
  // The message box can go while this is open: today's design puts a question in its place, and a window made narrow can
  // show the changes instead of the chat. What the box reads ends with it, so the Signature shell reads the computer's
  // status here too. Zero data retention is read here in both designs.
  useHostedReading(() => (signature() && computer.shown() ? "computer" : undefined))
  const retention = useRetention(() => computer.chat())
  // Of the chat's server, not of the one selected in the app: those words are the chat's.
  const chatSDK = computer.sdk()
  const cloudInLocal = useCloudInLocal()
  const status = () => computer.status()
  const plan = () => status()?.plan
  const [mode, setMode] = createSignal<Mode>(input.mode)
  const [prompt, setPrompt] = createSignal(input.prompt.slice(0, LIMITS.prompt))
  const [size, setSize] = createSignal<HostedSize>(input.size ?? "standard")
  const [minutes, setMinutes] = createSignal(input.minutes ?? 60)
  const [criteria, setCriteria] = createSignal("")
  const [deliverAt, setDeliverAt] = createSignal(timeInputValue(defaultDeliverBy(Date.now())))
  const [problem, setProblem] = createSignal<string>()
  // The service may hold the job all the same: it gave no answer, or an error of its own.
  const [unsure, setUnsure] = createSignal(false)
  const [busy, setBusy] = createSignal(false)

  // Keep the choices inside what the plan allows.
  createEffect(() => {
    const current = plan()
    if (!current) return
    if (!current.sizes.includes(size())) setSize(current.sizes[0]!)
    const choices = minuteChoices(current.jobMinutes)
    if (choices.length > 0 && !choices.includes(minutes())) setMinutes(choices.includes(60) ? 60 : choices[0]!)
  })

  const [estimate] = createResource(
    () => (computer.shown() && plan() ? { size: size(), minutes: minutes() } : undefined),
    async (job) => {
      const answer = await computer.request({ kind: "estimate", ...job })
      return answer.ok ? { band: decodeEstimate(answer.body) } : { error: hostedErrorText(answer) }
    },
  )

  const title = () => cleanTitle(prompt().split("\n")[0]?.slice(0, LIMITS.title))
  const deliverBy = () => deliverByFromTime(deliverAt(), Date.now())
  let closed = false
  onCleanup(() => {
    closed = true
  })

  /**
   * True, once the person has been told, when nothing may be sent: zero data retention, or Vector Local.
   * Not known counts as on, as in the message box.
   */
  const shut = async () => {
    const again = () => void start()
    if (await input.shut?.(again)) return true
    // Closed while the box was asked: the Signature shell sends nothing then, so there is nothing to ask for.
    if (closed && signature()) return false
    const checking =
      retention.verdict() !== "unknown"
        ? undefined
        : showToast({ title: language.t("vxs.commands.cloud.checking"), persistent: true })
    const verdict = await retention.ask()
    if (checking !== undefined) toaster.dismiss(checking)
    // Asked last, right before the words leave.
    if (verdict === "off") return cloudInLocal(chatSDK, again)
    if (verdict === "on") showToast({ title: language.t("vxs.commands.cloud.zdr"), variant: "error" })
    if (verdict === "started") showToast({ title: language.t("vxs.commands.cloud.zdr.started"), variant: "error" })
    if (verdict === "unknown")
      showToast({
        title: language.t("vxs.commands.cloud.unread"),
        variant: "error",
        actions: [{ label: language.t("vxs.commands.cloud.again"), onClick: again }],
      })
    return true
  }

  // The service has the job, or may have it: nobody is told later that it was not queued.
  let sent = false

  const refused = (answer: Extract<Result, { ok: false }>) => {
    sent = answer.status === undefined ? !answer.code : answer.status >= 500
    setUnsure(sent)
    setProblem(hostedErrorText(answer))
  }

  const start = async () => {
    if (busy()) return
    const outcome = closed ? undefined : await send()
    if (closed && outcome !== "shut" && (problem() || unsure() || !sent)) input.onLate?.()
    if (!unsure() || mode() !== "now") return
    // The job may run all the same: its bar is there before Start is offered again.
    setBusy(true)
    await computer.refresh().finally(() => setBusy(false))
  }

  /** "shut" when zero data retention kept the job here, which `shut` has said. */
  const send = async () => {
    setProblem(undefined)
    const text = prompt().trim()
    if (!text) return setProblem("Say what the computer should do.")
    setBusy(true)
    // Of the chat it was pressed in, whatever is on screen once the engine has answered.
    const chat = computer.sessionID()
    const client = computer.client()
    try {
      if (await shut()) return "shut"
      // Closed while it was asked: nothing starts.
      if (closed) return
      if (mode() === "now") {
        setUnsure(false)
        sent = true
        const answer = await computer.send(
          {
            kind: "start",
            size: size(),
            jobMinutes: minutes(),
            prompt: text.slice(0, LIMITS.prompt),
            ...(title() ? { title: title() } : {}),
          },
          chat,
        )
        if (!answer.ok) return refused(answer)
        const run = decodeSessionAnswer(answer.body)
        if (!run) {
          setUnsure(true)
          return setProblem("Vector could not read the cloud computer's answer.")
        }
        computer.link(run, chat)
        toast({ title: "Vector is starting its cloud computer", description: "Watch it or take over from the bar above the composer." })
      } else {
        const list = cleanCriteria(criteria())
        if (!list) return setProblem("Write one to ten success criteria, one per line, each under 300 characters.")
        const at = deliverBy()
        if (!at) return setProblem("Choose a time within the next day, at least half an hour away.")
        let returnReport: (jobID: string) => Promise<void>
        try { returnReport = await computer.prepareReturn(chat, client) }
        catch { return setProblem("Open a conversation on a current Vector engine before queueing this job so its report can return here.") }
        // It may have been shut while the engine answered.
        if (await shut()) return "shut"
        if (closed && signature()) return
        setUnsure(false)
        sent = true
        const answer = await computer.send(
          {
            kind: "queue",
            prompt: text.slice(0, LIMITS.jobPrompt),
            criteria: list,
            deliverBy: at,
            size: size(),
            jobMinutes: minutes(),
            ...(title() ? { title: title() } : {}),
          },
          chat,
        )
        if (!answer.ok) return refused(answer)
        const job = decodeJobAnswer(answer.body)?.job
        if (job) {
          try {
            await returnReport(job.id)
            toast({ title: "Queued for the morning", description: `${DELIVER_LABEL} ${time(at)}. Its report will return to this conversation.` })
          } catch {
            // Queueing already succeeded. Never leave a second Queue action inviting the owner to start it twice.
            toast({ variant: "error", title: "Job queued; reconnect its report", description: "Open Cloud computer → Jobs and choose Return report here. Your queued job keeps running." })
          }
        } else toast({ variant: "error", title: "Job queued; check Jobs", description: "Vector could not read its job ID. Open Cloud computer → Jobs to reconnect its report." })
      }
      input.onStarted?.(input.prompt.length > (mode() === "now" ? LIMITS.prompt : LIMITS.jobPrompt))
      await computer.refresh()
      // Closed since: another dialog may be open by now.
      if (!closed) input.close()
    } finally {
      setBusy(false)
    }
  }

  return {
    plan,
    mode,
    setMode,
    prompt,
    setPrompt,
    size,
    setSize,
    minutes,
    setMinutes,
    criteria,
    setCriteria,
    deliverAt,
    setDeliverAt,
    estimate,
    problem,
    unsure,
    busy,
    start,
  }
}

/** The start dialog: the job, its size and length, the pre-start ceiling, then Start (or queue it for the morning). */
export function DialogRunOnCloudComputer(props: {
  computer: HostedComputer
  prompt: string
  /** Both: see `useHostedStart`. */
  shut?: (again: () => void) => Promise<boolean>
  onStarted?: (cut: boolean) => void
}) {
  const dialog = useDialog()
  const language = useLanguage()
  const signature = useSignature()
  const status = () => props.computer.status()
  const job = useHostedStart(props.computer, {
    prompt: props.prompt,
    mode: "now",
    shut: async (again) => (await props.shut?.(again)) ?? false,
    onStarted: (cut) => props.onStarted?.(cut),
    // Closed while the engine was asked, so nothing was sent; today's design has never said more than that.
    onLate: () => {
      if (!signature() && job.problem()) return
      const refused = job.mode() === "morning" ? "vxs.codium.morning.refused" : "vxs.commands.cloud.refused"
      showToast({ variant: "error", title: job.unsure() ? unsure() : language.t(refused), description: job.problem() })
    },
    close: () => dialog.close(),
  })
  const unsure = () =>
    language.t(job.mode() === "morning" ? "vxs.codium.morning.unsure" : "vxs.commands.cloud.unsure")
  // Done by Morning has a form of its own in the Signature shell, which takes over what was typed here.
  const morning = () => {
    if (hasDoor("morning")) dialog.close()
    openDoor(
      "morning",
      {
        computer: props.computer,
        prompt: job.prompt(),
        size: job.size(),
        minutes: job.minutes(),
        shut: props.shut,
        onStarted: props.onStarted,
      },
      () => job.setMode("morning"),
    )
  }

  return (
    <Dialog title={COMPOSER_ACTION} description={HOSTED_LINE} class="hosted-dialog">
      <div class="hosted-form" data-component="hosted-start">
        <Show when={props.computer.overnight()}>
          <div class="hosted-tabs" role="tablist" aria-label="When">
            <button type="button" role="tab" class="hosted-tab" aria-selected={job.mode() === "now"} onClick={() => job.setMode("now")}>
              Start now
            </button>
            <button
              type="button"
              role="tab"
              class="hosted-tab"
              aria-selected={job.mode() === "morning"}
              onClick={morning}
            >
              Done by Morning
            </button>
          </div>
        </Show>
        <label class="hosted-field">
          <span>What should Vector do?</span>
          <textarea
            rows={5}
            value={job.prompt()}
            maxLength={job.mode() === "now" ? LIMITS.prompt : LIMITS.jobPrompt}
            onInput={(event) => job.setPrompt(event.currentTarget.value)}
          />
        </label>
        <Show when={job.mode() === "morning"}>
          <label class="hosted-field">
            <span>Success criteria, one per line (the report says whether each one was met)</span>
            <textarea rows={3} value={job.criteria()} onInput={(event) => job.setCriteria(event.currentTarget.value)} />
          </label>
          <label class="hosted-field hosted-field--inline">
            <span>{DELIVER_LABEL}</span>
            <input type="time" value={job.deliverAt()} onInput={(event) => job.setDeliverAt(event.currentTarget.value)} />
          </label>
          <button
            type="button"
            class="hosted-bar-link"
            onClick={() => dialog.show(() => <DialogHostedJobs computer={props.computer} />)}
          >
            Queued jobs and reports
          </button>
        </Show>
        <div class="hosted-row">
          <label class="hosted-field hosted-field--inline">
            <span>Size</span>
            <select value={job.size()} onChange={(event) => job.setSize(event.currentTarget.value as HostedSize)}>
              <For each={job.plan()?.sizes ?? (["standard"] as HostedSize[])}>{(item) => <option value={item}>{SIZE_LABELS[item]}</option>}</For>
            </select>
          </label>
          <label class="hosted-field hosted-field--inline">
            <span>Longest job</span>
            <select value={String(job.minutes())} onChange={(event) => job.setMinutes(Number(event.currentTarget.value))}>
              <For each={minuteChoices(job.plan()?.jobMinutes)}>
                {(item) => <option value={String(item)}>{minutesLabel(item)}</option>}
              </For>
            </select>
          </label>
        </div>
        <p class="hosted-ceiling" role="status">
          <Show when={!job.estimate.loading} fallback="Working out the most this job can use of your month…">
            {held(job.estimate)?.band ? ceilingLine(held(job.estimate)!.band) : held(job.estimate)?.error}
          </Show>
        </p>
        <For each={[accessLine(status()), rampLine(job.plan()), hoursLine(status())].filter(Boolean)}>
          {(line) => <p class="hosted-muted">{line}</p>}
        </For>
        <Show when={job.unsure()}>
          <p class="hosted-error">{unsure()}</p>
        </Show>
        <Show when={job.problem()}>{(text) => <p class="hosted-error">{text()}</p>}</Show>
        <div class="hosted-actions">
          <ButtonV2 variant="ghost" onClick={() => dialog.close()}>
            Cancel
          </ButtonV2>
          <ButtonV2
            variant="contrast"
            disabled={job.busy() || !canStart(status()) || !job.prompt().trim() || held(job.estimate)?.band?.share === "more than your month"}
            onClick={() => void job.start()}
          >
            {job.mode() === "now" ? "Start" : "Queue it"}
          </ButtonV2>
        </div>
      </div>
    </Dialog>
  )
}

// ── Done by Morning ────────────────────────────────────────────────────────────────────────────────────────────────

/**
 * The queue and its reports, and what the person can do with a job. Today's dialog and the Signature shell's list
 * (signature/overlays) both use it. A refusal names the job it is about.
 */
export function useHostedJobs(computer: HostedComputer) {
  const platform = computer.platform
  const [jobs, { refetch }] = createResource(async () => {
    const answer = await computer.request({ kind: "jobs" })
    return answer.ok ? { jobs: decodeJobs(answer.body) } : { error: hostedErrorText(answer) }
  })
  const [running, setRunning] = createSignal<readonly string[]>([])
  const [problems, setProblems] = createSignal<readonly { job: string; text: string }[]>([])
  const [recordings, setRecordings] = createSignal<Record<string, { n: number; url: string }[]>>({})

  /** One action at a time for each job, and none waits for another job's. */
  const busy = (id: string) => running().includes(id)
  const act = async (job: HostedJob, run: () => Promise<string | undefined>) => {
    if (busy(job.id)) return
    // While another job's action is on its way, what was refused meanwhile stays.
    setProblems((all) => (running().length > 0 ? all.filter((item) => item.job !== job.id) : []))
    setRunning((all) => [...all, job.id])
    try {
      const failure = await run().catch(() => hostedErrorText(undefined))
      if (failure) setProblems((all) => [...all, { job: job.id, text: failure }])
    } finally {
      setRunning((all) => all.filter((id) => id !== job.id))
    }
  }
  const approve = (job: HostedJob) =>
    act(job, async () => {
      const answer = await computer.request({ kind: "approve-job", id: job.id })
      if (!answer.ok) return hostedErrorText(answer)
      const approved = decodeApprove(answer.body)
      if (!approved) return "Vector could not read the pull request's address."
      const opened = await platform.hosted!.open({ kind: "pull-request", url: approved.url })
      void refetch()
      return opened.ok ? undefined : opened.message
    })
  const cancel = (job: HostedJob) =>
    act(job, async () => {
      const answer = await computer.request({ kind: "cancel-job", id: job.id })
      void refetch()
      return answer.ok ? undefined : hostedErrorText(answer)
    })
  const recording = (job: HostedJob) =>
    act(job, async () => {
      const answer = await computer.request({ kind: "job", id: job.id })
      if (!answer.ok) return hostedErrorText(answer)
      const segments = decodeJobAnswer(answer.body)?.segments ?? []
      setRecordings((current) => ({ ...current, [job.id]: segments }))
      return segments.length === 0 ? "This job's recording is not available." : undefined
    })
  const returnHere = (job: HostedJob) =>
    act(job, async () => {
      await computer.returnHere(job.id)
      return undefined
    })

  return { jobs, busy, problems, recordings, approve, cancel, recording, returnHere }
}

/** The queue and its reports: the pass or fail Vector reports per criterion, the recording, and Approve. */
export function DialogHostedJobs(props: { computer: HostedComputer }) {
  const platform = props.computer.platform
  const { jobs, busy, problems, recordings, approve, cancel, recording, returnHere } = useHostedJobs(props.computer)

  return (
    <Dialog title="Done by Morning" description="Jobs your cloud computer runs while you are away, and their reports." class="hosted-dialog">
      <div class="hosted-form" data-component="hosted-jobs">
        <Show when={held(jobs)?.jobs ? queueLine(held(jobs)!.jobs) : held(jobs)?.error}>{(line) => <p class="hosted-muted">{line()}</p>}</Show>
        <For each={problems()}>{(shown) => <p class="hosted-error">{shown.text}</p>}</For>
        <Show when={!jobs.loading} fallback={<p class="hosted-muted">Loading…</p>}>
          <Show when={(held(jobs)?.jobs?.jobs.length ?? 0) > 0} fallback={<p class="hosted-muted">No jobs yet.</p>}>
            <ul class="hosted-jobs">
              <For each={held(jobs)?.jobs?.jobs ?? []}>
                {(job) => (
                  <li class="hosted-job">
                    <div class="hosted-job-head">
                      <strong>{job.title ?? job.prompt.split("\n")[0]}</strong>
                      <span class="hosted-muted">{jobStateLabel(job)}</span>
                    </div>
                    <p class="hosted-muted">
                      {DELIVER_LABEL} {when(job.deliverBy)}
                      {jobReasonLine(job) ? ` · ${jobReasonLine(job)}` : ""}
                    </p>
                    <Show when={job.report}>
                      {(report) => (
                        <div class="hosted-report">
                          <p>{report().summary}</p>
                          <p class="hosted-muted">{verdictLine(report())}</p>
                          <ul class="hosted-results">
                            <For each={report().results}>
                              {(result) => (
                                <li classList={{ "hosted-pass": result.pass, "hosted-fail": !result.pass }}>
                                  {result.pass ? "Met" : "Not met"}: {result.criterion}
                                  {result.note ? ` (${result.note})` : ""}
                                </li>
                              )}
                            </For>
                          </ul>
                          <For each={report().links}>
                            {(link) => (
                              <button type="button" class="hosted-bar-link" onClick={() => platform.openLink(link.url)}>
                                {link.title ?? link.url}
                              </button>
                            )}
                          </For>
                        </div>
                      )}
                    </Show>
                    <div class="hosted-actions hosted-actions--start">
                      <Show when={props.computer.sessionID()}>
                        <ButtonV2 variant="ghost" disabled={busy(job.id) || held(props.computer.linked)?.some((item) => item.id === job.id)}
                          onClick={() => void returnHere(job)}>
                          {held(props.computer.linked)?.some((item) => item.id === job.id) ? "Report connected here" : "Return report here"}
                        </ButtonV2>
                      </Show>
                      <Show when={job.report?.pullRequest}>
                        <ButtonV2 variant="contrast" disabled={busy(job.id)} onClick={() => void approve(job)}>
                          {job.approvedAt ? "Open the pull request" : "Approve: open the pull request"}
                        </ButtonV2>
                      </Show>
                      <Show when={job.recording && job.recording.until > Date.now()}>
                        <ButtonV2 variant="ghost" disabled={busy(job.id)} onClick={() => void recording(job)}>
                          Recording
                        </ButtonV2>
                      </Show>
                      <Show when={job.state === "queued" || job.state === "running"}>
                        <ButtonV2 variant="ghost" disabled={busy(job.id)} onClick={() => void cancel(job)}>
                          Cancel
                        </ButtonV2>
                      </Show>
                    </div>
                    <Show when={(recordings()[job.id] ?? []).length > 0}>
                      <div class="hosted-actions hosted-actions--start">
                        <For each={recordings()[job.id]}>
                          {(segment) => (
                            <button
                              type="button"
                              class="hosted-bar-link"
                              onClick={() => void platform.hosted!.open({ kind: "recording", url: segment.url })}
                            >
                              Minute {segment.n}
                            </button>
                          )}
                        </For>
                      </div>
                    </Show>
                  </li>
                )}
              </For>
            </ul>
          </Show>
        </Show>
      </div>
    </Dialog>
  )
}
