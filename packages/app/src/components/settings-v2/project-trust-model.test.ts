import { describe, expect, test } from "bun:test"
import {
  currentTrustEntries,
  projectTrustFolders,
  projectTrustRefusal,
  projectTrustSummary,
  uniqueTrustWorkspaces,
} from "./project-trust-model"

const status = (input: { trusted: boolean; ignored: boolean; settings: boolean; approvable?: boolean }) => ({
  workspace: "/work/app",
  approvable: true,
  ...input,
})

describe("projectTrustSummary", () => {
  test("offers trust for a repository whose own settings are ignored", () => {
    const summary = projectTrustSummary(status({ trusted: false, ignored: true, settings: true }), "app")
    expect(summary.state).toBe("untrusted")
    expect(summary.canTrust).toBe(true)
    expect(summary.description).toContain("Vector ignores them")
  })

  test("says that the user's own tools stay held back in a repository that is not trusted yet", () => {
    // "Not now" leaves the repository untrusted, and the engine keeps the user's own language servers and formatters
    // off in every untrusted repository and starts their MCP servers outside it, so Settings must say so as well.
    const summary = projectTrustSummary(status({ trusted: false, ignored: true, settings: true }), "app")
    expect(summary.description).toContain("your language servers and formatters stay off in it")
    expect(summary.description).toContain("your MCP servers start outside it")
  })

  test("offers trust when only the user's own language servers, formatters and MCP servers are held back", () => {
    const summary = projectTrustSummary(status({ trusted: false, ignored: true, settings: false }), "app")
    expect(summary.state).toBe("untrusted")
    expect(summary.canTrust).toBe(true)
    expect(summary.description).toContain("has no Vector settings of its own")
  })

  test("an invited guest cannot trust the host's repository and is told the host decides", () => {
    const withSettings = projectTrustSummary(
      status({ trusted: false, ignored: true, settings: true, approvable: false }),
      "app",
    )
    expect(withSettings.state).toBe("untrusted")
    expect(withSettings.canTrust).toBe(false)
    expect(withSettings.description).toContain("until the person who invited you trusts it")
    const toolsOnly = projectTrustSummary(
      status({ trusted: false, ignored: true, settings: false, approvable: false }),
      "app",
    )
    expect(toolsOnly.canTrust).toBe(false)
    expect(toolsOnly.description).toContain("until the person who invited you trusts it")
    expect(toolsOnly.description).not.toContain("your language servers")
  })

  test("a repository whose trust was withdrawn while work runs says it keeps its settings until that work ends", () => {
    const summary = projectTrustSummary(
      { ...status({ trusted: false, ignored: true, settings: true }), revoked: true },
      "app",
    )
    expect(summary.state).toBe("untrusted")
    expect(summary.canTrust).toBe(true)
    expect(summary.description).toBe(
      "app is no longer trusted. Vector stops using its own settings once the work running in it ends.",
    )
    const toolsOnly = projectTrustSummary(
      { ...status({ trusted: false, ignored: true, settings: false }), revoked: true },
      "app",
    )
    expect(toolsOnly.description).toContain(
      "Once the work running in it ends, language servers and formatters stay off",
    )
    // Only the owner trusts it again.
    const guest = projectTrustSummary(
      { ...status({ trusted: false, ignored: true, settings: true, approvable: false }), revoked: true },
      "app",
    )
    expect(guest.canTrust).toBe(false)
  })

  test("a Vector everywhere job's checkout says Vector never trusts it, not that a host decides", () => {
    // The engine refuses every approval in <data>/everywhere-worktree, the owner's own included (Config.jobCheckout).
    for (const workspace of [
      "/home/me/.local/share/vector/everywhere-worktree/prj_1/job_1",
      "C:\\Users\\me\\AppData\\Roaming\\vector\\everywhere-worktree\\prj_1\\job_1",
    ])
      for (const settings of [true, false]) {
        const summary = projectTrustSummary(
          { ...status({ trusted: false, ignored: true, settings, approvable: false }), workspace },
          "job_1",
        )
        expect(summary.state).toBe("untrusted")
        expect(summary.canTrust).toBe(false)
        expect(summary.description).toContain("Vector everywhere job")
        expect(summary.description).toContain("never trusts")
        expect(summary.description).not.toContain("invited you")
        expect(summary.description).not.toContain("host")
      }
    // A repository merely named like it, outside such a folder, keeps the guest wording.
    const named = projectTrustSummary(
      {
        ...status({ trusted: false, ignored: true, settings: true, approvable: false }),
        workspace: "/work/everywhere-worktree",
      },
      "everywhere-worktree",
    )
    expect(named.description).toContain("until the person who invited you trusts it")
  })

  test("a trusted repository has nothing to approve and says a change asks again", () => {
    const summary = projectTrustSummary(status({ trusted: true, ignored: false, settings: true }), "app")
    expect(summary.state).toBe("trusted")
    expect(summary.canTrust).toBe(false)
    expect(summary.description).toContain("until you trust the repository again")
  })

  // The engine loads a repository's trusted settings once the work running in it ends. Saying they load already
  // claimed agents, commands and MCP servers the running work did not have.
  test("a repository trusted while work runs in it says its settings load once that work ends", () => {
    const summary = projectTrustSummary(status({ trusted: true, ignored: true, settings: true }), "app")
    expect(summary.state).toBe("trusted")
    expect(summary.canTrust).toBe(false)
    expect(summary.description).toContain("once the work running in it ends")
    expect(summary.description).not.toContain("as they were when you trusted it")
    const toolsOnly = projectTrustSummary(status({ trusted: true, ignored: true, settings: false }), "app")
    expect(toolsOnly.canTrust).toBe(false)
    expect(toolsOnly.description).toContain("once the work running in it ends")
  })

  test("--pure leaves repository settings off and cannot be trusted around", () => {
    const summary = projectTrustSummary(status({ trusted: false, ignored: false, settings: true }), "app")
    expect(summary.state).toBe("pure")
    expect(summary.canTrust).toBe(false)
  })

  test("a repository with nothing to hold back has nothing to trust", () => {
    const summary = projectTrustSummary(status({ trusted: false, ignored: false, settings: false }), "app")
    expect(summary.state).toBe("none")
    expect(summary.canTrust).toBe(false)
  })

  test("every state says repository, never project", () => {
    const statuses = [
      undefined,
      ...[true, false].flatMap((trusted) =>
        [true, false].flatMap((ignored) => [true, false].map((settings) => status({ trusted, ignored, settings }))),
      ),
    ]
    const words = statuses
      .map((item) => projectTrustSummary(item, "app"))
      .map((item) => `${item.title} ${item.description}`)
    expect(words.filter((text) => /project/i.test(text))).toEqual([])
  })

  test("an unreadable status never offers trust", () => {
    const summary = projectTrustSummary(undefined, "app")
    expect(summary.state).toBe("unknown")
    expect(summary.canTrust).toBe(false)
  })
})

