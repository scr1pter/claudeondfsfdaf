import { describe, expect, test } from "bun:test"
import { cloudPermissionScope, permissionStatements } from "./cloud-permission-scope"

describe("cloud permission scope", () => {
  test("shows the provider and environment a cloud action would touch", () => {
    expect(
      cloudPermissionScope({
        permission: "vector_cloud_publish",
        metadata: {
          provider: "Vercel",
          environment: "production",
          action: "deploy",
          summary:
            "Run `vercel deploy --prod` in the shell. It would deploy this folder to production with the Vercel command-line tool's own login.",
        },
      }),
    ).toEqual({
      summary:
        "Run `vercel deploy --prod` in the shell. It would deploy this folder to production with the Vercel command-line tool's own login.",
      rows: [
        { label: "Provider", value: "Vercel" },
        { label: "Environment", value: "production" },
      ],
    })
  })

  test("ignores other permissions and metadata that is not text", () => {
    expect(cloudPermissionScope({ permission: "bash", metadata: { provider: "Vercel" } })).toBeUndefined()
    expect(
      cloudPermissionScope({
        permission: "vector_cloud_database",
        metadata: { provider: 42, environment: "  ", summary: "" },
      }),
    ).toBeUndefined()
    expect(cloudPermissionScope({ permission: "vector_cloud_database", metadata: { provider: "Supabase" } })).toEqual({
      summary: undefined,
      rows: [{ label: "Provider", value: "Supabase" }],
    })
  })

  test("shows what a tool is called with, saying when it was cut", () => {
    expect(
      permissionStatements({
        metadata: {
          statements: [
            { label: "Input", sql: "select token from auth.refresh_tokens", length: 37 },
            { label: "Long input", sql: "drop table a;", length: 12_345 },
            { label: "empty", sql: "  " },
            "not a statement",
          ],
        },
      }),
    ).toEqual([
      { label: "Input", sql: "select token from auth.refresh_tokens", note: undefined },
      {
        label: "Long input",
        sql: "drop table a;",
        note: "Showing the first 13 of 12,345 characters.",
      },
    ])
    expect(permissionStatements({ metadata: {} })).toEqual([])
  })
})
