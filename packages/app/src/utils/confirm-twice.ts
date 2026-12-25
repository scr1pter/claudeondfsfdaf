import { createSignal, onCleanup } from "solid-js"

/** Two quick presses are one: the second answers only once the person could read what the button asks now. */
const READ_MS = 400

/**
 * For a button that asks in its own place: the first press arms it for `stay` ms, a second one meanwhile runs it. Its
 * `onKeyDown` is `oneKey` (one-press.ts), so that a held key is one press.
 */
export function createTwice(stay: number) {
  const [armed, setArmed] = createSignal<string>()
  const timers: { off?: ReturnType<typeof setTimeout>; read?: ReturnType<typeof setTimeout> } = {}
  const stop = () => {
    clearTimeout(timers.off)
    clearTimeout(timers.read)
    timers.read = undefined
  }
  onCleanup(stop)
  return {
    armed,
    run(key: string, action: () => void) {
      if (armed() === key) {
        if (timers.read) return
        stop()
        setArmed(undefined)
        action()
        return
      }
      stop()
      setArmed(key)
      timers.read = setTimeout(() => (timers.read = undefined), READ_MS)
      timers.off = setTimeout(() => setArmed(undefined), stay)
    },
  }
}
