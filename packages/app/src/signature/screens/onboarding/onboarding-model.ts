// The rules behind the first run's dialogs, without a screen: which providers Connect a model lists, which question a
// login method asks next, and what the folder dialog shows for what is typed.
import type { ProviderAuthMethod } from "@vectordevai/sdk/v2/client"
import { pickerAbsoluteInput, pickerRoot } from "@/components/directory-picker-domain"

/** Connect a model shows this many popular providers before "Show more providers". */
export const POPULAR = 3

/** The providers in their two lists: the popular ones in the app's order, then the rest by name. */
export function providerLists<T extends { id: string; name: string }>(input: {
  providers: readonly T[]
  popular: readonly string[]
  query: string
  /** "Show more providers" was pressed. */
  all: boolean
}) {
  const query = input.query.trim().toLowerCase()
  const found = input.providers.filter(
    (item) => !query || item.name.toLowerCase().includes(query) || item.id.toLowerCase().includes(query),
  )
  const popular = input.popular.flatMap((id) => found.filter((item) => item.id === id))
  const others = found
    .filter((item) => !input.popular.includes(item.id))
    .toSorted((a, b) => a.name.localeCompare(b.name))
  // A search looks through every provider, so it never hides one it found.
  if (query || input.all) return { popular, others, more: 0 }
  const shown = [...popular, ...others].slice(0, POPULAR)
  return { popular: shown, others: [], more: found.length - shown.length }
}

export type AuthPrompt = NonNullable<ProviderAuthMethod["prompts"]>[number]

/** The question at `from` or after it that the answers so far still ask for, or undefined once there is none. */
export function nextPrompt(prompts: readonly AuthPrompt[], answers: Readonly<Record<string, string>>, from = 0) {
  const index = prompts.findIndex((prompt, at) => at >= from && asked(prompt, answers))
  return index < 0 ? undefined : { index, prompt: prompts[index]! }
}

function asked(prompt: AuthPrompt, answers: Readonly<Record<string, string>>) {
  if (!prompt.when) return true
  const answer = answers[prompt.when.key]
  if (answer === undefined) return false
  return prompt.when.op === "eq" ? answer === prompt.when.value : answer !== prompt.when.value
}

/** What the folder field holds: nothing, words to search folders by, or a path ("~", "~/code", "/srv/app", "C:\app"). */
export function folderQuery(text: string, home: string) {
  const value = text.trim()
  if (!value) return { type: "empty" as const }
  if (!/^~(?=$|[\\/])/.test(value) && !pickerRoot(value) && !/[\\/]/.test(value))
    return { type: "words" as const, words: value }
  return { type: "path" as const, path: pickerAbsoluteInput(value, home, home) }
}

export type Folder = { name: string; absolute: string }

/**
 * Follows a typed path down from the home folder, or from the root when it is outside home, reading one folder at a
 * time, so a half-typed path that could still become something asks the engine about no folder that is not there. `at`
 * is the folder the path names, once it names one; `folders` are the folders in it, or those the last word could still
 * become. A list leaves links out, and a folder above may be closed to the engine, so a path that leads nowhere this way
 * is asked for once as it stands.
 */
export async function walkFolders(
  path: string,
  home: string,
  list: (directory: string) => Promise<readonly Folder[] | undefined>,
) {
  const start = home && (path === home || path.startsWith(`${home}/`)) ? home : pickerRoot(path)
  const step = async (
    at: string,
    names: readonly string[],
  ): Promise<{ at?: string; folders: readonly Folder[]; failed?: boolean }> => {
    const folders = await list(at)
    if (!folders) return { folders: [], failed: true }
    const [name, ...rest] = names
    if (name === undefined) return { at, folders: visible(folders) }
    const hit = named(folders, name)
    if (hit) return step(hit.absolute, rest)
    if (rest.length) return { folders: [] }
    const lower = name.toLowerCase()
    const shown = name.startsWith(".") ? folders : visible(folders)
    return { folders: shown.filter((folder) => folder.name.toLowerCase().includes(lower)) }
  }
  const found = await step(start, path.slice(start.length).split("/").filter(Boolean))
  if (found.at || found.folders.length) return found
  const folders = await list(path)
  return folders ? { at: path, folders: visible(folders) } : found
}

const named = (folders: readonly Folder[], name: string) =>
  folders.find((folder) => folder.name === name) ??
  folders.find((folder) => folder.name.toLowerCase() === name.toLowerCase())

/** Hidden folders stay out of the list until their name is typed. */
const visible = (folders: readonly Folder[]) => folders.filter((folder) => !folder.name.startsWith("."))

/** The branch a folder's .git/HEAD names; nothing for a detached one, or a folder that is no repository. */
export function headBranch(head: string | undefined) {
  return head?.trim().match(/^ref: refs\/heads\/(.+)$/)?.[1]
}
