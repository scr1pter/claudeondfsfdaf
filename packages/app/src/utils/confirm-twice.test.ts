import { expect, test } from "bun:test"
import { createRoot } from "solid-js"

// Both panels name it `createConfirm`.
const supabase = await import("@/features/cloud/supabase/supabase-ui")
const vercel = await import("@/features/cloud/vercel/vercel-ui")

// What a press on a button of Vector Cloud that asks first comes down to, in both panels.
const panels = {
  Supabase: () => {
    const confirm = supabase.createConfirm()
    return { press: confirm.ask, armed: (id: string) => confirm.armed() === id }
  },
  Vercel: () => {
    const confirm = vercel.createConfirm()
    return { press: confirm.request, armed: confirm.armed }
  },
}

for (const [name, panel] of Object.entries(panels))
  test(`${name}: a second press counts once the question could be read, and a press on another button asks its own`, async () => {
    const done: string[] = []
    const { confirm, dispose } = createRoot((dispose) => ({ confirm: panel(), dispose }))
    const press = (id: string) => confirm.press(id, () => done.push(id))
    press("delete")
    expect(confirm.armed("delete")).toBe(true)
    // Two quick presses are one, and the question stays.
    press("delete")
    expect(done).toEqual([])
    expect(confirm.armed("delete")).toBe(true)
    await Bun.sleep(450)
    press("rotate")
    expect(confirm.armed("rotate")).toBe(true)
    press("rotate")
    expect(done).toEqual([])
    await Bun.sleep(450)
    press("rotate")
    expect(done).toEqual(["rotate"])
    expect(confirm.armed("rotate")).toBe(false)
    dispose()
  })
