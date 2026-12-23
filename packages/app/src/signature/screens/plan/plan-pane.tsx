// The Plan pane (Plan board): the steps Vector wrote, read and commented on here, edited here, approved here, and
// followed here while they run. What the plan is comes from the conversation (use-plan.ts); what the buttons do is in
// plan-actions.ts. The agent's words are always drawn as text.
import { Plan } from "@vectordevai/core/session/plan"
import { getFilename } from "@vectordevai/core/util/path"
import type { SessionPlan } from "@vectordevai/schema/session-plan"
import { VxsButton } from "@vectordevai/ui/signature/recipes/button"
import { VxsIconButton } from "@vectordevai/ui/signature/recipes/icon-button"
import {
  VxsMenu,
  VxsMenuContent,
  VxsMenuItem,
  VxsMenuSeparator,
  VxsMenuSub,
  VxsMenuSubContent,
  VxsMenuSubTrigger,
  VxsMenuTrigger,
} from "@vectordevai/ui/signature/recipes/menu"
import { VxsIcon } from "@vectordevai/ui/signature/icon"
import { createEffect, createMemo, createSignal, For, Match, on, onCleanup, onMount, Show, Switch, type Accessor } from "solid-js"
import { useGlobal } from "@/context/global"
import { useLocal } from "@/context/local"
import { useServer } from "@/context/server"
import { useSync } from "@/context/sync"
import { showToast } from "@/utils/toast"
import { useFrameContext } from "../../frame/frame-context"
import { usePlanActions } from "./plan-actions"
import { PlanEdit } from "./plan-edit"
import { PlanFooter } from "./plan-footer"
import { DiamondGlyph, DoneGlyph, MoreGlyph, OpenFileGlyph, OrbitGlyph, StopGlyph } from "./plan-glyphs"
import { usePlanLinks } from "./plan-links"
import { alsoChanged, stepLook } from "./plan-model"
import { PlanSkeletonStep, PlanStep } from "./plan-step"
import { usePlan, type PlanSession } from "./use-plan"
import { usePlanDrafts } from "./use-plan-drafts"

// The bars of the two unwritten steps, as wide as the board draws them.
const SKELETONS: readonly (readonly [string, string])[] = [
  ["62%", "84%"],
  ["48%", "70%"],
]

export function PlanPane(props: { session: Accessor<PlanSession | undefined> }) {
  // Everything in the pane belongs to one session.
  return (
    <Show when={props.session()?.id} keyed>
      {(id) => <SessionPlanPane id={id} directory={props.session()?.directory ?? ""} />}
    </Show>
  )
}

