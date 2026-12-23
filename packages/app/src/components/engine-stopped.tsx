import { Show, createSignal, onCleanup, type ParentProps } from "solid-js"
import { Button } from "@vectordevai/ui/button"
import { Splash } from "@vectordevai/ui/logo"
import { useLanguage } from "@/context/language"
import { usePlatform } from "@/context/platform"
import { ServerConnection, useServer } from "@/context/server"
import { LaunchYield } from "@/features/launch/launch-yield"

/**
 * The desktop's built-in engine stopped while Vector was running (main reports only an exit it did not cause). With that
 * engine active every request would fail, so the app gives way to one line and Restart, which starts the engine and the
 * app again. Another active server keeps working, so the app stays. Nothing restarts the engine on its own.
 */
export function EngineStoppedGate(props: ParentProps) {
  const platform = usePlatform()
  const server = useServer()
  const language = useLanguage()
  const [stopped, setStopped] = createSignal(false)
  const unsubscribe = platform.onEngineExited?.(() => setStopped(true))
  if (unsubscribe) onCleanup(unsubscribe)
  const builtinStopped = () => stopped() && server.current !== undefined && ServerConnection.builtin(server.current)

  return (
    <Show
      when={!builtinStopped()}
      fallback={
        <div class="h-dvh w-screen flex flex-col items-center justify-center bg-background-base gap-6 p-6" role="alert">
          <LaunchYield reason="unreachable" />
          <div class="flex flex-col items-center max-w-md text-center">
            <Splash class="w-12 h-15 mb-4" />
            <p class="text-14-regular text-text-base">{language.t("app.engine.stopped")}</p>
          </div>
          <Button size="large" onClick={() => void platform.restart()}>
            {language.t("error.page.action.restart")}
          </Button>
        </div>
      }
    >
      {props.children}
    </Show>
  )
}
