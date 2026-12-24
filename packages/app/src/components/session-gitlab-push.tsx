import { Button } from "@vectordevai/ui/button"
import { useDialog } from "@vectordevai/ui/context/dialog"
import { Dialog } from "@vectordevai/ui/dialog"
import { Icon } from "@vectordevai/ui/icon"
import { Spinner } from "@vectordevai/ui/spinner"
import { TextField } from "@vectordevai/ui/text-field"
import { IconButtonV2 } from "@vectordevai/ui/v2/icon-button-v2"
import { TooltipV2 } from "@vectordevai/ui/v2/tooltip-v2"
import { For, Match, Show, Switch, type ComponentProps } from "solid-js"

import { usePlatform } from "@/context/platform"
import { useSDK } from "@/context/sdk"
import { OffInLocal } from "@/features/local/off-in-local"
import { useSignature } from "@/signature/flag"
import { GitlabPushDialog } from "@/signature/screens/session-dialogs/gitlab-push"
import { relativeTime } from "./github-connect-domain"
import { createGitlabPush, type GitlabPublishResult } from "./session/gitlab-push"

export function SessionGitlabPush(props: { placement?: ComponentProps<typeof TooltipV2>["placement"] }) {
  const dialog = useDialog()
  const sdk = useSDK()

  return (
    <TooltipV2 value="Commit and push this repository to GitLab" placement={props.placement ?? "bottom"} shift={-8}>
      <IconButtonV2
        type="button"
        variant="ghost-muted"
        size="large"
        icon={<Icon name="gitlab" size="small" />}
        onClick={() => dialog.show(() => <DialogGitlabPush projectPath={sdk().directory} />)}
        aria-label="Push repository to GitLab"
      />
    </TooltipV2>
  )
}

function ResultPanel(props: { result?: GitlabPublishResult }) {
  return (
    <Show when={props.result} keyed>
      {(current) => (
        <div
          class="rounded-lg border px-4 py-3"
          classList={{
            "border-[rgba(83,196,120,0.35)] bg-[rgba(83,196,120,0.08)]": current.ok,
            "border-[rgba(236,94,94,0.35)] bg-[rgba(236,94,94,0.08)]": !current.ok,
          }}
        >
          <div class="text-13-medium text-text-strong">
            {current.ok ? "Repository is up to date" : current.error || "Push failed"}
          </div>
          <Show when={current.log}>
            <details class="mt-2">
              <summary class="cursor-pointer text-12-medium text-text-weak">Command log</summary>
              <pre class="mt-2 max-h-36 overflow-auto whitespace-pre-wrap text-11-regular text-text-weak">
                {current.log}
              </pre>
            </details>
          </Show>
        </div>
      )}
    </Show>
  )
}

/** Every opener of the GitLab push dialog comes through here; the Signature shell draws its own. */
export function DialogGitlabPush(props: { projectPath: string }) {
  const signature = useSignature()
  return (
    <Show when={signature()} fallback={<GitlabPush projectPath={props.projectPath} />}>
      <GitlabPushDialog projectPath={props.projectPath} />
    </Show>
  )
}

