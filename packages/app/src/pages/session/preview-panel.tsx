import { createEffect, createSignal, lazy, onCleanup, onMount, Show, Suspense } from "solid-js"
import { useCommand } from "@/context/command"
import type { BrowserAgentInput } from "@/features/browser-agent/types"
import { setOnboardingFlag } from "@/features/onboarding/onboarding-progress"
import { previewInspectApi } from "@/features/preview-inspect/preview-inspect-model"
import { resolveBrowserAddress, selectUnambiguousPreviewUrl } from "@/utils/browser-address"
import { showToast } from "@/utils/toast"

// A page the Sources tab asked Preview to open, for the browser context it names.
const [previewRequest, setPreviewRequest] = createSignal<{ contextId: string; url: string }>()
export { previewRequest, setPreviewRequest }

export const PREVIEW_URL_STORAGE_PREFIX = "vector.preview.url.v1:"
// Lovable-style app preview: no chrome by default — Vector finds the running
// dev server on its own and just shows the app. A manual URL lives behind the
// slim top bar. Publishing lives in Vector Cloud, reached from Home.
// 5000 deliberately excluded: macOS AirPlay Receiver listens there by default
// and answers HTTP, so probing it produces a false-positive "dev server found".
export const PREVIEW_PROBE_PORTS = [5173, 3000, 3001, 5174, 4321, 8080, 8000, 4000, 4173, 1420]

export async function probePreviewUrl(candidate: string, timeoutMs = 1200) {
  try {
    await fetch(candidate, { mode: "no-cors", cache: "no-store", signal: AbortSignal.timeout(timeoutMs) })
    return true
  } catch {
    return false
  }
}

// Picking an element and the page's errors, which only the desktop app has; the web build never loads them.
const PreviewInspect = lazy(() => import("@/features/preview-inspect/preview-inspect"))

// The panels on screen for each browser context. A panel closed while its attach was in flight detaches again once
// the attach lands, but not while a newer panel shows that context: the desktop's detach is for the context, not the
// panel, so it would park the browser that panel has just attached.
export const openPanels = new Map<string, number>()

type PreviewPanelProps = {
  sessionKey: string
  contextId: string
  directory?: string
  /** Whether a message of Vector's own is written beside it, for a picked element or an error of the page to go to. */
  composer?: boolean
  onClose: () => void
}

// A panel shows one browser context for its whole life. The session page keeps its side panel mounted when the
// session changes, so a new context gets a new panel: the old one detaches the context it attached, and the new one
// attaches its own, rather than one panel showing a page while its controls drive another.
export function PreviewPanel(props: PreviewPanelProps) {
  return (
    <Show when={props.contextId} keyed>
      {(contextId) => (
        <ContextPreview
          sessionKey={props.sessionKey}
          contextId={contextId}
          directory={props.directory}
          composer={props.composer}
          onClose={props.onClose}
        />
      )}
    </Show>
  )
}

