// Push to GitHub (SessionTools board, overlay=push and push-new), over today's logic (components/session/github-push.ts).
// Without a Vector sign-in it is today's GitHub CLI form, in the same clothes.
import { VxsButton } from "@vectordevai/ui/signature/recipes/button"
import { VxsDialogBody } from "@vectordevai/ui/signature/recipes/dialog"
import { Match, Show, Suspense, Switch } from "solid-js"
import { createGithubDeviceSignIn } from "@/components/github-connect"
import { relativeTime } from "@/components/github-connect-domain"
import { createGithubPush } from "@/components/session/github-push"
import { useLanguage } from "@/context/language"
import { OffInLocal } from "@/features/local/off-in-local"
import { SessionDialog } from "./frame"
import {
  CommitMessageField,
  CommitWarning,
  createCommitCheck,
  keepPushWords,
  NewRepositoryFields,
  PushFooter,
  PushForm,
  PushNotice,
  PushResultCard,
  PushSignIn,
} from "./push"

type Push = ReturnType<typeof createGithubPush>

export function GithubPushDialog(props: { projectPath: string }) {
  const language = useLanguage()
  const push = createGithubPush(props)
  keepPushWords("github", props.projectPath, { ...push, busy: () => push.pushing() || push.publishing() })
  return (
    <SessionDialog
      name="push"
      width={520}
      maxHeight="88%"
      title={language.t("vxs.dialogs.push.github.title")}
      description={push.dialogDescription()}
      ready={push.mode() !== "checking"}
    >
      <div data-part="off-in-local">
        <Suspense>
          <OffInLocal source={["github", "git-remote"]} named />
        </Suspense>
      </div>
      <Switch>
        <Match when={push.mode() === "checking"}>
          <PushNotice>{language.t("vxs.dialogs.push.github.checking")}</PushNotice>
        </Match>
        <Match when={push.mode() === "signed-out"}>
          <GithubSignIn onConnected={push.connected} />
        </Match>
        <Match when={push.mode() === "picker"}>
          <PushForm
            source={{
              ...push,
              host: "github",
              projectPath: props.projectPath,
              account: () => ({ login: push.authStatus()?.login }),
              repos: () =>
                push.shownRepos()?.map((repo) => ({
                  id: repo.fullName,
                  name: repo.fullName,
                  private: repo.private,
                  when: relativeTime(repo.pushedAt),
                  pick: () => push.setSelection({ kind: "repo", repo }),
                })),
              reload: push.loadRepos,
              selected: push.selectedRepo,
              creating: () => push.selection()?.kind === "create",
              create: () => push.setSelection({ kind: "create" }),
              ready: push.oauthReady,
              push: push.pushViaOauth,
            }}
          />
        </Match>
        <Match when={push.mode() === "legacy"}>
          <CliForm push={push} projectPath={props.projectPath} />
        </Match>
      </Switch>
    </SessionDialog>
  )
}

function GithubSignIn(props: { onConnected: (login?: string) => void }) {
  const signIn = createGithubDeviceSignIn(props)
  return (
    <PushSignIn
      host="github"
      page="github.com/login/device"
      code={signIn.deviceCode}
      error={signIn.authError}
      starting={signIn.starting}
      start={signIn.startAuth}
      copied={signIn.copied}
      copy={signIn.copyCode}
      open={signIn.openVerification}
    />
  )
}

/** Pushing with this computer's own Git and GitHub CLI, for a build without Vector's GitHub sign-in. */
function CliForm(props: { push: Push; projectPath: string }) {
  const language = useLanguage()
  const push = props.push
  const check = createCommitCheck({ projectPath: props.projectPath, message: push.commitMessage, go: push.publish })
  const busy = () => push.publishing() || check.checking()
  return (
    <form
      data-part="form"
      onSubmit={(event) => {
        event.preventDefault()
        if (push.ready() && !busy()) void check.submit()
      }}
    >
      <VxsDialogBody>
        <div data-part="cli">
          <div>
            <div data-part="lead" role="status">
              {push.stateLabel()}
            </div>
            <div data-part="note">
              {push.status()?.authenticated
                ? push.status()?.detail || language.t("vxs.dialogs.push.cliReady")
                : language.t(push.desktop ? "vxs.dialogs.push.cliMissing" : "vxs.dialogs.push.desktopOnly")}
            </div>
          </div>
          <Show when={push.desktop && !push.checking() && !push.status()?.authenticated}>
            <VxsButton size={24} onClick={() => void push.detect(true)}>
              {language.t("vxs.dialogs.push.checkAgain")}
            </VxsButton>
          </Show>
        </div>
        <NewRepositoryFields
          {...push}
          host="github"
          disabled={busy()}
          note={language.t("vxs.dialogs.push.cliPrivateNote")}
        />
        <CommitMessageField {...push} disabled={busy()} />
        <CommitWarning check={check} disabled={busy() || !push.ready()} />
        <PushResultCard result={push.result()} />
      </VxsDialogBody>
      <PushFooter host="github" busy={busy()} ready={push.ready()} result={push.result()} />
    </form>
  )
}
