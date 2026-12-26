import { createEffect, createResource, createSignal, onCleanup } from "solid-js"
import type { LocalStatusReader } from "./use-local"

/**
 * What one session sent with Vector Local on, from the network log's counters: read when the popover opens, every few
 * seconds while it is open, and after a block the engine tells the app about. Today's popover (egress-popover.tsx) and
 * the Signature one (signature/composer/model-picker/sent.tsx) both show it.
 */
export function createEgressSummary(props: { reader: LocalStatusReader; sessionID?: string }) {
  const [version, setVersion] = createSignal(0)
  const refresh = () => setVersion((value) => value + 1)
  const [summary] = createResource(
    () => {
      const client = props.reader.client()
      return client ? { client, session: props.sessionID, version: version() } : false
    },
    (input) =>
      input.client.local.egress
        .summary(input.session ? { session: input.session } : {}, { throwOnError: false })
        .then((result) => result.data)
        .catch(() => undefined),
  )
  const timer = setInterval(refresh, 4_000)
  onCleanup(() => clearInterval(timer))
  createEffect(() => {
    const events = props.reader.events()
    if (!events) return
    const stop = events.on("global", (event) => {
      if (event.type === "local.blocked") refresh()
    })
    onCleanup(stop)
  })
  return summary
}
