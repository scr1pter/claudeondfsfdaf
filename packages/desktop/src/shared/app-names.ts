/** What each build calls itself. macOS puts it before "Safe Storage" when it asks for the build's keychain item. */
export const APP_NAMES: Record<string, string> = {
  dev: "Vector Dev",
  beta: "Vector Beta",
  prod: "Vector",
}
