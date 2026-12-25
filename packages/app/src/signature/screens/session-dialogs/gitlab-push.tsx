// Push to GitLab: the board draws GitHub only; this is the same dialog over today's GitLab logic
// (components/session/gitlab-push.ts), with today's words.
import { Match, Suspense, Switch } from "solid-js"
import { relativeTime } from "@/components/github-connect-domain"
import { createGitlabPush } from "@/components/session/gitlab-push"
import { useLanguage } from "@/context/language"
import { OffInLocal } from "@/features/local/off-in-local"
import { SessionDialog } from "./frame"
import { keepPushWords, PushForm, PushNotice, PushSignIn } from "./push"

export function GitlabPushDialog(props: { projectPath: string }) {
  const language = useLanguage()
  const push = createGitlabPush(props)
  keepPushWords("gitlab", props.projectPath, { ...push, busy: push.pushing })
  const selected = () => {
    const current = push.selection()
    return current?.kind === "repo" ? current.repo.pathWithNamespace : undefined
  }
  return (
    <SessionDialog
      name="push"
      width={520}
      maxHeight="88%"
      title={language.t("vxs.dialogs.push.gitlab.title")}
      description={push.dialogDescription()}
      ready={push.mode() !== "checking"}
    >
      <div data-part="off-in-local">
        <Suspense>
          <OffInLocal source={["gitlab", "git-remote"]} named />
        </Suspense>
      </div>
      <Switch>
        <Match when={push.mode() === "checking"}>
          <PushNotice>{language.t("vxs.dialogs.push.gitlab.checking")}</PushNotice>
        </Match>
        <Match when={push.mode() === "unavailable"}>
          <PushNotice title={language.t("vxs.dialogs.push.unavailable")}>
            {push.unavailableReason() ?? language.t("vxs.dialogs.push.unavailableNote")}
          </PushNotice>
        </Match>
        <Match when={push.mode() === "signed-out" || push.mode() === "device-code"}>
          <PushSignIn
            host="gitlab"
            page="gitlab.com/oauth/device"
            code={() => (push.mode() === "device-code" ? push.deviceCode() : undefined)}
            error={push.authError}
            starting={push.starting}
            start={push.startAuth}
            copied={push.copied}
            copy={push.copyCode}
            open={push.openVerification}
          />
        </Match>
        <Match when={push.mode() === "picker"}>
          <PushForm
            source={{
              ...push,
              host: "gitlab",
              projectPath: props.projectPath,
              account: () => ({ login: push.authStatus()?.login }),
              repos: () =>
                push.repos()
                  ? push.filteredRepos().map((repo) => ({
                      id: repo.pathWithNamespace,
                      name: repo.pathWithNamespace,
                      private: repo.private,
                      when: relativeTime(repo.lastActivityAt),
                      pick: () => push.setSelection({ kind: "repo", repo }),
                    }))
                  : undefined,
              reload: push.loadRepos,
              selected,
              creating: () => push.selection()?.kind === "create",
              create: () => push.setSelection({ kind: "create" }),
              ready: push.oauthReady,
              push: push.pushViaOauth,
            }}
          />
        </Match>
      </Switch>
    </SessionDialog>
  )
}
