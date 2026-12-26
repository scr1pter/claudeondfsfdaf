// The saved passwords of the servers in the list, as the OS keychain gives them out (desktop only). It keeps apart
// "there is none" and "it is not read": one that could not be read is still there, and saving something else about its
// server must not take it away.
import { batch, untrack } from "solid-js"
import { createStore } from "solid-js/store"
import type { Platform } from "./platform"

type Credential = { username?: string; password: string }

export function createServerCredentials(keychain: Platform["serverCredentials"]) {
  const [known, setKnown] = createStore<Record<string, Credential | undefined>>({})
  const [unread, setUnread] = createStore<Record<string, "reading" | "failed" | undefined>>({})
  const reads = new Map<string, Promise<void>>()

  /** What is saved from now on; a read that is still on its way no longer counts. */
  const set = (url: string, credential: Credential | undefined) => {
    reads.delete(url)
    batch(() => {
      setUnread(url, undefined)
      setKnown(url, credential && { username: credential.username, password: credential.password })
    })
  }

  const read = (url: string) => {
    if (!keychain) return Promise.resolve()
    const running = reads.get(url)
    if (running) return running
    if (!untrack(() => known[url] || unread[url])) setUnread(url, "reading")
    const next: Promise<void> = keychain.get(url).then(
      (saved) => {
        if (reads.get(url) === next) set(url, saved ?? untrack(() => known[url]))
      },
      () => {
        if (reads.get(url) !== next) return
        reads.delete(url)
        if (!untrack(() => known[url])) setUnread(url, "failed")
      },
    )
    reads.set(url, next)
    return next
  }

  /** Takes the password away, here and in the keychain. */
  const remove = (url: string) => {
    void keychain?.delete(url)
    set(url, undefined)
  }

  return { known, unread: (url: string) => unread[url], set, read, remove }
}
