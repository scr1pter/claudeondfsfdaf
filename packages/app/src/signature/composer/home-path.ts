/** A path as people write it: the home directory becomes `~`. */
export function homePath(path: string, home: string | undefined) {
  const root = home?.replace(/[\\/]+$/, "")
  if (!root || !path.startsWith(root)) return path
  const rest = path.slice(root.length)
  // "/home/sam-old" is beside "/home/sam", not in it.
  return rest === "" || /^[\\/]/.test(rest) ? `~${rest}` : path
}
