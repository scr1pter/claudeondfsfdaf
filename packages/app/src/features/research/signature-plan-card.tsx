import { useMutation } from "@tanstack/solid-query"
import { Billing } from "@vectordevai/schema/billing"
import { VxsIcon } from "@vectordevai/ui/signature/icon"
import { VxsButton } from "@vectordevai/ui/signature/recipes/button"
import { VxsTextField } from "@vectordevai/ui/signature/recipes/text-field"
import { For, Index, Show, createMemo, createSignal, createUniqueId } from "solid-js"
import { createStore } from "solid-js/store"
import { useLanguage } from "@/context/language"
import { useSDK } from "@/context/sdk"
import { useSync } from "@/context/sync"
import { showToast } from "@/utils/toast"
import type { PlanCardProps } from "./plan-card"
import {
  DEPTHS,
  NO_SEARCH,
  draftOf,
  planProblem,
  planReply,
  scopeLabel,
  searchHelp,
  site,
  type Draft,
} from "./research-model"
import { REPLY_LIMIT } from "./use-plan-question"
import { PreviewPill } from "./signature-parts"
import { speakForResearch } from "./speaking"

/**
 * The research plan above the message box in the Signature shell. The question, its parts, the sites to prefer and the
 * time window can be changed; a reply asks Vector to change the rest. Nothing is searched before Start research.
 */
