// Settings › Environment & servers (U40B, the Settings-More board's page=env and its Add and Edit server dialogs). The
// list, the row menus and the form run on the same controller as today's page (components/dialog-select-server.tsx);
// this file only draws them. WSL servers, which no board draws, are plain rows of the same list.
//
// A saved password never reaches this page: `guardSavedPassword` keeps it in the controller, which only says that there
// is one, and the field is never written to.
import { VxsButton } from "@vectordevai/ui/signature/recipes/button"
import { VxsDialog, VxsDialogBody, VxsDialogFooter, VxsDialogHeader } from "@vectordevai/ui/signature/recipes/dialog"
import {
  VxsMenu,
  VxsMenuContent,
  VxsMenuGroup,
  VxsMenuHeading,
  VxsMenuItem,
  VxsMenuSeparator,
  VxsMenuTrigger,
} from "@vectordevai/ui/signature/recipes/menu"
import { VxsTextField } from "@vectordevai/ui/signature/recipes/text-field"
import { showVxsToast } from "@vectordevai/ui/signature/recipes/toast"
import { useDialog } from "@vectordevai/ui/context/dialog"
import {
  createEffect,
  createMemo,
  createSignal,
  createUniqueId,
  For,
  onCleanup,
  onMount,
  Show,
  type ParentProps,
} from "solid-js"
import { useServerManagementController } from "@/components/dialog-select-server"
import {
  announcesServerStatus,
  DEFAULT_SERVER_USERNAME,
  serverFormStatus,
  type ServerFormStatus,
} from "@/components/server/server-form-model"
import { useServerSearch } from "@/components/settings-v2/use-server-search"
import { useLanguage } from "@/context/language"
import { usePlatform } from "@/context/platform"
import { normalizeServerUrl, ServerConnection, serverName, useServer } from "@/context/server"
import type { ServerHealth } from "@/utils/server-health"
import { DialogAddWslServer } from "@/wsl/dialog-add-server"
import { useWslServerActions } from "@/wsl/settings"
import { wslRuntimeRetryable, wslVectorAction } from "@/wsl/settings-model"
import type { VxsKey } from "../../i18n"
import { SettingsCard, SettingsCardRow, SettingsPage, SettingsSegmented } from "../parts"
import { keepPlaces } from "./servers-model"
import "./servers.css"

const announce = (title: string) => showVxsToast({ title, variant: "pill", duration: 2400 })

/** Longer than a menu takes to go and give the focus back. */
const MENU_CLOSE_MS = 500

/**
 * Another server in use draws the whole window anew, this page with it. So where the focus goes is said before such a
 * change, and the page that comes takes it.
 */
const nextFocus = { key: undefined as string | undefined, until: 0 }
const planFocus = (key?: string) => Object.assign(nextFocus, { key, until: Date.now() + 3000 })

