// A failed Codium turn in the Signature shell (U32; Codium board, view=limit): the used-up card while the account's
// month really is used up, and today's card for everything else (no plan, a payment, signing in, a busy service).
import { ModelPlanStatus } from "@vectordevai/core/model-plan-status"
import { createSignal, onCleanup, onMount, Show } from "solid-js"
import { CodiumError } from "@/components/codium-error"
import { usePlatform } from "@/context/platform"
import { useNow } from "@/features/cloud/hosted/signature-hosted-bar"
import { CodiumLimitCard } from "@/pages/session/timeline/turn-error-card"
import { openDoor } from "@/signature/frame/doors"
import { codiumStatus, newestRead, onCodiumChange, onCodiumTurnEnd } from "@/vector-account"
import { monthRefused, usedMonth } from "./codium-model"
import { OtherModel } from "./other-model"

// The account's status as last read, for every card: a row that mounts again as the timeline scrolls starts with the
// answer it had. A signal and not a resource: a pending resource would blank the session page (codium-error.tsx).
const [known, setKnown] = createSignal<{ status?: ModelPlanStatus.Status; email?: string }>({})
const reads = newestRead()

export function CodiumTurnError(props: {
  text: string
  action: ModelPlanStatus.Action
  /** A subagent's page: it has no message box, and its model follows the chat that started it. */
  subagent: boolean
}) {
  const platform = usePlatform()
  const refused = () => monthRefused(props.action, props.text)
  const now = useNow()
  const read = () => {
    if (!refused()) return
    const newest = reads()
    const account = platform.vectorAccount
    void Promise.all([
      codiumStatus(account, Date.now(), true),
      account?.status().then(
        (next) => next.email,
        () => undefined,
      ),
    ]).then(([status, email]) => {
      if (newest()) setKnown({ status, email })
    })
  }
  onMount(() => {
    onCleanup(onCodiumChange(read))
    // A turn that did run says the month has renewed: the card must not go on claiming it is used up.
    onCleanup(onCodiumTurnEnd(read))
    // Someone else's month goes at once. Any other notice (the profile's daily refresh) leaves the card until the answer.
    if (platform.vectorAccount)
      onCleanup(
        platform.vectorAccount.onChange((next) => {
          if (next.email !== known().email) setKnown({})
          read()
        }),
      )
    read()
  })
  return (
    <Show
      when={refused() ? usedMonth(known().status, now()) : undefined}
      fallback={<CodiumError text={props.text} action={props.action} />}
    >
      {(month) => (
        <CodiumLimitCard
          month={month()}
          changePlan={() => openDoor("settings", { rest: "account" })}
          chooseModel={props.subagent ? undefined : <OtherModel />}
        />
      )}
    </Show>
  )
}