describe("projectTrustRefusal", () => {
  // The engine answers an approval of settings that changed after it read them with an untrusted status. Saying the
  // approval could not be saved sent the user to retry for the wrong reason.
  test("an untrusted answer says the settings changed, so trusting again covers what changed", () => {
    const refusal = projectTrustRefusal(status({ trusted: false, ignored: true, settings: true }), "app")
    expect(refusal).toContain("app's Vector settings changed after Vector read them")
    expect(refusal).toContain("trust it again")
    expect(refusal).not.toContain("could not save")
  })

  test("no answer says the approval could not be saved", () => {
    expect(projectTrustRefusal(undefined, "app")).toBe("Vector could not save the approval. Try again in a moment.")
  })
})

describe("projectTrustFolders", () => {
  test("checks an agent workspace session's own folder first, then the repository it came from", () => {
    expect(projectTrustFolders("/work/.vector/workspaces/agent-1/app", "/work/app")).toEqual([
      { path: "/work/.vector/workspaces/agent-1/app", kind: "session" },
      { path: "/work/app", kind: "repository" },
    ])
  })

  test("checks the repository once when the session runs in it", () => {
    expect(projectTrustFolders("/work/app", "/work/app")).toEqual([{ path: "/work/app", kind: "repository" }])
    expect(projectTrustFolders(undefined, "/work/app")).toEqual([{ path: "/work/app", kind: "repository" }])
    expect(projectTrustFolders("  ", " /work/app ")).toEqual([{ path: "/work/app", kind: "repository" }])
  })

  test("checks the session's folder when no repository is known, and nothing when neither is", () => {
    expect(projectTrustFolders("/work/scratch", undefined)).toEqual([{ path: "/work/scratch", kind: "session" }])
    expect(projectTrustFolders(undefined, undefined)).toEqual([])
  })
})

describe("uniqueTrustWorkspaces", () => {
  test("shows a session in a subfolder of its repository once, as the repository the engine trusts", () => {
    const entries = [
      { path: "/work/app/packages/web", kind: "session", status: { workspace: "/work/app" } },
      { path: "/work/app", kind: "repository", status: { workspace: "/work/app" } },
    ]
    expect(uniqueTrustWorkspaces(entries)).toEqual([entries[0]!])
  })

  test("keeps folders with their own trust, and folders whose status could not be read", () => {
    const entries = [
      { path: "/work/.vector/workspaces/agent-1/app", status: { workspace: "/work/.vector/workspaces/agent-1/app" } },
      { path: "/work/app", status: undefined },
    ]
    expect(uniqueTrustWorkspaces(entries)).toEqual(entries)
  })
})

describe("currentTrustEntries", () => {
  const folder = { path: "/Users/you/vector", kind: "repository" as const }
  const entries = [{ ...folder, scope: "one" }]

  test("only this server's answers about these folders", () => {
    expect(currentTrustEntries(entries, "one", [folder])).toEqual(entries)
    expect(currentTrustEntries(entries, "two", [folder])).toBeUndefined()
    expect(currentTrustEntries(entries, "one", [{ ...folder, path: "/Users/you/other" }])).toBeUndefined()
    expect(currentTrustEntries(entries, undefined, [folder])).toBeUndefined()
    expect(currentTrustEntries(undefined, "one", [folder])).toBeUndefined()
  })
})
