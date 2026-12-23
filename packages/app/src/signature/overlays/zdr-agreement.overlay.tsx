// "Add your agreement with {provider}", the new look of features/zdr/attest-dialog.tsx: what to check, who processes
// the data, the project where the provider needs one, and today's date. The agreement is the owner's own statement,
// which Vector cannot check, so adding it is the owner's confirm. The fields start as agreementForm() gives them.
import type { VectorClient, ZdrStatus } from "@vectordevai/sdk/v2/client"
import { VxsButton } from "@vectordevai/ui/signature/recipes/button"
import { VxsDialog, VxsDialogBody, VxsDialogFooter, VxsDialogHeader } from "@vectordevai/ui/signature/recipes/dialog"
import { VxsTextField } from "@vectordevai/ui/signature/recipes/text-field"
import { createSignal, createUniqueId, onCleanup, Show } from "solid-js"
import { ADD, agreementEntry, agreementForm } from "@/components/settings-v2/zdr-model"
import { zdrChange } from "@/features/zdr/use-zdr"
import { useFrameContext } from "../frame/frame-context"
import { defineOverlay, type OverlayProps } from "../registry/overlays"
import { rememberFocus } from "./zdr-confirm.overlay"

function ZdrAgreement(
  props: OverlayProps<{
    providerID: string
    name: string
    /** A server on your network, which the agreement names instead of the provider. */
    host?: string
    client: VectorClient
    onDone?: (status: ZdrStatus) => void
    /** Told while the agreement is on its way, also when the dialog was closed meanwhile. */
    onPending?: (pending: boolean) => void
    /** What went wrong after the dialog was closed. */
    onLateError?: (text: string) => void
  }>,
) {
  const ctx = useFrameContext()
  const restore = rememberFocus()
  const id = createUniqueId()
  const changed = ctx.t("vxs.settings.zdr.agreement.changed")
  const form = agreementForm(props.providerID, props.name, props.host)
  const [operator, setOperator] = createSignal(form.operator)
  const [project, setProject] = createSignal("")
  const [extendedCache, setExtendedCache] = createSignal(false)
  const [error, setError] = createSignal("")
  const [pending, setPending] = createSignal(false)
  const open = { now: true }
  onCleanup(() => {
    open.now = false
    // While the agreement is on its way its button is disabled: the page takes the focus.
    setTimeout(() => restore(document.querySelector('[data-vxs-settings="content"]')))
  })

  const add = async () => {
    if (pending()) return
    const read = agreementEntry(
      props.host ?? props.providerID,
      form,
      { operator: operator(), project: project(), extendedCache: extendedCache() },
      new Date(),
    )
    if ("problem" in read) return setError(read.problem)
    // Read now: the dialog may be closed before the engine answers.
    const { onDone, onPending, onLateError } = props
    const failed = (text: string) => (open.now ? setError(text) : onLateError?.(text))
    setPending(true)
    onPending?.(true)
    const outcome = await zdrChange(() =>
      props.client.zdr.attestations.add({ attestations: [read.entry], confirm: true }, { throwOnError: false }),
    )
    setPending(false)
    onPending?.(false)
    if ("error" in outcome) return failed(outcome.error)
    if ("confirm" in outcome) return failed(changed)
    onDone?.(outcome.status)
    if (open.now) props.close()
  }

  return (
    <VxsDialog open onOpenChange={(next) => !next && props.close()} width={480} class="vxs-zdr-agreement">
      <VxsDialogHeader
        title={form.title}
        description={form.body}
        closeLabel={ctx.t("vxs.settings.zdr.agreement.close")}
        closeTitle={ctx.t("vxs.settings.zdr.agreement.closeTitle")}
      />
      <VxsDialogBody>
        <div data-component="zdr-agreement-dialog">
          <div>
            <p data-part="label">{ctx.t("vxs.settings.zdr.agreement.check")}</p>
            <p data-part="check">{form.check}</p>
          </div>
          <div>
            <label data-part="label" for={`${id}-operator`}>
              {ctx.t("vxs.settings.zdr.agreement.operator")}
            </label>
            <VxsTextField
              id={`${id}-operator`}
              aria-label={ctx.t("vxs.settings.zdr.agreement.operator")}
              value={operator()}
              onInput={(event) => {
                setError("")
                setOperator(event.currentTarget.value)
              }}
            />
          </div>
          <Show when={form.project}>
            {(field) => (
              <div>
                <label data-part="label" for={`${id}-project`}>
                  {field().label}
                </label>
                <VxsTextField
                  id={`${id}-project`}
                  aria-label={field().label}
                  value={project()}
                  required={field().required}
                  onInput={(event) => {
                    setError("")
                    setProject(event.currentTarget.value)
                  }}
                />
              </div>
            )}
          </Show>
          <Show when={form.extendedCache}>
            <label data-part="option">
              <input
                type="checkbox"
                checked={extendedCache()}
                onChange={(event) => setExtendedCache(event.currentTarget.checked)}
              />
              <span>{ctx.t("vxs.settings.zdr.agreement.cache")}</span>
            </label>
          </Show>
          <Show when={error()}>
            <p data-part="error" role="alert">
              {error()}
            </p>
          </Show>
        </div>
      </VxsDialogBody>
      <VxsDialogFooter>
        <VxsButton kind="ghost" onClick={() => props.close()}>
          {ctx.t("vxs.settings.zdr.agreement.cancel")}
        </VxsButton>
        <VxsButton kind="primary" disabled={pending()} data-action="zdr-agreement-add" onClick={() => void add()}>
          {ADD}
        </VxsButton>
      </VxsDialogFooter>
    </VxsDialog>
  )
}

export default defineOverlay({ id: "zdr-agreement", component: ZdrAgreement, exclusive: false })
