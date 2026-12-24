import { Show, createEffect, createMemo, createResource, createSignal, on } from "solid-js"
import type { MemoryEntry, Message } from "@vectordevai/sdk/v2"
import { useSDK } from "../../context/sdk"
import { useTheme } from "../../context/theme"
import { useTuiConfig } from "../../config"
import { VECTOR_BASE_MODE, useBindings, useCommandShortcut } from "../../keymap"

/** A learned skill's id: `s` and six base32 characters, which no memory entry has (BrainSkill.ID). */
const SKILL_ID = /^s[0-9a-hjkmnp-tv-z]{6}$/

/**
 * One line above the prompt once a turn in which Vector learned something is over: what it learned, and the key that
 * takes it back. Undo puts away what is in use, and rejects what waits for review, so Vector does not learn it again;
 * a new version of a skill gives way to the version it replaced, which Vector may learn from again.
 * Each entry is read from the owner's memory routes; one they refuse (a guest) or that is gone shows nothing.
 * `vector memory` lists everything.
 */
export function LearnedLine(props: { messages: Message[]; learned?: Record<string, string[]>; idle: boolean }) {
  const sdk = useSDK()
  const { theme } = useTheme()
  const tuiConfig = useTuiConfig()
  const shortcut = useCommandShortcut("session.memory.undo")
  const [state, setState] = createSignal<"ready" | "undoing" | "undone" | "failed">("ready")

  // A request's learning is filed under the request; a plan card's under the reply that showed it, one of the turn's.
  const turn = createMemo(() => props.messages.findLast((message) => message.role === "user")?.id)
  const typed = createMemo(() => new Set(props.learned?.[turn() ?? ""] ?? []))
  const ids = createMemo(() => {
    const request = turn()
    if (!request) return ""
    const replies = props.messages.flatMap((message) =>
      message.role === "assistant" && message.parentID === request ? (props.learned?.[message.id] ?? []) : [],
    )
    return [...new Set([...typed(), ...replies])].join(" ")
  })
  createEffect(on(turn, () => setState("ready"), { defer: true }))

  const [entries, { refetch }] = createResource(
    () => (props.idle && ids() ? ids() : false),
    (list) =>
      Promise.all(
        list.split(" ").map((memoryID) => {
          // A learned skill is read from its own route.
          const read: Promise<{ data?: { entry: MemoryEntry } }> = SKILL_ID.test(memoryID)
            ? sdk.client.memory.skills.get({ memoryID })
            : sdk.client.memory.get({ memoryID })
          return read.then((result) => result.data?.entry).catch(() => undefined)
        }),
      ).then((found) => found.filter((entry): entry is MemoryEntry => entry !== undefined)),
  )
  // Read only once resolved: reading a resource still loading for the first time suspends what is around it. A resource
  // keeps its last value when there is nothing more to read, so only this turn's entries count.
  const items = createMemo(() => {
    const current = new Set(ids().split(" "))
    const loaded = entries.state === "ready" || entries.state === "refreshing" ? (entries.latest ?? []) : []
    return loaded.filter((entry) => current.has(entry.id))
  })
  const takeBack = createMemo(() => items().filter((entry) => entry.status === "active" || waiting(entry)))
  const undoable = () => props.idle && takeBack().length > 0 && (state() === "ready" || state() === "failed")

  const undo = async () => {
    if (!undoable()) return
    setState("undoing")
    const results = await Promise.all(
      takeBack().map((entry) => {
        const action = waiting(entry) ? "reject" : "undo"
        // A learned skill changes only through its own routes.
        const change: Promise<unknown> = entry.skill
          ? sdk.client.memory.skills.update({ memoryID: entry.id, action }, { throwOnError: true })
          : sdk.client.memory.update({ memoryID: entry.id, action }, { throwOnError: true })
        return change.then(
          () => true,
          () => false,
        )
      }),
    )
    if (results.every(Boolean)) return setState("undone")
    setState("failed")
    // What did go back is read again, so trying again sends only what is still in use or waiting.
    void refetch()
  }

  useBindings(() => ({
    commands: [
      {
        namespace: "palette",
        name: "session.memory.undo",
        title: "Undo what Vector just learned",
        category: "Session",
        enabled: undoable(),
        run: () => void undo(),
      },
    ],
  }))
  useBindings(() => ({
    mode: VECTOR_BASE_MODE,
    enabled: undoable(),
    bindings: tuiConfig.keybinds.get("session.memory.undo"),
  }))

  const line = createMemo(() => {
    if (state() === "undoing") return { text: "Undoing what Vector learned…", key: "" }
    if (state() === "undone") return { text: undone(items()), key: "" }
    if (state() === "failed")
      return { text: "Vector could not undo it.", key: takeBack().length > 0 ? "try again" : "" }
    return { text: label(items(), typed()), key: takeBack().length > 0 ? "undo" : "" }
  })

  return (
    <Show when={props.idle && items().length > 0}>
      <box paddingLeft={3} paddingBottom={1} flexShrink={0}>
        <text fg={theme.textMuted}>
          {line().text}
          <Show when={line().key}>
            {"  "}
            <span style={{ fg: theme.text }}>{shortcut()}</span> {line().key}
          </Show>
        </text>
      </box>
    </Show>
  )
}

function waiting(entry: MemoryEntry) {
  return entry.status === "proposed" || entry.status === "quarantined"
}

/** Only the engine knows whether a skill had an earlier version, so a skill's line names both ends, as the app does. */
function undone(items: MemoryEntry[]) {
  if (!items.some((entry) => entry.skill)) return "Undone. Vector will not learn it again."
  if (items.every((entry) => entry.skill))
    return "Undone. The version it replaced is back, or Vector will not draft it."
  return "Undone. Any skill version it replaced is back, and Vector will not learn the rest again."
}

/** One item in full, more as a count, in the words of the app's chip. */
function label(items: MemoryEntry[], typed: Set<string>) {
  const review = items.filter(waiting).length
  const [item] = items
  if (items.length === 1 && item?.skill)
    return review ? `Drafted a skill for your review: ${item.skill.name}` : `Learned a skill: ${item.skill.name}`
  if (items.length === 1 && item) {
    const from = typed.has(item.id) ? "what you typed" : "your plan card"
    const text =
      item.kind === "term" && item.term ? `When you say "${item.term.key}" you mean: ${item.term.meaning}` : item.text
    return review ? `Saved from ${from} for your review: "${text}"` : `Learned from ${from}: "${text}"`
  }
  return `Learned ${items.length} things${review ? `, ${review} waiting for your review` : ""}`
}
