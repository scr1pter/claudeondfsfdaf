import { describe, expect, test } from "bun:test"
import { LINK_AGE_MS, LINK_LIMIT, linkHostedRun, newestRun, runFor, withLink, type HostedLink } from "./hosted-link"

const NOW = 1_800_000_000_000
const run = (n: number) =>
  `hs_${String.fromCharCode(97 + (n % 26)).repeat(20)}${String.fromCharCode(97 + Math.floor(n / 26)).repeat(6)}`
const link = (n: number, patch: Partial<HostedLink> = {}): HostedLink => ({
  run: run(n),
  server: "sidecar",
  session: "ses_a",
  startedAt: NOW - n * 60_000,
  ...patch,
})

describe("withLink", () => {
  test("keeps the newest 50", () => {
    const links = Array.from({ length: LINK_LIMIT + 4 }, (_, n) => n).reduce<HostedLink[]>(
      (list, n) => withLink(list, link(n), NOW),
      [],
    )
    expect(links).toHaveLength(LINK_LIMIT)
    expect(links[0]?.run).toBe(run(0))
    expect(links.some((item) => item.run === run(LINK_LIMIT))).toBe(false)
  })

  test("drops a link 30 days after its run started", () => {
    const old = link(1, { startedAt: NOW - LINK_AGE_MS })
    const almost = link(2, { startedAt: NOW - LINK_AGE_MS + 1 })
    expect(withLink([old, almost], link(0), NOW).map((item) => item.run)).toEqual([run(0), run(2)])
  })

  test("holds a run once", () => {
    expect(withLink([link(1)], link(1, { session: "ses_b" }), NOW)).toEqual([link(1, { session: "ses_b" })])
  })
})

describe("newestRun", () => {
  test("two servers with the same session id keep their own runs", () => {
    const links = [link(1), link(2, { server: "http://remote:4096" })]
    expect(newestRun(links, "sidecar", "ses_a")).toBe(run(1))
    expect(newestRun(links, "http://remote:4096", "ses_a")).toBe(run(2))
    expect(newestRun(links, "http://other:4096", "ses_a")).toBeUndefined()
  })

  test("a chat with several runs answers the newest, in any order", () => {
    expect(newestRun([link(5), link(1), link(3)], "sidecar", "ses_a")).toBe(run(1))
  })

  test("no server named: the session id decides", () => {
    expect(newestRun([link(1)], undefined, "ses_a")).toBe(run(1))
  })

  test("no session, no run", () => {
    expect(newestRun([link(1)], "sidecar", undefined)).toBeUndefined()
    expect(newestRun([link(1)], "sidecar", "ses_b")).toBeUndefined()
  })
})

test("a started run answers for its chat at once", () => {
  linkHostedRun(link(0, { session: "ses_live", startedAt: Date.now() }))
  expect(runFor("sidecar", "ses_live")).toBe(run(0))
  expect(runFor("sidecar", "ses_other")).toBeUndefined()
})
