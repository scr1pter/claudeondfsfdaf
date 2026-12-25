import type { Session } from "@vectordevai/sdk/v2/client"
import { createSimpleContext } from "@vectordevai/ui/context"
import { createStore, produce } from "solid-js/store"
import { Persist, persisted, removePersisted, draftPersistedKeys } from "@/utils/persist"
import { sentDrafts } from "./plan-mode-scope"
import { ServerConnection, useServer } from "./server"
import { createEffect, getOwner, onCleanup, startTransition } from "solid-js"
import { useBeforeLeave, useIsRouting, useLocation, useNavigate, useParams } from "@solidjs/router"
import { usePlatform } from "./platform"
import { useWslServers } from "@/wsl/context"
import { uuid } from "@/utils/uuid"
import { SessionTabsRemovedDetail } from "@/components/titlebar-session-events"
import { sessionHref } from "@/utils/session-route"
import { sameRepository, updatedDraft } from "./draft-tab"
import { createTabMemory } from "./tab-memory"
import { leaveFor, movesAlone } from "@/utils/type-behind"

export type SessionTab = {
  type: "session"
  server: ServerConnection.Key
  sessionId: string
}

export type DraftTab = {
  type: "draft"
  draftID: string
  server: ServerConnection.Key
  directory: string
  worktree?: string
}

export type Tab = SessionTab | DraftTab

type RecentTab = {
  key?: string
}

export const draftHref = (draftID: string) => `/new-session?draftId=${encodeURIComponent(draftID)}`

export const tabHref = (tab: Tab) =>
  tab.type === "draft" ? draftHref(tab.draftID) : sessionHref(tab.server, tab.sessionId)

export const tabKey = (tab: Tab) => (tab.type === "draft" ? `draft:${tab.draftID}` : `${tab.server}\n${tabHref(tab)}`)

export function sessionHasOpenTab(tabs: Tab[], server: ServerConnection.Key, session: Session) {
  return tabs.some((tab) => tab.type === "session" && tab.server === server && tab.sessionId === session.id)
}

