import { useMutation } from "@tanstack/solid-query"
import { useDialog } from "@vectordevai/ui/context/dialog"
import { toaster } from "@vectordevai/ui/toast"
import { useLanguage } from "@/context/language"
import { usePlatform } from "@/context/platform"
import { ServerConnection } from "@/context/server"
import { useServerSDK } from "@/context/server-sdk"
import { useSync } from "@/context/sync"
import { showToast } from "@/utils/toast"
import type { McpLocalConfig, McpRemoteConfig, McpStatus } from "@vectordevai/sdk/v2/client"

type AddMcpInput = {
  name: string
  config: McpLocalConfig | McpRemoteConfig
  secrets?: Record<string, string>
}

export function useMcpAdd() {
  const sync = useSync()
  const language = useLanguage()

  return useMutation(() => ({
    mutationFn: (input: AddMcpInput) => sync().mcp.add(input.name, input.config, input.secrets),
    // The add succeeds as a request even when the server fails to start, so report the
    // real post-connect status: only claim "connected" when the tools are actually live,
    // otherwise the agent silently has no browser/tool access despite a success toast.
    onSuccess: (status: McpStatus | undefined, input) => {
      if (status?.status === "connected") {
        showToast({
          variant: "success",
          title: "MCP connected",
          description: `${input.name} is now available to Vector.`,
        })
        return
      }
      if (status?.status === "needs_auth" || status?.status === "needs_client_registration") {
        showToast({
          variant: "default",
          title: "Authorization required",
          description: `${input.name} was added. Finish authorizing it to start using it.`,
        })
        return
      }
      showToast({
        variant: "error",
        title: "MCP not connected",
        description:
          (status && "error" in status && status.error) ||
          `${input.name} was added but failed to start. Check its command and that its requirements (e.g. Node/npx, Google Chrome) are installed.`,
      })
    },
    onError: (error) =>
      showToast({
        variant: "error",
        title: language.t("common.requestFailed"),
        description: error instanceof Error ? error.message : String(error),
      }),
  }))
}

/** `failed` takes over saying what went wrong, for a caller that knows whether anyone still waits for the answer. */
export function useMcpToggle(failed?: (error: unknown) => void) {
  const sync = useSync()
  const language = useLanguage()
  const serverSDK = useServerSDK()
  const platform = usePlatform()
  const dialog = useDialog()

  // The engine opens the sign-in page itself. Where it cannot open a browser, its link is shown until the sign-in ends.
  const toggleHere = async (name: string) => {
    const shown: number[] = []
    await sync()
      .mcp.toggle(name, (url) =>
        shown.push(
          showToast({
            title: language.t("mcp.signIn.title", { name }),
            description: language.t("mcp.signIn.noBrowser", { url }),
            persistent: true,
            actions: [{ label: language.t("mcp.signIn.open"), onClick: () => platform.openLink(url) }],
          }),
        ),
      )
      .finally(() => shown.forEach((id) => toaster.dismiss(id)))
  }

  return useMutation(() => ({
    mutationFn: async (name: string) => {
      // What asked. It has the focus again when the question closes, if nothing else had it.
      const from = document.activeElement
      // A WSL engine runs on this computer too: it opens the sign-in page in this computer's browser, and the browser
      // comes back to it through localhost.
      if (
        sync().data.mcp?.[name]?.status !== "needs_auth" ||
        serverSDK().server.type === "sidecar" ||
        ServerConnection.local(serverSDK().server)
      )
        return toggleHere(name)
      // An engine on another computer would open the sign-in page there and wait for the browser to come back to that
      // computer, so the page opens here and the person pastes back the address it ends on.
      const { askMcpSignIn } = await import("@/components/dialog-mcp-sign-in")
      return sync().mcp.signIn(name, {
        open: (url) => platform.openLink(url),
        ask: (url, state) => askMcpSignIn(dialog, { name, url, state }, from),
      })
    },
    onError: (error) => {
      if (failed) return failed(error)
      showToast({
        variant: "error",
        title: language.t("common.requestFailed"),
        description: error instanceof Error ? error.message : String(error),
      })
    },
  }))
}

export function useMcpRemove() {
  const sync = useSync()
  const language = useLanguage()

  return useMutation(() => ({
    mutationFn: (name: string) => sync().mcp.remove(name),
    onSuccess: (_result, name) =>
      showToast({
        variant: "success",
        title: "Integration removed",
        description: `${name} and its stored credentials were removed from this repository.`,
      }),
    onError: (error) =>
      showToast({
        variant: "error",
        title: language.t("common.requestFailed"),
        description: error instanceof Error ? error.message : String(error),
      }),
  }))
}
