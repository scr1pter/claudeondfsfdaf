import { Button } from "@vectordevai/ui/button"
import { useDialog } from "@vectordevai/ui/context/dialog"
import { Dialog } from "@vectordevai/ui/dialog"
import { Icon } from "@vectordevai/ui/icon"
import { Spinner } from "@vectordevai/ui/spinner"
import { TextField } from "@vectordevai/ui/text-field"
import { IconButtonV2 } from "@vectordevai/ui/v2/icon-button-v2"
import { TooltipV2 } from "@vectordevai/ui/v2/tooltip-v2"
import { Match, Show, Switch, type ComponentProps } from "solid-js"

import { usePlatform } from "@/context/platform"
import { useSDK } from "@/context/sdk"
import { OffInLocal } from "@/features/local/off-in-local"
import { useSignature } from "@/signature/flag"
import { GithubPushDialog } from "@/signature/screens/session-dialogs/github-push"
import { GithubDeviceSignIn, GithubRepoOptions, type GithubPublishResult } from "./github-connect"
import { createGithubPush } from "./session/github-push"

export function SessionGithubPush(props: { placement?: ComponentProps<typeof TooltipV2>["placement"] }) {
  const dialog = useDialog()
  const sdk = useSDK()

  return (
    <TooltipV2 value="Commit and push this repository to GitHub" placement={props.placement ?? "bottom"} shift={-8}>
      <IconButtonV2
        type="button"
        variant="ghost-muted"
        size="large"
        icon={<Icon name="github" size="small" />}
        onClick={() => dialog.show(() => <DialogGithubPush projectPath={sdk().directory} />)}
        aria-label="Push repository to GitHub"
      />
    </TooltipV2>
  )
}