export const { use: useTabs, provider: TabsProvider } = createSimpleContext({
  name: "Tabs",
  gate: false,
  init: () => {
    const server = useServer()
    const platform = usePlatform()
    const wsl = useWslServers()
    const fallback = server.key
    const [store, setStore, _, ready] = persisted(
      {
        ...Persist.window("tabs"),
        migrate: (value: unknown) => {
          if (!Array.isArray(value)) return value
          return value.map((tab) => {
            if (!tab || typeof tab !== "object" || "server" in tab) return tab
            return { ...tab, server: fallback }
          })
        },
      },
      createStore<Tab[]>([]),
    )
    const [recent, setRecent, , recentReady] = persisted(Persist.window("tabs.recent"), createStore<RecentTab>({}))

    const params = useParams()
    const navigate = useNavigate()
    const location = useLocation()
    const memory = createTabMemory(getOwner())
    const isRouting = useIsRouting()
    // A move made inside a transition is not told to the router's own signal before it is over.
    const drafts = { opening: 0 }
    const routing = () => isRouting() || drafts.opening > 0
    useBeforeLeave((event) => leaveFor(event.to, { path: () => location.pathname + location.search, routing }))

    let recentWrite = 0
    let recentValue: string | undefined

    const recentKey = () => (recentWrite ? recentValue : recent.key)

    const setRecentKey = (key: string | undefined) => {
      const write = ++recentWrite
      recentValue = key
      if (recentReady()) {
        setRecent("key", key)
        return
      }
      void recentReady.promise?.then(() => {
        if (write === recentWrite) setRecent("key", key)
      })
    }

    const removeDraftPersisted = (draftID: string) => {
      for (const key of draftPersistedKeys()) removePersisted(Persist.draft(draftID, key), platform)
    }

    onCleanup(memory.dispose)

    createEffect(() => {
      if (!ready() || !recentReady()) return
      const servers = new Set(server.list.map(ServerConnection.key))
      // A server under WSL is in the list only while it runs. Its tabs and drafts wait for it while it starts, and until
      // the desktop has said which ones there are.
      const away = (key: ServerConnection.Key) =>
        key.startsWith("wsl:") &&
        !!platform.wslServers &&
        (wsl.data?.servers.some((item) => item.config.id === key) ?? true)
      const next = store.filter((tab) => servers.has(tab.server) || away(tab.server))
      if (next.length !== store.length) {
        for (const tab of store) {
          if (!next.includes(tab)) memory.remove(tabKey(tab))
        }
        setStore(() => next)
      }
      if (recent.key && !next.some((tab) => tabKey(tab) === recent.key)) setRecentKey(undefined)
    })

    // The sessions that drafts became while another page covered them: the browser's history still names the draft.
    const promoted = new Map<string, SessionTab>()

    const navigateTab = (tab: Tab) => {
      const href = tabHref(tab)
      setRecentKey(tabKey(tab))
      navigate(href)
    }

    const removeTab = (index: number) => {
      const tab = store[index]
      if (!tab) return
      const key = tabKey(tab)
      const draftID = tab.type === "draft" ? tab.draftID : undefined
      const nextTab = store[index + 1] ?? store[index - 1]
      void startTransition(() => {
        setStore(
          produce((tabs) => {
            tabs.splice(index, 1)
          }),
        )
        if (recent.key === key) setRecentKey(nextTab && tabKey(nextTab))
        if (nextTab) navigateTab(nextTab)
        else navigate("/")
      })
      memory.remove(key)
      if (draftID) removeDraftPersisted(draftID)
    }

    const actions = {
      addSessionTab: (tab: Omit<SessionTab, "type">) => {
        const next = { type: "session" as const, ...tab }
        const existing = store.find((item) => tabKey(item) === tabKey(next))
        if (existing) return existing
        // The open chat asks for its tab again whenever that is gone. Once its server is deleted the effect above takes
        // the tab away each time, so without this the two would go on for ever and the window would stop answering.
        if (!server.list.some((conn) => ServerConnection.key(conn) === next.server)) return next
        void startTransition(() => {
          setStore(
            produce((tabs) => {
              if (tabs.some((item) => tabKey(item) === tabKey(next))) return
              tabs.push(next)
            }),
          )
        })
        return next
      },
      reorder(keys: string[]) {
        setStore(
          produce((tabs) => {
            const byKey = new Map(tabs.map((tab) => [tabKey(tab), tab]))
            const next = keys.map((key) => byKey.get(key)).filter((tab): tab is Tab => !!tab)
            if (next.length !== tabs.length) return
            tabs.splice(0, tabs.length, ...next)
          }),
        )
      },
      draft(draftID: string) {
        const tab = store.find((item) => item.type === "draft" && item.draftID === draftID)
        if (!tab || tab.type !== "draft") throw new Error(`Draft not found: ${draftID}`)
        return tab
      },
      /** The drafts that still exist, or undefined until they have been read. */
      drafts: () => (ready() ? store.flatMap((tab) => (tab.type === "draft" ? [tab.draftID] : [])) : undefined),
      /**
       * `send` submits the prompt as soon as the draft can, starting the agent. `replace` puts the draft in the place
       * of the page that opened it, so Back does not land on a page that only leads here.
       */
      newDraft(
        draft: Omit<DraftTab, "type" | "draftID">,
        prompt?: string,
        options?: { send?: boolean; replace?: boolean; mention?: "computer" },
      ) {
        const draftID = uuid()
        drafts.opening++
        void startTransition(() => {
          setStore(
            produce((tabs) => {
              tabs.push({ type: "draft", draftID, ...draft })
            }),
          )
          navigate(
            prompt
              ? `${draftHref(draftID)}&prompt=${encodeURIComponent(prompt)}${options?.send ? "&send=1" : ""}${options?.mention ? `&mention=${options.mention}` : ""}`
              : draftHref(draftID),
            { replace: options?.replace },
          )
        }).finally(() => drafts.opening--)
        return draftID
      },
      /** `at`: only while the draft is still in that repository, asked when the change is made. */
      updateDraft(
        draftID: string,
        draft: Partial<Omit<DraftTab, "type" | "draftID">>,
        at?: Pick<DraftTab, "server" | "directory">,
      ) {
        void startTransition(() => {
          setStore(
            (tab) => tab.type === "draft" && tab.draftID === draftID,
            produce((tab) => {
              if (tab.type !== "draft" || (at && !sameRepository(tab, at))) return
              Object.assign(tab, updatedDraft({ ...tab }, draft))
            }),
          )
        })
      },
      /** The session a draft became under another page in this run, while that session is there. */
      sentTo: (draftID: string | undefined) => {
        const session = draftID ? promoted.get(draftID) : undefined
        return session && tabHref(session)
      },
      promoteDraft(draftID: string, session: Omit<SessionTab, "type">) {
        // Keep the replacement and navigation atomic so /new-session never renders
        // after its backing draft tab has been removed from the store.
        const active = location.pathname === "/new-session" && location.query.draftId === draftID
        const next = { type: "session" as const, ...session }
        if (!active) promoted.set(draftID, next)
        sentDrafts.set(draftID, session.sessionId)
        void startTransition(() => {
          setStore(
            produce((tabs) => {
              const index = tabs.findIndex((tab) => tab.type === "draft" && tab.draftID === draftID)
              if (index !== -1) tabs[index] = next
            }),
          )
          if (recent.key === `draft:${draftID}`) setRecentKey(tabKey(next))
          if (active) movesAlone(() => navigateTab(next))
        })
        memory.remove(`draft:${draftID}`)
        removeDraftPersisted(draftID)
      },
      removeTab,
      removeSessionTab(input: Omit<SessionTab, "type">) {
        const index = store.findIndex(
          (tab) => tab.type === "session" && tab.server === input.server && tab.sessionId === input.sessionId,
        )
        if (index !== -1) removeTab(index)
      },
      /** `stay`: the page that asks is not one of the server's own, so it stays when the server in use goes. */
      removeServer(key: ServerConnection.Key, options?: { stay?: boolean }) {
        const drafts = store.flatMap((tab) => (tab.type === "draft" && tab.server === key ? [tab.draftID] : []))
        const removed = store.filter((tab) => tab.server === key).map(tabKey)
        setStore((tabs) => tabs.filter((tab) => tab.server !== key))
        for (const key of removed) memory.remove(key)
        if (recent.key && removed.includes(recent.key)) setRecentKey(undefined)
        for (const draftID of drafts) removeDraftPersisted(draftID)
        for (const [draftID, session] of promoted) if (session.server === key) promoted.delete(draftID)
        if (server.key === key && !options?.stay) navigate("/")
      },
      removeSessions: (input: SessionTabsRemovedDetail) => {
        const targetServer = input.server ?? server.key
        for (const [draftID, session] of promoted)
          if (session.server === targetServer && input.sessionIDs.includes(session.sessionId)) promoted.delete(draftID)
        const removed = store
          .filter(
            (tab) => tab.type === "session" && tab.server === targetServer && input.sessionIDs.includes(tab.sessionId),
          )
          .map(tabKey)
        void startTransition(() => {
          setStore(
            produce((tabs) => {
              const sessionIDs = new Set(input.sessionIDs)
              const currentHref =
                targetServer === server.key && params.dir && params.id
                  ? tabHref({
                      type: "session",
                      server: targetServer,
                      sessionId: params.id,
                    })
                  : undefined
              const currentIndex = currentHref
                ? tabs.findIndex(
                    (tab) => tab.type === "session" && tab.server === targetServer && tabHref(tab) === currentHref,
                  )
                : -1
              const currentTab = tabs[currentIndex]
              const removedCurrent =
                currentTab?.type === "session" &&
                currentTab.server === targetServer &&
                sessionIDs.has(currentTab.sessionId)

              for (let i = tabs.length - 1; i >= 0; i--) {
                const tab = tabs[i]
                if (!tab || tab.type !== "session") continue
                if (tab.server !== targetServer) continue
                if (!sessionIDs.has(tab.sessionId)) continue
                tabs.splice(i, 1)
              }

              if (!removedCurrent) return
              const nextTab =
                tabs.slice(currentIndex).find((tab) => tab.type === "session") ??
                tabs.slice(0, currentIndex).findLast((tab) => tab.type === "session")
              if (nextTab) navigateTab(nextTab)
              else navigate("/")
            }),
          )
          if (recent.key && removed.includes(recent.key)) setRecentKey(undefined)
        })
        for (const key of removed) memory.remove(key)
      },
      select: navigateTab,
      remember(tab: Tab) {
        const key = tabKey(tab)
        if (recentKey() !== key) setRecentKey(key)
      },
      toggleHome(input: { home: boolean; current?: Tab }) {
        if (input.home) {
          const tab = store.find((tab) => tabKey(tab) === recentKey())
          if (tab) navigateTab(tab)
          return
        }
        if (input.current) {
          setRecentKey(tabKey(input.current))
          navigate("/")
          return
        }
        navigate("/")
      },
      state<T>(tab: Tab, name: string, init: () => T) {
        return memory.ensure(tabKey(tab), name, init)
      },
    }

    return { ...actions, store, ready, recentReady }
  },
})
