// The sidebar of the first run (Onboarding 156-201): no repository is known yet, so under the computer's name it says
// so and offers the two ways to one, and the account row asks to sign in. The tree and the footer draw their usual rows
// as soon as a repository is known.
import { Billing } from "@vectordevai/schema/billing"
import { Show } from "solid-js"
import { useCloneFromGithub } from "@/components/dialog-clone-github"
import { useDirectoryPicker } from "@/components/directory-picker"
import { useGlobal } from "@/context/global"
import { ServerConnection, useServer } from "@/context/server"
import { useServerSync } from "@/context/server-sync"
import { useTabs } from "@/context/tabs"
import { showToast } from "@/utils/toast"
import { useFrameContext } from "../../frame/frame-context"
import { LiveOrbit } from "../../header/live-popover"
import type { useAccountRow } from "../../sidebar/footer/account"
import { DownloadGlyph, FolderGlyph } from "./glyphs"
import { useSignIn } from "./sign-in"

/** Vector's own providers: they come with the Vector account, and no key connects them. */
export const VECTOR = ["vector", Billing.CODIUM_PROVIDER_ID]

/**
 * True once the repositories have been read and there is none. It reads the server's own list: the layout's changes with
 * every session, and drawing the sidebar again in the middle of an archive loses the keyboard's place in the tree.
 */
export function useFirstRun() {
  const server = useServer()
  return () => server.ready() && server.projects.list().length === 0
}

/**
 * True when signing in to Vector would bring something. A web build has no account of its own: its engine is signed in,
 * and once that has Vector's models there is nothing left to ask for.
 */
export function useAsksToSignIn(account: ReturnType<typeof useAccountRow>["row"]) {
  const sync = useServerSync()
  return () => {
    if (account().kind !== "workspace") return account().kind === "signed-out"
    const provider = sync().data.provider
    return !VECTOR.some(
      (id) => provider.connected.includes(id) && Object.keys(provider.all.get(id)?.models ?? {}).length > 0,
    )
  }
}

export function FirstRunRows() {
  const ctx = useFrameContext()
  const global = useGlobal()
  const server = useServer()
  const tabs = useTabs()
  const pickDirectory = useDirectoryPicker()
  const clone = useCloneFromGithub()

  const open = () => {
    const conn = server.current
    if (!conn) return
    pickDirectory({
      server: conn,
      title: ctx.t("vxs.tree.add.open"),
      multiple: true,
      onSelect: (result) => {
        const directories = [result].flat().filter((item): item is string => typeof item === "string")
        if (!directories[0]) return
        const projects = global.ensureServerCtx(conn).projects
        directories.forEach((directory) => projects.open(directory))
        projects.touch(directories[0])
        tabs.newDraft({ server: ServerConnection.key(conn), directory: directories[0] })
      },
    })
  }
  // Cloning runs on this computer, so it needs the desktop app and a local server; anywhere else the row says so.
  const cloning = () => {
    const conn = server.current
    return conn && clone.available(conn) ? conn : undefined
  }
  const fromGithub = () => {
    const conn = cloning()
    if (conn) return clone.open(conn)
    showToast({ title: ctx.t("vxs.tree.add.clone"), description: ctx.t("vxs.tree.add.cloneUnavailable") })
  }

  return (
    <>
      <div data-vxs-part="first-run-note">{ctx.t("vxs.onboarding.sidebar.empty")}</div>
      <div data-vxs-part="first-run-rows">
        <button type="button" data-component="vxs-first-run-row" aria-haspopup="dialog" onClick={open}>
          <FolderGlyph />
          <span>{ctx.t("vxs.tree.add.open")}</span>
        </button>
        <button
          type="button"
          data-component="vxs-first-run-row"
          aria-haspopup={cloning() ? "dialog" : undefined}
          onClick={fromGithub}
        >
          <DownloadGlyph />
          <span>{ctx.t("vxs.tree.add.clone")}</span>
        </button>
      </div>
    </>
  )
}

/**
 * "Sign in to Vector" where the account is. On the first run a press starts the sign-in; later, and while the browser
 * has it, the row opens the account's page.
 */
export function AccountSignIn(props: { first: boolean; pending: boolean }) {
  const ctx = useFrameContext()
  const signIn = useSignIn()
  const label = () => ctx.t(props.pending ? "vxs.sidebar.account.pending" : "vxs.sidebar.account.signIn")
  return (
    <button
      type="button"
      data-component="vxs-account-chip"
      data-vector-account-chip
      data-signed-out
      title={label()}
      onClick={() => (props.first && !props.pending ? signIn.start() : ctx.bridge.open.account())}
    >
      <span data-slot="ring" aria-hidden="true">
        <Show when={props.pending}>
          <LiveOrbit size={10} spin />
        </Show>
      </span>
      <span data-slot="text">{label()}</span>
    </button>
  )
}
