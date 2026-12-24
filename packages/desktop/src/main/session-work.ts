import { engineEventSource, startKeepAwake, type KeepAwakeSource } from "./keep-awake"

type Engine = { url: string; username: string; password: string }

/**
 * The sessions at work in the engines of WSL, which Vector starts and stops like its own. It only counts them: what
 * keeps the computer awake follows the local engine alone.
 */
export function followEngines(input: { changed: () => void; source?: (engine: Engine) => KeepAwakeSource }) {
  const followed = new Map<string, ReturnType<typeof startKeepAwake>>()
  return {
    /** The engines that run now; one that is gone, or came back at another address, is let go. */
    follow(engines: readonly Engine[]) {
      const urls = new Set(engines.map((engine) => engine.url))
      for (const entry of followed) {
        if (urls.has(entry[0])) continue
        followed.delete(entry[0])
        entry[1].stop()
      }
      engines
        .filter((engine) => !followed.has(engine.url))
        .forEach((engine) =>
          followed.set(
            engine.url,
            startKeepAwake({
              source: (input.source ?? engineEventSource)(engine),
              blocker: { start: () => 0, stop: () => {} },
              changed: input.changed,
            }),
          ),
        )
    },
    sessions: () => [...followed.values()].map((engine) => engine.sessions()),
  }
}
