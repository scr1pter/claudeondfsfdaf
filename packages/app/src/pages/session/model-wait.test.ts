import { expect, test } from "bun:test"
import { modelWait } from "./model-wait"

const t = (key: string, values: Record<string, string>) => `${key} ${JSON.stringify(values)}`

test("says a wait only while the session waits for a model server, and where that server is", () => {
  expect(modelWait(undefined, t)).toBeUndefined()
  expect(modelWait({ type: "idle" }, t)).toBeUndefined()
  expect(modelWait({ type: "busy" }, t)).toBeUndefined()
  expect(modelWait({ type: "busy", waiting: { model: "Qwen 3" } }, t)).toBe('vxs.work.waiting {"model":"Qwen 3"}')
  expect(modelWait({ type: "busy", waiting: { model: "Qwen 3", host: "gpu-box" } }, t)).toBe(
    'vxs.work.waiting.host {"model":"Qwen 3","host":"gpu-box"}',
  )
})