function ContextPreview(props: PreviewPanelProps) {
  const command = useCommand()
  const storageKey = () => `${PREVIEW_URL_STORAGE_PREFIX}${props.sessionKey}`
  const readSavedUrl = () => {
    try {
      return localStorage.getItem(storageKey()) ?? ""
    } catch {
      return ""
    }
  }
  const [url, setUrl] = createSignal("")
  const [draftUrl, setDraftUrl] = createSignal(readSavedUrl())
  const [canGoBack, setCanGoBack] = createSignal(false)
  const [canGoForward, setCanGoForward] = createSignal(false)
  const [loading, setLoading] = createSignal(false)
  const [tools, setTools] = createSignal<HTMLDivElement>()
  let viewportRef: HTMLDivElement | undefined
  let resizeObserver: ResizeObserver | undefined

  const browserApi = () => globalThis.window?.api?.runBrowserAgent

  const viewportBounds = () => {
    const rect = viewportRef?.getBoundingClientRect()
    if (!rect) return
    return { x: rect.x, y: rect.y, width: rect.width, height: rect.height }
  }

  const syncBrowserBounds = () => {
    const bounds = viewportBounds()
    const run = browserApi()
    if (!bounds || !run || !url()) return
    void run({ contextId: props.contextId, command: "setBounds", bounds }).catch(() => undefined)
  }

  const runBrowserCommand = async (input: Omit<BrowserAgentInput, "contextId">) => {
    const run = browserApi()
    if (!run) return undefined
    const report = await run({ ...input, contextId: props.contextId })
    if (report.finalUrl) {
      setUrl(report.finalUrl)
      setDraftUrl(report.finalUrl)
    }
    return report
  }

  // `auto`: the panel opens it by itself, not the user.
  const applyUrl = (next: string, allowExternal = false, focus = false, auto = false) => {
    setLoading(true)
    setUrl(next)
    setDraftUrl(next)
    try {
      localStorage.setItem(storageKey(), next)
    } catch {
      // Local convenience only.
    }
    // Before the page opens, so the first one has its place when it is given the keyboard; and again once drawn.
    syncBrowserBounds()
    requestAnimationFrame(syncBrowserBounds)
    void runBrowserCommand({ command: "openUrl", url: next, allowExternal, focus, auto })
      .catch(() => undefined)
      .finally(() => setLoading(false))
  }

  // A source the Sources tab opened: the user asked for this page, so it may be on any site.
  const [attached, setAttached] = createSignal(false)
  createEffect(() => {
    const request = previewRequest()
    if (!request || request.contextId !== props.contextId || !attached()) return
    setPreviewRequest(undefined)
    applyUrl(request.url, true)
  })

  // Auto-detect the running app: saved URL first, then common dev-server
  // ports. Keeps polling quietly until something is up.
  const ownPort = globalThis.location?.port ?? ""
  const detect = async () => {
    if (url()) return
    const saved = readSavedUrl()
    // A saved URL pointing at Vector's own origin (possible in the web build)
    // would preview the workspace inside itself — ignore it and re-detect.
    const savedIsSelf = (() => {
      try {
        return Boolean(saved) && new URL(saved).origin === globalThis.location?.origin
      } catch {
        return false
      }
    })()
    if (saved && !savedIsSelf && (await probePreviewUrl(saved))) {
      if (!url()) applyUrl(saved, false, false, true)
      return
    }
    const candidates = PREVIEW_PROBE_PORTS.filter((port) => String(port) !== ownPort).map(
      (port) => `http://localhost:${port}`,
    )
    const results = await Promise.all(
      candidates.map(async (candidate) => ({ candidate, ok: await probePreviewUrl(candidate) })),
    )
    if (url()) return
    const hit = selectUnambiguousPreviewUrl(results)
    if (hit) applyUrl(hit, false, false, true)
  }

  let disposed = false
  onMount(() => {
    setOnboardingFlag("preview")
    const run = browserApi()
    if (!run) return
    openPanels.set(props.contextId, (openPanels.get(props.contextId) ?? 0) + 1)
    void run({ contextId: props.contextId, command: "attach" })
      .then(() => {
        // Closed while the attach was in flight: the desktop may have handled the detach first, so detach again.
        if (disposed)
          return openPanels.has(props.contextId)
            ? undefined
            : run({ contextId: props.contextId, command: "detach" }).then(() => undefined)
        setAttached(true)
        return detect()
      })
      .catch(() => undefined)
    resizeObserver = new ResizeObserver(() => syncBrowserBounds())
    if (viewportRef) resizeObserver.observe(viewportRef)
    const removePageListener = globalThis.window?.api?.onBrowserAgentPageEvent?.((event) => {
      if (event.contextId !== props.contextId) return
      setCanGoBack(event.canGoBack)
      setCanGoForward(event.canGoForward)
      setLoading(event.loading)
      if (event.url) {
        setUrl(event.url)
        setDraftUrl(event.url)
        try {
          localStorage.setItem(storageKey(), event.url)
        } catch {
          // Local convenience only.
        }
      }
      requestAnimationFrame(syncBrowserBounds)
    })
    const removeZoomListener = globalThis.window?.api?.onZoomFactorChanged?.(() => syncBrowserBounds())
    const detectionTimer = setInterval(() => void detect(), 2_500)
    onCleanup(() => {
      disposed = true
      openPanels.set(props.contextId, (openPanels.get(props.contextId) ?? 1) - 1)
      if (openPanels.get(props.contextId) === 0) openPanels.delete(props.contextId)
      clearInterval(detectionTimer)
      resizeObserver?.disconnect()
      removePageListener?.()
      removeZoomListener?.()
      void run({ contextId: props.contextId, command: "detach" }).catch(() => undefined)
    })
  })

  createEffect(() => {
    if (!url()) return
    requestAnimationFrame(syncBrowserBounds)
  })

  return (
    <div
      data-vector-browser-panel
      class="flex h-full min-h-0 flex-col bg-[color-mix(in_srgb,var(--vx-stage,#242428)_88%,transparent)] text-white backdrop-blur-xl"
    >
      <div class="flex h-11 shrink-0 items-center gap-1.5 border-b border-[color:var(--vx-line)] bg-[color-mix(in_srgb,var(--vx-surface,#232228)_94%,transparent)] px-2">
        <button
          type="button"
          aria-label="Go back"
          title="Go back"
          disabled={!canGoBack()}
          class="grid size-7 shrink-0 place-items-center rounded-[8px] text-white/55 transition hover:bg-white/[0.07] hover:text-white disabled:pointer-events-none disabled:opacity-25 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[rgba(147,116,236,0.55)]"
          onClick={() => void runBrowserCommand({ command: "goBack" }).catch(() => undefined)}
        >
          <svg viewBox="0 0 16 16" class="size-3.5" aria-hidden="true">
            <path
              d="m9.75 3.5-4.5 4.5 4.5 4.5"
              fill="none"
              stroke="currentColor"
              stroke-width="1.35"
              stroke-linecap="round"
              stroke-linejoin="round"
            />
          </svg>
        </button>
        <button
          data-vector-browser-forward
          type="button"
          aria-label="Go forward"
          title="Go forward"
          disabled={!canGoForward()}
          class="grid size-7 shrink-0 place-items-center rounded-[8px] text-white/55 transition hover:bg-white/[0.07] hover:text-white disabled:pointer-events-none disabled:opacity-25 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[rgba(147,116,236,0.55)]"
          onClick={() => void runBrowserCommand({ command: "goForward" }).catch(() => undefined)}
        >
          <svg viewBox="0 0 16 16" class="size-3.5" aria-hidden="true">
            <path
              d="m6.25 3.5 4.5 4.5-4.5 4.5"
              fill="none"
              stroke="currentColor"
              stroke-width="1.35"
              stroke-linecap="round"
              stroke-linejoin="round"
            />
          </svg>
        </button>
        <button
          type="button"
          aria-label="Reload page"
          title="Reload page"
          disabled={!url()}
          class="grid size-7 shrink-0 place-items-center rounded-[8px] text-white/55 transition hover:bg-white/[0.07] hover:text-white disabled:pointer-events-none disabled:opacity-25 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[rgba(147,116,236,0.55)]"
          onClick={() => void runBrowserCommand({ command: "reload" }).catch(() => undefined)}
        >
          <svg viewBox="0 0 16 16" class={`size-3.5 ${loading() ? "motion-safe:animate-spin" : ""}`} aria-hidden="true">
            <path
              d="M12.5 5.25V2.8m0 0h-2.45m2.45 0-1.3 1.3A4.75 4.75 0 1 0 12.5 8"
              fill="none"
              stroke="currentColor"
              stroke-width="1.25"
              stroke-linecap="round"
              stroke-linejoin="round"
            />
          </svg>
        </button>

        <form
          class="mx-1 flex h-8 min-w-0 flex-1 items-center rounded-[9px] border border-[color:var(--vx-line)] bg-black/25 px-2.5 transition focus-within:border-[rgba(147,116,236,0.5)] focus-within:bg-black/35 focus-within:ring-2 focus-within:ring-[rgba(147,116,236,0.16)]"
          onSubmit={(event) => {
            event.preventDefault()
            applyUrl(resolveBrowserAddress(draftUrl()), true, true)
            event.currentTarget.querySelector("input")?.blur()
          }}
        >
          <span
            class={`mr-2 size-1.5 shrink-0 rounded-full ${url() ? "bg-emerald-400" : "motion-safe:animate-pulse bg-white/30"}`}
          />
          <input
            type="text"
            aria-label="Browser address"
            class="min-w-0 flex-1 bg-transparent text-[12px] text-white/80 outline-none placeholder:text-white/30"
            value={draftUrl()}
            placeholder="Search Google or type a URL"
            spellcheck={false}
            autocomplete="off"
            onFocus={(event) => event.currentTarget.select()}
            onInput={(event) => setDraftUrl(event.currentTarget.value)}
            onKeyDown={(event) => {
              if (event.key !== "Escape") return
              setDraftUrl(url())
              event.currentTarget.blur()
            }}
          />
          <button
            type="submit"
            aria-label="Open URL"
            title="Open URL"
            class="ml-1 grid size-6 shrink-0 place-items-center rounded-[7px] text-white/35 transition hover:bg-white/[0.07] hover:text-white/80 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[rgba(147,116,236,0.55)]"
          >
            <svg viewBox="0 0 16 16" class="size-3.5" aria-hidden="true">
              <path
                d="M3.5 8h9M9 4.5 12.5 8 9 11.5"
                fill="none"
                stroke="currentColor"
                stroke-width="1.25"
                stroke-linecap="round"
                stroke-linejoin="round"
              />
            </svg>
          </button>
        </form>

        <div ref={setTools} class="flex shrink-0 items-center gap-1 empty:hidden" />
        <div data-vector-browser-secondary class="flex shrink-0 items-center gap-1">
          <button
            type="button"
            aria-label="Toggle Vector sidebar"
            title="Toggle Vector sidebar"
            class="grid size-7 place-items-center rounded-[8px] text-white/50 transition hover:bg-white/[0.07] hover:text-white focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[rgba(147,116,236,0.55)]"
            onClick={() => command.trigger("vector.navigation.toggle")}
          >
            <svg viewBox="0 0 16 16" class="size-3.5" aria-hidden="true">
              <rect
                x="2.25"
                y="2.5"
                width="11.5"
                height="11"
                rx="1.75"
                fill="none"
                stroke="currentColor"
                stroke-width="1.15"
              />
              <path d="M6 2.75v10.5" fill="none" stroke="currentColor" stroke-width="1.15" />
            </svg>
          </button>
          <Show when={url()}>
            <button
              type="button"
              aria-label="Open in system browser"
              title="Open in system browser"
              class="grid size-7 place-items-center rounded-[8px] text-white/50 transition hover:bg-white/[0.07] hover:text-white focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[rgba(147,116,236,0.55)]"
              onClick={() => {
                const target = url()
                if (!target) return
                const desktop = (globalThis.window as unknown as { api?: { openLink?: (value: string) => void } })?.api
                  ?.openLink
                if (desktop) {
                  desktop(target)
                  return
                }
                const opened = globalThis.window?.open(target, "_blank")
                if (opened) {
                  opened.opener = null
                  return
                }
                showToast({ title: "Could not open browser", description: "Allow pop-ups and try again." })
              }}
            >
              <svg viewBox="0 0 16 16" class="size-3.5" aria-hidden="true">
                <path
                  d="M6.5 3.5H3.75A1.25 1.25 0 0 0 2.5 4.75v7.5a1.25 1.25 0 0 0 1.25 1.25h7.5a1.25 1.25 0 0 0 1.25-1.25V9.5M9.5 2.75h3.75V6.5M13 3 7.75 8.25"
                  fill="none"
                  stroke="currentColor"
                  stroke-width="1.25"
                  stroke-linecap="round"
                  stroke-linejoin="round"
                />
              </svg>
            </button>
          </Show>
        </div>
      </div>

      <Show when={props.composer && previewInspectApi()}>
        <Suspense>
          <PreviewInspect contextId={props.contextId} directory={props.directory} url={url()} tools={tools()} />
        </Suspense>
      </Show>

      <div class="relative flex min-h-0 flex-1 bg-[var(--vx-stage,#242428)]">
        <div ref={viewportRef} class="relative min-w-0 flex-1 overflow-hidden bg-[#242428]">
          <Show when={!url()}>
            <div class="flex h-full flex-col items-center justify-center gap-3 px-8 text-center">
              <img
                src="/vector-logo.png"
                alt=""
                class="size-11 motion-safe:animate-pulse rounded-[12px] object-cover opacity-80"
                draggable={false}
              />
              <div class="text-[15px] font-semibold text-white">Waiting for your app</div>
              <div class="max-w-sm text-[12.5px] leading-6 text-white/50">
                Start your app and Vector will attach its controlled browser here automatically.
              </div>
              <Show when={!browserApi()}>
                <div class="max-w-sm text-[12px] leading-5 text-amber-200/70">
                  The controlled browser is available in the Vector desktop app.
                </div>
              </Show>
            </div>
          </Show>
        </div>
      </div>
    </div>
  )
}
