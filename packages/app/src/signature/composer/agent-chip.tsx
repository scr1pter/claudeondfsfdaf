// Agent chip (BLEND 4.4 item 1): only when Settings › "Show custom agents" is on and there are agents to pick.
import { DropdownMenu } from "@kobalte/core/dropdown-menu"
import { VxsMenu, VxsMenuContent, VxsMenuRadioItem } from "@vectordevai/ui/signature/recipes/menu"
import { createSignal, For } from "solid-js"
import { useLanguage } from "@/context/language"
import { Chevron } from "./glyphs"

export function AgentChip(props: { options: string[]; current: string; title: string; onSelect: (name: string) => void }) {
  const language = useLanguage()
  const [open, setOpen] = createSignal(false)
  return (
    <VxsMenu open={open()} onOpenChange={setOpen} placement="top-end" modal={false}>
      <DropdownMenu.Trigger
        data-component="vxs-chip"
        data-kind="blend"
        data-vxs-chip="agent"
        data-action="prompt-agent"
        title={props.title}
        aria-label={language.t("vxs.composer.agent.aria", { name: props.current })}
      >
        <span data-part="label" data-fit="agent">
          {props.current}
        </span>
        <Chevron />
      </DropdownMenu.Trigger>
      <VxsMenuContent width={200} label={props.title} data-vxs-composer-menu>
        <DropdownMenu.RadioGroup value={props.current} onChange={(value) => props.onSelect(value)}>
          <For each={props.options}>{(name) => <VxsMenuRadioItem value={name}>{name}</VxsMenuRadioItem>}</For>
        </DropdownMenu.RadioGroup>
      </VxsMenuContent>
    </VxsMenu>
  )
}
