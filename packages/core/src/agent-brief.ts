export * as AgentBrief from "./agent-brief"

// The first message of an agent that Vector runs in a workspace of its own: Vector's instructions, then what the person
// asked for. The desktop writes it (parallel-workspaces.ts, parallelAgentPrompt) and the agent's chat takes it apart
// again, to show the person their own words. The app bundles this file: nothing in it needs Node.

const PLACE = /^You are operating only inside this (?:shared|isolated) workspace: (.+)$/m
const SOURCE = /^The repository at (.+) must remain untouched\.$/m
const ASKED = /\nMission: [^\n]*\nTask: /

export const place = (kind: "shared" | "isolated", folder: string) =>
  `You are operating only inside this ${kind} workspace: ${folder}`
export const untouched = (repository: string) => `The repository at ${repository} must remain untouched.`
export const asked = (name: string, task: string) => `Mission: ${name.replace(/\s+/g, " ")}\nTask: ${task}`

/**
 * The person's task and Vector's instructions around it, with the folders of this computer named from the repository, or
 * undefined for any other message.
 */
export function read(text: string) {
  const folder = PLACE.exec(text)
  const found = folder && ASKED.exec(text.slice(folder.index))
  if (!folder || !found) return undefined
  const at = folder.index + found.index
  const source = SOURCE.exec(text)?.[1]
  const name = (source ?? folder[1]!).split(/[\\/]/).filter(Boolean).at(-1) ?? ""
  const instructions = [folder[1]!, ...(source ? [source] : [])].reduce(
    (words, path) => words.replaceAll(`${path}/`, "").replaceAll(`${path}\\`, "").replaceAll(path, name),
    text.slice(0, at).trimEnd(),
  )
  return { task: text.slice(at + found[0].length).trim(), instructions }
}
