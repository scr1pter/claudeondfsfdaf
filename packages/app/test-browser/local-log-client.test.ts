import { describe, expect, test } from "bun:test"
import { createVectorClient } from "@vectordevai/sdk/v2/client"
import { createRoot } from "solid-js"
import { createStore } from "solid-js/store"
import { useEgressLog } from "../src/features/local/use-egress-log"

/** The Local API of one engine, answered from memory; `asked` has the methods it was asked with. */
function engine(name: string) {
  const asked: string[] = []
  const client = createVectorClient({
    baseUrl: `http://${name}`,
    fetch: Object.assign(
      async (input: RequestInfo | URL, init?: RequestInit) => {
        const request = new Request(input, init)
        asked.push(request.method)
        return Response.json(request.method === "DELETE" ? true : [])
      },
      { preconnect: () => {} },
    ),
  })
  return { asked, client }
}

describe("useEgressLog", () => {
  test("Clear erases the log that was opened, also after the app changed engines", async () => {
    const first = engine("first")
    const second = engine("second")
    const [props, setProps] = createStore({ client: first.client })
    const opened = createRoot((dispose) => ({ dispose, log: useEgressLog(props) }))
    setProps("client", () => second.client)
    await opened.log.clear()
    opened.dispose()
    expect(first.asked).toContain("DELETE")
    expect(second.asked).toEqual([])
  })
})