export default function ServersPage() {
  const language = useLanguage()
  const platform = usePlatform()
  const dialogs = useDialog()
  const server = useServer()
  const controller = useServerManagementController({ stay: true })
  const list = useServerSearch(controller)
  const wsl = useWslServerActions()
  const [form, setForm] = createSignal<{ server?: ServerConnection.Http }>()
  let root: HTMLDivElement | undefined
  let rows: HTMLDivElement | undefined

  // A health check sorts the list anew. While a row's menu is open or a row has the focus nothing moves, so what is
  // about to be pressed stays under the pointer and the focus stays where it is.
  const [inUse, setInUse] = createSignal(false)
  const look = () =>
    setInUse(!!rows && (rows.contains(document.activeElement) || !!rows.querySelector('[aria-expanded="true"]')))
  // A menu that closes lets go of the focus at once and hands it back a moment later.
  const lookLater = () => setTimeout(look, MENU_CLOSE_MS)
  const use = (open: boolean) => (open ? setInUse(true) : lookLater())
  const keys = createMemo<string[]>((shown) => {
    const next = list.filtered().map((item) => ServerConnection.key(item))
    return inUse() ? keepPlaces(shown, next) : next
  }, [])
  const wslKeys = createMemo(() => list.wslServers().map((item) => item.config.id))

  // A closed dialog and a removed row leave the focus nowhere. It goes to the server's options, else to Add server. A
  // tick later: the menu and the dialog put the focus back themselves first.
  const focusServer = (key?: string) => {
    planFocus(key)
    setTimeout(() => setTimeout(giveFocus))
  }
  const giveFocus = () => {
    const options = [...(root?.querySelectorAll<HTMLElement>("[data-server]") ?? [])]
    const target =
      options.find((item) => item.dataset.server === nextFocus.key) ??
      root?.querySelector<HTMLElement>('[data-part="add"]')
    target?.focus()
    look()
    setTimeout(keepFocus, 100)
  }
  // While another server's data loads the window can leave the screen for a moment, which drops the focus again.
  const keepFocus = () => {
    if (Date.now() > nextFocus.until) return
    if (root?.isConnected && document.activeElement?.contains(root)) return giveFocus()
    setTimeout(keepFocus, 100)
  }
  onMount(keepFocus)

  const remove = async (key: ServerConnection.Key, name: string) => {
    const keys = [...(root?.querySelectorAll<HTMLElement>("[data-server]") ?? [])].map((item) => item.dataset.server)
    const at = keys.indexOf(key)
    const next = keys[at + 1] ?? keys[at - 1]
    planFocus(next)
    if (!(await controller.handleRemove(key))) return
    announce(language.t("vxs.settings.servers.done.removed", { name }))
    focusServer(next)
  }

  const setDefault = async (key: ServerConnection.Key | null, name: string) => {
    if (!(await controller.setDefault(key))) return
    announce(
      key
        ? language.t("vxs.settings.servers.done.default", { name })
        : language.t("vxs.settings.servers.done.no-default"),
    )
  }

  const isDefault = (key: string) => controller.canDefault() && controller.defaultKey() === key

  // What it does is settled when the menu opens: it stays as it was while the menu closes.
  const DefaultItem = (props: { server: ServerConnection.Key; name: string }) => {
    const remove = isDefault(props.server)
    return (
      <Show when={controller.canDefault()}>
        <OnceItem onSelect={() => void setDefault(remove ? null : props.server, props.name)}>
          {language.t(remove ? "vxs.settings.servers.default.remove" : "vxs.settings.servers.default.set")}
        </OnceItem>
      </Show>
    )
  }

  const AddButton = () => (
    <VxsButton data-part="add" onClick={() => setForm({})}>
      {language.t("vxs.settings.servers.add")}
    </VxsButton>
  )

  return (
    <SettingsPage
      title={language.t("vxs.settings.servers.title")}
      subtitle={language.t("vxs.settings.servers.subtitle")}
    >
      <div data-vxs-servers="" ref={root}>
        <div data-part="toolbar">
          <Show when={list.showSearch()}>
            <VxsTextField
              type="search"
              icon="search"
              class="vxs-servers-search"
              autocomplete="off"
              spellcheck={false}
              aria-label={language.t("vxs.settings.servers.search")}
              placeholder={language.t("vxs.settings.servers.search")}
              value={list.store.filter}
              onInput={(event) => list.setStore("filter", event.currentTarget.value)}
            />
          </Show>
          <span data-part="space" />
          <Show when={platform.wslServers} fallback={<AddButton />}>
            <VxsMenu placement="bottom-end">
              <VxsMenuTrigger as={VxsButton} data-part="add">
                {language.t("vxs.settings.servers.add")}
              </VxsMenuTrigger>
              <VxsMenuContent width={180} aria-label={language.t("vxs.settings.servers.add")}>
                <VxsMenuItem onSelect={() => setForm({})}>{language.t("vxs.settings.servers.add")}</VxsMenuItem>
                <VxsMenuItem onSelect={() => dialogs.push(() => <DialogAddWslServer />)}>
                  {language.t("vxs.settings.servers.add.wsl")}
                </VxsMenuItem>
              </VxsMenuContent>
            </VxsMenu>
          </Show>
        </div>
        <Show
          when={list.filtered().length + list.wslServers().length > 0}
          fallback={
            <p data-part="empty" role="status">
              {language.t(list.store.filter ? "vxs.settings.servers.none.found" : "vxs.settings.servers.none")}
            </p>
          }
        >
          <div ref={rows} onFocusIn={look} onFocusOut={lookLater}>
            <SettingsCard label={language.t("vxs.settings.servers.title")}>
              <Show when={wsl.api}>
                {(api) => (
                  <For each={wslKeys()}>
                    {(id) => {
                      const found = () => list.wslServers().find((entry) => entry.config.id === id)
                      // The last one is kept for the moment in which its row goes.
                      const item = createMemo<NonNullable<ReturnType<typeof found>>>(
                        (last) => found() ?? last,
                        found()!,
                      )
                      const key = ServerConnection.Key.make(id)
                      const distro = item().config.distro
                      const check = () => wsl.wsl.data?.vectorChecks[distro]
                      const busy = () => {
                        const job = wsl.wsl.data?.job
                        return job?.kind === "install-vector" && job.distro === distro
                      }
                      const version = () => {
                        const value = check()?.version
                        return value ? language.t("vxs.settings.servers.version", { version: value }) : undefined
                      }
                      const state = () => {
                        if (item().runtime.kind === "starting") return language.t("vxs.settings.servers.wsl.starting")
                        if (wslRuntimeRetryable(item().runtime) || controller.status()[key]?.healthy === false)
                          return language.t("vxs.settings.servers.offline")
                      }
                      return (
                        <SettingsCardRow
                          height={52}
                          glyph={
                            <Dot
                              health={
                                wslRuntimeRetryable(item().runtime) ? { healthy: false } : controller.status()[key]
                              }
                            />
                          }
                          title={
                            <span data-part="name">
                              <span>{distro}</span>
                              <Tag>{language.t("vxs.settings.servers.wsl")}</Tag>
                            </span>
                          }
                          description={[version(), state()].filter(Boolean).join(" · ") || undefined}
                        >
                          <>
                            <Show when={isDefault(key)}>
                              <Tag>{language.t("vxs.settings.servers.default")}</Tag>
                            </Show>
                            <Show when={wslVectorAction(check())}>
                              {(label) => (
                                <VxsButton
                                  size={24}
                                  disabled={busy() || wsl.request.isPending}
                                  onClick={() => wsl.request.mutate(() => api().installVector(distro))}
                                >
                                  {busy() ? language.t("vxs.settings.servers.wsl.updating") : label()}
                                </VxsButton>
                              )}
                            </Show>
                            <RowMenu onUse={use} server={key} name={distro} heading="vxs.settings.servers.menu.wsl">
                              <Show when={wslRuntimeRetryable(item().runtime)}>
                                <VxsMenuItem onSelect={() => wsl.request.mutate(() => api().startServer(key))}>
                                  {language.t("vxs.settings.servers.wsl.retry")}
                                </VxsMenuItem>
                              </Show>
                              <DefaultItem server={key} name={distro} />
                              <VxsMenuSeparator />
                              <OnceItem danger onSelect={() => wsl.request.mutate(() => remove(key, distro))}>
                                {language.t("vxs.settings.servers.delete")}
                              </OnceItem>
                            </RowMenu>
                          </>
                        </SettingsCardRow>
                      )
                    }}
                  </For>
                )}
              </Show>
              <For each={keys()}>
                {(id) => {
                  const found = () => list.filtered().find((entry) => ServerConnection.key(entry) === id)
                  const item = createMemo<ServerConnection.Any>((last) => found() ?? last, found()!)
                  const key = ServerConnection.key(item())
                  const builtin = () => ServerConnection.builtin(item())
                  const http = () => {
                    const conn = item()
                    return conn.type === "http" ? conn : undefined
                  }
                  const health = () => controller.status()[key]
                  const meta = () => {
                    const value = health()
                    if (value?.healthy === false) return language.t("vxs.settings.servers.offline")
                    if (!value) return language.t("vxs.settings.servers.checking")
                    return [
                      value.version
                        ? language.t("vxs.settings.servers.version", { version: value.version })
                        : undefined,
                      http() && (item().http.username || language.t("vxs.settings.servers.no-username")),
                    ]
                      .filter(Boolean)
                      .join(" · ")
                  }
                  return (
                    <SettingsCardRow
                      height={52}
                      glyph={<Dot health={health()} />}
                      title={serverName(item())}
                      description={meta() || undefined}
                    >
                      <>
                        <Show when={isDefault(key)}>
                          <Tag>{language.t("vxs.settings.servers.default")}</Tag>
                        </Show>
                        <RowMenu onUse={use} server={key} name={serverName(item())} heading="vxs.settings.servers.menu">
                          <VxsMenuItem disabled={builtin() || !http()} onSelect={() => setForm({ server: http() })}>
                            {language.t("vxs.settings.servers.edit")}
                          </VxsMenuItem>
                          <DefaultItem server={key} name={serverName(item())} />
                          <VxsMenuSeparator />
                          {/* The app lists its own servers whatever is deleted here. */}
                          <OnceItem
                            danger
                            disabled={builtin() || server.supplied(key)}
                            onSelect={() => void remove(key, serverName(item()))}
                          >
                            {language.t("vxs.settings.servers.delete")}
                          </OnceItem>
                        </RowMenu>
                      </>
                    </SettingsCardRow>
                  )
                }}
              </For>
            </SettingsCard>
          </div>
        </Show>
      </div>
      <Show when={form()} keyed>
        {(open) => (
          <ServerDialog
            server={open.server}
            onClose={(saved) => {
              setForm(undefined)
              focusServer(saved ?? (open.server && ServerConnection.key(open.server)))
            }}
          />
        )}
      </Show>
    </SettingsPage>
  )
}

