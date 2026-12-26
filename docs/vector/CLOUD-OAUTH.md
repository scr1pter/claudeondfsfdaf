# Vercel and Supabase accounts

## What there is

Vector connects no Vercel or Supabase account and has no deploy screens. The
agent deploys with a push to the branch the host deploys, or with the host's own
command line in the shell or a terminal, on the person's own sign-in there.

Two things remain of the accounts that versions up to 1.99.120 connected:

- **Disconnect.** More > Connected tools lists such an account while one is
  stored, with Disconnect (`packages/desktop/src/main/cloud-connections.ts`).
  It removes the saved credential and ends a sign-in's access: Vector's Vercel
  integration installation is deleted
  (`DELETE /v1/integrations/configuration/{id}`), and the Supabase grant is
  revoked through the broker below. Vector says when the provider did not
  confirm it. A pasted access token is the person's own and stays valid until
  they delete it. Nothing an earlier version stored is deleted by itself.
- **The sign-in broker** on `vectordev.ai` (`api/cloud/oauth/**`). Published
  desktop versions sign in through it. The current one calls only `revoke`.

Provider registration and the scopes are listed in
[owner-actions/cloud-oauth.md](owner-actions/cloud-oauth.md).

## The broker

It signs provider-bound OAuth state with a ten-minute expiry. For Vercel, the
browser callback returns an encrypted authorization result to the pending
desktop flow: the code is protected by an ephemeral desktop relay whose private
key stays with that flow, and there is no plaintext custom-URL fallback. The
relay format is versioned; without a known relay capability (`relay=v1`) Vercel
reads as unconfigured. Supabase uses an authorization-code flow with S256 PKCE.

No provider client secret or OAuth state-signing secret belongs in the desktop
bundle, a renderer environment variable, a public API response or a
repository. Never use `VITE_`, `PUBLIC_` or `NEXT_PUBLIC_` prefixes for them.

## Hosted environment

Set these variables in the server environment of the production Vercel project
that serves `vectordev.ai`:

```text
VECTOR_OAUTH_PUBLIC_URL=https://vectordev.ai
VECTOR_OAUTH_STATE_SECRET=<at least 32 random characters>

VECTOR_VERCEL_INTEGRATION_SLUG=<registered Vercel integration slug>
VECTOR_VERCEL_CLIENT_ID=<Vercel integration client ID>
VECTOR_VERCEL_CLIENT_SECRET=<Vercel integration client secret>

VECTOR_SUPABASE_CLIENT_ID=<Supabase OAuth application client ID>
VECTOR_SUPABASE_CLIENT_SECRET=<Supabase OAuth application client secret>
```

Generate the signing secret
with a cryptographically secure generator, store it through the deployment
secret manager, and keep it stable. Rotating it invalidates in-progress flows.
Use separate provider applications and secrets for development and preview.
Never copy a production secret into a committed `.env` file or diagnostic log.

Readiness fails closed when the signing secret is missing or shorter than 32
characters, or when required provider variables are absent. Missing names may
be reported; their values are not. Configured means the required settings and
the desktop's required relay capability are present, not that registration,
permissions or live consent have been verified.

Register these exact HTTPS callback URLs:

```text
https://vectordev.ai/api/cloud/oauth/callback-vercel
https://vectordev.ai/api/cloud/oauth/callback-supabase
```

## Agent permissions

Work on a Vercel or Supabase account asks under four permissions:
`vector_cloud_publish`, `vector_cloud_database`, `vector_cloud_environment` and
`vector_cloud_hosting`. They keep these ids because people have rules saved
under them.

These four ask every time. Auto-accept, `vector run --auto`, a configured
`allow` rule (a wildcard or one that names them) and an earlier "Always allow"
never answer them, and no Vector client offers "Always allow" for them; a
`deny` rule still blocks them. The rule is `PermissionPolicy` in
`packages/schema/src/permission-policy.ts`. The app, the TUI, `vector run`, the
ACP bridge and both permission runtimes use it, and it also keeps `doom_loop`,
`browser_sensitive` and `computer_*` prompts manual.

