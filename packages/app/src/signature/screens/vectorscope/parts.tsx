// Small pieces that the Overview's list and page share.
import { createSignal, Match, onCleanup, Show, Switch } from "solid-js"
import type { PullRequest } from "@/features/pull-requests/pull-requests"
import { useLanguage } from "@/context/language"
import type { VxsKey } from "../../i18n"
import { CheckRing, Cloud, Computer, DashRing, ModelServer } from "./icons"
import type { SendsTo, Verdict } from "./runs"

/** The time now, on a slow tick, so "4m ago" stays right while the screen is open. */
export function createClock() {
  const [now, setNow] = createSignal(Date.now())
  const timer = setInterval(() => setNow(Date.now()), 30_000)
  onCleanup(() => clearInterval(timer))
  return now
}

/**
 * What was pressed is gone, or off, and nothing else took the keyboard. The page takes it by itself after a moment
 * (screen.tsx), on a slow computer before a better place was found for it, so the page counts as nowhere too.
 */
export function adrift() {
  const at = document.activeElement
  return !at || at === document.body || at.matches('[data-vxs-part="vs-pane"]')
}

/**
 * A button can be gone, or off, once what it did is over. If that left the keyboard nowhere, it goes on from the first
 * match of `selector` on the screen.
 */
export function refocus(selector: string) {
  requestAnimationFrame(() => {
    if (!adrift()) return
    document.querySelector<HTMLElement>(`[data-vxs-vectorscope] ${selector}`)?.focus({ preventScroll: true })
  })
}

export function VerdictChip(props: { verdict: Verdict }) {
  const language = useLanguage()
  const key = (tail = "") => `vxs.vectorscope.verdict.${props.verdict}${tail}` as VxsKey
  return (
    <span data-vxs-part="vs-verdict" data-verdict={props.verdict} title={language.t(key(".tip"))}>
      <span data-vxs-part="vs-verdict-glyph" aria-hidden="true">
        <Switch fallback={<span data-vxs-part="vs-dot" />}>
          <Match when={props.verdict === "clean"}>
            <CheckRing />
          </Match>
          <Match when={props.verdict === "incomplete"}>
            <DashRing />
          </Match>
          <Match when={props.verdict === "not-reviewed"}>
            <span data-vxs-part="vs-ring" />
          </Match>
        </Switch>
      </span>
      <span>{language.t(key())}</span>
    </span>
  )
}

export function useSendsWords() {
  const language = useLanguage()
  return (sends: SendsTo) => {
    if (sends.to === "codium") return language.t("vxs.vectorscope.sends.codium")
    if (sends.to === "this-computer") return language.t("vxs.vectorscope.sends.thisComputer")
    if (sends.to === "your-network") return language.t("vxs.vectorscope.sends.yourNetwork", { server: sends.server })
    return sends.name
  }
}

/** Every place the diff goes, for a sentence. */
export function useTargetWords() {
  const words = useSendsWords()
  return (sends: readonly SendsTo[]) => sends.map(words).join(" + ")
}

/** Where the diff goes: Vector's or a provider's cloud, a model server on the network, or this computer. */
export function SendsChip(props: { sends: SendsTo }) {
  const language = useLanguage()
  const words = useSendsWords()
  const tag = () =>
    props.sends.to === "this-computer"
      ? language.t("vxs.vectorscope.sends.thisComputer.tag")
      : props.sends.to === "your-network"
        ? language.t("vxs.vectorscope.sends.yourNetwork.tag")
        : undefined
  return (
    <span data-vxs-part="vs-sends" data-tagged={tag() ? "" : undefined}>
      <span data-vxs-part="vs-sends-glyph" aria-hidden="true">
        <Switch fallback={<Cloud />}>
          <Match when={props.sends.to === "your-network"}>
            <ModelServer size={12} />
          </Match>
          <Match when={props.sends.to === "this-computer"}>
            <Computer />
          </Match>
        </Switch>
      </span>
      <span>{words(props.sends)}</span>
      <Show when={tag()}>
        {(text) => (
          <span data-vxs-part="vs-sends-tag">
            <span aria-hidden="true" />
            {text()}
          </span>
        )}
      </Show>
    </span>
  )
}

export function Decision(props: { decision?: string }) {
  const language = useLanguage()
  const known = () => props.decision && DECISIONS.has(props.decision)
  return (
    <Show when={known()}>
      <span data-vxs-part="vs-decision" data-decision={props.decision}>
        <span data-vxs-part="vs-dot" aria-hidden="true" />
        {language.t(`vxs.vectorscope.pulls.decision.${props.decision}` as VxsKey)}
      </span>
    </Show>
  )
}

const DECISIONS = new Set(["APPROVED", "CHANGES_REQUESTED", "REVIEW_REQUIRED"])

export function Diff(props: { additions: number; deletions: number }) {
  return (
    <>
      <span data-vxs-part="vs-add">+{props.additions}</span> <span data-vxs-part="vs-del">−{props.deletions}</span>
    </>
  )
}

/** "@you": the desktop gives the bare login. */
export const at = (login: string) => (login.startsWith("@") ? login : `@${login}`)

/** The author of a pull request, where the app says so. */
export const authorOf = (pr: Pick<PullRequest, "author">) => at(pr.author)
