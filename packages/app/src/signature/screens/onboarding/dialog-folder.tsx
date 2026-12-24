// Open a folder (Onboarding step=folder), for a computer without a folder picker of its own: the browser and remote
// servers. The path is typed or walked down to; the engine is asked for one folder's list at a time, as today's picker
// (components/directory-picker-domain.ts) does. Opened by useDirectoryPicker.
import { getFilename } from "@vectordevai/core/util/path"
import { useDialog } from "@vectordevai/ui/context/dialog"
import { VxsButton } from "@vectordevai/ui/signature/recipes/button"
import { VxsDialogBody, VxsDialogFooter, VxsDialogHeader } from "@vectordevai/ui/signature/recipes/dialog"
import { createMemo, createResource, createSignal, Show } from "solid-js"
import { displayPickerPath, joinPickerPath, nativePickerPath, pickerParent } from "@/components/directory-picker-domain"
import { useGlobal } from "@/context/global"
import { useLanguage } from "@/context/language"
import type { ServerConnection } from "@/context/server"
import { Choices, Field, Panel } from "./dialog-parts"
import { FolderGlyph } from "./glyphs"
import { folderQuery, headBranch, walkFolders, type Folder } from "./onboarding-model"

/** How many folders are asked for the branch they are on. */
const BRANCHES = 40

type Found = { folders: readonly Folder[]; at?: string; failed?: boolean }

export function DialogOpenFolder(props: { server: ServerConnection.Any; onSelect: (directory: string) => void }) {
  const dialog = useDialog()
  const language = useLanguage()
  const { sync, sdk, projects } = useGlobal().ensureServerCtx(props.server)
  const [asked] = createResource(
    () => !sync.data.path.home,
    () =>
      sdk.client.path
        .get()
        .then((result) => result.data?.home)
        .catch(() => undefined),
  )
  const home = () => sync.data.path.home || asked.latest || ""
  // Where the last repository is, since the next one is usually beside it.
  const last = projects.last() ?? projects.list()[0]?.worktree
  const [text, setText] = createSignal(last ? displayPickerPath(pickerParent(last), "~", home()) : "~")
  const [chosen, setChosen] = createSignal<string>()

  const cache = new Map<string, Promise<readonly Folder[] | undefined>>()
  const list = (directory: string) => {
    const known = cache.get(directory)
    if (known) return known
    const request = sdk.client.file
      .list({ directory, path: "" })
      .then((result) =>
        result.data
          ?.filter((node) => node.type === "directory")
          .map((node) => ({ name: node.name, absolute: joinPickerPath(directory, node.name) })),
      )
      .catch(() => {
        cache.delete(directory)
        return undefined
      })
    cache.set(directory, request)
    return request
  }
  const [found] = createResource(
    () => (home() ? { text: text(), home: home() } : undefined),
    async (input): Promise<Found> => {
      const query = folderQuery(input.text, input.home)
      if (query.type === "empty") return { folders: [] }
      if (query.type === "path") return walkFolders(query.path, input.home, list)
      return sdk.client.find
        .files({ directory: input.home, query: query.words, type: "directory", limit: 50 })
        .then((result) => ({
          folders: (result.data ?? []).map((path) => ({
            name: path.replace(/[\\/]+$/, ""),
            absolute: joinPickerPath(input.home, path),
          })),
        }))
        .catch(() => ({ folders: [], failed: true }))
    },
  )
  const folders = () => found.latest?.folders ?? []
  const [branches] = createResource(
    () => found.latest?.folders.slice(0, BRANCHES),
    (items) =>
      Promise.all(
        items.map((folder) =>
          sdk.client.file
            .read({ directory: pickerParent(folder.absolute), path: `${getFilename(folder.absolute)}/.git/HEAD` })
            .then((result) => [folder.absolute, headBranch(result.data?.content)] as const)
            .catch(() => [folder.absolute, undefined] as const),
        ),
      ).then((entries) => new Map(entries)),
  )

  const target = createMemo(() => {
    if (found.loading) return undefined
    const row = folders().find((folder) => folder.absolute === chosen())
    return row?.absolute ?? found.latest?.at
  })
  const type = (value: string) => {
    setText(value)
    setChosen(undefined)
  }
  const open = (directory: string | undefined) => {
    if (!directory) return
    // As the computer writes it: an open repository is known by its exact path.
    props.onSelect(nativePickerPath(directory))
    dialog.close()
  }
  const label = () => language.t("vxs.onboarding.folder.list", { folder: text().trim() || "~" })
  const name = (folder: Folder) => {
    const branch = branches.latest?.get(folder.absolute)
    return branch ? language.t("vxs.onboarding.folder.row", { name: folder.name, branch }) : folder.name
  }

  return (
    <Panel name="folder">
      <VxsDialogHeader
        title={language.t("vxs.onboarding.folder.title")}
        description={language.t("vxs.onboarding.folder.description")}
        closeLabel={language.t("vxs.onboarding.close", { title: language.t("vxs.onboarding.folder.title") })}
        closeTitle={language.t("common.close")}
      />
      <form
        data-slot="form"
        onSubmit={(event) => {
          event.preventDefault()
          open(target())
        }}
      >
        <VxsDialogBody>
          <Field autofocus label={language.t("vxs.onboarding.folder.field")} value={text()} onValue={type} />
          <Show
            when={folders().length}
            fallback={
              <p role="status" data-slot="empty">
                {language.t(
                  found.loading || !home()
                    ? "common.loading"
                    : found.latest?.failed
                      ? "vxs.onboarding.folder.failed"
                      : "dialog.directory.empty",
                )}
              </p>
            }
          >
            <Choices
              label={label()}
              items={folders()}
              key={(folder) => folder.absolute}
              name={name}
              chosen={chosen()}
              onChoose={(folder) => setChosen(folder.absolute)}
              // A second click goes into the folder, to choose one inside it.
              onOpen={(folder) => type(displayPickerPath(folder.absolute, "~", home()))}
            >
              {(folder) => (
                <>
                  <span data-slot="icon" aria-hidden="true">
                    <FolderGlyph />
                  </span>
                  <span data-slot="name">{folder.name}</span>
                  <Show when={branches.latest?.get(folder.absolute)}>
                    {(branch) => <span data-slot="branch">{branch()}</span>}
                  </Show>
                </>
              )}
            </Choices>
          </Show>
        </VxsDialogBody>
        <VxsDialogFooter>
          <VxsButton kind="ghost" onClick={() => dialog.close()}>
            {language.t("common.cancel")}
          </VxsButton>
          <VxsButton kind="primary" type="submit" disabled={!target()}>
            {language.t("vxs.onboarding.folder.open")}
          </VxsButton>
        </VxsDialogFooter>
      </form>
    </Panel>
  )
}
