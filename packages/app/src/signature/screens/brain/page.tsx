// Settings > Memory (the Brain board): the title, the five tabs and what each shows, the question about held prompt
// files over Settings, and the line that says what the last change did.
import { createEffect, createSignal, For, Match, on, Show, Switch } from "solid-js"
import { takeMemoryTab } from "@/components/settings-v2/memory"
import { SettingsPage } from "../../settings/parts"
import { parseSettingsRest } from "../../settings/search-index"
import { parsePlacePath } from "../../registry/places"
import { BrainContext, createBrain } from "./brain"
import BackupTab from "./backup"
import DocumentsTab from "./documents"
import { tabStep } from "./format"
import { Guard } from "./guard"
import InsightsTab from "./insights"
import MemoryTab from "./memory"
import { StatusLine } from "./parts"
import SkillsTab from "./skills"
import { BRAIN_TABS, requestedTab, sectionTab, type BrainTab } from "./tabs"

export default function BrainPage() {
  const brain = createBrain()
  const t = brain.t
  const section = () => {
    const place = parsePlacePath(brain.ctx.pathname())
    return place ? parseSettingsRest(place.rest ?? "").section : undefined
  }
  // Always taken, so a request the address answers already does not wait for the next visit.
  const asked = requestedTab(takeMemoryTab())
  const [tab, setTab] = createSignal<BrainTab>(sectionTab(section()) ?? asked ?? "memory")
  // A section in the address opens its tab; the frame then scrolls to it and gives it the focus.
  createEffect(
    on(section, (next) => {
      const found = sectionTab(next)
      if (found) setTab(found)
    }),
  )
  const stats = brain.read((client) => client.memory.list({ filter: "review" }, { throwOnError: false }))
  const waiting = (value: BrainTab) => {
    if (value === "memory") return stats.value?.stats?.review ?? 0
    if (value === "skills") return stats.value?.stats?.skills?.review ?? 0
    return 0
  }
  const buttons: HTMLButtonElement[] = []
  // Pressing the lit "Documents" leads from a document back to the list, as the board does.
  const [again, setAgain] = createSignal(0)

  return (
    <BrainContext.Provider value={brain}>
      <div data-vxs-brain="" data-tab={tab()}>
        <Guard />
        <SettingsPage title={t("vxs.settings.page.memory")} subtitle={t("vxs.brain.subtitle")}>
          <div data-brain="tabs" role="tablist" aria-label={t("vxs.brain.tabs")}>
            <For each={BRAIN_TABS}>
              {(item, index) => (
                <button
                  ref={(element) => (buttons[index()] = element)}
                  type="button"
                  role="tab"
                  id={`vxs-brain-tab-${item.value}`}
                  aria-controls="vxs-brain-panel"
                  aria-selected={tab() === item.value}
                  tabIndex={tab() === item.value ? 0 : -1}
                  data-tab={item.value}
                  onClick={() => (tab() === item.value ? setAgain((count) => count + 1) : setTab(item.value))}
                  onKeyDown={(event) => {
                    const next = tabStep(event.key, index(), BRAIN_TABS.length)
                    if (next === undefined) return
                    event.preventDefault()
                    setTab(BRAIN_TABS[next]!.value)
                    buttons[next]?.focus()
                  }}
                >
                  {t(item.label)}
                  <Show when={waiting(item.value) > 0}>
                    <span data-part="count" aria-label={t("vxs.brain.waiting", { count: waiting(item.value) })}>
                      {waiting(item.value)}
                    </span>
                  </Show>
                </button>
              )}
            </For>
          </div>
          <div
            data-brain="panel-host"
            role="tabpanel"
            id="vxs-brain-panel"
            tabIndex={-1}
            aria-labelledby={`vxs-brain-tab-${tab()}`}
          >
            <Switch>
              <Match when={tab() === "memory"}>
                <MemoryTab />
              </Match>
              <Match when={tab() === "skills"}>
                <SkillsTab />
              </Match>
              <Match when={tab() === "insights"}>
                <InsightsTab />
              </Match>
              <Match when={tab() === "documents"}>
                <DocumentsTab again={again()} />
              </Match>
              <Match when={tab() === "backup"}>
                <BackupTab />
              </Match>
            </Switch>
          </div>
        </SettingsPage>
        <StatusLine />
      </div>
    </BrainContext.Provider>
  )
}
