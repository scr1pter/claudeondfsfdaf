import { expect, test } from "bun:test"
import { createStore } from "solid-js/store"
import { backPath, followPath, forwardPath, type TitlebarHistory } from "@/components/titlebar-history"
import {
  canBack,
  canForward,
  followHistory,
  historyBack,
  historyForward,
  historyPath,
  stepped,
} from "@/signature/sidebar/top/history"

// The titlebar as components/titlebar.tsx has it: its own history, and the two commands that everything runs.
const [titlebar, setTitlebar] = createStore<TitlebarHistory>({ stack: [], index: 0, action: undefined })
const visit = (path: string) => {
  setTitlebar(followPath(titlebar, path))
  followHistory(path)
}
const command = (id: string) => {
  const next = id === "common.goBack" ? backPath(titlebar) : forwardPath(titlebar)
  if (!next) return
  setTitlebar(next.state)
  stepped(id === "common.goBack" ? "back" : "forward")
  visit(next.to)
}

test("Back from the desktop's menu and from the sidebar are one history", () => {
  ;["/place/a", "/place/b", "/place/c"].forEach(visit)
  // The menu runs the titlebar's command itself.
  command("common.goBack")
  expect([historyPath(), canForward()]).toEqual(["/place/b", true])
  historyBack(command)
  expect([historyPath(), titlebar.stack[titlebar.index]]).toEqual(["/place/a", "/place/a"])
  command("common.goForward")
  historyForward(command)
  expect([historyPath(), titlebar.stack[titlebar.index]]).toEqual(["/place/c", "/place/c"])
  expect([canBack(), canForward()]).toEqual([true, false])
})
