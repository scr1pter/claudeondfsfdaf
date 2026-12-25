import type { Page } from "@playwright/test"

// A stand-in for the one piece of the desktop app's preload the Vectorscope panel reads for GitHub:
// window.api.pullRequests (packages/desktop/src/preload). The desktop main process talks to api.github.com with no way
// to point it elsewhere (github-api.ts: "the app always talks to api.github.com"), so the acceptance run cannot drive
// the real one against a loopback GitHub. This fake answers from data the spec gives and records every call; the
// reviews themselves still run on the real engine and the scripted model.
//
// `window.api` stays undefined until `enable()`: the app checks it at start (desktop dictation's warm-up), and a page
// that never opens the panel must load as the web build it is.

export type FakePullRequest = {
  number: number
  title: string
  author: string
  state: string
  isDraft: boolean
  baseRefName: string
  headRefName: string
  additions: number
  deletions: number
  changedFiles: number
  url: string
  updatedAt: string
  reviewDecision?: string
  body: string
  files: { path: string; additions: number; deletions: number }[]
  comments: { author: string; body: string; createdAt: string }[]
  headRefOid?: string
  baseRefOid?: string
  isCrossRepository?: boolean
}

export type BridgeInput = {
  status: { authenticated: boolean; configured: boolean; login?: string; source?: "vector" | "gh"; detail: string }
  prs?: FakePullRequest[]
  diffs?: Record<number, string>
}

export type BridgeCall = { method: string; args: unknown[] }

export async function installDesktopBridge(page: Page, input: BridgeInput) {
  await page.addInitScript((data: BridgeInput) => {
    const calls: { method: string; args: unknown[] }[] = []
    // GitHub never reuses a number, even after a merge.
    const state = {
      on: false,
      prs: [...(data.prs ?? [])],
      merged: [] as FakePullRequest[],
      next: Math.max(0, ...(data.prs ?? []).map((item) => item.number)) + 1,
    }
    const record = (method: string, args: unknown[]) => calls.push({ method, args: JSON.parse(JSON.stringify(args)) })
    const pullRequests = {
      status: async () => {
        record("status", [])
        return data.status
      },
      list: async (...args: unknown[]) => {
        record("list", args)
        return state.prs.map(({ body, files, comments, headRefOid, baseRefOid, isCrossRepository, ...summary }) => summary)
      },
      view: async (cwd: string, number: number) => {
        record("view", [cwd, number])
        // The list holds the open ones; GitHub still shows a merged one to who asks for it.
        const pr = [...state.prs, ...state.merged].find((item) => item.number === number)
        if (!pr) throw new Error(`No pull request #${number}`)
        return pr
      },
      diff: async (cwd: string, number: number, head?: string) => {
        record("diff", [cwd, number, head])
        return data.diffs?.[number] ?? ""
      },
      create: async (body: { title: string; body: string; base?: string; draft: boolean }) => {
        record("create", [body])
        const number = state.next++
        const url = `https://github.com/acme/widgets/pull/${number}`
        state.prs.push({
          number,
          title: body.title,
          author: data.status.login ?? "you",
          state: "OPEN",
          isDraft: body.draft,
          baseRefName: body.base ?? "main",
          headRefName: "topic",
          additions: 0,
          deletions: 0,
          changedFiles: 0,
          url,
          updatedAt: new Date().toISOString(),
          body: body.body,
          files: [],
          comments: [],
        })
        return { url }
      },
      review: async (body: { comments?: unknown[] }) => {
        record("review", [body])
        return { posted: true, inline: body.comments?.length ?? 0 }
      },
      merge: async (body: { number: number }) => {
        record("merge", [body])
        state.merged.push(
          ...state.prs.filter((item) => item.number === body.number).map((item) => ({ ...item, state: "MERGED" })),
        )
        state.prs = state.prs.filter((item) => item.number !== body.number)
        return { merged: true }
      },
    }
    const fake = { pullRequests }
    Object.defineProperty(window, "__qualityBridge", { value: { calls, state } })
    Object.defineProperty(window, "api", { configurable: true, get: () => (state.on ? fake : undefined) })
  }, input)
  return {
    /** From now on the page sees the desktop bridge. */
    enable: () =>
      page.evaluate(() => {
        ;(window as unknown as { __qualityBridge: { state: { on: boolean } } }).__qualityBridge.state.on = true
      }),
    calls: (): Promise<BridgeCall[]> =>
      page.evaluate(() => (window as unknown as { __qualityBridge: { calls: BridgeCall[] } }).__qualityBridge.calls),
  }
}
