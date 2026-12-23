// One filter of the dashboard's controls: a chip with its count, and a menu whose rows lead with a box. Status, Group
// and Where take several values and stay open; Pull request takes one, closes on a pick, and a second pick clears it.
import { VxsBadge } from "@vectordevai/ui/signature/recipes/badge"
import { VxsChip } from "@vectordevai/ui/signature/recipes/chip"
import {
  VxsMenu,
  VxsMenuCheckboxItem,
  VxsMenuContent,
  VxsMenuRadioGroup,
  VxsMenuRadioItem,
  VxsMenuTrigger,
} from "@vectordevai/ui/signature/recipes/menu"
import { For, Show } from "solid-js"
import { useLanguage } from "@/context/language"

const Box = () => (
  <span data-slot="box">
    <svg
      width="10"
      height="10"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      stroke-width="3"
      stroke-linecap="round"
      stroke-linejoin="round"
    >
      <path d="M5.5 12.5l4.2 4.2 8.8-9.4" />
    </svg>
  </span>
)

export function FilterChip<T extends string>(props: {
  id: string
  label: string
  tip?: string
  options: { value: T; label: string }[]
  selected: readonly T[]
  onToggle: (value: T) => void
  single?: boolean
  /** The menu lines up with the chip's right edge, not its left. */
  end?: boolean
}) {
  const language = useLanguage()
  return (
    <VxsMenu placement={props.end ? "bottom-end" : "bottom-start"}>
      <VxsMenuTrigger
        as={VxsChip}
        data-vxs-agents-filter={props.id}
        data-selected={props.selected.length ? "" : undefined}
        title={props.tip ?? props.label}
        aria-label={language.t(
          props.selected.length ? "vxs.agents.filter.aria.selected" : "vxs.agents.filter.aria",
          { label: props.label, count: props.selected.length },
        )}
        trailing={
          <Show when={props.selected.length}>
            <VxsBadge>{props.selected.length}</VxsBadge>
          </Show>
        }
      >
        {props.label}
      </VxsMenuTrigger>
      <VxsMenuContent width={220} label={props.label} data-vxs-agents-menu={props.id}>
        <Show
          when={props.single}
          fallback={
            <For each={props.options}>
              {(option) => (
                <VxsMenuCheckboxItem
                  icon={<Box />}
                  closeOnSelect={false}
                  checked={props.selected.includes(option.value)}
                  onChange={() => props.onToggle(option.value)}
                >
                  {option.label}
                </VxsMenuCheckboxItem>
              )}
            </For>
          }
        >
          <VxsMenuRadioGroup value={props.selected[0] ?? ""}>
            <For each={props.options}>
              {(option) => (
                <VxsMenuRadioItem icon={<Box />} value={option.value} onSelect={() => props.onToggle(option.value)}>
                  {option.label}
                </VxsMenuRadioItem>
              )}
            </For>
          </VxsMenuRadioGroup>
        </Show>
      </VxsMenuContent>
    </VxsMenu>
  )
}
