// The Help drawer (More board, menu=help): the help assistant with the Free models card, and the documentation it
// answers from. It lies over the right of the main column and leaves the rest of the app in use, so it is a landmark
// and not a dialog: anything marked as a dialog takes Escape from the panels and pages beside it. Questions, answers
// and their limits are today's (features/help).
import { Tabs } from "@kobalte/core/tabs"
import { useParams, useSearchParams } from "@solidjs/router"
import { VxsButton } from "@vectordevai/ui/signature/recipes/button"
import { createEffect, createMemo, createSignal, createUniqueId, For, on, Show } from "solid-js"
import { useGlobal } from "@/context/global"
import { usePlatform } from "@/context/platform"
import { resolveRouteServer, useServer } from "@/context/server"
import { useTabs } from "@/context/tabs"
import { decode64 } from "@/utils/base64"
import { useFrameContext } from "../frame/frame-context"
import { closeSignatureOverlay } from "../frame/overlays"
import { defineOverlay, type OverlayProps } from "../registry/overlays"
import { hideBrowserPages, returnFocus, takeFocus } from "../screens/dialogs/borrow"
import { askHelp, conversation, retentionHold, setHelpDraft } from "../screens/help-drawer/conversation"
import { contextFor, drawerDocs } from "../screens/help-drawer/docs"
import { FreeModels } from "../screens/help-drawer/free-models"

const SITE = "https://vectordev.ai/docs"
const SUGGESTIONS = ["vxs.help.suggest.parallel", "vxs.help.suggest.editor", "vxs.help.suggest.provider"] as const

// From inside the drawer Escape closes the drawer and nothing else. The side panel takes Escape on the window ahead of
// everything (session-side-panel.tsx); this listener is there first, since the module loads before any panel is drawn.
globalThis.window?.addEventListener(
  "keydown",
  (event) => {
    if (event.key !== "Escape" || event.defaultPrevented) return
    if (!(event.target instanceof Element) || !event.target.closest("[data-vxs-help]")) return
    event.stopImmediatePropagation()
    // It takes back an input method's word: nobody else's, and not yet the drawer's.
    if (event.isComposing) return
    event.preventDefault()
    closeSignatureOverlay("help-drawer")
  },
  { capture: true },
)

