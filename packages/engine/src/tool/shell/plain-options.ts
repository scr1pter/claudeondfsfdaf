import type { Node } from "web-tree-sitter"

/**
 * Whether the programs of a line get their options as they are written, so that rules on the text of a command (the
 * read-only agents' denies in agent/agent.ts) read what runs. The shell takes quotes and backslashes out of a word,
 * makes several words of a brace list or a variable, and file names of a pattern. That is fine in an option's value,
 * and in a word that starts plainly and so is no option. `commands`: the words of each command, as written.
 */
export function plainOptions(root: Node, commands: readonly (readonly string[])[]) {
  // A backslash at the end of a line joins it to the next, where the grammar sees two words. It reads words after
  // `<<END` as part of the redirect.
  if (/\S\\\r?\n\S/.test(root.text)) return false
  if (root.descendantsOfType("heredoc_redirect").some((node) => node?.childForFieldName("argument"))) return false
  const loops = root.descendantsOfType("for_statement").flatMap((node) => {
    const name = node?.childForFieldName("variable")?.text
    return node && name
      ? [{ name, values: node.childrenForFieldName("value").flatMap((item) => item?.text ?? []) }]
      : []
  })
  // A capital name, or zsh's `path`, may be one that decides which program a name runs.
  if (loops.some((loop) => !/^[a-z_]\w*$/.test(loop.name) || /path$/i.test(loop.name))) return false
  const values = loops.flatMap((loop) => loop.values)
  // `files`: the word comes after `--`, so what a pattern finds there are names of files.
  const plain = (word: string, files: boolean): boolean => {
    // In quotes as a whole, a word stays what it is.
    const quoted = /^'([^']*)'$|^"([^"\\$`!]*)"$/.exec(word)
    if (quoted) return /^(?!--)|^--[\w-]*(?:=|$)/.test(quoted[1] ?? quoted[2] ?? "")
    const variable = /^("?)\$\{?(\w+)\}?/.exec(word)
    if (variable)
      return (
        loops.some((loop) => loop.name === variable[2]) &&
        values.every(
          (value) => (files || !/[*?[]/.test(value)) && !/^-|[\s'"\\$`{}]/.test(value) && plain(value, files),
        ) &&
        settled(variable[1] + word.slice(variable[0].length))
      )
    if (files && /^[*?[]/.test(word)) return settled(word)
    return /^(?:-\w|--[\w-]*(?:=|$)|["']?[^\s"'\\$`{}<>()*?[\]|&;=-])/.test(word) && settled(word)
  }
  return commands.every((words) => {
    const end = words.indexOf("--")
    return (
      // `git diff*` covers all that starts with `diff`, so the shell may not add to that word either.
      (words[0] !== "git" || /^[\w-]*$/.test(words[1] ?? "")) &&
      words.slice(1).every((word, index) => plain(word, end > 0 && index + 1 > end))
    )
  })
}

// Whether the shell makes no further word of this text: nothing outside quotes is worked out.
function settled(text: string) {
  return !/[$`]/.test(text.replace(/\$?'[^']*'|"(?:\\[\s\S]|[^"\\])*"/g, "").replace(/\\[\s\S]/g, ""))
}
