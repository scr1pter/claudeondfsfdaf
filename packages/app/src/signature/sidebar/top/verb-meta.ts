// Live meta beside the verbs (FRAME 3.2): Automations' next run, On-call's needs-you and working counts, Vectorscope's
// open pull requests. Each screen unit provides its figure here when it lands; until then a verb shows no meta (the
// row hides a meta that is 0 or empty).
import { createSignal, onCleanup, type Accessor } from "solid-js"
import { devSample } from "../../data/dev-sample"

export type VerbMeta = {
  /** "2:00": the next automation run. */
  automations?: string
  oncall?: { needs: number; working: number; until?: string }
  /** Open pull requests Vectorscope watches. */
  vectorscope?: number
}

const [sources, setSources] = createSignal<Partial<{ [K in keyof VerbMeta]: Accessor<VerbMeta[K]> }>>({})

/** A screen unit feeds one verb's meta for as long as it is mounted. */
export function provideVerbMeta<K extends keyof VerbMeta>(verb: K, value: Accessor<VerbMeta[K]>) {
  setSources((current) => ({ ...current, [verb]: value }))
  onCleanup(() => setSources((current) => (current[verb] === value ? { ...current, [verb]: undefined } : current)))
}

export function verbMeta<K extends keyof VerbMeta>(verb: K): VerbMeta[K] {
  const source = sources()[verb] as Accessor<VerbMeta[K]> | undefined
  if (source) return source()
  return devSample()?.verbs?.[verb] as VerbMeta[K]
}