const Tag = (props: ParentProps) => <span data-part="tag">{props.children}</span>

/** Filled once the server answers, a ring while it does not; faint until the first check is back. */
const Dot = (props: { health: ServerHealth | undefined }) => (
  <span data-part="dot" data-state={props.health ? (props.health.healthy ? "ready" : "offline") : "checking"} />
)

/** Runs once for each time its menu opens: the second click of a double click still reaches a menu that is closing. */
function OnceItem(props: ParentProps<{ danger?: boolean; disabled?: boolean; onSelect: () => void }>) {
  let done = false
  return (
    <VxsMenuItem
      danger={props.danger}
      disabled={props.disabled}
      onSelect={() => {
        if (done) return
        done = true
        props.onSelect()
      }}
    >
      {props.children}
    </VxsMenuItem>
  )
}

function RowMenu(
  props: ParentProps<{ server: string; name: string; heading: VxsKey; onUse: (open: boolean) => void }>,
) {
  const language = useLanguage()
  const label = () => language.t("vxs.settings.servers.options", { name: props.name })
  return (
    <VxsMenu placement="bottom-end" onOpenChange={props.onUse}>
      <VxsMenuTrigger
        type="button"
        data-part="options"
        data-server={props.server}
        aria-label={label()}
        title={language.t("vxs.settings.servers.options.title")}
      >
        <svg width="14" height="14" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
          <circle cx="6" cy="12" r="1.4" />
          <circle cx="12" cy="12" r="1.4" />
          <circle cx="18" cy="12" r="1.4" />
        </svg>
      </VxsMenuTrigger>
      <VxsMenuContent width={180} aria-label={label()}>
        <VxsMenuGroup>
          <VxsMenuHeading>{language.t(props.heading)}</VxsMenuHeading>
          {props.children}
        </VxsMenuGroup>
      </VxsMenuContent>
    </VxsMenu>
  )
}

