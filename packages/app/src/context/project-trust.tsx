import type { VectorClient } from "@vectordevai/sdk/v2/client"
import { createSimpleContext } from "@vectordevai/ui/context"
import { batch, createSignal } from "solid-js"
import { createStore } from "solid-js/store"
import { Persist, persisted } from "@/utils/persist"
import { ScopedKey, type ServerScope } from "@/utils/server-scope"
import { projectTrustAnswer, projectTrustStatus, type ProjectTrustAnswer } from "./project-trust-policy"

/**
 * One store of trust answers for the whole app, so every open project, Settings and the project menus read and write
 * the same record. Answers are kept per server and trust workspace (the root the engine fingerprints), which is what
 * the engine's approval covers.
 */
export const { use: useProjectTrust, provider: ProjectTrustProvider } = createSimpleContext({
  name: "ProjectTrust",
  gate: false,
  init: () => {
    const [store, setStore, , ready] = persisted(
      Persist.global("project-trust"),
      createStore({ answers: {} as Record<string, ProjectTrustAnswer> }),
    )
    // Bumped by every approval, revoke and `recheck` so each open project reads its status again, wherever it came from.
    const [version, setVersion] = createSignal(0)
    // Workspaces with a trust dialog open, so two views of one project never ask at once.
    const asking = new Set<string>()
    // Workspaces whose invited guest was told that the host decides, so it is said once while the app runs. It is
    // not stored as an answer: the same browser may later open the server as its owner, who must still be asked.
    const told = new Set<string>()

    const answer = (scope: ServerScope, workspace: string) =>
      projectTrustAnswer(store.answers[ScopedKey.from(scope, workspace)])
    const remember = (scope: ServerScope, workspace: string, next: ProjectTrustAnswer) => {
      if (answer(scope, workspace) === next) return
      setStore("answers", ScopedKey.from(scope, workspace), next)
    }

    return {
      ready,
      version,
      // Asks the engine once more: a pull or an editor changes a repository's settings while it is open here.
      recheck: () => setVersion((value) => value + 1),
      answer,
      remember,
      claim(scope: ServerScope, workspace: string) {
        const key = ScopedKey.from(scope, workspace)
        if (asking.has(key)) return false
        asking.add(key)
        return true
      },
      release(scope: ServerScope, workspace: string) {
        asking.delete(ScopedKey.from(scope, workspace))
      },
      tell(scope: ServerScope, workspace: string) {
        const key = ScopedKey.from(scope, workspace)
        if (told.has(key)) return false
        told.add(key)
        return true
      },
      // Approves the project's settings as they are now through the engine, which is the only thing that grants
      // trust. Resolves to the engine's new status, or undefined when the engine could not save the approval. A status
      // that is not trusted means the settings changed after the engine last read them: it approved nothing and now
      // reports the changed ones, which approving again covers.
      // `asked` is the version the person was asked about: any other one is refused.
      async approve(client: VectorClient, scope: ServerScope, asked?: string) {
        const status = await client.config.trust
          .approve({ fingerprint: asked })
          .then((result) => projectTrustStatus(result.data))
          .catch(() => undefined)
        // Whoever shows a status reads the one the settings have by now, which the next approval has to name.
        if (status && !status.trusted && asked !== undefined) setVersion((value) => value + 1)
        if (!status?.trusted) return status
        batch(() => {
          setVersion((value) => value + 1)
          remember(scope, status.workspace, "trusted")
        })
        return status
      },
      // Withdraws trust through the engine, which reloads the repository's open folders without its settings once no
      // work runs in them. Resolves to the engine's new status, or undefined when it could not withdraw it. The answer
      // becomes "Not now", so no open project asks about it again at once; trusting it again is in Settings.
      async revoke(client: VectorClient, scope: ServerScope) {
        const status = await client.config.trust
          .revoke()
          .then((result) => projectTrustStatus(result.data))
          .catch(() => undefined)
        if (!status || status.trusted) return status
        batch(() => {
          setVersion((value) => value + 1)
          remember(scope, status.workspace, "dismissed")
        })
        return status
      },
    }
  },
})
