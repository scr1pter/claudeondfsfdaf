import { afterAll, afterEach, beforeAll, expect, mock, spyOn, test } from "bun:test"
import { randomBytes } from "node:crypto"
import { mkdtemp, rm } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { Egress } from "@vectordevai/core/local-mode/egress"
import { LocalPolicy } from "@vectordevai/core/local-mode/policy"

// The GitHub, GitLab and Vector sign-ins under Vector Local's guard, installed as the app's main process installs it. Behind it
// stands an answer from this file, so what the guard lets through is counted and nothing leaves.

const root = await mkdtemp(join(tmpdir(), "vector-sign-in-local-"))
const electronMock = {
  app: { getPath: () => root },
  BrowserWindow: { getFocusedWindow: () => null, getAllWindows: () => [] },
  safeStorage: { isEncryptionAvailable: () => false },
  shell: { openExternal: async () => {} },
}
mock.module("electron", () => ({ default: electronMock, ...electronMock }))
// The billing window needs Chromium sessions; reading the account never opens it.
mock.module("./billing-window", () => ({
  focusBillingWindow: () => {},
  isBillingWindow: () => false,
  openBillingWindow: async () => ({ outcome: "closed" }),
}))

const github = await import("./github-auth")
const gitlab = await import("./gitlab-auth")
const { lookupGithubRepository } = await import("./github-clone")
const { getStore } = await import("./store")
const { vaultSecrets } = await import("./vault-secrets")
const { vectorAccount } = await import("./vector-account-runtime")

const sent: string[] = []
const network = spyOn(globalThis, "fetch").mockImplementation(
  Object.assign(
    async (input: RequestInfo | URL) => {
      sent.push(new URL(input instanceof Request ? input.url : input).origin)
      return Response.json([])
    },
    { preconnect: () => {} },
  ),
)
const guard = Egress.backstop()

beforeAll(() => {
  if (!guard) throw new Error("Another guard is installed.")
  vaultSecrets.setKey(randomBytes(32))
  getStore("github-auth").set("token", vaultSecrets.seal("gho_test", "github-token"))
  getStore("gitlab-auth").set("token", vaultSecrets.seal("glpat_test", "gitlab-token"))
  getStore("vector-account").set("account", {
    ciphertext: vaultSecrets.seal("vct_test", "vector-account-token"),
    email: "ada@example.test",
    expiresAt: Date.now() + 60_000,
  })
})

afterEach(() => {
  sent.length = 0
  Egress.configure(LocalPolicy.OFF)
  Egress.configureZdr({ enabled: false, web: false })
})

afterAll(async () => {
  guard?.uninstall()
  network.mockRestore()
  vaultSecrets.setKey(undefined)
  await rm(root, { recursive: true, force: true })
})

const logged = async <A>(action: () => Promise<A>) => {
  const before = new Set(Egress.events().map((event) => event.id))
  const result = await action().catch((error: Error) => error.message)
  return {
    result,
    lines: Egress.events()
      .filter((event) => !before.has(event.id))
      .map((event) => `${event.decision} ${event.source} ${event.origin}`),
  }
}

const SERVICES = [
  { name: "github", host: "api.github.com", list: github.listRepos },
  { name: "gitlab", host: "gitlab.com", list: gitlab.listRepos },
] as const

SERVICES.forEach((service) => {
  test(`the ${service.name} repository list says that Vector Local held it back`, async () => {
    Egress.configure(LocalPolicy.resolve({ global: { enabled: true } }))
    const { result, lines } = await logged(service.list)
    expect(sent).toEqual([])
    expect(result).toStartWith(`Vector Local blocked a connection to ${service.host}.`)
    expect(lines).toEqual([`block ${service.name} https://${service.host}`])
  })

  test(`the ${service.name} repository list loads once ${service.name} is allowed`, async () => {
    Egress.configure(
      LocalPolicy.resolve({ global: { enabled: true, allow: [{ source: service.name, reason: "a test" }] } }),
    )
    const { result, lines } = await logged(service.list)
    expect(result).toEqual([])
    expect(sent).toEqual([`https://${service.host}`])
    expect(lines).toEqual([`allow ${service.name} https://${service.host}`])
  })

  test(`zero data retention's log names ${service.name} for the repository list`, async () => {
    Egress.configureZdr({ enabled: true, web: false })
    const { lines } = await logged(service.list)
    expect(lines).toEqual([`allow ${service.name} https://${service.host}`])
  })
})

test("looking a repository up before a clone goes as github", async () => {
  Egress.configure(LocalPolicy.resolve({ global: { enabled: true, allow: [{ source: "github", reason: "a test" }] } }))
  const { lines } = await logged(() => lookupGithubRepository({ owner: "octo", name: "hello" }))
  expect(lines).toEqual(["allow github https://api.github.com"])
})

test("the log names the Vector account for the plan the app reads with it", async () => {
  Egress.configure(LocalPolicy.resolve({ global: { enabled: true } }))
  expect((await logged(() => vectorAccount.codium())).lines).toEqual(["block vector-account https://vectordev.ai"])
  expect(sent).toEqual([])
  Egress.configure(LocalPolicy.OFF)
  Egress.configureZdr({ enabled: true, web: false })
  expect((await logged(() => vectorAccount.codium())).lines).toEqual(["allow vector-account https://vectordev.ai"])
})
