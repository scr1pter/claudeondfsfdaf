// EV-12 test gaps: the second process of worktree.test.ts's cross-process race. It loads the test's repository as an
// instance of its own, with a bootstrap that does nothing, so the create is all that runs. It says it is ready (with
// the project and data folder it found, which must be the test's), waits for one line on stdin, runs the same
// Worktree.createUnattended and says how that ended. Logs go to stdout too, so each line for the test starts with RACE.
import type { Worktree as WorktreeTypes } from "../../src/worktree"

const RACE = "EV12-RACE "
const say = (value: unknown) => process.stdout.write(`${RACE}${JSON.stringify(value)}\n`)

// As test/preload.ts does before anything resolves Vector Local: the test's managed settings, never this computer's.
const { ConfigManaged } = await import("@vectordevai/core/config/managed")
ConfigManaged.useTestDirectory(process.env.VECTOR_TEST_MANAGED_CONFIG_DIR)
const { Cause, Effect, Exit, Layer } = await import("effect")
const { LayerNode } = await import("@vectordevai/core/effect/layer-node")
const { Global } = await import("@vectordevai/core/global")
const { InstanceState } = await import("../../src/effect/instance-state")
const { InstanceBootstrap } = await import("../../src/project/bootstrap-service")
const { InstanceStore } = await import("../../src/project/instance-store")
const { Worktree } = await import("../../src/worktree")

const input = JSON.parse(process.argv[2] ?? "") as WorktreeTypes.UnattendedInput
const go = new Promise<void>((resolve) => process.stdin.once("data", () => resolve()))

const layer = LayerNode.compile(LayerNode.group([Worktree.node, InstanceStore.node]), [
  [InstanceStore.bootstrapNode, Layer.succeed(InstanceBootstrap.Service, { run: Effect.void })],
])

const exit = await Effect.runPromise(
  InstanceStore.Service.use((store) =>
    store.provide(
      { directory: input.directory },
      Effect.gen(function* () {
        const ctx = yield* InstanceState.context
        say({ ready: true, project: ctx.project.id, data: Global.Path.data })
        yield* Effect.promise(() => go)
        return yield* Effect.exit(Worktree.Service.use((service) => service.createUnattended(input)))
      }),
    ),
  ).pipe(Effect.provide(layer)),
)
if (Exit.isSuccess(exit)) say({ created: exit.value.directory })
else {
  const error = Cause.squash(exit.cause)
  say({ refused: error instanceof Error ? error.message : String(error) })
}
process.exit(0)
