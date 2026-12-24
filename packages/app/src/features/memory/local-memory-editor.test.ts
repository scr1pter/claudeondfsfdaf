import { describe, expect, test } from "bun:test"
import { createRoot } from "solid-js"
import { createLocalMemoryEditor, type LocalMemoryApi, type LocalMemoryState } from "./local-memory-editor"

const path = "/Users/test/.config/vector/MEMORY.md"

const empty = (): LocalMemoryState => ({ path, exists: false, bytes: 0, entries: 0, content: "" })

const stored = (content: string): LocalMemoryState => ({
  path,
  exists: true,
  bytes: content.length,
  entries: content.split("\n").filter((line) => line.startsWith("- ")).length,
  updatedAt: "2026-08-26T12:00:00.000Z",
  content,
})

function withEditor(api: LocalMemoryApi, run: (editor: ReturnType<typeof createLocalMemoryEditor>) => Promise<void>) {
  return new Promise<void>((resolve, reject) => {
    createRoot((dispose) => {
      void run(createLocalMemoryEditor(() => api))
        .then(resolve, reject)
        .finally(dispose)
    })
  })
}

describe("createLocalMemoryEditor", () => {
  test("loads the exact local path and saves trimmed Markdown", () =>
    withEditor(
      {
        read: async () => empty(),
        write: async (content) => stored(content),
        clear: async () => empty(),
      },
      async (editor) => {
        await editor.refresh()
        expect(editor.state()?.path).toBe(path)

        editor.edit()
        editor.setDraft("  - I use Bun for JavaScript projects.  ")
        await editor.save()

        expect(editor.state()?.content).toBe("- I use Bun for JavaScript projects.")
        expect(editor.draft()).toBe("")
        expect(editor.editing()).toBe(false)
      },
    ))

  test("cancel clears unsaved token-like content", () =>
    withEditor(
      {
        read: async () => empty(),
        write: async (content) => stored(content),
        clear: async () => empty(),
      },
      async (editor) => {
        await editor.refresh()
        editor.edit()
        editor.setDraft("sk-test-value-that-must-not-linger")
        editor.cancelEdit()
        editor.edit()

        expect(editor.draft()).toBe("")
        expect(editor.error()).toBe("")
      },
    ))

  test("keeps a failed save editable and surfaces its error", () =>
    withEditor(
      {
        read: async () => empty(),
        write: async () => {
          throw new Error("disk is read-only")
        },
        clear: async () => empty(),
      },
      async (editor) => {
        await editor.refresh()
        editor.edit()
        editor.setDraft("- Prefer concise answers")
        await editor.save()

        expect(editor.editing()).toBe(true)
        expect(editor.draft()).toBe("- Prefer concise answers")
        expect(editor.error()).toContain("disk is read-only")
        expect(editor.busy()).toBe(false)
      },
    ))

  // The file as the desktop keeps it: a save against other text than it holds is refused with what it holds.
  const file = (content: string) => {
    const disk = { content }
    return {
      disk,
      api: {
        read: async () => stored(disk.content),
        write: async (next: string, expected: string) => {
          if (disk.content !== expected) return { ...stored(disk.content), conflict: true as const }
          disk.content = next
          return stored(next)
        },
        clear: async () => empty(),
      } satisfies LocalMemoryApi,
    }
  }

  test("a file changed meanwhile is not overwritten: the text stays, the file is shown, and saving again replaces it", () => {
    const memory = file("- Use Bun")
    return withEditor(memory.api, async (editor) => {
      await editor.refresh()
      editor.edit()
      editor.setDraft("- Use Bun and pnpm")
      memory.disk.content = "- Use Bun\n- From the other window"

      await editor.save()
      expect(memory.disk.content).toBe("- Use Bun\n- From the other window")
      expect(editor.editing()).toBe(true)
      expect(editor.draft()).toBe("- Use Bun and pnpm")
      expect(editor.conflict()).toBe(true)
      expect(editor.state()?.content).toBe("- Use Bun\n- From the other window")
      expect(editor.error()).toContain("changed on disk")

      await editor.save()
      expect(memory.disk.content).toBe("- Use Bun and pnpm")
      expect(editor.editing()).toBe(false)
      expect(editor.conflict()).toBe(false)
      expect(editor.error()).toBe("")
    })
  })

  test("text left unsaved when the panel closes is there when it opens again, and cancel ends it", async () => {
    const memory = file("- Use Bun")
    await withEditor(memory.api, async (editor) => {
      await editor.refresh()
      editor.edit()
      editor.setDraft("- Use Bun, half typed")
      editor.leave()
    })
    memory.disk.content = "- Changed meanwhile"
    await withEditor(memory.api, async (editor) => {
      await editor.refresh()
      editor.resume()
      expect(editor.editing()).toBe(true)
      expect(editor.draft()).toBe("- Use Bun, half typed")
      // It was typed over the older file, so that is what a save is held against.
      await editor.save()
      expect(memory.disk.content).toBe("- Changed meanwhile")
      expect(editor.conflict()).toBe(true)
      editor.cancelEdit()
      editor.leave()
    })
    await withEditor(memory.api, async (editor) => {
      editor.resume()
      expect(editor.editing()).toBe(false)
      expect(editor.draft()).toBe("")
    })
  })

  test("a panel closed with nothing changed opens closed", () =>
    withEditor(file("- Use Bun").api, async (editor) => {
      await editor.refresh()
      editor.edit()
      editor.leave()
      editor.resume()
      expect(editor.editing()).toBe(false)
    }))

  test("a file that could not be read is not saved over as if it were empty", () => {
    const expected: string[] = []
    return withEditor(
      {
        read: async () => {
          throw new Error("Error invoking remote method 'local-memory-read': Error: permission denied")
        },
        write: async (content, opened) => {
          expected.push(opened)
          return { ...stored("- What was there"), conflict: true }
        },
        clear: async () => empty(),
      },
      async (editor) => {
        await editor.refresh()
        expect(editor.error()).toBe("Vector could not load local memory: permission denied")
        editor.edit()
        editor.setDraft("- New")
        await editor.save()
        expect(expected).toEqual([""])
        expect(editor.draft()).toBe("- New")
        expect(editor.state()?.content).toBe("- What was there")
      },
    )
  })
})
