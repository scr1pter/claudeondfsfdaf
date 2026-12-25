// Settings › Repository trust (U40B, the Settings-More board's page=trust). One card for the repository used last, and
// one more for the open session's folder when the engine trusts that one apart from it. The engine's answers and what
// the buttons do are today's page's (components/settings-v2/use-repository-trust.ts); this file only draws them.
import { VxsButton } from "@vectordevai/ui/signature/recipes/button"
import { showVxsToast } from "@vectordevai/ui/signature/recipes/toast"
import { getFilename } from "@vectordevai/core/util/path"
import { createEffect, createSignal, For, Show } from "solid-js"
import { projectTrustSummary } from "@/components/settings-v2/project-trust-model"
import { useTrustEntry, useTrustFolders, type TrustEntry } from "@/components/settings-v2/use-repository-trust"
import { useServerSync } from "@/context/server-sync"
import { homePath } from "../../composer/home-path"
import { useFrameContext } from "../../frame/frame-context"
import { useShellBridge } from "../../frame/shell-bridge"
import type { VxsKey } from "../../i18n"
import { SettingsCard, SettingsPage, SettingsStatus } from "../parts"
import { useSettingsRepository, useTaskDirectory } from "../page-data"
import { HOME } from "./keep-focus"
import "./trust.css"

/** Today's sentences are written with straight apostrophes. */
const curly = (text: string) => text.replaceAll("'", "’")

const DOUBLE_CLICK_MS = 600

const TONES = { trusted: "ready", untrusted: "needs", unknown: "off", pure: "off", none: "off" } as const

export default function TrustPage() {
  const ctx = useFrameContext()
  const bridge = useShellBridge()
  const repository = useSettingsRepository()
  const directory = useTaskDirectory()
  const { folders, entries, current } = useTrustFolders({
    get repositoryPath() {
      return repository()
    },
    get sessionDirectory() {
      return directory()
    },
  })
  let root: HTMLDivElement | undefined
  const name = () => getFilename(folders()[0]?.path)

  // An answer that took reads every folder again, which draws the cards anew: the focus follows to the same card.
  const [settled, setSettled] = createSignal<string>()
  // The opposite button then stands in the same place, where the second click of a double click would undo the first.
  // The keyboard's presses, which carry no click count, are never held back.
  let answered = 0
  const tooSoon = (event: MouseEvent) => event.detail > 0 && (!!settled() || Date.now() - answered < DOUBLE_CLICK_MS)
  createEffect(() => {
    const path = settled()
    if (!path || entries.loading) return
    setSettled(undefined)
    answered = Date.now()
    setTimeout(() => {
      // Settings may already have rested the focus on a heading (keep-focus.ts), as the button that had it went away.
      const held = document.activeElement
      if (held && held !== document.body && !held.matches(HOME)) return
      const card = [...(root?.querySelectorAll<HTMLElement>("[data-workspace]") ?? [])].find(
        (item) => item.dataset.workspace === path,
      )
      const target = card?.querySelector<HTMLElement>("button") ?? card?.querySelector<HTMLElement>("h2")
      target?.focus()
    })
  })

  return (
    <SettingsPage
      eyebrow={ctx.t("vxs.settings.trust.eyebrow")}
      title={ctx.t("vxs.settings.trust.title")}
      subtitle={ctx.t("vxs.settings.trust.subtitle")}
    >
      <div data-vxs-trust="" ref={root}>
        <Show
          when={folders().length > 0}
          fallback={
            <SettingsCard pad>
              <h2>{ctx.t("vxs.settings.trust.none")}</h2>
              <p data-part="text">{ctx.t("vxs.settings.trust.none.text")}</p>
            </SettingsCard>
          }
        >
          <Show
            when={current()}
            fallback={
              <SettingsCard pad>
                <h2>{name()}</h2>
                <p data-part="text" role="status">
                  {entries.loading
                    ? ctx.t("vxs.settings.trust.checking")
                    : curly(projectTrustSummary(undefined, name()).description)}
                </p>
              </SettingsCard>
            }
          >
            {(list) => (
              <For each={list()}>
                {(entry) => (
                  <TrustCard entry={entry} labelled={list().length > 1} tooSoon={tooSoon} onSettled={setSettled} />
                )}
              </For>
            )}
          </Show>
        </Show>
      </div>
    </SettingsPage>
  )
}

function TrustCard(props: {
  entry: TrustEntry
  labelled: boolean
  tooSoon: (event: MouseEvent) => boolean
  onSettled: (path: string) => void
}) {
  const ctx = useFrameContext()
  const serverSync = useServerSync()
  const trust = useTrustEntry(props)
  // What is asked is known before the answer changes which button shows.
  const change = async (
    event: MouseEvent,
    action: () => Promise<boolean>,
    done: "vxs.settings.trust.done" | "vxs.settings.trust.stopped",
  ) => {
    if (props.tooSoon(event)) return
    const name = trust.name()
    const path = trust.path()
    if (!(await action())) return
    showVxsToast({ title: ctx.t(done, { name }), variant: "pill", duration: 2400 })
    props.onSettled(path)
  }
  // With two cards on the page, each button says which folder it is for.
  const named = (key: VxsKey) =>
    props.labelled ? ctx.t("vxs.settings.trust.named", { action: ctx.t(key), name: trust.name() }) : undefined
  const trusting = () => (trust.busy() ? "vxs.settings.trust.trusting" : "vxs.settings.trust.trust")
  const stopping = () => (trust.busy() ? "vxs.settings.trust.stopping" : "vxs.settings.trust.stop")
  return (
    <SettingsCard pad label={trust.name()}>
      <div data-workspace={trust.path()}>
        <Show when={props.labelled}>
          <div data-part="kind">
            {ctx.t(
              props.entry.kind === "session" ? "vxs.settings.trust.kind.session" : "vxs.settings.trust.kind.repository",
            )}
          </div>
        </Show>
        <div data-part="head">
          <h2 tabIndex={-1}>{trust.name()}</h2>
          <SettingsStatus tone={TONES[trust.summary().state]}>{trust.summary().title}</SettingsStatus>
        </div>
        <div data-part="path">{homePath(trust.path(), serverSync().data.path.home)}</div>
        <p data-part="text">{curly(trust.summary().description)}</p>
        <Show when={trust.summary().canTrust}>
          <div data-part="actions">
            {/* `aria-disabled` leaves the focus on the button while it works. */}
            <VxsButton
              aria-disabled={trust.busy() ? true : undefined}
              aria-label={named(trusting())}
              onClick={(event: MouseEvent) => void change(event, trust.approve, "vxs.settings.trust.done")}
            >
              {ctx.t(trusting())}
            </VxsButton>
          </div>
        </Show>
        {/* The trusted card's own part, which no board draws: "Stop trusting" as today's page has it, for the owner only. */}
        <Show when={trust.revocable()}>
          <div data-part="actions" data-trusted="">
            <VxsButton
              aria-disabled={trust.busy() ? true : undefined}
              aria-label={named(stopping())}
              onClick={(event: MouseEvent) => void change(event, trust.revoke, "vxs.settings.trust.stopped")}
            >
              {ctx.t(stopping())}
            </VxsButton>
          </div>
        </Show>
        <Show when={trust.error()}>
          <p data-part="error" role="alert">
            {curly(trust.error())}
          </p>
        </Show>
      </div>
    </SettingsCard>
  )
}
