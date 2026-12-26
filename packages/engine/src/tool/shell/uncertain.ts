import type { Node } from "web-tree-sitter"

// What the scan reads as bash does: the commands in these are found, and nothing else in them runs any.
const PLAIN = new Set([
  "program",
  "list",
  "pipeline",
  "subshell",
  "compound_statement",
  "negated_command",
  "if_statement",
  "elif_clause",
  "else_clause",
  "while_statement",
  "do_group",
  "for_statement",
  "case_statement",
  "case_item",
  "redirected_statement",
  "file_redirect",
  "file_descriptor",
  "heredoc_redirect",
  "heredoc_start",
  "heredoc_body",
  "heredoc_content",
  "heredoc_end",
  "herestring_redirect",
  "command",
  "command_name",
  "command_substitution",
  "process_substitution",
  "simple_expansion",
  "variable_name",
  "special_variable_name",
  "word",
  "number",
  "string",
  "string_content",
  "raw_string",
  "ansi_c_string",
  "concatenation",
  "brace_expression",
  "extglob_pattern",
  "comment",
  // Approved only as written (STATEMENTS).
  "variable_assignment",
  "declaration_command",
  "unset_command",
  "function_definition",
])

/**
 * Whether bash or zsh may run something in this command that the scan does not see. In Manual such a line is approved
 * only as a whole, so that Always allow on `echo *` covers no other command hidden in an `echo` line.
 *
 * The usual ways are an array subscript, which is evaluated wherever a number or a variable's name is expected
 * (`[[ 'a[$(cmd)]' -eq 0 ]]`, `test -v`, `printf -v`, `$((x))`), `${x@P}`, and text the grammar splits otherwise than
 * bash does: a carriage return is a blank to the grammar and a letter to bash, as is a space after a backslash.
 */
export function uncertain(root: Node): boolean {
  if (/[\r\f\v]/.test(root.text)) return true
  return named(root).some((node) => {
    if (node.type === "expansion") return !/^\$\{\w+\}$/.test(node.text)
    if (!PLAIN.has(node.type)) return true
    if (node.type === "comment") return !/(^|\n|[;&|(]|[^\\][ \t])$/.test(root.text.slice(0, node.startIndex))
    if (node.type === "heredoc_start") return !/^(\w+|'\w+'|"\w+"|\\\w+)$/.test(node.text)
    // A loop's variable may be one that decides which program a name runs.
    if (node.type === "for_statement") return !/^[a-z_]\w*$/.test(node.childForFieldName("variable")?.text ?? "")
    if (node.type === "command") return assigns(node)
    return false
  })
}

// The builtins that take a variable's name, and so a subscript. With `-v`, `test` and `printf` do too.
function assigns(node: Node) {
  const [name, ...rest] = node.namedChildren.flatMap((child) =>
    child && child.type !== "variable_assignment" ? [child.text.replace(/["'\\]/g, "")] : [],
  )
  if (name === "test" || name === "[" || name === "printf")
    return rest.some((word, index) => word === "-v" || (/^\$/.test(word) && index === 0))
  if (name === "read" || name === "mapfile" || name === "readarray" || name === "wait" || name === "getopts")
    return rest.some((word) => !/^(-\w*|[a-z_]\w*|\d+)$/.test(word))
  return name === "let" || name === "unset"
}

const named = (node: Node): Node[] => [node, ...node.namedChildren.flatMap((child) => (child ? named(child) : []))]
