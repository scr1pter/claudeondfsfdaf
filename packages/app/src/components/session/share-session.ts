// Sharing a session publicly: the reviewed preview and its hash, publishing, removing, copying the link and signing in.
// Both share dialogs use it: today's (components/dialog-share-session.tsx) and the Signature one
// (signature/screens/session-dialogs/share.tsx).
import { onCleanup, onMount } from "solid-js"
import { createStore } from "solid-js/store"
import { Schema } from "effect"
import { PublicSession } from "@vectordevai/schema/public-session"
import { useSDK } from "@/context/sdk"
import { usePlatform } from "@/context/platform"

export function createShareSession(props: { sessionID: string }) {
  const client = useSDK()().client
  const platform = usePlatform()
  const [state, setState] = createStore<{
    preview?: PublicSession.Archive
    previewHash?: string
    // The screenshot choice the reviewed preview and its hash were captured with; publish sends this one.
    previewScreenshots: boolean
    // The message the reviewed preview ends at; publish sends this one too.
    previewUntil?: string
    // The message to end at, or the whole session.
    until?: string
    tooLarge: boolean
    screenshots: boolean
    info?: PublicSession.Info
    busy: boolean
    loading: boolean
    acknowledged: boolean
    updates: boolean
    remember: boolean
    // The account agreed before to share its future sessions automatically (`remember`). Off when the engine cannot say.
    automatic: boolean
    days: number
    error: string
    status: string
    confirmUnshare: boolean
  }>({
    previewScreenshots: false,
    tooLarge: false,
    // Screenshot consent belongs to one publication: every dialog starts with it off.
    screenshots: false,
    busy: false,
    loading: true,
    acknowledged: false,
    updates: false,
    remember: false,
    automatic: false,
    days: 7,
    error: "",
    status: "",
    confirmUnshare: false,
  })
  let alive = true
  let generation = 0
  // The size of the newest screenshot-free review. Screenshots explain a refusal only when that copy fits the limit;
  // otherwise unticking cannot help and the engine's own message applies.
  let textBytes = 0
  onCleanup(() => {
    alive = false
  })
  const refresh = () => {
    // Only the newest request may set the reviewed preview, and loading lasts until its hash is stored, so the
    // review, its hash and the screenshot choice sent with them always belong to one preview.
    const current = ++generation
    const screenshots = state.screenshots
    const until = state.until
    const latest = () => alive && current === generation
    setState({ loading: true, acknowledged: false, previewHash: undefined, tooLarge: false, error: "" })
    void Promise.allSettled([
      client.session.sharePreview(
        {
          sessionID: props.sessionID,
          ...(screenshots ? { includeScreenshots: "true" as const } : {}),
          ...(until ? { untilMessageID: until } : {}),
        },
        { throwOnError: true },
      ),
      client.session.get({ sessionID: props.sessionID }, { throwOnError: true }),
    ])
      .then(async ([preview, session]) => {
        if (!latest()) return
        const info = session.status === "fulfilled" ? session.value.data?.share : undefined
        setState({ info: Schema.is(PublicSession.Info)(info) ? info : undefined })
        // A share that follows the conversation holds all of it, so a preview that ends early is not its content.
        if (until && state.info?.updates) {
          setState({ until: undefined, preview: undefined, previewUntil: undefined })
          return refresh()
        }
        if (preview.status === "fulfilled") {
          const archive = Schema.decodeUnknownSync(PublicSession.Archive)(preview.value.data)
          // An engine that does not know the end answers with the whole session. That must never pass for a shorter one.
          if (until && (archive.messages.at(-1)?.id !== PublicSession.END_ID || archive.messages.at(-2)?.id !== until))
            throw new Error(
              "This server cannot end a share at a message yet. Update Vector there, or share the whole session.",
            )
          if (typeof crypto === "undefined" || !crypto.subtle)
            throw new Error("Use the Vector desktop app or a secure connection to verify and publish this preview.")
          const body = new TextEncoder().encode(JSON.stringify(preview.value.data))
          const digest = await crypto.subtle.digest("SHA-256", body)
          if (!latest()) return
          if (!screenshots) textBytes = body.byteLength
          setState({
            preview: archive,
            previewHash: Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, "0")).join(""),
            previewScreenshots: screenshots,
            previewUntil: until,
            // The engine also refuses a larger archive; without screenshots its own message stays accurate.
            tooLarge: screenshots && body.byteLength > PublicSession.MAX_BYTES && textBytes <= PublicSession.MAX_BYTES,
          })
        }
        // The engine refuses an opted-in review too large to publish rather than sending every screenshot.
        if (preview.status === "rejected")
          setState(
            screenshots && shareCode(preview.reason) === "TOO_LARGE" && textBytes <= PublicSession.MAX_BYTES
              ? { tooLarge: true }
              : { error: shareError(preview.reason) },
          )
        if (session.status === "rejected") setState("error", shareError(session.reason))
        setState("loading", false)
      })
      .catch((error) => {
        if (latest()) setState({ loading: false, error: shareError(error) })
      })
  }
  onMount(refresh)
  const readAutomatic = () =>
    client.session.shareAutomatic({ sessionID: props.sessionID }).then(
      (result) => {
        if (alive) setState("automatic", Schema.is(PublicSession.Automatic)(result.data) && result.data.agreed)
      },
      () => undefined,
    )
  onMount(() => void readAutomatic())
  const stopAutomatic = async () => {
    if (state.busy) return
    setState({ busy: true, error: "", status: "" })
    await client.session
      .shareAutomaticStop({ sessionID: props.sessionID }, { throwOnError: true })
      .then(() => {
        if (!alive) return
        setState({
          automatic: false,
          remember: false,
          status: "Automatic sharing of future sessions is off. Existing public copies are unchanged.",
        })
        // An automatic copy no longer follows its conversation.
        if (state.info?.updates) refresh()
      })
      .catch((error) => {
        if (alive) setState("error", shareError(error))
      })
    if (alive) setState("busy", false)
  }
  const publish = async () => {
    if (!state.preview || !state.previewHash || state.loading || !state.acknowledged || state.busy || state.tooLarge)
      return
    setState({ busy: true, error: "", status: "" })
    await client.session
      .share(
        {
          sessionID: props.sessionID,
          publicSessionPublish: {
            // A copy that ends at a message is a one-time copy: future updates would go past its end.
            consent: { version: 1, public: true, updates: state.updates && !state.previewUntil },
            expiresAt: Date.now() + state.days * 86_400_000,
            remember: state.updates && state.remember && !state.previewUntil,
            previewHash: state.previewHash,
            includeScreenshots: state.previewScreenshots,
            ...(state.previewUntil ? { untilMessageID: state.previewUntil } : {}),
          },
        },
        { throwOnError: true },
      )
      .then((result) => {
        if (!alive) return
        setState({
          info: Schema.decodeUnknownSync(PublicSession.Info)(result.data),
          acknowledged: false,
          status: "Public copy created.",
        })
        void readAutomatic()
      })
      .catch((error) => {
        if (alive) setState("error", shareError(error))
      })
    if (alive) setState("busy", false)
  }
  const unshare = async () => {
    if (!state.confirmUnshare || state.busy) return
    setState({ busy: true, error: "", status: "" })
    await client.session
      .unshare({ sessionID: props.sessionID }, { throwOnError: true })
      .then(() => {
        if (!alive) return
        setState({
          info: undefined,
          confirmUnshare: false,
          acknowledged: false,
          screenshots: false,
          status: "Public copy removed. The local session is unchanged.",
        })
        // A new publication makes its own screenshot choice, so the opted-in review is not reused.
        if (state.previewScreenshots) refresh()
      })
      .catch((error) => {
        if (alive) setState("error", `${shareError(error)} Your public link is retained so you can retry.`)
      })
    if (alive) setState("busy", false)
  }
  const previewText = () =>
    state.preview?.messages
      .map(
        (message) =>
          `${message.role.toUpperCase()}\n${message.parts
            .map((part) => {
              if (part.type === "attachment") return `Attachment: ${part.name} (${part.mediaType}) — description only`
              if (part.type === "tool")
                return [
                  `${part.name} (${part.status})\nInput:\n${part.input}\nOutput:\n${part.output}`,
                  ...(part.screenshots ?? []).map(
                    (shot) => `Screenshot: ${shot.name} (${shot.mediaType}) — published as an image`,
                  ),
                ].join("\n")
              return `${part.type === "reasoning" ? "Reasoning:\n" : ""}${part.text}`
            })
            .join("\n\n")}`,
      )
      .join("\n\n———\n\n") ?? ""
  // Only a transcript with completed Hands steps can carry screenshots, so other sessions never show the choice.
  const computer = () =>
    state.preview?.messages.some((message) =>
      message.parts.some((part) => part.type === "tool" && part.name === "computer" && part.status === "completed"),
    ) ?? false
  const copy = (url: string) =>
    navigator.clipboard.writeText(url).then(
      () => setState("status", "Public link copied."),
      () => setState("error", "Could not copy the link. Select and copy it above."),
    )
  const signIn = platform.vectorAccount
    ? () => {
        setState("acknowledged", false)
        return platform.vectorAccount?.start().then(
          () => setState("status", "Complete Vector sign-in, then review and publish again."),
          (error) => setState("error", shareError(error)),
        )
      }
    : undefined

  return { state, setState, refresh, publish, unshare, stopAutomatic, previewText, computer, copy, signIn }
}

// The SDK throws the engine's error body wrapped in an Error, as its `cause.body`.
function shareCode(error: unknown): unknown {
  if (typeof error !== "object" || error === null) return
  if ("code" in error) return error.code
  if ("cause" in error) return shareCode(error.cause)
  if ("body" in error) return shareCode(error.body)
  if ("data" in error) return shareCode(error.data)
  if ("error" in error) return shareCode(error.error)
}

function shareError(error: unknown): string {
  if (shareCode(error) === "SIGN_IN_REQUIRED") return "Sign in to your Vector account, then review and publish again."
  if (typeof error === "object" && error !== null) {
    if ("message" in error && typeof error.message === "string") return error.message
    if ("data" in error) return shareError(error.data)
    if ("error" in error) return shareError(error.error)
  }
  return "Sharing could not be completed. Try again shortly."
}