In the shell and in terminals, `packages/engine/src/tool/shell/cloud-cli.ts`
says what asks: a deploy, promote, rollback,
removal or alias change asks under `vector_cloud_publish`; `vercel env` changes
and pulls under `vector_cloud_environment`; other Vercel project, domain and
account commands under `vector_cloud_hosting`; and Supabase commands that change
the linked project or account, or read its data or keys (`db push`,
`db dump`, `projects api-keys`, `secrets set`, `functions deploy`, `link`),
under `vector_cloud_database`, as does `supabase test db` against the linked
database (`--linked`, `--db-url`). `vercel dev` and `vercel build --yes` ask
under `vector_cloud_environment`, since they download the project's variables.
Local work (`vercel build` without `--yes`, `supabase start`, `supabase db
reset` without `--linked`), plain reads (`vercel ls`, `vercel env ls`), help
(`--help`) and lookups (`command -v vercel`) only ask as shell commands do.

This is a best-effort check on direct calls, not a boundary. It sees the CLI
behind package runners and their options (`npx vercel`, `pnpm --filter web exec
vercel`, `yarn run vercel`, `npm --prefix web exec vercel`), behind wrappers
(`env`, `sudo`, `doas`, `timeout`, `nice`, `ionice`, `xargs`, `caffeinate`,
`stdbuf`, `chronic`, `unbuffer`, `setsid`, `find -exec`), and in command lines
run from a string (`sh -c`, `bash -lc`, `zsh -c`, `eval`, `watch`, `env -S`,
`npx -c`), which the shell parses and checks command by command. It does not
see a call inside a project script (`npm run deploy`), behind a variable
(`$CLI --prod`), or in a program that reads the CLI's stored login or calls the
provider's API itself. Only the shell sandbox (`VECTOR_SHELL_SANDBOX=1`) closes
that route: sandboxed commands cannot read the CLIs' stored logins. The sandbox
stays off by default because it confines every shell command to the workspace,
is unavailable on Windows, and asks before running unconfined where the host
cannot apply it; turning it on by default is a separate decision.

Known limit: Git pushes. For a Vercel project connected to a Git repository,
a push to its production branch (`git push origin main`) makes Vercel build and
release production on its own. The check does not classify `git` commands, and
`git push` asks only as other shell commands do. To hold pushes for approval,
add a rule such as `"permission": { "bash": { "git push *": "ask" } }`.

Vercel's and Supabase's own MCP servers act on the same accounts with the
server's own login: a hosted server at `mcp.vercel.com` or `mcp.supabase.com`
(directly or through a local bridge such as `mcp-remote`), or the
`@supabase/mcp-server-supabase` package, whether added from Plugins or by
hand. Their tools follow the same rule
(`packages/engine/src/mcp/cloud.ts`). A tool that only lists or reads
(`list_*`, `get_*`, `search_*`, and Supabase's `query_logs` and
`generate_typescript_types`) asks as other MCP tools do, unless its name
mentions keys, secrets, tokens, access or variables. Every other tool asks
again, every time, with its input shown: under `vector_cloud_database` for
Supabase (`execute_sql`, `apply_migration`, `deploy_edge_function`,
`create_project`, `get_publishable_keys` and any tool the server adds later),
and under `vector_cloud_publish`, `vector_cloud_environment` or
`vector_cloud_hosting` for Vercel, by what the tool's name says it does. The
Plugins Supabase server starts with `--read-only`, so its SQL runs as a
read-only Postgres user and its mutating tools are left out. A server Vector
does not recognise, such as a community wrapper around either API, is not
covered.

In Vector's own browser, every click and key press on the Vercel and Supabase
dashboards asks under `browser_sensitive`, which nothing answers but the user
(`packages/engine/src/tool/browser.ts`). On any external page so do Enter,
Return, Space and modifier+Enter, text typed with a line break, and a click
whose target reads like a release, payment or settings action. The target is
judged by the name the page gives the element the selector matches, so a
positional selector such as `div[role=dialog] button:last-child` is judged by
the button it presses.