function SessionPlanPane(props: { id: string; directory: string }) {
  const ctx = useFrameContext()
  const sync = useSync()
  const local = useLocal()
  const global = useGlobal()
  const server = useServer()
  const session = createMemo(() => ({ id: props.id, directory: props.directory }))
  const plan = usePlan(session)
  const actions = usePlanActions(plan)
  const drafts = usePlanDrafts(props.id, plan, actions)
  const links = usePlanLinks(session)
  const view = plan.view
  const [older, setOlder] = createSignal<string>()
  let root: HTMLDivElement | undefined
  let body: HTMLDivElement | undefined
  let footer: HTMLDivElement | undefined

  const earlier = () => view().versions.slice(0, -1)
  const viewing = createMemo(() => {
    const index = earlier().findIndex((item) => item.version === older())
    return index < 0 ? undefined : { number: index + 1, plan: earlier()[index]!.plan }
  })
  const drafting = () => view().state === "drafting" && !viewing() && !drafts.editing()
  const shown = () => viewing()?.plan ?? view().plan
  // While Vector writes, only what is known is drawn: the person's request, and steps with no words yet.
  const request = createMemo(() => {
    const id = view().request
    if (!drafting() || !id) return undefined
    return sync().data.part[id]?.flatMap((part) => (part.type === "text" && !part.synthetic ? [part.text] : [])).at(0)
  })
  const title = () => {
    if (drafting()) return view().plan?.title ?? sync().session.get(props.id)?.title ?? ctx.t("vxs.plan.title")
    if (plan.loading() || view().state === "empty") return ctx.t("vxs.plan.title")
    return shown()?.title ?? ctx.t("vxs.plan.title")
  }
  const goal = () => (drafting() ? request() : shown()?.goal)
  const at = () => (view().plan?.steps.findIndex((step) => step.id === view().current) ?? -1) + 1
  const file = () => links.planFile(view().file)

  const count = (key: "vxs.plan.meta.steps" | "vxs.plan.meta.touches", number: number) =>
    ctx.t(`${key}.${number === 1 ? "one" : "other"}`, { count: number })
  // The model that wrote the plan, or that is writing it.
  const model = createMemo(() => {
    const messages = sync().data.message[props.id] ?? []
    const written = view().versions.map((item) => item.messageID)
    const writer = messages.findLast((message) => message.role === "assistant" && written.includes(message.id))
    const asked = messages.find((message) => message.id === view().request)
    const id =
      writer?.role === "assistant" && !drafting()
        ? { id: writer.modelID, provider: writer.providerID }
        : asked?.role === "user" && { id: asked.model.modelID, provider: asked.model.providerID }
    if (!id) return undefined
    return local.model.list().find((item) => item.id === id.id && item.provider.id === id.provider)?.name ?? id.id
  })
  const meta = () => {
    const held = drafting() ? undefined : shown()
    const files = held ? Plan.files(held).length : 0
    return [
      ...(held ? [count("vxs.plan.meta.steps", held.steps.length)] : []),
      ...(files > 0 ? [count("vxs.plan.meta.touches", files)] : []),
      ...(model() ? [model()] : []),
      ctx.t("vxs.plan.meta.mode"),
    ].join(" · ")
  }

  const offline = () =>
    global.servers.health[server.key]?.healthy === false ? ctx.t("vxs.plan.footer.offline") : undefined
  const noModel = () =>
    sync().data.provider_loaded && !local.model.current() ? ctx.t("vxs.plan.footer.noModel") : undefined

  // A button that leaves with its state would drop the keyboard on the page. The footer takes it over.
  let focused: Element | undefined
  const watch = (event: FocusEvent) => (focused = event.target instanceof Element ? event.target : undefined)
  const release = () => {
    const last = focused
    queueMicrotask(() => {
      if (focused === last && last?.isConnected && document.activeElement !== last) focused = undefined
    })
  }
  createEffect(
    on([() => view().state, viewing, drafts.editing], () => {
      queueMicrotask(() => {
        if (!focused || focused.isConnected || document.activeElement !== document.body) return
        focused = undefined
        const target = footer?.isConnected ? footer : root
        target?.focus({ preventScroll: true })
      })
    }, { defer: true }),
  )
  const focus = (selector: string) =>
    queueMicrotask(() => root?.querySelector<HTMLElement>(selector)?.focus({ preventScroll: true }))
  const closeNote = (step: string) => {
    drafts.closeNote()
    focus(`[data-step="${CSS.escape(step)}"] [data-slot="add-comment"]`)
  }

  const copy = () => {
    const held = shown()
    if (!held) return
    void navigator.clipboard
      .writeText(Plan.markdown(held))
      .then(() => showToast({ title: ctx.t("vxs.plan.copied"), variant: "success" }))
  }

  const canComment = () => !viewing() && (view().state === "ready" || view().state === "running")
  const steps = () => shown()?.steps ?? []

  return (
    <div ref={root} data-vxs-screen="plan" data-state={view().state} tabIndex={-1} onFocusIn={watch} onFocusOut={release}>
      <div data-part="toolbar">
        <span data-slot="title" data-empty={view().state === "empty" ? "" : undefined} title={title()}>
          {title()}
        </span>
        <Show when={!plan.loading() && !viewing() && view().state !== "empty"}>
          <span role="status" data-slot="chip">
            <Switch>
              <Match when={view().state === "drafting"}>
                <span aria-hidden="true" data-tone="running">
                  <OrbitGlyph size={10} />
                </span>
                {ctx.t("vxs.plan.chip.drafting")}
              </Match>
              <Match when={view().state === "ready"}>
                <span aria-hidden="true" data-tone="needs">
                  <DiamondGlyph />
                </span>
                {ctx.t("vxs.plan.chip.ready")}
              </Match>
              <Match when={view().state === "running"}>
                <span aria-hidden="true" data-tone="running">
                  <OrbitGlyph size={10} />
                </span>
                {ctx.t("vxs.plan.chip.running", { step: at(), total: view().plan?.steps.length ?? 0 })}
              </Match>
              <Match when={view().state === "done"}>
                <span aria-hidden="true" data-tone="done">
                  <DoneGlyph size={10} />
                </span>
                {ctx.t("vxs.plan.chip.done")}
              </Match>
              <Match when={view().state === "stopped"}>
                <span aria-hidden="true">
                  <StopGlyph size={10} />
                </span>
                {ctx.t("vxs.plan.chip.stopped")}
              </Match>
            </Switch>
          </span>
        </Show>
        <Show when={view().state !== "empty" && file()}>
          {(path) => (
            <VxsIconButton
              label={ctx.t("vxs.plan.open.file")}
              title={ctx.t("vxs.plan.open.fileAt", { file: path() })}
              onClick={() => links.openFile(path())}
            >
              <OpenFileGlyph />
            </VxsIconButton>
          )}
        </Show>
        <Show when={view().state !== "empty" && view().plan}>
          <VxsMenu placement="bottom-end" gutter={6}>
            <VxsMenuTrigger
              as={VxsIconButton}
              data-slot="more"
              label={ctx.t("vxs.plan.more")}
              title={ctx.t("vxs.plan.more")}
            >
              <MoreGlyph />
            </VxsMenuTrigger>
            <VxsMenuContent width={220} label={ctx.t("vxs.plan.more")} data-vxs-plan-surface="">
              <VxsMenuItem onSelect={copy}>{ctx.t("vxs.plan.more.copy")}</VxsMenuItem>
              <Show when={file()}>
                {(path) => (
                  <VxsMenuItem onSelect={() => links.openFile(path())}>{ctx.t("vxs.plan.more.editor")}</VxsMenuItem>
                )}
              </Show>
              <Show
                when={earlier().length > 0}
                fallback={<VxsMenuItem disabled>{ctx.t("vxs.plan.more.versions")}</VxsMenuItem>}
              >
                <VxsMenuSub>
                  <VxsMenuSubTrigger>{ctx.t("vxs.plan.more.versions")}</VxsMenuSubTrigger>
                  <VxsMenuSubContent width={180} label={ctx.t("vxs.plan.more.versions")} data-vxs-plan-surface="">
                    <For each={earlier().map((item, index) => ({ id: item.version, number: index + 1 })).reverse()}>
                      {(item) => (
                        <VxsMenuItem onSelect={() => setOlder(item.id)}>
                          {ctx.t("vxs.plan.more.version", { number: item.number })}
                        </VxsMenuItem>
                      )}
                    </For>
                  </VxsMenuSubContent>
                </VxsMenuSub>
              </Show>
              <VxsMenuSeparator />
              <VxsMenuItem danger disabled={!!offline()} onSelect={() => void actions.discard()}>
                {ctx.t("vxs.plan.more.discard")}
              </VxsMenuItem>
            </VxsMenuContent>
          </VxsMenu>
        </Show>
      </div>

      <Show when={!viewing() && (view().state === "running" || view().state === "done")}>
        <div
          role="progressbar"
          aria-label={ctx.t("vxs.plan.progress.label")}
          aria-valuemin={0}
          aria-valuemax={steps().length}
          aria-valuenow={Plan.done(view())}
          aria-valuetext={ctx.t("vxs.plan.progress", { done: Plan.done(view()), total: steps().length })}
          data-part="progress"
          data-done={view().state === "done" ? "" : undefined}
        >
          <div style={{ width: `${(Plan.done(view()) / Math.max(1, steps().length)) * 100}%` }} />
        </div>
      </Show>

      <div ref={body} data-part="body">
        <Switch>
          <Match when={plan.loading()}>
            <ol role="list" data-slot="steps" aria-busy="true" aria-label={ctx.t("vxs.plan.steps")}>
              <For each={SKELETONS}>{(widths, index) => <PlanSkeletonStep number={index() + 1} widths={widths} />}</For>
            </ol>
          </Match>
          <Match when={view().state === "empty"}>
            <div data-part="empty">
              <span aria-hidden="true">
                <VxsIcon name="checklist" size={20} />
              </span>
              <div data-slot="title">{ctx.t("vxs.plan.empty.title")}</div>
              <div data-slot="about">{ctx.t("vxs.plan.empty.body")}</div>
              <VxsButton onClick={actions.planNext}>{ctx.t("vxs.plan.empty.next")}</VxsButton>
            </div>
          </Match>
          <Match when={true}>
            <div data-slot="meta">{meta()}</div>
            <Show when={goal()}>
              {(text) => (
                <>
                  <h3 data-slot="label">{ctx.t("vxs.plan.goal")}</h3>
                  <Goal text={text()} />
                </>
              )}
            </Show>
            <h3 data-slot="label" id="vxs-plan-steps">
              {ctx.t("vxs.plan.steps")}
            </h3>
            <Show
              when={!viewing() && drafts.editing()}
              fallback={
                <ol role="list" data-slot="steps" aria-labelledby="vxs-plan-steps" aria-busy={drafting() ? true : undefined}>
                  <Show
                    when={!drafting()}
                    fallback={
                      <For each={SKELETONS}>{(widths, index) => <PlanSkeletonStep number={index() + 1} widths={widths} />}</For>
                    }
                  >
                    {/* Keyed by id: the plan is read again on every streamed word, and a row must not lose its focus. */}
                    <For each={steps().map((step) => step.id)}>
                      {(id) => {
                        const step = createMemo<SessionPlan.Step>(
                          (last) => steps().find((item) => item.id === id) ?? last,
                          steps().find((item) => item.id === id)!,
                        )
                        const note = () => drafts.note()
                        return (
                          <PlanStep
                            step={step()}
                            number={steps().findIndex((item) => item.id === id) + 1}
                            look={viewing() ? "pending" : stepLook(view(), id)}
                            reached={view().reached[id]}
                            editing={plan.editing()}
                            comment={viewing() ? undefined : plan.comments()[id]}
                            canComment={canComment()}
                            draft={note()?.step === id ? note()?.text : undefined}
                            onOpenFile={links.changes}
                            onOpenNote={() => drafts.openNote(id)}
                            onTypeNote={drafts.typeNote}
                            onSaveNote={() => {
                              actions.comment(step(), note()?.text ?? "")
                              closeNote(id)
                            }}
                            onCancelNote={() => closeNote(id)}
                            onDeleteNote={() => {
                              actions.comment(step(), "")
                              closeNote(id)
                            }}
                          />
                        )
                      }}
                    </For>
                  </Show>
                </ol>
              }
            >
              <PlanEdit drafts={drafts} scroller={() => body} />
            </Show>
            <Show when={!viewing() && view().state === "done" && alsoChanged(view()).length > 0}>
              <div data-slot="also">
                {ctx.t("vxs.plan.changed", { files: "" })}
                <For each={alsoChanged(view())}>
                  {(path, index) => (
                    <>
                      {index() > 0 ? ", " : ""}
                      <span title={path}>{getFilename(path)}</span>
                    </>
                  )}
                </For>
              </div>
            </Show>
          </Match>
        </Switch>
      </div>

      <Show when={!plan.loading() && view().state !== "empty"}>
        <div ref={footer} data-part="footer" tabIndex={-1}>
          <PlanFooter
            plan={plan}
            actions={actions}
            drafts={drafts}
            offline={offline()}
            noModel={noModel()}
            viewing={viewing()?.number}
            onLatest={() => {
              setOlder(undefined)
              focus('[data-slot="more"]')
            }}
            onStartEdit={() => {
              drafts.start()
              focus("[data-editing]")
            }}
            onEndEdit={() => {
              drafts.cancel()
              focus('[data-plan-action="edit"]')
            }}
            onSaveEdit={() =>
              void drafts.save().then((saved) => {
                if (saved) return focus('[data-plan-action="edit"]')
                if (drafts.newer()) return focus('[data-plan-action="cancel"]')
                const wrong = drafts.problem()?.step
                if (wrong) focus(`[data-step="${CSS.escape(wrong)}"] [data-slot="title-field"]`)
              })
            }
            onShowInChat={links.message}
            onReview={() => links.changes()}
          />
        </div>
      </Show>
    </div>
  )
}

/** The request, three lines of it until the person asks for the rest. */
function Goal(props: { text: string }) {
  const ctx = useFrameContext()
  const [open, setOpen] = createSignal(false)
  const [long, setLong] = createSignal(false)
  let text: HTMLDivElement | undefined
  const measure = () => {
    if (text && !open()) setLong(text.scrollHeight > text.clientHeight + 1)
  }
  onMount(() => {
    if (!text) return
    const observer = new ResizeObserver(measure)
    observer.observe(text)
    onCleanup(() => observer.disconnect())
  })
  createEffect(on(() => props.text, measure))
  return (
    <>
      <div ref={text} data-slot="goal" data-open={open() ? "" : undefined}>
        {props.text}
      </div>
      <Show when={long()}>
        <button type="button" data-component="vxs-plan-goal" aria-expanded={open()} onClick={() => setOpen((value) => !value)}>
          {ctx.t(open() ? "vxs.plan.goal.less" : "vxs.plan.goal.more")}
        </button>
      </Show>
    </>
  )
}
