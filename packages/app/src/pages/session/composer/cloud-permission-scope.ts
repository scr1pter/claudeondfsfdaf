import type { PermissionRequest } from "@vectordevai/sdk/v2"

// A command or an MCP tool asks before it changes a Vercel or Supabase account,
// naming the provider and the environment it would touch. The metadata comes
// from the engine, so only non-empty strings show.
export function cloudPermissionScope(request: Pick<PermissionRequest, "permission" | "metadata">) {
  if (!request.permission.startsWith("vector_cloud_")) return
  const text = (key: string) => {
    const value = request.metadata[key]
    return typeof value === "string" && value.trim() ? value.trim() : undefined
  }
  const rows = [
    { label: "Provider", value: text("provider") },
    { label: "Environment", value: text("environment") },
  ].filter((row): row is { label: string; value: string } => Boolean(row.value))
  const summary = text("summary")
  if (!summary && !rows.length) return
  return { summary, rows }
}

// What an MCP tool on a Vercel or Supabase server is called with. The engine
// sends it cut to a readable length with the full length beside it.
// Entries that are not this shape are dropped.
export function permissionStatements(request: Pick<PermissionRequest, "metadata">) {
  const raw = request.metadata.statements
  if (!Array.isArray(raw)) return []
  return raw.flatMap((item: unknown) => {
    if (!item || typeof item !== "object") return []
    const label = Reflect.get(item, "label")
    const sql = Reflect.get(item, "sql")
    const length = Reflect.get(item, "length")
    if (typeof label !== "string" || typeof sql !== "string" || !sql.trim()) return []
    const total = typeof length === "number" && length > sql.length ? length : sql.length
    return [
      {
        label,
        sql,
        note:
          total > sql.length
            ? `Showing the first ${sql.length.toLocaleString("en-US")} of ${total.toLocaleString("en-US")} characters.`
            : undefined,
      },
    ]
  })
}
