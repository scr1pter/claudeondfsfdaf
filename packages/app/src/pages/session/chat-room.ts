import { backgroundTasksPane } from "@/features/background-tasks/background-tasks-state"

export const MIN_CHAT_WIDTH = 280
export const MIN_REVIEW_PANEL_WIDTH = 240

/** Whether a pane of this least width fits beside the chat in a row this wide, once docked Tasks has taken its part. */
export const fitsBesideChat = (row: number, least: number = MIN_REVIEW_PANEL_WIDTH) =>
  row - backgroundTasksPane.dockedWidth(window.innerWidth) >= MIN_CHAT_WIDTH + least
