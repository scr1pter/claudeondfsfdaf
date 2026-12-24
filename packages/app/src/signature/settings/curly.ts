/** The board's apostrophes and separators; the words themselves are today's. */
export const curly = (text: string) => text.replaceAll("'", "’").replaceAll("Settings > ", "Settings › ")
