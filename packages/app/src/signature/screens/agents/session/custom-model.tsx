// "Custom model ID…" in an installed agent's model list (AgentDashboard picker=true): a model the list does not have, by
// the ID the agent's own command takes. The rule for an ID is the one of today's launcher (host-locally-model.ts), and
// the chosen ID goes the way a listed model goes.
import { VxsButton } from "@vectordevai/ui/signature/recipes/button"
import { VxsDialog, VxsDialogBody, VxsDialogFooter, VxsDialogHeader } from "@vectordevai/ui/signature/recipes/dialog"
import { VxsTextField } from "@vectordevai/ui/signature/recipes/text-field"
import { ExternalAgent } from "@vectordevai/schema/external-agent"
import { createSignal, createUniqueId, onMount } from "solid-js"
import { useLanguage } from "@/context/language"
import { customModelError, modelFlag } from "@/features/agents/host-locally-model"
import type { AgentRecord, InstalledAgentHost } from "./host"

export function CustomModelDialog(props: {
  record: AgentRecord
  host: InstalledAgentHost
  name: string
  onUse(id: string): void
  onClose(): void
}) {
  const language = useLanguage()
  const hint = createUniqueId()
  const [value, setValue] = createSignal("")
  let field: HTMLInputElement | undefined
  const id = () => value().trim()
  const problem = () => props.host.refusal() ?? customModelError(value())
  const use = () => {
    if (!id() || problem()) return
    props.onUse(id())
    props.onClose()
  }
  const text = () => {
    if (problem()) return problem()
    if (id() && props.record.refusedRuntimeModel?.model === id())
      return language.t("vxs.agentSession.model.custom.refused", { name: props.name })
    const agent = ExternalAgent.find(props.record.runtime)
    return language.t("vxs.agentSession.model.custom.hint", {
      name: props.name,
      flag: (agent && modelFlag(agent)) ?? "",
    })
  }
  // The dialog first puts the focus on its close button, a tick after it opens. The field takes it after that.
  onMount(() => requestAnimationFrame(() => setTimeout(() => field?.focus())))

  return (
    <VxsDialog open width={480} onOpenChange={(open) => !open && props.onClose()}>
      <VxsDialogHeader
        title={language.t("vxs.agentSession.model.custom.title")}
        closeLabel={language.t("vxs.agentSession.model.custom.close")}
        closeTitle={`${language.t("vxs.agentSession.model.custom.close")}  Esc`}
      />
      <form
        data-vxs-agent="custom-model"
        onSubmit={(event) => {
          event.preventDefault()
          use()
        }}
      >
        <VxsDialogBody>
          <VxsTextField
            ref={(element) => (field = element)}
            aria-label={language.t("vxs.agentSession.model.custom.title")}
            aria-describedby={hint}
            invalid={Boolean(problem())}
            value={value()}
            spellcheck={false}
            autocomplete="off"
            autocapitalize="off"
            onInput={(event) => setValue(event.currentTarget.value)}
          />
          <p id={hint} data-slot="hint" data-tone={problem() ? "error" : undefined} aria-live="polite">
            {text()}
          </p>
        </VxsDialogBody>
        <VxsDialogFooter>
          <VxsButton kind="secondary" type="button" onClick={props.onClose}>
            {language.t("common.cancel")}
          </VxsButton>
          <VxsButton kind="primary" type="submit" disabled={!id() || Boolean(problem())}>
            {language.t("vxs.agentSession.model.custom.use")}
          </VxsButton>
        </VxsDialogFooter>
      </form>
    </VxsDialog>
  )
}
