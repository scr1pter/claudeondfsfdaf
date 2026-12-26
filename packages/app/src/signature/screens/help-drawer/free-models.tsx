// The Free models card in the Help drawer: signing in to Vector, and taking back the one-time acceptance for models
// that may train on prompts. The same calls as today's card (components/free-models-card.tsx).
import { VxsButton } from "@vectordevai/ui/signature/recipes/button"
import { createSignal, Match, onCleanup, onMount, Show, Switch } from "solid-js"
import { usePlatform } from "@/context/platform"
import { useServerSDK } from "@/context/server-sdk"
import type { VectorAccountStatus } from "@/vector-account"
import { useFrameContext } from "../../frame/frame-context"

export function FreeModels() {
  const ctx = useFrameContext()
  const platform = usePlatform()
  const serverSDK = useServerSDK()
  const [account, setAccount] = createSignal<VectorAccountStatus>({ authenticated: false, pending: false })
  const [training, setTraining] = createSignal<"unknown" | "accepted" | "withdrawn">("unknown")
  const [failed, setFailed] = createSignal<string>()
  let line: HTMLSpanElement | undefined

  onMount(() => {
    void serverSDK()
      .client.provider.freeModels.consent()
      .then((result) => result.data?.training === true && setTraining("accepted"))
      .catch(() => undefined)
    const vector = platform.vectorAccount
    if (!vector) return
    onCleanup(vector.onChange(setAccount))
    void vector
      .status()
      .then(setAccount)
      .catch(() => undefined)
  })

  const withdraw = () => {
    setFailed(undefined)
    void serverSDK()
      .client.provider.freeModels.setConsent({ freeModelConsent: { training: false } })
      .then((result) => {
        if (result.data?.training !== false) return setFailed(ctx.t("vxs.help.free.withdrawFailed"))
        setTraining("withdrawn")
        // Its button is gone; the line that says what happened takes the focus.
        line?.focus()
      })
      .catch(() => setFailed(ctx.t("vxs.help.free.withdrawFailed")))
  }
  const signIn = () => {
    setFailed(undefined)
    void platform.vectorAccount
      ?.start()
      .then(setAccount)
      .catch(() => setFailed(ctx.t("vxs.help.free.failed")))
  }

  return (
    <section data-part="free-models" aria-label={ctx.t("vxs.help.free")}>
      <h3>{ctx.t("vxs.help.free")}</h3>
      <p>{ctx.t("vxs.help.free.detail")}</p>
      <Show when={platform.vectorAccount && !account().authenticated}>
        <div data-part="line">
          <span role={account().pending ? "status" : undefined}>
            {ctx.t(account().pending ? "vxs.help.free.pending" : "vxs.help.free.signInDetail")}
          </span>
          <Show when={!account().pending}>
            <VxsButton size={24} onClick={signIn}>
              {ctx.t("vxs.help.free.signIn")}
            </VxsButton>
          </Show>
        </div>
      </Show>
      <Show when={training() !== "unknown"}>
        <div data-part="line">
          <span ref={line} tabIndex={-1} data-slot="free-models-training-consent">
            {ctx.t(training() === "accepted" ? "vxs.help.free.accepted" : "vxs.help.free.withdrawn")}
          </span>
          <Show when={training() === "accepted"}>
            <VxsButton kind="ghost" size={24} title={ctx.t("vxs.help.free.again")} onClick={withdraw}>
              {ctx.t("vxs.help.free.withdraw")}
            </VxsButton>
          </Show>
        </div>
      </Show>
      <Switch>
        <Match when={failed()}>{(text) => <p role="alert">{text()}</p>}</Match>
        <Match when={account().error}>{(text) => <p role="alert">{text()}</p>}</Match>
      </Switch>
    </section>
  )
}
