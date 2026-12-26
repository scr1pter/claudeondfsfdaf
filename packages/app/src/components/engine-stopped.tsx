import { Show, createSignal, onCleanup, type ParentProps } from "solid-js"
import { Button } from "@vectordevai/ui/button"
import { Splash } from "@vectordevai/ui/logo"
import { VxsButton } from "@vectordevai/ui/signature/recipes/button"
import { VectorLogo } from "@vectordevai/ui/signature/vector-logo"
import { useLanguage } from "@/context/language"
import { usePlatform } from "@/context/platform"
import { ServerConnection, useServer } from "@/context/server"
import { LaunchYield } from "@/features/launch/launch-yield"
import { readSignatureMirror } from "@/signature/flag"
import { NativeWindowChrome } from "./native-window-chrome"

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
        <>
          <LaunchYield reason="unreachable" />
          {/* The mirror, not useSignature(), so the gate needs no settings around it (its unit test mounts it alone). */}
          <Show
            when={readSignatureMirror()}
            fallback={
              <div
                class="h-dvh w-screen flex flex-col items-center justify-center bg-background-base gap-6 p-6"
                role="alert"
              >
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
            {/* Says where the window's own buttons are; the page moves the window itself. */}
            <NativeWindowChrome
              enabled={!platform.surface}
              platform={platform.platform}
              os={platform.os}
              zoom={platform.webviewZoom?.()}
              signature
            />
            <div data-vxs-screen="engine-stopped">
              <span data-part="tile" aria-hidden="true">
                <VectorLogo size={56} />
              </span>
              <p role="alert">{language.t("app.engine.stopped")}</p>
              <VxsButton kind="primary" onClick={() => void platform.restart()}>
                {language.t("error.page.action.restart")}
              </VxsButton>
            </div>
          </Show>
        </>
      }
    >
      {props.children}
    </Show>
  )
}
