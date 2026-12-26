/**
 * Pasted text as the shell may have it. The terminal puts marks around a paste so that nothing runs before Enter; an
 * escape character inside could end that by itself and run the rest, so it is shown instead of sent. Line ends are what
 * the Enter key sends.
 */
export function pastedText(text: string) {
  return text.replace(/\r?\n/g, "\r").replace(/[\u001b\u009b]/g, "\u241b")
}