const STATUS_WORDS: Partial<Record<ServerFormStatus, VxsKey>> = {
  idle: "vxs.settings.servers.address.help",
  checking: "vxs.settings.servers.checking",
  reachable: "vxs.settings.servers.address.reachable",
  unreachable: "vxs.settings.servers.address.unreachable",
  required: "vxs.settings.servers.address.required",
}

/** Add server, or Edit server when it is given one. `onClose` gets the key of a server that was saved. */
function ServerDialog(props: { server?: ServerConnection.Http; onClose: (saved?: string) => void }) {
  const language = useLanguage()
  const id = createUniqueId()
  let closed = false
  let saved: string | undefined
  const controller = useServerManagementController({
    navigateOnAdd: false,
    guardSavedPassword: true,
    refuseListed: language.t("vxs.settings.servers.listed"),
    stay: true,
    onSaved: (conn) => {
      saved = ServerConnection.key(conn)
      planFocus(saved)
      const name = serverName(conn)
      announce(
        props.server
          ? language.t("vxs.settings.servers.done.saved", { name })
          : language.t("vxs.settings.servers.done.added", { name }),
      )
    },
  })
  if (props.server) controller.startEdit(props.server)
  if (!props.server) controller.startAdd()
  const words = props.server ? "vxs.settings.servers.dialog.edit" : "vxs.settings.servers.dialog.add"
  const [picked, setPicked] = createSignal<"none" | "password">()
  // Until it is chosen, whether there is a saved password; the keychain may still have to say.
  const auth = () => picked() ?? (controller.formSavedPassword() ? "password" : "none")
  const [required, setRequired] = createSignal(false)
  let address: HTMLInputElement | undefined
  let password: HTMLInputElement | undefined

  const close = () => {
    if (closed) return
    closed = true
    props.onClose(saved)
  }
  // The controller leaves the form once it saved, and when nothing was changed.
  createEffect(() => {
    if (!controller.isFormMode()) close()
  })
  onCleanup(() => {
    closed = true
    controller.resetForm()
  })
  // The dialog focuses its close button a tick after it opens, so the address takes the focus the tick after.
  onMount(() => setTimeout(() => setTimeout(() => address?.focus())))

  const unread = () => {
    const saved = auth() === "password" && controller.formSavedPassword()
    return saved === "reading" || saved === "failed" ? saved : undefined
  }
  const status = () =>
    serverFormStatus({
      value: controller.formValue(),
      error: controller.formError(),
      checking: controller.formChecking(),
      // Asked without the password that is not read, a server may refuse although it is there.
      status: unread() && !controller.formStatus() ? undefined : controller.formStatus(),
      required: required(),
    })
  const wrong = () => status() === "error" || status() === "required"
  const withheld = () => auth() === "password" && controller.formSavedPassword() === "withheld"

  const pickAuth = (next: "none" | "password") => {
    setPicked(next)
    if (next === "none") {
      controller.handleFormUsernameChange()("")
      controller.handleFormPasswordChange()("")
      return
    }
    controller.handleFormUsernameChange()(props.server?.http.username || DEFAULT_SERVER_USERNAME)
    controller.keepSavedPassword()
  }

  // While the server is checked nothing can be changed. Not `disabled`, which would drop the focus.
  const waiting = () => ({
    readOnly: controller.formBusy(),
    "aria-disabled": controller.formBusy() ? (true as const) : undefined,
  })

  const submit = () => {
    if (controller.formBusy()) return
    setRequired(!normalizeServerUrl(controller.formValue()))
    if (required()) return address?.focus()
    if (withheld()) return password?.focus()
    controller.submitForm()
  }

  return (
    <VxsDialog
      open
      width={480}
      class="vxs-server-dialog"
      onOpenChange={(open: boolean) => {
        if (!open) close()
      }}
    >
      <VxsDialogHeader
        title={language.t(words)}
        description={language.t(`${words}.text`)}
        closeLabel={language.t(`${words}.close`)}
        closeTitle={language.t("vxs.settings.servers.dialog.close.title")}
      />
      <VxsDialogBody>
        <form
          id={`${id}-form`}
          onSubmit={(event) => {
            event.preventDefault()
            submit()
          }}
        >
          <div data-part="field">
            <label for={`${id}-address`}>{language.t("vxs.settings.servers.address")}</label>
            <input
              ref={address}
              id={`${id}-address`}
              data-mono=""
              type="text"
              autocomplete="off"
              spellcheck={false}
              placeholder={language.t("vxs.settings.servers.address.placeholder")}
              aria-describedby={`${id}-help`}
              aria-invalid={wrong() ? true : undefined}
              value={controller.formValue()}
              {...waiting()}
              onInput={(event) => controller.handleFormChange()(event.currentTarget.value)}
              onBlur={(event) => controller.handleFormAddressLeft(event.currentTarget)}
            />
            <p
              id={`${id}-help`}
              data-part="help"
              data-state={status()}
              aria-live={announcesServerStatus(status()) ? "polite" : "off"}
            >
              <Show when={status() === "reachable" || status() === "unreachable"}>
                <span data-part="mark" aria-hidden="true" />
              </Show>
              {controller.formError() || language.t(STATUS_WORDS[status()] ?? "vxs.settings.servers.address.help")}
            </p>
          </div>
          <div data-part="field">
            <label for={`${id}-name`}>{language.t("vxs.settings.servers.name")}</label>
            <input
              id={`${id}-name`}
              type="text"
              autocomplete="off"
              placeholder={language.t("vxs.settings.servers.name.placeholder")}
              value={controller.formName()}
              {...waiting()}
              onInput={(event) => controller.handleFormNameChange()(event.currentTarget.value)}
            />
          </div>
          <div data-part="field">
            <div data-part="label">{language.t("vxs.settings.servers.auth")}</div>
            <SettingsSegmented
              label={language.t("vxs.settings.servers.auth")}
              value={auth()}
              options={[
                { value: "none", label: language.t("vxs.settings.servers.auth.none") },
                { value: "password", label: language.t("vxs.settings.servers.auth.password") },
              ]}
              disabled={controller.formBusy()}
              onChange={pickAuth}
            />
            <p data-part="hint">{language.t("vxs.settings.servers.auth.text")}</p>
            <Show when={auth() === "password"}>
              <div data-part="pair">
                <div data-part="field">
                  <label for={`${id}-username`}>{language.t("vxs.settings.servers.username")}</label>
                  <input
                    id={`${id}-username`}
                    type="text"
                    autocomplete="off"
                    value={controller.formUsername()}
                    {...waiting()}
                    onFocus={() => setPicked("password")}
                    onInput={(event) => controller.handleFormUsernameChange()(event.currentTarget.value)}
                  />
                </div>
                <div data-part="field">
                  <label for={`${id}-password`}>{language.t("vxs.settings.servers.password")}</label>
                  {/* Only ever read. An emptied field means the saved password again, which No password takes away. */}
                  <input
                    ref={password}
                    id={`${id}-password`}
                    type="password"
                    autocomplete="new-password"
                    placeholder={
                      controller.formSavedPassword() &&
                      language.t(
                        withheld() ? "vxs.settings.servers.password.again" : "vxs.settings.servers.password.saved",
                      )
                    }
                    aria-describedby={withheld() ? `${id}-moved` : unread() ? `${id}-unread` : undefined}
                    aria-invalid={withheld() ? true : undefined}
                    {...waiting()}
                    onFocus={() => setPicked("password")}
                    onInput={(event) => {
                      controller.handleFormPasswordChange()(event.currentTarget.value)
                      if (!event.currentTarget.value) controller.keepSavedPassword()
                    }}
                  />
                </div>
              </div>
              <Show when={withheld()}>
                <p id={`${id}-moved`} data-part="moved" role="status">
                  {language.t("vxs.settings.servers.password.moved")}
                </p>
              </Show>
              <Show when={unread()}>
                {(saved) => (
                  <p id={`${id}-unread`} data-part="moved" role="status">
                    {language.t(`vxs.settings.servers.password.${saved()}`)}
                  </p>
                )}
              </Show>
            </Show>
          </div>
        </form>
      </VxsDialogBody>
      <VxsDialogFooter>
        <VxsButton kind="ghost" onClick={close}>
          {language.t("vxs.settings.servers.cancel")}
        </VxsButton>
        <VxsButton
          kind="primary"
          type="submit"
          form={`${id}-form`}
          aria-disabled={controller.formBusy() ? true : undefined}
        >
          {language.t(props.server ? "vxs.settings.servers.save" : "vxs.settings.servers.add")}
        </VxsButton>
      </VxsDialogFooter>
    </VxsDialog>
  )
}
