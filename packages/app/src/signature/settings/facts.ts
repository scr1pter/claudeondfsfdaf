// Which Settings pages this account, this computer and this engine have. The settings feed keeps the answer while the
// switch is on, so the navigation, Search and the route agree. Light on purpose: page files load at start and read it.
import { createSignal, onCleanup } from "solid-js"
import { signatureSample } from "../data/sample"

/** Pages that need a plan, the desktop app or an engine feature. They stay hidden until the feed has answered. */
const CONDITIONAL = new Set(["account", "roadmap", "remote", "everywhere", "production", "spend", "hands", "zdr"])

type Available = (page: string) => boolean
const [available, setAvailable] = createSignal<Available>()

/** Called by the settings feed. Lasts while the caller is mounted. */
export function provideSettingsFacts(value: Available) {
  setAvailable(() => value)
  onCleanup(() => setAvailable((current) => (current === value ? undefined : current)))
}

/** Whether a page is there for this person. What a page file's `visible` asks (settingsEntry adds it). */
export function settingsShown(page: string) {
  const sample = signatureSample().settings?.pages?.[page]
  if (sample !== undefined) return sample
  return available()?.(page) ?? !CONDITIONAL.has(page)
}