function GitlabPush(props: { projectPath: string }) {
  const dialog = useDialog()
  const platform = usePlatform()
  // Destructured so the markup below stays as it was before the logic moved out.
  const {
    mode,
    unavailableReason,
    dialogDescription,
    authStatus,
    deviceCode,
    authError,
    starting,
    startAuth,
    copied,
    copyCode,
    openVerification,
    signOut,
    repos,
    filteredRepos,
    repoError,
    loadRepos,
    search,
    setSearch,
    selection,
    setSelection,
    name,
    setName,
    description,
    setDescription,
    commitMessage,
    setCommitMessage,
    isPrivate,
    setPrivate,
    result,
    oauthReady,
    pushing,
    pushViaOauth,
  } = createGitlabPush(props)

  return (
    <Dialog
      title="Push to GitLab"
      description={dialogDescription()}
      class="w-full max-w-[560px] mx-auto [&_[data-slot=dialog-body]]:min-h-0 [&_[data-slot=dialog-body]]:overflow-y-auto [&_[data-slot=dialog-body]]:overscroll-contain"
    >
      <div class="px-6 empty:hidden">
        <OffInLocal source={["gitlab", "git-remote"]} named />
      </div>
      <Switch>
        <Match when={mode() === "checking"}>
          <div class="flex items-center justify-center gap-3 p-10">
            <Spinner class="size-4 text-text-weak" />
            <span class="text-13-regular text-text-weak">Checking GitLab…</span>
          </div>
        </Match>

        <Match when={mode() === "unavailable"}>
          <div class="flex flex-col items-center gap-4 p-8 pt-4 text-center">
            <Icon name="gitlab" size="large" />
            <div class="text-16-medium text-text-strong">GitLab isn't available</div>
            <p class="max-w-[380px] text-13-regular text-text-weak">
              {unavailableReason() ?? "GitLab publishing isn't available in this build."}
            </p>
            <Button type="button" variant="primary" onClick={() => dialog.close()}>
              Close
            </Button>
          </div>
        </Match>

        <Match when={mode() === "signed-out"}>
          <div class="flex flex-col items-center gap-4 p-8 pt-4 text-center">
            <Icon name="gitlab" size="large" />
            <div class="text-16-medium text-text-strong">Connect GitLab</div>
            <p class="max-w-[380px] text-13-regular text-text-weak">
              Authorize Vector with your GitLab account to create GitLab projects and push this repository. No
              command-line tools required.
            </p>
            <Show when={authError()}>
              <div class="w-full rounded-lg border border-[rgba(236,94,94,0.35)] bg-[rgba(236,94,94,0.08)] px-4 py-3 text-12-regular text-text-strong">
                {authError()}
              </div>
            </Show>
            <div class="flex items-center gap-2">
              <Button type="button" variant="ghost" onClick={() => dialog.close()}>
                Close
              </Button>
              <Button type="button" variant="primary" onClick={() => void startAuth()} disabled={starting()}>
                {starting() ? "Contacting GitLab…" : "Connect GitLab"}
              </Button>
            </div>
          </div>
        </Match>

        <Match when={mode() === "device-code"}>
          <div class="flex flex-col items-center gap-4 p-8 pt-4 text-center">
            <div class="text-13-regular text-text-weak">
              Enter this code at <span class="text-13-medium text-text-strong">gitlab.com/oauth/device</span>
            </div>
            <div class="flex items-center gap-2">
              <div class="select-all rounded-lg border border-border-weak-base bg-surface-base px-5 py-3 font-mono text-[24px] font-medium tracking-[0.3em] text-text-strong">
                {deviceCode()?.userCode}
              </div>
              <Button type="button" size="small" onClick={() => void copyCode()}>
                {copied() ? "Copied" : "Copy"}
              </Button>
            </div>
            <Show when={deviceCode()?.expiresIn}>
              <div class="text-11-regular text-text-weak">
                Code expires in about {Math.max(1, Math.round((deviceCode()?.expiresIn ?? 0) / 60))} minutes.
              </div>
            </Show>
            <Button type="button" onClick={() => void openVerification()}>
              Open GitLab
            </Button>
            <Show
              when={authError()}
              fallback={
                <div class="flex items-center gap-2 text-12-regular text-text-weak">
                  <Spinner class="size-3.5" />
                  Waiting for you to authorize…
                </div>
              }
            >
              <div class="w-full rounded-lg border border-[rgba(236,94,94,0.35)] bg-[rgba(236,94,94,0.08)] px-4 py-3 text-12-regular text-text-strong">
                {authError()}
              </div>
              <Button type="button" size="small" onClick={() => void startAuth()} disabled={starting()}>
                {starting() ? "Contacting GitLab…" : "Try again"}
              </Button>
            </Show>
            <Button type="button" variant="ghost" onClick={() => dialog.close()}>
              Cancel
            </Button>
          </div>
        </Match>

        <Match when={mode() === "picker"}>
          <form
            onSubmit={(event) => {
              event.preventDefault()
              void pushViaOauth()
            }}
            class="flex flex-col gap-4 p-6 pt-2"
          >
            <div class="flex items-center justify-between gap-3 rounded-lg border border-border-weak-base bg-surface-base px-4 py-2.5">
              <div class="flex min-w-0 items-center gap-2">
                <Show when={authStatus()?.avatarUrl}>
                  <img src={authStatus()?.avatarUrl} alt="" class="size-5 shrink-0 rounded-full" />
                </Show>
                <span class="truncate text-13-medium text-text-strong">
                  Connected as {authStatus()?.login ?? "GitLab"}
                </span>
              </div>
              <Button type="button" variant="ghost" size="small" onClick={() => void signOut()} disabled={pushing()}>
                Sign out
              </Button>
            </div>

            <div role="radiogroup" aria-label="Destination GitLab project" class="flex flex-col gap-2">
              <TextField
                label="Search GitLab projects"
                hideLabel
                value={search()}
                onChange={setSearch}
                disabled={pushing()}
                placeholder="Search GitLab projects…"
              />

              <div class="max-h-[200px] overflow-y-auto rounded-lg border border-border-weak-base">
                <Show
                  when={repos()}
                  fallback={
                    <div class="flex items-center gap-2 px-4 py-3 text-12-regular text-text-weak">
                      <Spinner class="size-3.5" />
                      Loading GitLab projects…
                    </div>
                  }
                >
                  <Show when={repoError()}>
                    <div class="flex items-center justify-between gap-3 px-4 py-3">
                      <span class="text-12-regular text-text-weak">{repoError()}</span>
                      <Button type="button" size="small" onClick={() => void loadRepos()}>
                        Retry
                      </Button>
                    </div>
                  </Show>
                  <For
                    each={filteredRepos()}
                    fallback={
                      <Show when={!repoError()}>
                        <div class="px-4 py-3 text-12-regular text-text-weak">
                          {search().trim()
                            ? "No GitLab projects match your search."
                            : "No GitLab projects yet — create one below."}
                        </div>
                      </Show>
                    }
                  >
                    {(repo) => {
                      const selected = () => {
                        const current = selection()
                        return current?.kind === "repo" && current.repo.pathWithNamespace === repo.pathWithNamespace
                      }
                      return (
                        <button
                          type="button"
                          role="radio"
                          aria-checked={selected()}
                          disabled={pushing()}
                          onClick={() => setSelection({ kind: "repo", repo })}
                          class="flex w-full items-center gap-3 px-4 py-2.5 text-left transition-colors hover:bg-surface-raised-base-hover"
                          classList={{ "bg-surface-raised-base": selected() }}
                        >
                          <span class="grid size-3.5 shrink-0 place-items-center rounded-full border border-border-weak-base">
                            <Show when={selected()}>
                              <span class="size-2 rounded-full bg-[rgb(139,92,246)]" />
                            </Show>
                          </span>
                          <span class="min-w-0 flex-1 truncate text-13-medium text-text-strong">
                            {repo.pathWithNamespace}
                          </span>
                          <Show when={repo.private}>
                            <span class="shrink-0 rounded-full border border-border-weak-base px-2 py-0.5 text-11-medium text-text-weak">
                              Private
                            </span>
                          </Show>
                          <Show when={relativeTime(repo.lastActivityAt)}>
                            <span class="shrink-0 text-11-regular text-text-weak">
                              {relativeTime(repo.lastActivityAt)}
                            </span>
                          </Show>
                        </button>
                      )
                    }}
                  </For>
                </Show>
              </div>

              <div class="rounded-lg border border-border-weak-base">
                <button
                  type="button"
                  role="radio"
                  aria-checked={selection()?.kind === "create"}
                  disabled={pushing()}
                  onClick={() => setSelection({ kind: "create" })}
                  class="flex w-full items-center gap-3 px-4 py-2.5 text-left transition-colors hover:bg-surface-raised-base-hover"
                  classList={{ "bg-surface-raised-base": selection()?.kind === "create" }}
                >
                  <span class="grid size-3.5 shrink-0 place-items-center rounded-full border border-border-weak-base">
                    <Show when={selection()?.kind === "create"}>
                      <span class="size-2 rounded-full bg-[rgb(139,92,246)]" />
                    </Show>
                  </span>
                  <span class="text-13-medium text-text-strong">Create a new GitLab project</span>
                </button>
                <Show when={selection()?.kind === "create"}>
                  <div class="flex flex-col gap-3 border-t border-border-weak-base px-4 py-3">
                    <TextField
                      label="GitLab project name"
                      value={name()}
                      onChange={setName}
                      disabled={pushing()}
                      required
                    />
                    <label class="flex cursor-pointer items-center justify-between gap-4">
                      <span class="text-13-medium text-text-strong">Private GitLab project</span>
                      <input
                        type="checkbox"
                        class="size-4 accent-[rgb(139,92,246)]"
                        checked={isPrivate()}
                        disabled={pushing()}
                        onChange={(event) => setPrivate(event.currentTarget.checked)}
                      />
                    </label>
                    <TextField
                      label="Description"
                      value={description()}
                      onChange={setDescription}
                      disabled={pushing()}
                      placeholder="Optional description"
                    />
                  </div>
                </Show>
              </div>
            </div>

            <TextField
              label="Commit message"
              value={commitMessage()}
              onChange={setCommitMessage}
              disabled={pushing()}
              placeholder="Update from Vector"
            />

            <ResultPanel result={result()} />

            <div class="flex items-center justify-end gap-2">
              <Button type="button" variant="ghost" onClick={() => dialog.close()} disabled={pushing()}>
                Close
              </Button>
              <Show when={result()?.ok && result()?.url}>
                <Button type="button" onClick={() => platform.openLink(result()!.url!)}>
                  Open on GitLab
                </Button>
              </Show>
              <Button type="submit" variant="primary" disabled={!oauthReady()}>
                {pushing() ? "Pushing…" : "Commit & push"}
              </Button>
            </div>
          </form>
        </Match>
      </Switch>
    </Dialog>
  )
}
