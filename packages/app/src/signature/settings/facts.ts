// Which Settings pages, and which parts of them, this account, this computer and this engine have. The settings feed
// keeps the answer while the switch is on, so the navigation, Search and the route agree. Light on purpose: page files
// load at start and read it.
import { createSignal, onCleanup, untrack } from "solid-js"
import { signatureSample } from "../data/sample"

/** Pages that need a plan, the desktop app or an engine feature. They stay hidden until the feed has answered. */
const PAGES = ["account", "roadmap", "remote", "everywhere", "production", "spend", "hands", "zdr"]
/** Parts of a page that need one. Their search entries ask with `visible`, so Search never leads to what is not there. */
const PARTS = ["codiumModels", "connectedTools", "githubAgents", "phoneAlerts", "reviewMemory", "reviewSettings"]
const CONDITIONAL = new Set([...PAGES, ...PARTS])

type Facts = { available(page: string): boolean; refresh?(): void }
const [facts, setFacts] = createSignal<Facts>()

/** Called by the settings feed. Lasts while the caller is mounted. */
export function provideSettingsFacts(value: Facts) {
  setFacts(value)
  onCleanup(() => setFacts((current) => (current === value ? undefined : current)))
}

/** Reads the plan again. Called each time Settings opens: a plan can change on the website, or a read can have failed. */
export function refreshSettingsFacts() {
  untrack(facts)?.refresh?.()
}

/** Whether a page, or a part of one, is there for this person. What `visible` asks (settingsEntry adds it to a page). */
export function settingsShown(page: string) {
  const sample = signatureSample().settings?.pages?.[page]
  if (sample !== undefined) return sample
  return facts()?.available(page) ?? !CONDITIONAL.has(page)
}
