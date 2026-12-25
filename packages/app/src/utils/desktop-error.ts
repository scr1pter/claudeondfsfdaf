const CALL = /^(?:Error invoking remote method '[^']*': )?/

/**
 * What a call to the desktop app failed with, in its own words: without the kind of error, and without the name of the
 * call that Electron puts before them. `fallback` is for a failure that says nothing.
 */
export function desktopErrorText(error: unknown, fallback: string) {
  const message = error instanceof Error ? error.message : typeof error === "string" ? error : ""
  return (
    message
      .replace(CALL, "")
      .replace(/^\w*Error: /, "")
      .trim() || fallback
  )
}

/** The desktop app answered that the repository is not on GitHub (its NoGithubRemoteError), which is no failure. */
export function withoutGithub(error: unknown) {
  return error instanceof Error && error.message.replace(CALL, "").startsWith("NoGithubRemoteError: ")
}