function ResultPanel(props: { result?: GithubPublishResult }) {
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

/** Every opener of the GitHub push dialog comes through here; the Signature shell draws its own. */
export function DialogGithubPush(props: { projectPath: string }) {
  const signature = useSignature()
  return (
    <Show when={signature()} fallback={<GithubPush projectPath={props.projectPath} />}>
      <GithubPushDialog projectPath={props.projectPath} />
    </Show>
  )
}

function GithubPush(props: { projectPath: string }) {
  const dialog = useDialog()
  const platform = usePlatform()
  // Destructured so the markup below stays as it was before the logic moved out.
  const {
    desktop,
    mode,
    status,
    checking,
    detect,
    stateLabel,
    dialogDescription,
    ready,
    publishing,
    publish,
    name,
    setName,
    description,
    setDescription,
    commitMessage,
    setCommitMessage,
    isPrivate,
    setPrivate,
    result,
    authStatus,
    connected,
    signOut,
    shownRepos,
    repoError,
    loadRepos,
    search,
    setSearch,
    selection,
    setSelection,
    selectedRepo,
    oauthReady,
    pushing,
    pushViaOauth,
  } = createGithubPush(props)

  return (
    <Dialog
      title="Push to GitHub"
      description={dialogDescription()}
      class="w-full max-w-[560px] mx-auto [&_[data-slot=dialog-body]]:min-h-0 [&_[data-slot=dialog-body]]:overflow-y-auto [&_[data-slot=dialog-body]]:overscroll-contain"
    >
      <div class="px-6 empty:hidden">
        <OffInLocal source={["github", "git-remote"]} named />
      </div>
      <Switch>
        <Match when={mode() === "checking"}>
          <div class="flex items-center justify-center gap-3 p-10">
            <Spinner class="size-4 text-text-weak" />
            <span class="text-13-regular text-text-weak">Checking GitHub…</span>
          </div>
        </Match>

        <Match when={mode() === "signed-out"}>
          <GithubDeviceSignIn
            intro="Authorize Vector with your GitHub account to create repositories and push your changes. No command-line tools required."
            onConnected={connected}
            onClose={() => dialog.close()}
          />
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
                  Connected as {authStatus()?.login ?? "GitHub"}
                </span>
              </div>
              <Button type="button" variant="ghost" size="small" onClick={() => void signOut()} disabled={pushing()}>
                Sign out
              </Button>
            </div>

            <div role="radiogroup" aria-label="Destination repository" class="flex flex-col gap-2">
              <TextField
                label="Search repositories"
                hideLabel
                value={search()}
                onChange={setSearch}
                disabled={pushing()}
                placeholder="Search repositories…"
              />

              <GithubRepoOptions
                repos={shownRepos()}
                error={repoError()}
                query=""
                selected={selectedRepo()}
                disabled={pushing()}
                emptyText={
                  search().trim() ? "No repositories match your search." : "No repositories yet — create one below."
                }
                onSelect={(repo) => setSelection({ kind: "repo", repo })}
                onRetry={() => void loadRepos()}
              />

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
                  <span class="text-13-medium text-text-strong">Create new repository</span>
                </button>
                <Show when={selection()?.kind === "create"}>
                  <div class="flex flex-col gap-3 border-t border-border-weak-base px-4 py-3">
                    <TextField
                      label="Repository name"
                      value={name()}
                      onChange={setName}
                      disabled={pushing()}
                      required
                    />
                    <label class="flex cursor-pointer items-center justify-between gap-4">
                      <span class="text-13-medium text-text-strong">Private repository</span>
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
                      placeholder="Optional repository description"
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
                  Open repository
                </Button>
              </Show>
              <Button type="submit" variant="primary" disabled={!oauthReady()}>
                {pushing() ? "Pushing…" : "Commit & push"}
              </Button>
            </div>
          </form>
        </Match>

        <Match when={mode() === "legacy"}>
          <form
            onSubmit={(event) => {
              event.preventDefault()
              void publish()
            }}
            class="flex flex-col gap-5 p-6 pt-2"
          >
            <div class="flex items-center justify-between gap-3 rounded-lg border border-border-weak-base bg-surface-base px-4 py-3">
              <div class="min-w-0">
                <div class="text-13-medium text-text-strong">{stateLabel()}</div>
                <div class="mt-1 text-12-regular text-text-weak">
                  {status()?.authenticated
                    ? status()?.detail ||
                      "Vector can create repositories with the GitHub CLI signed in on this computer."
                    : desktop
                      ? "Existing remotes push with your normal Git credentials or SSH. GitHub CLI is only required when Vector creates a new repository."
                      : "Open this repository in the Vector desktop app to use native GitHub publishing."}
                </div>
              </div>
              <Show when={desktop && !checking() && !status()?.authenticated}>
                <Button type="button" size="small" onClick={() => void detect(true)}>
                  Check again
                </Button>
              </Show>
            </div>

            <TextField
              autofocus
              label="Repository name"
              value={name()}
              onChange={setName}
              disabled={publishing()}
              required
            />
            <TextField
              label="Description"
              value={description()}
              onChange={setDescription}
              disabled={publishing()}
              placeholder="Optional repository description"
            />
            <TextField
              label="Commit message"
              value={commitMessage()}
              onChange={setCommitMessage}
              disabled={publishing()}
              placeholder="Update from Vector"
            />

            <label class="flex cursor-pointer items-center justify-between gap-4 rounded-lg border border-border-weak-base px-4 py-3">
              <span>
                <span class="block text-13-medium text-text-strong">Private repository</span>
                <span class="mt-1 block text-12-regular text-text-weak">
                  Used only when Vector creates a new repository. Existing repositories keep their current visibility.
                </span>
              </span>
              <input
                type="checkbox"
                class="size-4 accent-[rgb(139,92,246)]"
                checked={isPrivate()}
                disabled={publishing()}
                onChange={(event) => setPrivate(event.currentTarget.checked)}
              />
            </label>

            <ResultPanel result={result()} />

            <div class="flex items-center justify-end gap-2">
              <Button type="button" variant="ghost" onClick={() => dialog.close()} disabled={publishing()}>
                Close
              </Button>
              <Show when={result()?.ok && result()?.url}>
                <Button type="button" onClick={() => platform.openLink(result()!.url!)}>
                  Open repository
                </Button>
              </Show>
              <Button type="submit" variant="primary" disabled={!ready()}>
                {publishing() ? "Pushing…" : "Commit & push"}
              </Button>
            </div>
          </form>
        </Match>
      </Switch>
    </Dialog>
  )
}
