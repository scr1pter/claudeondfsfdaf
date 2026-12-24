// The same folder has several spellings: git prints C:/repo where the engine and the app write C:\repo, and Windows
// does not tell upper from lower case. Elsewhere a backslash and the case are part of the name.
function key(path: string) {
  const windows = /^[a-z]:[\\/]/i.test(path) || path.startsWith("\\\\")
  const spelled = windows ? path.replaceAll("\\", "/").toLowerCase() : path
  return spelled.replace(/\/+$/, "") || "/"
}

export function sameProject(left: string | undefined, right: string | undefined) {
  return Boolean(left && right) && key(left!) === key(right!)
}

/** A record belongs to git's top folder and to the folder in it that the person opened. */
export function inProject(record: { sourcePath: string; openedPath?: string }, path: string) {
  return sameProject(record.sourcePath, path) || sameProject(record.openedPath, path)
}