function HelpDrawer(props: OverlayProps) {
  const ctx = useFrameContext()
  const platform = usePlatform()
  const global = useGlobal()
  const server = useServer()
  const tabs = useTabs()
  const params = useParams<{ serverKey?: string }>()
  const [search] = useSearchParams<{ draftId?: string }>()
  const id = createUniqueId()
  const docs = createMemo(() => drawerDocs(ctx))
  const [opened, setOpened] = createSignal<string>()
  let drawer: HTMLElement | undefined
  let field: HTMLTextAreaElement | undefined
  let scroller: HTMLDivElement | undefined
  returnFocus(() => drawer)
  takeFocus(() => field)
  hideBrowserPages()

  // The server of the session or the draft on screen: the sidebar opens another server's without connecting to it.
  const shown = () => {
    if (params.serverKey) return [resolveRouteServer(global.servers.list(), decode64(params.serverKey))]
    return tabs.store
      .filter((tab) => tab.type === "draft" && tab.draftID === search.draftId)
      .map((tab) => resolveRouteServer(global.servers.list(), tab.server))
  }
  const engines = () => [
    ...new Set([server.current, ...shown()].map((item) => item && global.ensureServerCtx(item).sdk.client)),
  ]

  const ask = (question: string) => {
    if (!question.trim() || conversation.busy) return
    void askHelp({
      question,
      context: contextFor(question, docs()),
      hold: retentionHold(engines, ctx.t("vxs.help.unread")),
      noAnswer: ctx.t("vxs.help.noAnswer"),
    })
    // The suggestion that was pressed is gone, and the send button is off until the answer is there.
    field?.focus({ preventScroll: true })
  }

  createEffect(
    on([() => conversation.turns.length, () => conversation.busy, () => conversation.error], () => {
      if (scroller && conversation.turns.length > 0) scroller.scrollTop = scroller.scrollHeight
    }),
  )

  return (
    <aside
      ref={drawer}
      aria-labelledby={`${id}-title`}
      aria-describedby={`${id}-about`}
      data-vxs-help
      data-find-scope
      data-prevent-autofocus
      tabIndex={-1}
    >
      <div data-part="header">
        <div data-part="titles">
          <h2 id={`${id}-title`}>{ctx.t("vxs.help.title")}</h2>
          <p id={`${id}-about`}>{ctx.t("vxs.help.description")}</p>
        </div>
        <button
          type="button"
          data-vxs="dialog-close"
          aria-label={ctx.t("vxs.help.close")}
          title={ctx.t("vxs.help.closeTip")}
          onClick={() => props.close()}
        >
          <svg width="14" height="14" viewBox="0 0 24 24" aria-hidden="true">
            <path d="M6.5 6.5l11 11M17.5 6.5l-11 11" />
          </svg>
        </button>
      </div>
      <Tabs data-part="tabs" defaultValue="assistant">
        <Tabs.List data-part="tablist" aria-label={ctx.t("vxs.help.title")}>
          <Tabs.Trigger data-part="tab" value="assistant">
            {ctx.t("vxs.help.assistant")}
          </Tabs.Trigger>
          <Tabs.Trigger data-part="tab" value="docs">
            {ctx.t("vxs.help.docs")}
          </Tabs.Trigger>
        </Tabs.List>
        <Tabs.Content data-part="page" value="assistant" forceMount>
          <div data-part="scroll" ref={scroller}>
            <FreeModels />
            <p data-part="intro">{ctx.t("vxs.help.intro")}</p>
            <Show when={conversation.turns.length === 0}>
              <For each={SUGGESTIONS}>
                {(key) => (
                  <button type="button" data-part="suggestion" onClick={() => ask(ctx.t(key))}>
                    {ctx.t(key)}
                  </button>
                )}
              </For>
            </Show>
            <div role="log" aria-label={ctx.t("vxs.help.conversation")}>
              <For each={conversation.turns}>
                {(turn) => (
                  <div data-part="turn" data-role={turn.role}>
                    {turn.content}
                  </div>
                )}
              </For>
              <Show when={conversation.busy}>
                <div data-part="turn" data-role="assistant">
                  {ctx.t("vxs.help.thinking")}
                </div>
              </Show>
            </div>
            <Show when={conversation.error}>
              {(error) => (
                <p data-part="error" role="alert">
                  {error()}
                </p>
              )}
            </Show>
          </div>
          <div data-part="ask">
            <div data-part="box">
              <textarea
                ref={field}
                rows={2}
                aria-label={ctx.t("vxs.help.field")}
                placeholder={ctx.t("vxs.help.placeholder")}
                value={conversation.draft}
                onInput={(event) => setHelpDraft(event.currentTarget.value)}
                onKeyDown={(event) => {
                  // An Enter that ends an input method's word is not a question.
                  if (event.key !== "Enter" || event.shiftKey || event.isComposing) return
                  event.preventDefault()
                  ask(conversation.draft)
                }}
              />
              <button
                type="button"
                data-part="send"
                aria-label={ctx.t("vxs.help.ask")}
                title={ctx.t("vxs.help.askTip")}
                disabled={!conversation.draft.trim() || conversation.busy}
                onClick={() => ask(conversation.draft)}
              >
                <svg width="14" height="14" viewBox="0 0 24 24" aria-hidden="true">
                  <path d="M12 19V5.5M6.5 11L12 5.5l5.5 5.5" />
                </svg>
              </button>
            </div>
          </div>
        </Tabs.Content>
        <Tabs.Content data-part="page" value="docs" forceMount>
          <div data-part="scroll">
            <For each={docs()}>
              {(doc) => (
                <div data-part="doc">
                  <button
                    type="button"
                    aria-expanded={opened() === doc.id}
                    onClick={() => setOpened((current) => (current === doc.id ? undefined : doc.id))}
                  >
                    <span data-part="doc-title">{doc.title}</span>
                    <span data-part="kicker">{doc.kicker}</span>
                  </button>
                  <Show when={opened() === doc.id}>
                    <div data-part="doc-body">
                      <p data-part="where">{doc.where}</p>
                      <p>{doc.body}</p>
                      <Show when={doc.tip}>
                        <p>{doc.tip}</p>
                      </Show>
                    </div>
                  </Show>
                </div>
              )}
            </For>
            <VxsButton
              kind="ghost"
              size={24}
              data-part="site"
              title={ctx.t("vxs.help.siteTip")}
              onClick={() => platform.openLink(SITE)}
            >
              {ctx.t("vxs.help.site")}
              <svg width="12" height="12" viewBox="0 0 24 24" aria-hidden="true">
                <path d="M13.5 4.5h6v6M19.5 4.5l-8 8M17.5 14v3.5a2 2 0 0 1-2 2h-9a2 2 0 0 1-2-2v-9a2 2 0 0 1 2-2H10" />
              </svg>
            </VxsButton>
          </div>
        </Tabs.Content>
      </Tabs>
    </aside>
  )
}

export default defineOverlay({ id: "help-drawer", component: HelpDrawer })
