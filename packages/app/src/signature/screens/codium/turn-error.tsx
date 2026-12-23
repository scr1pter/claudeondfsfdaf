// A failed Codium turn in the Signature shell (U32; Codium board, view=limit): the used-up card while the account's
// month really is used up, and today's card for everything else (no plan, a payment, signing in, a busy service).
import { ModelPlanStatus } from "@vectordevai/core/model-plan-status"
import { createSignal, onCleanup, onMount, Show } from "solid-js"
import { CodiumError, codiumActions } from "@/components/codium-error"
import { useCodiumPurchase } from "@/components/codium-purchase"
import { useCommand } from "@/context/command"
import { usePlatform } from "@/context/platform"
import { CodiumLimitCard } from "@/pages/session/timeline/turn-error-card"
import { openDoor } from "@/signature/frame/doors"
import { codiumStatus, newestRead, onCodiumChange, onCodiumTurnEnd } from "@/vector-account"
import { monthRefused, usedMonth } from "./codium-model"

// The account's status as last read, for every card: a row that mounts again as the timeline scrolls starts with the
// answer it had. A signal and not a resource: a pending resource would blank the session page (codium-error.tsx).
const [status, setStatus] = createSignal<ModelPlanStatus.Status>()
const reads = newestRead()

export function CodiumTurnError(props: { text: string; action: ModelPlanStatus.Action }) {
  const platform = usePlatform()
  const command = useCommand()
  const purchase = useCodiumPurchase()
  const refused = () => monthRefused(props.action, props.text)
  const read = () => {
    if (!refused()) return
    const newest = reads()
    void codiumStatus(platform.vectorAccount).then((next) => {
      if (newest()) setStatus(next)
    })
  }
  onMount(() => {
    onCleanup(onCodiumChange(read))
    // A turn that did run says the month has renewed: the card must not go on claiming it is used up.
    onCleanup(onCodiumTurnEnd(read))
    const account = platform.vectorAccount
    if (account)
      onCleanup(
        account.onChange(() => {
          setStatus(undefined)
          read()
        }),
      )
    read()
  })
  // Today's Change plan, for as long as Settings › Account is not a page of its own.
  const plans = () =>
    codiumActions({ action: props.action, text: props.text, subscribed: true }, platform, purchase)[0]?.onClick()
  return (
    <Show
      when={refused() ? usedMonth(status(), Date.now()) : undefined}
      fallback={<CodiumError text={props.text} action={props.action} />}
    >
      {(month) => (
        <CodiumLimitCard
          month={month()}
          changePlan={() => openDoor("settings", { rest: "account" }, plans)}
          chooseModel={() => command.trigger("model.choose")}
        />
      )}
    </Show>
  )
}
