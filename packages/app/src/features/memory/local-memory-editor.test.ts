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
      await editor.resume()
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
      await editor.resume()
      expect(editor.editing()).toBe(false)
      expect(editor.draft()).toBe("")
    })
  })

  test("a panel closed with nothing changed opens closed", async () => {
    const memory = file("- Use Bun")
    await withEditor(memory.api, async (editor) => {
      await editor.refresh()
      editor.edit()
      editor.leave()
    })
    await withEditor(memory.api, async (editor) => {
      await editor.resume()
      expect(editor.editing()).toBe(false)
    })
  })

  // The desktop's save, answered when `finish` is called.
  const slow = (content: string) => {
    const memory = file(content)
    const gate = Promise.withResolvers<void>()
    return {
      disk: memory.disk,
      finish: gate.resolve,
      api: {
        ...memory.api,
        write: (next: string, expected: string) => gate.promise.then(() => memory.api.write(next, expected)),
      } satisfies LocalMemoryApi,
    }
  }

  test("a panel closed while it saves leaves nothing unsaved, and the next one shows what was saved", async () => {
    const memory = slow("- Use Bun")
    await withEditor(memory.api, async (editor) => {
      await editor.refresh()
      editor.edit()
      editor.setDraft("- Use pnpm")
      void editor.save()
      editor.leave()
    })
    await withEditor(memory.api, async (editor) => {
      const opened = Promise.all([editor.refresh(), editor.resume()])
      memory.finish()
      await opened
      expect(memory.disk.content).toBe("- Use pnpm")
      expect(editor.state()?.content).toBe("- Use pnpm")
      expect(editor.editing()).toBe(false)
      editor.edit()
      editor.setDraft("- Use pnpm and Bun")
      await editor.save()
      expect(editor.error()).toBe("")
      expect(memory.disk.content).toBe("- Use pnpm and Bun")
    })
  })

  test("a save that fails after its panel closed is still there to try again", async () => {
    const fails: LocalMemoryApi = {
      read: async () => stored("- Use Bun"),
      write: async () => {
        throw new Error("disk is full")
      },
      clear: async () => empty(),
    }
    await withEditor(fails, async (editor) => {
      await editor.refresh()
      editor.edit()
      editor.setDraft("- Use pnpm")
      void editor.save()
      editor.leave()
    })
    await withEditor(fails, async (editor) => {
      await editor.resume()
      expect(editor.draft()).toBe("- Use pnpm")
      editor.cancelEdit()
      editor.leave()
    })
  })

  test("what is typed while a save runs stays, over the file as saved", async () => {
    const memory = slow("- Use Bun")
    await withEditor(memory.api, async (editor) => {
      await editor.refresh()
      editor.edit()
      editor.setDraft("- Use pnpm")
      const saved = editor.save()
      editor.setDraft("- Use pnpm\n- And tabs")
      memory.finish()
      await saved
      expect(editor.editing()).toBe(true)
      expect(editor.draft()).toBe("- Use pnpm\n- And tabs")
      await editor.save()
      expect(editor.error()).toBe("")
      expect(memory.disk.content).toBe("- Use pnpm\n- And tabs")
      expect(editor.editing()).toBe(false)
    })
  })

  test("cancel during a save waits for its answer, so a refused one still has its words", async () => {
    const memory = slow("- Use Bun")
    await withEditor(memory.api, async (editor) => {
      await editor.refresh()
      editor.edit()
      editor.setDraft("- Use pnpm")
      const saved = editor.save()
      editor.cancelEdit()
      memory.disk.content = "- Written by another window"
      memory.finish()
      await saved
      expect(editor.conflict()).toBe(true)
      expect(editor.editing()).toBe(true)
      expect(editor.draft()).toBe("- Use pnpm")
    })
  })

  test("cancel takes the failed save's reason with it", () =>
    withEditor(
      {
        read: async () => stored("- Use Bun"),
        write: async () => {
          throw new Error("disk is full")
        },
        clear: async () => empty(),
      },
      async (editor) => {
        await editor.refresh()
        editor.edit()
        editor.setDraft("- Use pnpm")
        await editor.save()
        expect(editor.error()).toContain("disk is full")
        editor.cancelEdit()
        expect(editor.error()).toBe("")
      },
    ))

  test("an erase that took nothing says that the file is still used, and why it failed", () =>
    withEditor(
      {
        read: async () => stored("- Use Bun"),
        write: async (content) => stored(content),
        clear: async () => {
          throw new Error("Error invoking remote method 'local-memory-clear': Error: EACCES: permission denied")
        },
      },
      async (editor) => {
        await editor.refresh()
        editor.setConfirming(true)
        await editor.clear()
        expect(editor.error()).toBe(
          "Nothing was erased, so Vector still uses what this file says. " +
            "Vector could not erase local memory: EACCES: permission denied",
        )
        expect(editor.confirming()).toBe(true)
        expect(editor.busy()).toBe(false)
      },
    ))

  // The file is gone, emptied or in a state nobody can read: that it is still used is not known, so it is not said.
  test.each([
    ["removed", async () => empty()],
    ["emptied", async () => stored("")],
    ["unreadable", () => Promise.reject(new Error("EISDIR"))],
  ] as const)("an erase that failed after the file was %s says only why", (how, after) => {
    const disk = { read: async () => stored("- Use Bun") as LocalMemoryState }
    return withEditor(
      {
        read: () => disk.read(),
        write: async (content) => stored(content),
        clear: async () => {
          disk.read = after
          throw new Error("EIO: i/o error")
        },
      },
      async (editor) => {
        await editor.refresh()
        editor.setConfirming(true)
        await editor.clear()
        expect(editor.error()).toBe("Vector could not erase local memory: EIO: i/o error")
        // What the disk says now is shown, where it can be read.
        expect(editor.state()?.content).toBe(how === "unreadable" ? "- Use Bun" : "")
      },
    )
  })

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
