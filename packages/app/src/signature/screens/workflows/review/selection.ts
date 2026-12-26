// What a person has approved so far, by agent or run: two agents can hold the very same change, and approving it in
// one says nothing about the other.
import { createMemo, createSignal, type Accessor } from "solid-js"
import { approvalCount, approvedSelection, reviewFiles, type Changes } from "./model"

export function createApprovals(id: Accessor<string>, changes: Accessor<Changes>) {
  const [all, setAll] = createSignal<Record<string, ReadonlySet<string>>>({})
  const files = createMemo(() => reviewFiles(changes()))
  const approved = createMemo(() => all()[id()] ?? new Set<string>())
  const change = (owner: string, act: (set: Set<string>) => void) =>
    setAll((current) => {
      const next = new Set(current[owner])
      act(next)
      return { ...current, [owner]: next }
    })
  return {
    files,
    approved,
    count: createMemo(() => approvalCount(files(), approved())),
    toggle: (key: string) => change(id(), (set) => void (set.delete(key) || set.add(key))),
    /** The parts approved in this diff, and their keys. */
    chosen: () => ({
      selection: approvedSelection(files(), approved()),
      keys: files()
        .flatMap((file) => file.keys)
        .filter((key) => approved().has(key)),
    }),
    forget: (owner: string, keys: string[]) => change(owner, (set) => keys.forEach((key) => set.delete(key))),
  }
}

export type Approvals = ReturnType<typeof createApprovals>
