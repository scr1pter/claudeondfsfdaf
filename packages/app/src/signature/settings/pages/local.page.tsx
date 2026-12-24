import { lazy } from "solid-js"
import { defineSettingsPage } from "../../registry/settings-pages"
import { settingsEntry } from "../search-index"

export default defineSettingsPage({
  ...settingsEntry("local"),
  component: lazy(() => import("./local")),
  search: [
    { section: "vxs.settings.local.web", keywords: ["internet", "sites", "network only"] },
    { section: "vxs.settings.local.servers", keywords: ["ollama", "vllm", "lm studio", "add server", "endpoint"] },
    { section: "vxs.settings.local.roles", keywords: ["main agent", "subagents", "vectorscope", "model"] },
    { section: "vxs.settings.local.allowed", keywords: ["let through", "company"] },
    { section: "vxs.settings.local.off", keywords: ["blocked", "updates", "help assistant"] },
    {
      section: "vxs.settings.local.more",
      keywords: ["judge", "titles and summaries", "deep research", "memory search"],
    },
    {
      section: "vxs.settings.local.more",
      row: "vxs.settings.local.more.dictation",
      keywords: ["voice", "speech", "microphone"],
    },
    { section: "vxs.settings.local.certificates", keywords: ["ca", "certificate authority", "https"] },
    { section: "vxs.settings.local.log", keywords: ["requests", "what vector sent", "export"] },
    { section: "vxs.settings.local.check", keywords: ["test", "verify"] },
  ],
})
