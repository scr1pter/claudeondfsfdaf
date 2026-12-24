import type { Board } from "./types"

// The boards the site plays. Each is its own small file that is fetched when a demo comes near the screen. A board named
// here is compiled into the site, so it also has to pass the sample-names check in test/board-words.test.ts.
const boards = {
  AgentDashboard: () => import("virtual:board/AgentDashboard"),
  Brain: () => import("virtual:board/Brain"),
  Chat: () => import("virtual:board/Chat"),
  Models: () => import("virtual:board/Models"),
  Plan: () => import("virtual:board/Plan"),
  Research: () => import("virtual:board/Research"),
  "Vectorscope-Review": () => import("virtual:board/Vectorscope-Review"),
}

export type BoardName = keyof typeof boards

export const boardNames = Object.keys(boards) as BoardName[]

export const loadBoard = async (name: BoardName): Promise<Board> => (await boards[name]()).default
