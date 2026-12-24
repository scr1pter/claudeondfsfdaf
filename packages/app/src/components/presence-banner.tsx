import type { Event as SchemaEvent } from "@vectordevai/schema/event"
import type { ServerEvent } from "@vectordevai/schema/server-event"
import { createEffect, createMemo, createSignal, onCleanup, Show, untrack } from "solid-js"
import { createStore, produce, reconcile } from "solid-js/store"
import { useLanguage } from "@/context/language"
import { useSDK } from "@/context/sdk"
import { ServerConnection } from "@/context/server"
import { useServerSDK } from "@/context/server-sdk"
import { useSettings } from "@/context/settings"
import { useSignature } from "@/signature/flag"
import { uuid } from "@/utils/uuid"

type Presence = SchemaEvent.Data<typeof ServerEvent.ClientJoined>
type Notice = { username: string; kind: "joined" | "left" }

const NOTICE_MS = 4000
const RECONNECT_MS = 1000
/** The user name everyone gets who has not chosen one: it names nobody. */
const NO_NAME = "vector"
const PROFILE_KEY = "vector.presence.profile:"

/**
 * A random mark that all windows of this app profile send with their subscription, so the server does not announce one
 * person's windows to each other. The server keeps it to itself, and each server gets another one, so none of them can
 * use it elsewhere. Undefined without storage: then a window counts alone.
 */
function profile(server: string) {
  const key = PROFILE_KEY + server
  try {
    if (!localStorage.getItem(key)) localStorage.setItem(key, uuid())
    // Read back, as another window may have written its own meanwhile.
    return localStorage.getItem(key) ?? undefined
  } catch {
    return undefined
  }
}

function isPresence(value: unknown): value is Presence {
  if (!value || typeof value !== "object") return false
  const record = value as Record<string, unknown>
  return typeof record.username === "string" && typeof record.clientID === "string" && typeof record.at === "number"
}

/**
 * Who else is on this directory's live workspace.
 *
 * Holding a per-directory `/event` subscription is what registers this client
 * with the server; the stream opens with a roster of peers already connected
 * and then carries live `client.joined` / `client.left` events (never our own
 * join). The rest of the app listens to `/global/event`, which is why this
 * component keeps its own connection.
 */
export function PresenceBanner() {
  const sdk = useSDK()
  const language = useLanguage()
  const signature = useSignature()
  const settings = useSettings()
  const serverSDK = useServerSDK()
  // Not known before the settings are read. A subscription without the mark would announce this window as somebody.
  const marked = createMemo(() => (settings.ready() ? settings.shell.signature() : undefined))
  const [peers, setPeers] = createStore<Record<string, Presence>>({})
  const [notice, setNotice] = createSignal<Notice>()

  const count = createMemo(() => Object.keys(peers).length)
  const names = createMemo(() =>
    Object.values(peers)
      .map((peer) => peer.username)
      .filter((name) => !signature() || name !== NO_NAME)
      .sort()
      .join(", "),
  )

  const others = () => language.t(`vxs.header.presence.${count() === 1 ? "one" : "many"}`, { count: count() })

  createEffect(() => {
    const dir = sdk()
    const on = marked()
    if (on === undefined) return
    const server = untrack(() => ServerConnection.key(serverSDK().server))
    const abort = new AbortController()
    let timer: ReturnType<typeof setTimeout> | undefined
    let stopped = false

    const announce = (username: string, kind: Notice["kind"]) => {
      setNotice({ username, kind })
      if (timer) clearTimeout(timer)
      timer = setTimeout(() => setNotice(undefined), NOTICE_MS)
    }

    const handle = (event: { type: string; properties?: unknown }) => {
      if (event.type === "server.connected") {
        // The server replays the current roster right after this.
        setPeers(reconcile({}))
        return
      }
      if (!isPresence(event.properties)) return
      const peer = event.properties
      if (event.type === "client.joined") {
        const known = peer.clientID in peers
        setPeers(peer.clientID, peer)
        if (!known) announce(peer.username, "joined")
        return
      }
      if (event.type === "client.left") {
        if (!(peer.clientID in peers)) return
        setPeers(
          produce((draft) => {
            delete draft[peer.clientID]
          }),
        )
        announce(peer.username, "left")
      }
    }

    const run = async () => {
      while (!stopped) {
        try {
          // Read at each connection: two windows that started together agree from the next one on.
          const mark = on ? profile(server) : undefined
          const events = await dir.client.event.subscribe(undefined, {
            signal: abort.signal,
            ...(mark ? { headers: { "x-vector-profile": mark } } : {}),
            onSseError: () => {},
          })
          for await (const event of events.stream) {
            handle(event as { type: string; properties?: unknown })
          }
        } catch {
          // Aborted by cleanup, or the server went away: fall through to reconnect.
        }
        if (stopped) return
        setPeers(reconcile({}))
        await new Promise<void>((resolve) => setTimeout(resolve, RECONNECT_MS))
      }
    }
    void run()

    onCleanup(() => {
      stopped = true
      abort.abort()
      if (timer) clearTimeout(timer)
      setPeers(reconcile({}))
    })
  })

  return (
    <div class="flex items-center gap-1.5" data-component="presence-banner">
      <Show when={notice()}>
        {(current) => (
          <span
            class="inline-flex h-6 items-center gap-1.5 rounded-md border border-border-weak-base bg-surface-panel px-2 text-12-regular text-text-strong"
            role="status"
            aria-live="polite"
          >
            <span class="size-1.5 shrink-0 rounded-full bg-current opacity-70" aria-hidden="true" />
            <Show when={signature()} fallback={`${current().username} ${current().kind}`}>
              {current().username === NO_NAME
                ? language.t(`vxs.header.presence.${current().kind}`)
                : language.t(`vxs.header.presence.${current().kind}Name`, { name: current().username })}
            </Show>
          </span>
        )}
      </Show>
      <Show when={count() > 0}>
        <span
          class="inline-flex h-6 items-center gap-1.5 rounded-md border border-border-weak-base bg-surface-panel px-2 text-12-regular text-text-weak"
          title={names()}
          aria-label={
            signature()
              ? [others(), names()].filter(Boolean).join(": ")
              : `You and ${count()} ${count() === 1 ? "teammate" : "teammates"}: ${names()}`
          }
        >
          <span class="size-1.5 shrink-0 rounded-full bg-current opacity-70" aria-hidden="true" />
          <Show when={signature()} fallback={`You + ${count()} ${count() === 1 ? "teammate" : "teammates"}`}>
            {others()}
          </Show>
        </span>
      </Show>
    </div>
  )
}
