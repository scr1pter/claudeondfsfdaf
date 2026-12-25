// Open from GitHub (Onboarding step=clone): the repository, the folder it goes into, the device code that connects an
// account, and the download. The bridge calls are today's (components/dialog-clone-github.tsx and github-connect.tsx);
// this draws them.
import { useDialog } from "@vectordevai/ui/context/dialog"
import { VxsButton } from "@vectordevai/ui/signature/recipes/button"
import { VxsDialogBody, VxsDialogFooter, VxsDialogHeader } from "@vectordevai/ui/signature/recipes/dialog"
import { createMemo, Match, Show, Suspense, Switch } from "solid-js"
import { createGithubClone } from "@/components/dialog-clone-github"
import { createGithubDeviceSignIn, type GithubRepo } from "@/components/github-connect"
import { filterGithubRepos } from "@/components/github-connect-domain"
import { useLanguage } from "@/context/language"
import { OffInLocal } from "@/features/local/off-in-local"
import { homePath } from "../../composer/home-path"
import { Choices, Field, focusSoon, Panel, Waiting } from "./dialog-parts"

/** The row for a pasted link; GitHub's own names never start with a colon. */
const TYPED = ":typed"

export function DialogCloneRepository(props: { home?: string; onOpened: (directory: string) => void }) {
  const dialog = useDialog()
  const language = useLanguage()
  const github = createGithubClone(props)
  const signIn = () => github.setStore("mode", "sign-in")
  const short = (path: string | undefined) => path && homePath(path, props.home)
  const repos = () => filterGithubRepos(github.repos() ?? [], github.listQuery())
  // A pasted link is a row of its own, first and chosen, unless it is one of the person's own repositories.
  const rows = createMemo(() => {
    const own: { key: string; repo?: GithubRepo }[] = github.signedIn()
      ? repos().map((repo) => ({ key: repo.fullName, repo }))
      : []
    return github.parsedRepo() ? [{ key: TYPED }, ...own] : own
  })
  const typedName = () => {
    const typed = github.parsedRepo()
    return typed ? `${typed.owner}/${typed.name}` : ""
  }
  // The folder's name follows the repository's; it is asked for once that name is taken.
  const naming = () => github.store.folderEdited || github.failure()?.kind === "exists"

  return (
    <Panel name="clone">
      <VxsDialogHeader
        title={language.t("vxs.onboarding.clone.title")}
        description={language.t("vxs.onboarding.clone.description")}
        closeLabel={language.t("vxs.onboarding.close", { title: language.t("vxs.onboarding.clone.title") })}
        closeTitle={language.t("common.close")}
      />
      <div data-slot="off-in-local">
        <Suspense>
          <OffInLocal source={["github", "git-remote"]} named />
        </Suspense>
      </div>
      <Switch>
        <Match when={github.store.mode === "checking"}>
          <VxsDialogBody>
            <Waiting>{language.t("vxs.onboarding.clone.checking")}</Waiting>
          </VxsDialogBody>
        </Match>
        <Match when={github.store.mode === "sign-in"}>
          <DeviceCode onConnected={github.connected} onBack={() => github.setStore("mode", "form")} />
        </Match>
        <Match when={github.store.mode === "cloning"}>
          <VxsDialogBody>
            <p data-slot="text">
              {language.t("vxs.onboarding.clone.running", {
                repository: github.selected() ? `${github.selected()!.owner}/${github.selected()!.name}` : "",
                folder: short(github.destination()) ?? "",
              })}
            </p>
            <div
              role="progressbar"
              aria-label={github.phase()}
              aria-valuemin={0}
              aria-valuemax={100}
              aria-valuenow={github.progress()?.percent ?? 0}
              data-slot="progress"
            >
              <span style={{ width: `${github.progress()?.percent ?? 0}%` }} />
            </div>
            {/* The percent is for the eye; the bar above has it for a reader, who hears only each new phase. */}
            <Waiting>
              <div>
                {github.phase()}
                <span aria-hidden="true">{github.percent() ? ` ${github.percent()}` : ""}</span>
              </div>
            </Waiting>
          </VxsDialogBody>
          <VxsDialogFooter>
            <VxsButton
              kind="ghost"
              ref={focusSoon}
              // Not disabled, which would drop the keyboard's focus on the page.
              aria-disabled={github.store.canceling}
              onClick={() => {
                if (!github.store.canceling) github.cancelClone()
              }}
            >
              {language.t(github.store.canceling ? "vxs.onboarding.clone.canceling" : "vxs.onboarding.clone.cancel")}
            </VxsButton>
          </VxsDialogFooter>
        </Match>
        <Match when={github.store.mode === "form"}>
          <form data-slot="form" onSubmit={(event) => void github.clone(event)}>
            <VxsDialogBody>
              <Show when={github.auth()?.configured}>
                <div data-slot="line">
                  <Show
                    when={github.signedIn()}
                    fallback={
                      <>
                        <span>{language.t("vxs.onboarding.clone.signedOut")}</span>
                        <VxsButton size={24} onClick={signIn}>
                          {language.t("vxs.onboarding.clone.connect")}
                        </VxsButton>
                      </>
                    }
                  >
                    <span data-slot="dot" aria-hidden="true" />
                    <span>
                      {language.t("vxs.onboarding.clone.connected")}{" "}
                      <span data-slot="value">{github.auth()?.login ? `@${github.auth()?.login}` : "GitHub"}</span>
                    </span>
                    <VxsButton
                      kind="ghost"
                      size={24}
                      aria-label={language.t("vxs.onboarding.clone.account")}
                      onClick={signIn}
                    >
                      {language.t("vxs.onboarding.clone.change")}
                    </VxsButton>
                  </Show>
                </div>
              </Show>
              <div data-slot="search">
                <Field
                  ref={focusSoon}
                  quiet
                  type="search"
                  label={language.t(
                    github.signedIn() ? "vxs.onboarding.clone.search" : "vxs.onboarding.clone.search.signedOut",
                  )}
                  placeholder={language.t(
                    github.signedIn() ? "vxs.onboarding.clone.search" : "vxs.onboarding.clone.search.signedOut",
                  )}
                  value={github.store.query}
                  onValue={(value) => void github.updateQuery(value)}
                />
              </div>
              <Show when={rows().length}>
                <Choices
                  label={language.t("vxs.onboarding.clone.repository")}
                  items={rows()}
                  key={(row) => row.key}
                  name={(row) =>
                    row.repo?.private
                      ? language.t("vxs.onboarding.clone.row.private", { name: row.repo.fullName })
                      : (row.repo?.fullName ?? typedName())
                  }
                  chosen={github.store.clicked ?? (github.parsedRepo() ? TYPED : undefined)}
                  onChoose={(row) => {
                    github.setStore("clicked", row.repo?.fullName)
                    github.setFailure(undefined)
                  }}
                >
                  {(row) => (
                    <>
                      <span data-slot="repository">{row.repo?.fullName ?? typedName()}</span>
                      <Show when={row.repo?.private}>
                        <span data-slot="tag">{language.t("vxs.onboarding.clone.private")}</span>
                      </Show>
                    </>
                  )}
                </Choices>
              </Show>
              <Show when={github.signedIn() && !github.repos()}>
                <Waiting>{language.t("vxs.onboarding.clone.loading")}</Waiting>
              </Show>
              <Show when={github.store.repoError}>
                {(error) => (
                  <div data-slot="line">
                    <span role="alert">{error()}</span>
                    <VxsButton size={24} onClick={() => void github.loadRepos()}>
                      {language.t("vxs.onboarding.retry")}
                    </VxsButton>
                  </div>
                )}
              </Show>
              <Show
                when={
                  github.signedIn()
                    ? github.repos() && !github.store.repoError && !repos().length && github.emptyText()
                    : github.parseError()
                }
              >
                {(words) => (
                  <p role="status" data-slot="empty">
                    {words()}
                  </p>
                )}
              </Show>
              <div data-slot="line" data-into>
                <span title={github.destination()}>
                  {language.t("vxs.onboarding.clone.into")}{" "}
                  <span data-slot="value" data-mono>
                    {short(github.parent()?.path) ?? "…"}
                  </span>
                </span>
                <VxsButton
                  kind="ghost"
                  size={24}
                  aria-label={language.t("vxs.onboarding.clone.folder.change")}
                  disabled={!github.parent()}
                  onClick={() => void github.changeParent()}
                >
                  {language.t("vxs.onboarding.clone.change")}
                </VxsButton>
              </div>
              <Show when={naming()}>
                <Field
                  ref={(element) => (github.folderField.current = element)}
                  label={language.t("vxs.onboarding.clone.name")}
                  value={github.store.folder}
                  onValue={(value) => {
                    github.setStore({ folder: value, folderEdited: true })
                    github.setFailure(undefined)
                  }}
                />
              </Show>
              <Show when={github.failure()} keyed>
                {(failure) => (
                  <div data-slot="failure">
                    <p role="alert" data-slot="error">
                      {failure.error}
                    </p>
                    <Show when={failure.detail}>
                      <details>
                        <summary>{language.t("vxs.onboarding.clone.output")}</summary>
                        <pre>{failure.detail}</pre>
                      </details>
                    </Show>
                    <Show when={failure.kind === "auth" && github.auth()?.configured && !github.signedIn()}>
                      <VxsButton size={24} onClick={signIn}>
                        {language.t("vxs.onboarding.clone.connect")}
                      </VxsButton>
                    </Show>
                  </div>
                )}
              </Show>
              <Show when={github.store.notice}>
                <p role="status" data-slot="help">
                  {github.store.notice}
                </p>
              </Show>
            </VxsDialogBody>
            <VxsDialogFooter>
              <VxsButton kind="ghost" onClick={() => dialog.close()}>
                {language.t("common.cancel")}
              </VxsButton>
              <VxsButton kind="primary" type="submit" disabled={!github.ready()}>
                {language.t("vxs.onboarding.clone.action")}
              </VxsButton>
            </VxsDialogFooter>
          </form>
        </Match>
      </Switch>
    </Panel>
  )
}

