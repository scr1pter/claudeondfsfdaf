// What an engine older than this app still says, in today's words.
const WORDS = [
  ["Team membership and your organization's shared config", "Your organization's members and shared config"],
  ["Your Vector sign-in and team", "Your Vector sign-in and organization"],
] as const

/** The board's apostrophes and separators; the words themselves are today's, but for the few above. */
export const curly = (text: string) =>
  WORDS.reduce((said, [today, ours]) => said.replaceAll(today, ours), text)
    .replaceAll("'", "’")
    .replaceAll("Settings > ", "Settings › ")
