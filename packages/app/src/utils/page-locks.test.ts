import { describe, expect, test } from "bun:test"
import { pageLocks, type PageChannel } from "./page-locks"

/** Pages of one browser. `gone`: it hears and says nothing any more, as when it is killed. */
function browser() {
  const pages = new Set<Parameters<PageChannel["listen"]>[0]>()
  return () => {
    const own: { listener?: Parameters<PageChannel["listen"]>[0] } = {}
    const locks = pageLocks(
      {
        post: (message) =>
          pages.forEach((page) => page !== own.listener && setTimeout(() => pages.has(page) && page(message))),
        listen(listener) {
          own.listener = listener
          pages.add(listener)
        },
      },
      40,
    )
    return { locks, gone: () => pages.delete(own.listener!) }
  }
}

const got = (page: ReturnType<ReturnType<typeof browser>>) =>
  page.locks.request("message", { ifAvailable: true }, async (lock) => !!lock)

describe("locks of a page without Web Locks", () => {
  test("run one after the other within the page, also after one that failed", async () => {
    const page = browser()()
    const order: string[] = []
    const first = Promise.withResolvers<void>()
    const failed = page.locks.request("write", async () => {
      await first.promise
      order.push("first")
      throw new Error("disk full")
    })
    const second = page.locks.request("write", async () => void order.push("second"))
    first.resolve()
    expect(failed).rejects.toThrow("disk full")
    await second
    expect(order).toEqual(["first", "second"])
  })

  test("one that another page holds is not available until it is let go or that page is gone", async () => {
    const open = browser()
    const holder = open()
    const other = open()
    const over = Promise.withResolvers<void>()
    const held = holder.locks.request("message", () => over.promise)
    expect(await got(other)).toBe(false)
    expect(await got(holder)).toBe(false)
    over.resolve()
    await held
    expect(await got(other)).toBe(true)
    void holder.locks.request("message", () => new Promise(() => {}))
    await Bun.sleep(1)
    expect(await got(other)).toBe(false)
    holder.gone()
    expect(await got(other)).toBe(true)
  })

  test("of two pages that ask at once, one gets it", async () => {
    const open = browser()
    expect((await Promise.all([got(open()), got(open())])).toSorted()).toEqual([false, true])
  })
})
