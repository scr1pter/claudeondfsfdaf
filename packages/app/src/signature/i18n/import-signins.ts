// Import sign-ins from Chrome (U59): the row in Settings › Browser › Profile, its dialog and the link in the browser.
export const importSignins = {
  "vxs.browser.import": "Import sign-ins from Chrome",
  "vxs.browser.import.text": "Signs Vector's browser in to the sites you pick, by copying their cookies once.",
  "vxs.browser.import.elsewhere": "Sign in once in Vector's browser. It stays signed in.",
  "vxs.browser.import.open": "Import…",
  "vxs.browser.import.close": "Close Import sign-ins from Chrome",
  "vxs.browser.import.pick":
    "Vector imports only the cookies of the sites you pick. It does not import passwords, cards or history.",
  "vxs.browser.import.profile": "Chrome profile",
  "vxs.browser.import.search": "Search sites",
  "vxs.browser.import.sites": "Sites Chrome has cookies for",
  "vxs.browser.import.all": "Select all",
  "vxs.browser.import.again": "May ask you to sign in again",
  "vxs.browser.import.loading": "Looking for sites",
  "vxs.browser.import.empty": "There is nothing to import from this profile.",
  "vxs.browser.import.noMatch": "No site matches your search.",
  "vxs.browser.import.count": "{{count}} selected",
  "vxs.browser.import.keychain":
    "When you press Import, macOS asks if “security” may open “Chrome Safe Storage”. That is your Mac's own tool, which Vector uses for this. Choose Allow, not Always Allow. Vector never sees your password.",
  "vxs.browser.import.run": "Import",
  "vxs.browser.import.cancel": "Cancel",
  "vxs.browser.import.running": "Importing",
  "vxs.browser.import.running.text":
    "If macOS asks to open “Chrome Safe Storage”, type your Mac password there and choose Allow, not Always Allow.",
  "vxs.browser.import.done": "Imported {{count}} sites",
  "vxs.browser.import.done.one": "Imported 1 site",
  "vxs.browser.import.done.none": "No site was imported",
  "vxs.browser.import.done.text":
    "Vector asks before it first uses an imported site, unless it is blocked or the session has Full access.",
  "vxs.browser.import.failures": "Sites that did not work",
  "vxs.browser.import.picked": "Sites you picked",
  "vxs.browser.import.gone": "Chrome no longer has a cookie for it.",
  "vxs.browser.import.unreadable": "Vector could not open its cookies.",
  "vxs.browser.import.refused": "Vector's browser did not take its cookies.",
  "vxs.browser.import.signIn": "Open and sign in",
  "vxs.browser.import.signInNamed": "Open and sign in to {{site}}",
  "vxs.browser.import.signIn.none": "To sign in yourself, open a session and go to the site in Vector's browser.",
  "vxs.browser.import.signIn.failed": "Could not open {{site}} in Vector's browser",
  "vxs.browser.import.finish": "Done",
  "vxs.browser.import.again.run": "Try again",
  "vxs.browser.import.stopped": "Nothing was imported",
  "vxs.browser.import.stopped.unsupported": "Vector can import sign-ins from Chrome on a Mac only.",
  "vxs.browser.import.stopped.missing":
    "Vector did not find what it needs from Chrome on this Mac. Open Chrome once, then try again.",
  "vxs.browser.import.stopped.locked":
    "Vector could not read Chrome's cookies. You can sign in to sites yourself in Vector's browser.",
  "vxs.browser.import.stopped.format":
    "Vector could not read this version of Chrome's cookies. Update Vector, or sign in to sites yourself in Vector's browser.",
  "vxs.browser.import.stopped.refused": "macOS did not open “Chrome Safe Storage”. Press Try again, then choose Allow.",
  "vxs.browser.import.stopped.temporary":
    "Turn on “Remember sign-ins between sessions” first. Without it, Vector's browser forgets every sign-in.",
  "vxs.browser.import.stopped.unsealed":
    "This build of Vector does not encrypt the cookies of its browser, so it takes none from Chrome.",
  "vxs.browser.import.stopped.rules":
    "Vector could not make these sites ask first, so it imported nothing. A browser rule of yours or your organization's may prevent it. Pick fewer sites, or check Sites above.",
  "vxs.browser.import.stopped.cleared": "The browsing data was cleared during the import, so Vector imported nothing.",
  "vxs.browser.import.stopped.busy": "Another import is still running.",
  "vxs.browser.import.unfinished": "The import did not finish",
  "vxs.browser.import.stopped.failed": "Something went wrong. Some sites may already be signed in.",
  "vxs.browser.import.imported": "Imported sign-ins",
  "vxs.browser.import.imported.more": "{{names}} and {{count}} more",
  "vxs.browser.import.remove": "Remove imported sign-ins",
  "vxs.browser.import.remove.confirm": "Confirm remove imported sign-ins",
  "vxs.browser.import.remove.text":
    "Vector's browser is signed out of these sites, and their open pages load again. Chrome stays signed in.",
  "vxs.browser.import.remove.yes": "Remove",
  "vxs.browser.import.remove.no": "Cancel",
  "vxs.browser.import.remove.done": "Imported sign-ins removed",
  "vxs.browser.import.remove.failed": "Could not remove every imported sign-in",
}
