import { afterEach, expect, test } from "bun:test"
import { createRoot, createSignal } from "solid-js"
import type { ReviewFindingView } from "./ai-review"
import { createFindingActions, REMEMBER, REMEMBERED } from "./finding-actions"

const finding = { id: "finding_1", title: "The count is read twice", path: "src/render.ts" } as ReviewFindingView
const page = window as unknown as { api?: unknown }

afterEach(() => delete page.api)

/** The engine's rules, saved when the test says so. */
function rules() {
  const saves: PromiseWithResolvers<{ id: string }>[] = []
  const removed: string[] = []
  page.api = {
    repoRules: {
      save: () => {
        const save = Promise.withResolvers<{ id: string }>()
        saves.push(save)
        return save.promise
      },
      remove: async (id: string) => void removed.push(id),
    },
  }
  return { saves, removed }
}

const settle = () => new Promise((done) => setTimeout(done, 0))

for (const order of [
  [0, 1],
  [1, 0],
] as const)
  test(`Undo while a rule is saved, then "Don't flag this again": the second rule is the one kept, answered ${order[0] ? "last first" : "in turn"}`, async () => {
    await createRoot(async (dispose) => {
      const { saves, removed } = rules()
      const [kept, setKept] = createSignal<Record<string, string>>({})
      const failed: string[] = []
      const actions = createFindingActions({
        directory: () => "/repo",
        findings: () => [finding],
        applyFix: () => undefined,
        fail: (message) => failed.push(message),
        held: { dismissed: createSignal({}), applied: createSignal({}), rules: [kept, setKept] },
      })

      void actions.dismiss(finding, REMEMBER)
      actions.restore(finding)
      expect(actions.dismissed()).toEqual({})
      void actions.dismiss(finding, REMEMBER)

      saves[order[0]]!.resolve({ id: `rule_${order[0] + 1}` })
      await settle()
      // The first one's answer does not stand for the second.
      expect(actions.dismissed()).toEqual({ [finding.id]: order[0] ? REMEMBERED : REMEMBER })
      saves[order[1]]!.resolve({ id: `rule_${order[1] + 1}` })
      await settle()
      expect(actions.dismissed()).toEqual({ [finding.id]: REMEMBERED })
      expect(kept()).toEqual({ [finding.id]: "rule_2" })
      expect(removed).toEqual(["rule_1"])

      // And Undo takes that one back.
      actions.restore(finding)
      await settle()
      expect(removed).toEqual(["rule_1", "rule_2"])
      expect(actions.dismissed()).toEqual({})
      expect(failed).toEqual([])
      dispose()
    })
  })

test("a first save that fails after Undo does not touch the second", async () => {
  await createRoot(async (dispose) => {
    const { saves, removed } = rules()
    const failed: string[] = []
    const actions = createFindingActions({
      directory: () => "/repo",
      findings: () => [finding],
      applyFix: () => undefined,
      fail: (message) => failed.push(message),
    })
    void actions.dismiss(finding, REMEMBER)
    actions.restore(finding)
    void actions.dismiss(finding, REMEMBER)
    saves[0]!.reject(new Error("The disk is full"))
    await settle()
    expect(actions.dismissed()).toEqual({ [finding.id]: REMEMBER })
    expect(failed).toHaveLength(1)
    saves[1]!.resolve({ id: "rule_2" })
    await settle()
    expect(actions.dismissed()).toEqual({ [finding.id]: REMEMBERED })
    expect(removed).toEqual([])
    dispose()
  })
})
