import { expect, newSession, openProject, restartEngine, test } from "../helpers"
import { openVectorscope } from "../quality/support"
import {
  changedProject,
  patchGlobalConfig,
  reviewerHits,
  reviewerReply,
  signedOutBridge,
  trustWhenAsked,
} from "./review-support"
import { globalConfigFile, providerStandIn, scriptedModel, type StandIn } from "./support"

// Feature 21, zero data retention, as it exists on this branch (it is being rebuilt elsewhere). What exists is the
// hidden `review` block of the user's global config: `privacy: "zdr"` holds Vectorscope's reviews to routes that keep
// no data, and `zdrAttested` lists the providers and hosts the owner attests. There is no Settings page for it, so the
// spec writes it as a person editing their global vector.json would (PATCH /global/config), then drives the review
// from the app's Vectorscope panel.
//
// The reviewer's routes: the scripted model server on 127.0.0.1 (a "loopback" route, allowed under zdr) and a provider
// whose base URL names a host that is not this computer, zdr-unattested.test. The engine reaches that host through its
// HTTP proxy, which here is the spec's stand-in (it records the host each request was meant for and passes it to the
// scripted server), so a request the rules let through shows up there and nothing leaves the machine.

const REMOTE = "zdr-unattested.test"

test.afterAll(async () => {
  await restartEngine()
})

function remoteProvider(standIn: StandIn) {
  return {
    config: {
      provider: {
        "acme-remote": {
          npm: "@ai-sdk/openai-compatible",
          name: "Acme Remote",
          options: { baseURL: `http://${REMOTE}/v1`, apiKey: "acme-remote-key" },
          models: { "remote-coder": scriptedModel("remote-coder", "Remote Coder") },
        },
      },
    },
    env: { HTTP_PROXY: standIn.url, http_proxy: standIn.url },
  }
}

async function review(page: import("@playwright/test").Page, project: string) {
  const bridge = await signedOutBridge(page)
  await trustWhenAsked(page)
  await openProject(page, project)
  await newSession(page)
  await bridge.enable()
  const panel = await openVectorscope(page)
  await panel.getByRole("button", { name: "Review my changes" }).click()
  return panel
}

test("under privacy zdr a review on the loopback model server runs as before", async ({ page, model }) => {
  await restartEngine()
  await patchGlobalConfig({ review: { privacy: "zdr" } })
  expect(globalConfigFile().review).toEqual({ privacy: "zdr" })
  await model.queue(reviewerReply("Reviewed on the loopback route."))
  const project = await changedProject("zdr-loopback")
  const panel = await review(page, project)
  const result = panel.getByRole("region", { name: "AI review" })
  await expect(result.getByText("Reviewed on the loopback route.")).toBeVisible()
  await expect(result.getByText("Off by one in last()")).toBeVisible()
  const hits = await reviewerHits(model)
  expect(hits).toHaveLength(1)
  expect(hits[0].body.model).toBe("test-model")
})

test("under privacy zdr a review on a model whose host is not attested is refused, and nothing is sent", async ({
  page,
  model,
}) => {
  const standIn = await providerStandIn()
  await restartEngine(remoteProvider(standIn))
  await patchGlobalConfig({ review: { privacy: "zdr" } })
  await model.queue(reviewerReply("This review must not run."))
  const project = await changedProject("zdr-refused", "acme-remote/remote-coder")
  const panel = await review(page, project)
  // The engine refuses the reviewer's call before sending it (engine review/route.ts Refused) and the panel says so.
  await expect(panel.getByText(/Nothing was sent/).first()).toBeVisible()
  await expect(panel.getByText(/zdr/).first()).toBeVisible()
  expect(standIn.received().filter((request) => request.host.startsWith(REMOTE))).toEqual([])
  expect(await reviewerHits(model)).toEqual([])
  await standIn.close()
})

test("attesting the host in zdrAttested lets the same review go to it", async ({ page, model }) => {
  const standIn = await providerStandIn()
  await restartEngine(remoteProvider(standIn))
  await patchGlobalConfig({ review: { privacy: "zdr", zdrAttested: [{ id: REMOTE, operator: "Acme Acceptance" }] } })
  await model.queue(reviewerReply("Reviewed on the attested host."))
  const project = await changedProject("zdr-attested", "acme-remote/remote-coder")
  const panel = await review(page, project)
  const result = panel.getByRole("region", { name: "AI review" })
  await expect(result.getByText("Reviewed on the attested host.")).toBeVisible()
  // The reviewer's request went to the attested host (through the proxy) with the provider's key.
  const sent = standIn.chats().filter((request) => request.host.startsWith(REMOTE))
  expect(sent.length).toBeGreaterThanOrEqual(1)
  expect(sent[0].headers.authorization).toBe("Bearer acme-remote-key")
  expect(sent[0].body.model).toBe("remote-coder")
  await standIn.close()
})
