import { backgroundTasksPane, DOCKED_WIDTH } from "@/features/background-tasks/background-tasks-state"

export const MIN_CHAT_WIDTH = 280
export const MIN_REVIEW_PANEL_WIDTH = 240

/** Whether a pane of this least width fits beside the chat in a row this wide, once docked Tasks has taken its part. */
export const fitsBesideChat = (row: number, least: number = MIN_REVIEW_PANEL_WIDTH) =>
  row - Math.min(backgroundTasksPane.dockedWidth(window.innerWidth), Math.max(DOCKED_WIDTH, row - MIN_CHAT_WIDTH)) >=
  MIN_CHAT_WIDTH + least
