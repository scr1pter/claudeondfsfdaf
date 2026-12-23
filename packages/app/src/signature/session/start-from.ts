// Where a new session starts (Chat view=new, the branch chip): which branch the folder is on, and whether it runs in
// the local checkout, a new worktree or one that is there already. A branch pick is the header's `git switch`
// (header/branch-popover.tsx); the engine refuses while an agent works in the folder and in managed workspaces, and
// the disabled rows say so first.
import { createEffect, createMemo, on, type Accessor } from "solid-js"
import { createStore } from "solid-js/store"
import {
  branchPickerKeys,
  branchPickerRows,
  isManagedWorkspaceBranch,
  managedWorkspaceHint,
  type BranchOption,
} from "@/components/session/branch-picker-rows"
import { useLanguage } from "@/context/language"
import { useServerSDK } from "@/context/server-sdk"
import { useServerSync } from "@/context/server-sync"
import { formatServerError } from "@/utils/server-errors"
import { showToast } from "@/utils/toast"
import type { StartFrom } from "../composer/where-chips"

/** The branch rows: every branch in the engine's order, the ones that cannot be switched to now disabled. */
export function startBranches(branches: readonly BranchOption[], state: { busy: boolean; managed: boolean }) {
  const free = new Set(branchPickerKeys(branchPickerRows(branches, ""), state))
  return branches.map((branch) => ({ name: branch.name, disabled: !branch.current && !free.has(branch.name) }))
}

export function createStartFrom(input: {
  value: Accessor<string>
  onChange: (value: string) => void
  /** The folder the branches are read from and switched in. */
  directory: Accessor<string>
  branch: Accessor<string | undefined>
  worktrees: Accessor<readonly string[]>
}): Accessor<StartFrom> {
  const language = useLanguage()
  const serverSDK = useServerSDK()
  const serverSync = useServerSync()
  const [store, setStore] = createStore({ branches: [] as BranchOption[] })
  const client = createMemo(() => serverSDK().ensureDirSdkContext(input.directory()).client)
  const busy = createMemo(() => {
    const data = serverSync().child(input.directory())[0]
    return data.session.some((session) => data.session_working(session.id))
  })
  const managed = createMemo(() => isManagedWorkspaceBranch(input.branch() ?? ""))
  createEffect(on(input.directory, () => setStore("branches", []), { defer: true }))

  const read = () => {
    const from = input.directory()
    void client()
      .vcs.branches()
      .then((result) => {
        if (from !== input.directory()) return
        if (result.error || !result.data) throw result.error
        setStore("branches", [...result.data.branches])
      })
      .catch((error: unknown) =>
        showToast({
          variant: "error",
          title: language.t("vxs.header.branch.listFailed"),
          description: formatServerError(error, language.t, language.t("vxs.header.branch.listFailed.detail")),
        }),
      )
  }

  const change = (branch: string) =>
    void client()
      .vcs.switch({ branch, create: false })
      .then((result) => {
        if (result.error || !result.data) throw result.error
        showToast({
          variant: "success",
          icon: "circle-check",
          title: language.t("vxs.header.branch.switched", { branch: result.data.branch ?? branch }),
        })
      })
      .catch((error: unknown) =>
        showToast({
          variant: "error",
          title: language.t("vxs.header.branch.switchFailed"),
          description: formatServerError(
            error,
            language.t,
            language.t("vxs.header.branch.switchFailed.detail", { branch }),
          ),
        }),
      )

  return createMemo(() => ({
    value: input.value(),
    onChange: input.onChange,
    worktrees: input.worktrees(),
    branches: startBranches(store.branches, { busy: busy(), managed: managed() }),
    onBranch: change,
    note: busy() ? language.t("vxs.composer.branch.busy") : managed() ? managedWorkspaceHint : undefined,
    onOpen: read,
  }))
}