export function SignaturePlanCard(props: PlanCardProps) {
  const sdk = useSDK()
  const sync = useSync()
  const language = useLanguage()
  const replyID = createUniqueId()
  let sites: HTMLDivElement | undefined
  const [draft, setDraft] = createStore<Draft>(draftOf(props.data.plan))
  const [adding, setAdding] = createSignal("")
  const [replying, setReplying] = createSignal(false)
  const [reply, setReply] = createSignal("")
  // A typed reply answers the plan instead of Start, which would drop it.
  const problem = createMemo(
    () => planProblem(draft) ?? (reply().trim() ? language.t("vxs.research.plan.reply.unsent") : undefined),
  )
  // The engine would cut a longer reply short. The message box can take it: there it waits in the queue whole.
  const tooLong = () => replying() && reply().trim().length > REPLY_LIMIT
  const answer = useMutation(() => ({
    mutationFn: (text: string) =>
      sdk().client.question.reply({ requestID: props.request.id, answers: [[text]] }, { throwOnError: true }),
    onMutate: () => props.onSubmit(),
    onError: (error: unknown) =>
      showToast({
        title: language.t("common.requestFailed"),
        description: error instanceof Error ? error.message : String(error),
      }),
  }))
  // What the board's card does not let the person change but they should know before they say yes.
  const facts = createMemo(() => {
    const plan = props.data.plan
    const avoid = plan.avoid_domains ?? []
    const limits = [
      ...(avoid.length > 0 ? [language.t("vxs.research.plan.avoids", { sites: avoid.join(", ") })] : []),
      ...(plan.scope === "web+brain" ? [] : [scopeLabel(plan.scope)]),
      ...(plan.format && plan.format !== "report" ? [plan.format[0]!.toUpperCase() + plan.format.slice(1)] : []),
    ]
    const help = searchHelp(props.data.card)
    return [...(limits.length > 0 ? [limits.join(" · ")] : []), ...(help ? [NO_SEARCH, help.text] : [])]
  })

  // Codium shows percentages only, and a plan has none to give.
  const estimate = () => {
    const asked = (sync().data.message[props.request.sessionID] ?? []).find(
      (message) => message.id === props.request.tool?.messageID,
    )
    if (!asked && !sync().session.whole(props.request.sessionID)) return undefined
    return asked && Billing.of(asked) ? undefined : props.data.estimate
  }

  const start = () => {
    if (answer.isPending || problem()) return
    answer.mutate(planReply({ action: "start", proposed: props.data.plan, draft, always: [] }))
  }
  const send = () => {
    const text = reply().trim()
    if (answer.isPending || !text || tooLong()) return
    answer.mutate(text)
  }
  const add = () => {
    const value = site(adding())
    setAdding("")
    if (!value || draft.prefer_domains.includes(value)) return
    setDraft("prefer_domains", (list) => [...list, value].slice(0, 50))
  }

  speakForResearch(() => true)
  return (
    <section data-vxs-research="plan" aria-label={language.t("vxs.research.plan.title")}>
      <header data-slot="head">
        <span data-slot="globe" aria-hidden="true">
          <VxsIcon name="globe" size={14} />
        </span>
        <span data-slot="title">{language.t("vxs.research.plan.title")}</span>
        <PreviewPill />
        <span data-slot="space" />
        <span data-slot="depth">{DEPTHS.find((item) => item.value === props.data.plan.depth)?.description}</span>
      </header>
      <div data-slot="body">
        <div data-slot="field">
          <span data-slot="label" aria-hidden="true">
            {language.t("vxs.research.plan.question")}
          </span>
          <textarea
            data-slot="area"
            rows="2"
            aria-label={language.t("vxs.research.plan.question")}
            value={draft.question}
            disabled={answer.isPending}
            onInput={(event) => setDraft("question", event.currentTarget.value)}
          />
        </div>
        <div data-slot="field">
          <span data-slot="label" aria-hidden="true">
            {language.t("vxs.research.plan.subquestions")}
          </span>
          <Index each={draft.subquestions}>
            {(item, index) => (
              <div data-slot="subquestion">
                <span data-slot="number" aria-hidden="true">
                  {index + 1}.
                </span>
                <VxsTextField
                  aria-label={language.t("vxs.research.plan.subquestion", { number: index + 1 })}
                  value={item()}
                  disabled={answer.isPending}
                  onInput={(event) => setDraft("subquestions", index, event.currentTarget.value)}
                />
              </div>
            )}
          </Index>
        </div>
        <div data-slot="pair">
          <div data-slot="field">
            <span data-slot="label" aria-hidden="true">
              {language.t("vxs.research.plan.sites")}
            </span>
            <div data-slot="sites" ref={sites}>
              <For each={draft.prefer_domains}>
                {(item) => (
                  <span data-slot="site">
                    {item}
                    <button
                      type="button"
                      aria-label={language.t("vxs.research.plan.sites.remove", { site: item })}
                      title={language.t("vxs.research.plan.sites.remove.tip")}
                      disabled={answer.isPending}
                      onClick={() => {
                        setDraft("prefer_domains", (list) => list.filter((entry) => entry !== item))
                        sites?.querySelector("input")?.focus()
                      }}
                    >
                      <svg
                        width="10"
                        height="10"
                        viewBox="0 0 24 24"
                        fill="none"
                        stroke="currentColor"
                        stroke-width="2.25"
                        stroke-linecap="round"
                        aria-hidden="true"
                      >
                        <path d="M6.5 6.5l11 11M17.5 6.5l-11 11" />
                      </svg>
                    </button>
                  </span>
                )}
              </For>
              <VxsTextField
                aria-label={language.t("vxs.research.plan.sites.aria")}
                placeholder={language.t("vxs.research.plan.sites.placeholder")}
                value={adding()}
                disabled={answer.isPending}
                onInput={(event) => setAdding(event.currentTarget.value)}
                onBlur={add}
                onKeyDown={(event) => {
                  if (event.isComposing || (event.key !== "Enter" && event.key !== ",")) return
                  event.preventDefault()
                  add()
                }}
              />
            </div>
          </div>
          <div data-slot="field" data-narrow>
            <span data-slot="label" aria-hidden="true">
              {language.t("vxs.research.plan.window")}
            </span>
            <VxsTextField
              aria-label={language.t("vxs.research.plan.window")}
              placeholder={language.t("vxs.research.plan.window.placeholder")}
              value={draft.time_window}
              disabled={answer.isPending}
              onInput={(event) => setDraft("time_window", event.currentTarget.value)}
            />
          </div>
        </div>
        <Show when={replying()}>
          <div data-slot="reply" id={replyID}>
            <textarea
              data-slot="area"
              rows="1"
              ref={(element) => queueMicrotask(() => element.focus())}
              aria-label={language.t("vxs.research.plan.reply")}
              placeholder={language.t("vxs.research.plan.reply.placeholder")}
              value={reply()}
              disabled={answer.isPending}
              onInput={(event) => setReply(event.currentTarget.value)}
              onKeyDown={(event) => {
                if (event.isComposing || event.key !== "Enter" || event.shiftKey) return
                event.preventDefault()
                send()
              }}
            />
            <VxsButton disabled={answer.isPending || !reply().trim() || tooLong()} onClick={send}>
              {language.t("vxs.research.plan.reply.send")}
            </VxsButton>
          </div>
        </Show>
        <For each={facts()}>{(line) => <p data-slot="quiet">{line}</p>}</For>
      </div>
      <footer data-slot="actions">
        <span data-slot="quiet" role="status">
          {tooLong() ? language.t("vxs.research.plan.reply.long") : (problem() ?? estimate())}
        </span>
        <VxsButton
          kind="ghost"
          aria-expanded={replying()}
          aria-controls={replying() ? replyID : undefined}
          onClick={() => setReplying((open) => !open)}
        >
          {language.t(replying() ? "vxs.research.plan.reply.hide" : "vxs.research.plan.reply")}
        </VxsButton>
        <VxsButton kind="primary" disabled={answer.isPending || !!problem()} onClick={start}>
          {language.t("vxs.research.plan.start")}
        </VxsButton>
      </footer>
    </section>
  )
}
