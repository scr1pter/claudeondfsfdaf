/**
 * Whether a build opens in the Signature shell for everyone who has not chosen. Only Vector Beta does. The one place
 * that says so: the settings, the mirror (flag.ts) and the desktop's windows read it, and vite.js writes it on <html> for
 * what runs before the app.
 * @param {string | undefined} channel
 * @returns {boolean}
 */
export function signatureByDefault(channel) {
  return channel === "beta"
}
