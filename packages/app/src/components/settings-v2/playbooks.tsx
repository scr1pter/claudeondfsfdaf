import { For, Show } from "solid-js"
import { Button } from "@vectordevai/ui/button"
import { oneClick, oneKey } from "@/utils/one-press"
import { usePlaybooks } from "./use-playbooks"

/** Mounted only inside the owner's Workflows settings. Installing never starts the workflow. */
export function SettingsPlaybooks() {
  const { entries, refetch, problem, busy, asked, install } = usePlaybooks()
  return <div class="flex flex-col gap-3" data-component="settings-playbooks">
    <div class="settings-v2-row-modern">
      <div class="settings-v2-row-copy">
        <div class="settings-v2-row-title">Vector Playbooks</div>
        <div class="settings-v2-row-description">Install a checked workflow in your personal configuration. Review its plan before running it with /workflow.</div>
      </div>
      <Button variant="ghost" size="small" disabled={entries.loading || Boolean(busy())} onClick={() => void refetch()}>Refresh</Button>
    </div>
    <Show when={problem()}>{(text) => <p class="settings-v2-error" role="alert">{text()}</p>}</Show>
    <Show when={!entries.loading} fallback={<p class="settings-v2-row-description">Loading Playbooks…</p>}>
      <Show when={entries()?.length} fallback={<Show when={entries() && !problem()}><p class="settings-v2-row-description">No Playbooks are listed for this account yet.</p></Show>}>
        <For each={entries()}>{(entry) => <div class="settings-v2-row-modern">
          <div class="settings-v2-row-copy">
            <div class="settings-v2-row-title">{entry.name}</div>
            <div class="settings-v2-row-description">Version {entry.version}{entry.current ? " · Installed" : entry.installed ? " · Installed file differs" : ""}</div>
            <Show when={asked() === entry.name}><div class="settings-v2-row-description" role="status">This replaces {entry.name}.json in your personal workflows folder. What you changed in it is lost.</div></Show>
          </div>
          <Button variant="ghost" size="small" disabled={Boolean(busy()) || entry.current} onClick={oneClick(() => void install(entry))} onKeyDown={oneKey}>
            {busy() === entry.name ? "Installing…" : entry.current ? "Installed" : asked() === entry.name ? "Replace it" : entry.installed ? "Replace personal file" : "Install"}
          </Button>
        </div>}</For>
      </Show>
    </Show>
  </div>
}
