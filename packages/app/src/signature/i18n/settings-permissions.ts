// Settings › Permissions: what the shared strings (settings.permissions.*) do not say. A section's title is a Signature
// key, because Search opens the page at it.
export const settingsPermissions = {
  "vxs.settings.permissions.about":
    "Each tool’s rule for the {{agent}} agent in this folder, from your settings, the repository’s and Vector’s defaults. To change a rule, edit permission in your settings file.",
  "vxs.settings.permissions.approved": "Allowed always",
  "vxs.settings.permissions.approved.text":
    "What you answered Allow always for in this folder. It stays allowed until Vector quits.",
  "vxs.settings.permissions.approved.manual": "Remove one, and Manual asks again.",
  "vxs.settings.permissions.approved.rules": "Remove one, and the tool’s rule counts again.",
  "vxs.settings.permissions.tools": "Tools",
  "vxs.settings.permissions.manual":
    "In Manual, Vector also asks before every edit and command, unless your own settings file or an Allow always answer allows it.",
  "vxs.settings.permissions.manual.rules": "On this server, Manual asks only where these rules say so.",
  "vxs.settings.permissions.full":
    "In Full access, Vector answers most of these questions for you. Some still wait for you, such as publishing and using your apps.",
  "vxs.settings.permissions.loading": "Loading…",
  "vxs.settings.permissions.remove": "Remove {{permission}}: {{pattern}}",
}
