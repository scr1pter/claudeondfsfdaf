import path from "node:path"

const SHARDS = 4

// Whole, the suite ran in one process for more than eight minutes, and Bun 1.3.14 crashed in it (a segmentation fault in
// Bun itself). Every file still runs, one part after the other, and a failure in one part does not end the rest.
const failed: number[] = []
for (const shard of Array.from({ length: SHARDS }, (_, index) => index + 1)) {
  console.log(`\nCore tests: part ${shard} of ${SHARDS}`)
  const status = await Bun.spawn(
    [process.execPath, "test", "--timeout", "30000", `--shard=${shard}/${SHARDS}`, ...process.argv.slice(2)],
    { cwd: path.resolve(import.meta.dir, ".."), stdin: "ignore", stdout: "inherit", stderr: "inherit" },
  ).exited
  if (status !== 0) failed.push(shard)
}
if (failed.length) {
  console.error(`\nCore tests failed in part ${failed.join(", ")} of ${SHARDS}`)
  process.exit(1)
}
