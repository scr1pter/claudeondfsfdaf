import { expect, test } from "bun:test"
import type { SelectedLineRange } from "@pierre/diffs"
import { createLineCommentState } from "@vectordevai/session-ui/line-comment-annotations"
import { createStore } from "solid-js/store"

const line = (number: number): SelectedLineRange => ({ start: number, end: number, side: "additions" })

function comments() {
  const [store, setStore] = createStore({
    opened: null as string | null,
    selected: null as SelectedLineRange | null,
    commenting: null as SelectedLineRange | null,
  })
  return createLineCommentState<string>({
    opened: () => store.opened,
    setOpened: (id) => setStore("opened", id),
    selected: () => store.selected,
    setSelected: (range) => setStore("selected", range),
    commenting: () => store.commenting,
    setCommenting: (range) => setStore("commenting", range),
  })
}

test("a comment being written goes along to another line with its words", () => {
  const note = comments()
  note.openDraft(line(3))
  note.setDraft("Use the value above")
  note.openDraft(line(9))

  expect(note.draft()).toBe("Use the value above")
  expect(note.commenting()).toEqual(line(9))
})

test("a click that would close the editor leaves one with words open, and closes an empty one", () => {
  const note = comments()
  note.openDraft(line(3))
  note.setDraft("Use the value above")
  note.closeEmptyDraft()
  note.toggleComment("other", line(5), { cancelDraft: true })
  expect(note.draft()).toBe("Use the value above")
  expect(note.commenting()).toEqual(line(3))

  note.setDraft(" ")
  note.closeEmptyDraft()
  expect(note.draft()).toBe("")
  expect(note.commenting()).toBeNull()
})

test("changed words of a comment that is being edited go along too, unchanged ones do not", () => {
  const note = comments()
  note.openEditor("one", line(3), "Before")
  note.openDraft(line(9))
  expect(note.draft()).toBe("")

  note.openEditor("one", line(3), "Before")
  note.setDraft("Before and more")
  note.openDraft(line(9))
  expect(note.isEditing("one")).toBe(false)
  expect(note.draft()).toBe("Before and more")
  expect(note.commenting()).toEqual(line(9))
})

test("cancel throws the words away", () => {
  const note = comments()
  note.openDraft(line(3))
  note.setDraft("Use the value above")
  note.cancelDraft()
  note.openDraft(line(9))
  expect(note.draft()).toBe("")
})
