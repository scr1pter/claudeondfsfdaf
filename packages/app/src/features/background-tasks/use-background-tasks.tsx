import { createContext, useContext, type Accessor, type ParentProps } from "solid-js"
import { useNavigate, useParams } from "@solidjs/router"
import { usePermission } from "@/context/permission"
import { usePlatform } from "@/context/platform"
import { useSDK } from "@/context/sdk"
import { useServerSDK } from "@/context/server-sdk"
import { useServerSync } from "@/context/server-sync"
import { useSync } from "@/context/sync"
import { usePrompt, type Prompt } from "@/context/prompt"
import { ComputerStateContext, createComputerState } from "@/features/computer/use-computer-state"
import { openComputerInputCheck } from "@/features/computer/open-setup"
import { useDialog } from "@vectordevai/ui/context/dialog"
import { desktopOwns } from "@/pages/layout-computer-notify"
import { useLanguage } from "@/context/language"
import { ServerConnection } from "@/context/server"
import { giveToBox } from "@/signature/composer/keep-keyboard"
import { legacySessionHref, requireServerKey, sessionHref } from "@/utils/session-route"
import { createBackgroundTasks, type BackgroundTasks } from "./background-tasks"
import { appendTaskQuestion } from "./task-board-model"

const Context = createContext<BackgroundTasks>()

/** Undefined outside a session page, so shared components can fall back to their old rendering. */
export function useBackgroundTasks() {
  return useContext(Context)
}

export function BackgroundTasksProvider(props: ParentProps<{ sessionID: Accessor<string | undefined> }>) {
  const sdk = useSDK()
  const serverSync = useServerSync()
  const navigate = useNavigate()
  const params = useParams<{ serverKey?: string }>()
  const prompt = usePrompt()
  const language = useLanguage()
  const platform = usePlatform()
  const permission = usePermission()
  const serverSDK = useServerSDK()
  const open = (sessionID: string) =>
    navigate(
      params.serverKey
        ? sessionHref(requireServerKey(params.serverKey), sessionID)
        : legacySessionHref(sdk().directory, sessionID),
    )
  // The root's composer draft changes in place, attachments kept, and takes focus on the root's page.
  const compose = (rootID: string, change: (current: Prompt) => Prompt) => {
    const byMouse = document.activeElement?.matches("button:not(:focus-visible)")
    const target = prompt.capture({ dir: sdk().directory, id: rootID })
    const next = change(target.current())
    // For the agent, also when the box waited for a terminal command.
    target.setShell(false)
    target.set(
      next,
      next.reduce((end, part) => (part.type === "image" ? end : Math.max(end, part.end)), 0),
    )
    const give = () => {
      const box = document.querySelector<HTMLElement>('[data-component="prompt-input"]')
      // A second Enter was meant for the button: here it would send the message. After a click of the mouse the first
      // Enter is for the message.
      if (!byMouse) return giveToBox(box)
      box?.focus({ preventScroll: true })
    }
    // Without a frame between, which on a busy computer the second Enter comes before.
    if (props.sessionID() === rootID) return give()
    open(rootID)
    requestAnimationFrame(give)
  }
  const value = createBackgroundTasks({
    sessionID: props.sessionID,
    sync: useSync(),
    client: () => sdk().client,
    settle: (sessionID) => permission.settle(sessionID, sdk().directory),
    reconnects: () => serverSync().reconnects(),
    pin: (sessionID) => serverSync().session.pin(sessionID),
    unpin: (sessionID) => serverSync().session.unpin(sessionID),
    desktop: window.api?.agentTasks ? { api: window.api.agentTasks, sourcePath: () => sdk().directory } : undefined,
    open,
    openDesktop: (task) =>
      window.dispatchEvent(
        new CustomEvent("vector:open-agent-task", {
          detail: { taskID: task.id, parentSessionID: task.parentSessionID, sourcePath: sdk().directory },
        }),
      ),
    openPath: platform.platform === "desktop" && platform.openPath ? (path) => platform.openPath!(path) : undefined,
    local: () => ServerConnection.local(serverSDK().server),
    capabilities: () => serverSync().capabilities(),
    t: language.t,
    compose,
    ask: (agent, rootID) => compose(rootID, (current) => appendTaskQuestion(current, agent)),
  })
  // The desktop owns a Hands run only on its own built-in engine, judged from the page's own server, which in the new
  // layout can differ from the globally selected one. Anything else follows the engine's computer.state event.
  const sync = useSync()
  const dialog = useDialog()
  const desktop = desktopOwns(platform.computer, serverSDK().scope) ? platform.computer : undefined
  const computer = createComputerState({
    desktop,
    checkInput: desktop && (() => void openComputerInputCheck(dialog, desktop)),
    listen: (cb) =>
      serverSDK().event.listen((event) => {
        if (event.details.type === "computer.state") cb(event.details.properties)
      }),
    working: (sessionID) => {
      const status = sync().data.session_status[sessionID]
      return status && status.type !== "idle"
    },
  })
  return (
    <Context.Provider value={value}>
      <ComputerStateContext.Provider value={computer}>{props.children}</ComputerStateContext.Provider>
    </Context.Provider>
  )
}