/** GitHub's device flow: a code to enter on github.com. Leaving stops the wait. */
export function DeviceCode(props: {
  onConnected: (login?: string) => void
  onBack: () => void
  /** On a page and not in a dialog (Settings › GitHub): its own words, what else GitHub asks for, and Cancel for Back. */
  page?: { intro: string; note: string }
}) {
  const language = useLanguage()
  const device = createGithubDeviceSignIn({
    autoStart: true,
    // Setting up a workflow needs GitHub's leave to change workflow files.
    workflow: !!props.page,
    onConnected: (login) => props.onConnected(login),
  })
  const back = { current: undefined as HTMLElement | undefined }
  const minutes = () => Math.max(1, Math.round((device.deviceCode()?.expiresIn ?? 0) / 60))
  const leave = () => (
    <VxsButton
      kind="ghost"
      data-slot="start"
      ref={(element: HTMLElement) => {
        back.current = element
        focusSoon(element)
      }}
      onClick={() => props.onBack()}
    >
      {language.t(props.page ? "common.cancel" : "vxs.onboarding.back")}
    </VxsButton>
  )
  return (
    <>
      <div data-slot="device">
        <h3>{language.t("vxs.onboarding.clone.connect")}</h3>
        <p data-slot="intro">{props.page?.intro ?? language.t("vxs.onboarding.clone.intro")}</p>
        <Show when={device.deviceCode()}>
          {(code) => (
            <>
              <p data-slot="where">
                {language.t("vxs.onboarding.clone.enter")} <span>github.com/login/device</span>
              </p>
              <div data-slot="code">
                <span>{code().userCode}</span>
                <VxsButton
                  size={24}
                  aria-label={language.t("vxs.onboarding.clone.copy")}
                  onClick={() => void device.copyCode()}
                >
                  {language.t(device.copied() ? "vxs.onboarding.copied" : "vxs.onboarding.copy")}
                </VxsButton>
              </div>
              <Show when={code().expiresIn}>
                <p data-slot="expires">{language.t("vxs.onboarding.clone.expires", { minutes: minutes() })}</p>
              </Show>
              <Show when={props.page}>{(page) => <p data-slot="intro">{page().note}</p>}</Show>
              <VxsButton ref={focusSoon} onClick={() => void device.openVerification()}>
                {language.t("vxs.onboarding.clone.open")}
              </VxsButton>
            </>
          )}
        </Show>
        <Show
          when={device.authError()}
          fallback={
            <Waiting>
              {language.t(device.deviceCode() ? "vxs.onboarding.clone.waiting" : "vxs.onboarding.clone.contacting")}
            </Waiting>
          }
        >
          {(error) => (
            <>
              <p role="alert" data-slot="error">
                {error()}
              </p>
              <VxsButton
                size={24}
                ref={focusSoon}
                onClick={() => {
                  // The button leaves with the message; the keyboard waits on Back until there is a code.
                  void device.startAuth()
                  back.current?.focus()
                }}
              >
                {language.t("vxs.onboarding.retry")}
              </VxsButton>
            </>
          )}
        </Show>
        <Show when={props.page}>{leave()}</Show>
      </div>
      <Show when={!props.page}>
        <VxsDialogFooter>{leave()}</VxsDialogFooter>
      </Show>
    </>
  )
}
