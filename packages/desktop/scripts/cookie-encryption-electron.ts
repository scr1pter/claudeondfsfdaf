// Run inside Electron by cookie-encryption.test.ts, with a folder of its own and made-up cookies: sets the cookies it
// is given in the agent browser's partition, then prints what the session reads and what its file holds.
import { app, session } from "electron"
import { existsSync } from "node:fs"
import path from "node:path"
import { DatabaseSync } from "node:sqlite"

const [userData, names] = process.argv.slice(-2)
if (!userData || names === undefined) throw new Error("Expected a user data folder and the cookies to set")
app.setPath("userData", userData)

// Not awaited: Electron is ready only once this module has loaded.
app
  .whenReady()
  .then(async () => {
    const partition = session.fromPartition("persist:vector-browser")
    for (const name of names.split(",").filter((item) => item !== "none"))
      await partition.cookies.set({
        url: "https://example.test/",
        name,
        value: `made-up-${name}`,
        secure: true,
        httpOnly: true,
        expirationDate: Date.now() / 1000 + 86_400,
      })
    await partition.cookies.flushStore()
    const read = await partition.cookies.get({ url: "https://example.test/" })
    const file = ["Cookies", path.join("Network", "Cookies")]
      .map((name) => path.join(partition.getStoragePath()!, name))
      .find((name) => existsSync(name))!
    const database = new DatabaseSync(file, { readOnly: true })
    const stored = database.prepare("SELECT name, value, length(encrypted_value) AS sealed FROM cookies").all()
    database.close()
    console.log(
      `cookies ${JSON.stringify({
        read: Object.fromEntries(read.map((cookie) => [cookie.name, cookie.value])),
        stored: Object.fromEntries(
          stored.map((row) => [row.name, { value: row.value, sealed: Number(row.sealed) > 0 }]),
        ),
      })}`,
    )
    app.exit(0)
  })
  .catch((error: unknown) => {
    console.error(error)
    app.exit(1)
  })
