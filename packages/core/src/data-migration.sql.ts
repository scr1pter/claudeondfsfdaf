import { integer, sqliteTable, text } from "drizzle-orm/sqlite-core"

// Reserved for a one-shot data-migration runner: one row per data migration that has finished, by name, so each runs
// once. Nothing reads or writes it yet, and it stays empty until that runner exists. Keep it rather than drop it.
export const DataMigrationTable = sqliteTable("data_migration", {
  name: text().primaryKey(),
  time_completed: integer().notNull(),
})
