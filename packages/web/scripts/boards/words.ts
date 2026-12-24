// The design boards show Vector being built with Vector: its own repositories, its own session titles, its own code.
// Visitors see an ordinary shop project instead. This is the one place that says how. Every swap is about as long as
// what it replaces, so nothing moves, and only words change: board-words.test.ts checks that each board keeps its tree,
// that every swap here is still needed, and that none of the inside names is left.
//
// Names of the product itself (Vector, Vectorscope, Vector Hands) stay.

type Swap = [find: string | RegExp, say: string]

/** Swaps for one board, made before the shared ones. */
const only: Record<string, Swap[]> = {
  "Browser-A": [
    // The session's cost, in place of the plan's name.
    [/(color: \{\{t\.accentText\}\}">)Codium<\/button>/, "$1$$0.42</button>"],
    // The page the agent is looking at.
    [/(<span style="[^"]*">)Vector<\/span>/g, "$1Market</span>"],
    [/(<(?:span|div) style="[^"]*">)Browser(<\/(?:span|div)>\s*<(?:span|div) style="[^"]*"><\/)/g, "$1Stores$2"],
    [">Vector Codium<", ">Market plans<"],
    ["Coding models included in one plan.", "Everything a shop needs in one plan."],
    ["Docs · Models · Codium · Download", "Docs · Stories · Pricing · Help"],
    [">Models</span>\n", ">Stories</span>\n"],
    [">Download</span>\n", ">Help</span>\n"],
    [/(<span style="[^"]*">)Codium<\/span>/g, "$1Pricing</span>"],
    [
      "['Getting started', 'Agents', 'Browser', 'Vectorscope', 'Codium']",
      "['Getting started', 'Orders', 'Stores', 'Payments', 'Pricing']",
    ],
    ["label === 'Browser'", "label === 'Stores'"],
    [">Site permissions<", ">Staff permissions<"],
    ["site permissions", "staff permissions"],
    ["'site permis'", "'staff permis'"],
    ["docs-site-permissions", "docs-staff-permissions"],
    ["codium-plan-cards", "pricing-plan-cards"],
    ["['Plus', 'Pro', 'Max', 'Ultra']", "['Solo', 'Pro', 'Team', 'Studio']"],
    ["nm === 'Max' || nm === 'Ultra'", "nm === 'Team' || nm === 'Studio'"],
    ["nm === 'Max'", "nm === 'Team'"],
    ["“Max”", "“Team”"],
    ["The Max and Ultra cards", "The Team and Studio cards"],
    [
      "under Settings › Browser: a new site asks before Vector opens it, Allow always remembers that site, and local servers never ask. I can stop the Max and Ultra buttons",
      "under Settings › Stores: new staff can only see orders, managers can also change prices, and owners can do both everywhere. I can stop the Team and Studio buttons",
    ],
    ["localhost:4321/codium", "localhost:4321/pricing"],
    ["path: '/codium'", "path: '/pricing'"],
    ["Codium · localhost:4321", "Pricing · localhost:4321"],
    ["the Codium page", "the pricing page"],
    ["the Codium plan cards", "the pricing plan cards"],
    ["vector-web", "market-web"],
    ["/docs/browser", "/docs/stores"],
    ["['localhost:4321', 'vectordev.ai']", "['localhost:4321', 'market.example']"],
    ["host: 'vectordev.ai'", "host: 'market.example'"],
    ["Browser · vectordev.ai", "Stores · market.example"],
    ["vectordev.ai/docs", "market.example/docs"],
    ["Open vectordev.ai?", "Open market.example?"],
    ["Wants to open vectordev.ai", "Wants to open market.example"],
    [/(<strong[^>]*>)vectordev\.ai</g, "$1market.example<"],
  ],
  Chat: [
    // What this session cost on a key of one's own.
    ["'Codium Auto': 73", "'Claude Sonnet 5.5': 108"],
    ["Codium sessions count toward your plan, not a bill.", "You pay it to the company whose key you use."],
    ["{ label: 'This run', value: 'Codium' }", "{ label: 'This run', value: '$0.18' }"],
    ["{ label: 'Tokens', value: 'Codium' }", "{ label: 'Tokens', value: '58.7k' }"],
    ["{ label: 'Helpers', value: 'Codium'", "{ label: 'Helpers', value: '$0.03'"],
    ["{ label: 'Subagents', value: 'Codium'", "{ label: 'Subagents', value: '$0.11'"],
    ["value: 'Codium'", "value: '$0.42'"],
    ['Tokens</span><span style="color: {{t.text}}">Codium<', 'Tokens</span><span style="color: {{t.text}}">58.7k<'],
    ["Subagent spend · Codium", "Subagent spend · $0.11"],
    ["pnpm install --frozen-lockfile</span>", "cp ../market-site/logo.svg assets/</span>"],
    ["cmd: 'pnpm install --frozen-lockfile'", "cmd: 'cp ../market-site/logo.svg assets/'"],
    ["2 agents · Codium", "2 agents · $0.11"],
    ["3s · Codium · Thinking", "3s · $0.01 · Thinking"],
    // The chat measures its chips by a table of how wide each name is.
    [
      "{ vector: 35.9, 'vector-codium': 82.7, 'vector-hands': 75.5, 'vectordev.ai': 68.6,",
      "{ market: 39.3, 'market-mobile': 82.6, 'market-admin': 79.3, 'market-site': 65.3,",
    ],
    ["'scope-evidence': 103.9, codium: 44.6, hands: 37.1 }", "'stock-warnings': 103.9, mobile: 44.6, admin: 37.1 }"],
    [
      "The packaging dry-run hit the size limit on the Windows runner.",
      "The nightly price import ran into its time limit again.",
    ],
    [
      "The packaging dry-run failed 3 checks on the Windows runner. Find why and fix it.",
      "The nightly price import failed 3 checks last night. Find why and fix it.",
    ],
    [
      "Checks the evidence-state change in ai-review.ts and pull-requests.tsx for correctness and stale labels.",
      "Checks the stock-state change in cart-item.ts and shopping-cart.tsx for correctness and stale labels.",
    ],
    ["Explore model evidence call sites", "Explore where stock counts are used"],
    ["Also check that rebased branches show the stale note.", "Also check that saved carts show the stale note."],
  ],
  AgentDashboard: [
    ["Reviews send the diff to Vector Codium.", "Reviews send the diff to Anthropic."],
    ["4 files changed · Codium", "4 files changed · $0.24"],
    ["foot: 'Codium', footR: 'Group", "foot: '$0.11', footR: 'Group"],
    ["foot: 'Codium', footR: ''", "foot: '$0.06', footR: ''"],
    ["act: 'Checks failed · 3', foot: 'Codium'", "act: 'Checks failed · 3', foot: '$0.14'"],
    ["act: '1 finding', foot: 'Codium'", "act: '1 finding', foot: '$0.09'"],
    ["foot: 'Codium'", "foot: '$0.42'"],
    [
      "Shorten the Windows installer’s progress copy to one line per step.",
      "Shorten the checkout confirmation copy to one line per step.",
    ],
    ["bun test installer", "bun test checkout"],
    ["installer.nsh", "confirm.tsx"],
    ["packages/desktop/build/", "packages/app/src/checkout/"],
    ["Running the packaging dry run", "Running the slow network test"],
    ["'Recheck keyboard focus'", "'Check keyboard focus'"],
  ],
}

const shared: Swap[] = [
  // Codium is not on sale yet, so the screens run on a key of one's own: a model by name, what it cost, and no allowance.
  ["Wants to run pnpm install --frozen-lockfile", "Wants to read ../market-site/logo.svg"],
  ["Session usage: Codium", "Session usage: $0.42"],
  [">Codium</span>", ">$0.42</span>"],
  [" · Codium · ", " · $0.42 · "],
  ["Codium Auto", "Claude Sonnet 5.5"],
  [
    /(aria-label="Codium: 64% of this month left, renews December 1" style="height: 24px; (?:flex: none; )?display: )inline-flex/g,
    "$1none",
  ],
  [/Release 1\.99\.\d+ checklist/g, "Winter release checklist"],
  // Projects and their branches
  [/@vector\/app@1\.99\.\d+/g, "@market/app@2.14.0"],
  ["@vector/", "@market/"],
  [/1\.99\.\d+/g, "2.14.0"],
  ["the site’s framework on vectordev.ai", "the site’s framework on market-site"],
  ["the site's framework on vectordev.ai", "the site's framework on market-site"],
  ["vector-codium", "market-mobile"],
  ["vector-hands", "market-admin"],
  [/\bvectordev\.ai\b/g, "market-site"],
  [/~\/vector\b/g, "~/market"],
  [/'vector'/g, "'market'"],
  [/(\s)vector: \{ name:/g, "$1market: { name:"],
  ["P.vector;", "P.market;"],
  ["P.vector)", "P.market)"],
  ["'mac:vector'", "'mac:market'"],
  [">vector<", ">market<"],
  ["Project: vector", "Project: market"],
  ["branch: 'codium'", "branch: 'mobile'"],
  ["branch: 'hands'", "branch: 'admin'"],
  ["'codium', 'hands']", "'mobile', 'admin']"],
  ["scope-evidence", "stock-warnings"],
  ["installer-copy", "checkout-copy"],
  // Session and pull request titles
  ["Warn on review model evidence", "Warn on outdated stock counts"],
  ["Recheck keyboard focus across menu reads", "Check keyboard focus across the shop menu"],
  ["Review: Hands Windows fixes", "Review: Admin order filters"],
  ["Give the packaging dry-run a Windows-sized limit", "Give the nightly price import a higher time limit"],
  ["Shorten Windows installer progress copy", "Shorten the checkout confirmation copy"],
  ["Fix Codium P8 CI", "Fix mobile build"],
  ["Reproduce Windows packaging limit", "Reproduce the slow checkout on 3G"],
  ["Check Remote’s Sessions screen on iPhone", "Check the orders screen on a small phone"],
  // The change the agent is making
  [
    "Warn in the Vectorscope review panel when a finding’s model evidence is missing or older than the diff.",
    "Warn in the shop’s cart panel when an item’s stock count is missing or older than the cart.",
  ],
  [
    "I’ll find where Vectorscope builds findings, add an evidence check, then show a warning row in the panel.",
    "I’ll find where the cart builds its items, add a stock check, then show a warning row in the panel.",
  ],
  ["That path moved; findings are built in", "That path moved; cart items are built in"],
  [
    "Findings now carry an evidence state: checked, missing or stale. The review card shows a note for missing and stale evidence.",
    "Cart items now carry a stock state: checked, missing or stale. The cart panel shows a note for missing and stale counts.",
  ],
  ["Stale evidence is labelled as checked", "A stale stock count is shown as checked"],
  [
    "When the evidence timestamp is older than the head commit on this branch, the row still says ‘Evidence checked’. Compare it with the head commit time before calling it current.",
    "When the count was taken before the cart was opened, the row still says ‘Stock checked’. Compare it with the time the cart was opened before calling it current.",
  ],
  ["Fixed: evidence older than the head commit now reads", "Fixed: a count older than the cart now reads"],
  ["‘Evidence may be stale’", "‘Stock may be out of date’"],
  // The plan for it
  // Its files
  ["packages/app/src/vectorscope/findings.ts", "packages/app/src/checkout/cart-items.ts"],
  ["features/pull-requests", "features/shopping-cart"],
  ["pull-requests.tsx", "shopping-cart.tsx"],
  ["ai-review.", "cart-item."],
  ["evidence-state.ts", "stock-state.ts"],
  ["model-evidence", "stock-count"],
  ["packages/core/src/review", "packages/core/src/stock"],
  // Its code
  ['"review.finding.dismiss": "Dismiss"', '"cart.item.remove": "Remove"'],
  ['"review.evidence.', '"cart.stock.'],
  ['"Evidence checked"', '"Stock checked"'],
  ['"Evidence missing"', '"Stock count missing"'],
  ['"Evidence may be stale"', '"Stock may be out of date"'],
  ["evidence older than the head commit", "a count older than the cart"],
  ["marks findings with evidence as checked", "marks items with a count as checked"],
  ["reviewContext({ headCommittedAt: 200 })", "cartContext({ openedAt: 200 })"],
  ["evidenceState(finding({ at: 100 }), ctx)", "stockState(item({ at: 100 }), ctx)"],
  ["evidenceState(finding: Finding, ctx: ReviewContext)", "stockState(item: CartItem, ctx: CartContext)"],
  ["evidenceState", "stockState"],
  ["EvidenceState", "StockState"],
  ["evidenceLabel", "stockLabel"],
  ["EvidenceNote", "StockNote"],
  ["FindingRow(props: FindingRowProps)", "CartRow(props: CartRowProps)"],
  ["<FindingLocation finding={props.finding} />", "<CartItemPrice item={props.item} />"],
  ["<FindingBody finding={props.finding} />", "<CartItemName item={props.item} />"],
  ["props.finding.evidence", "props.item.stock"],
  ["finding.modelEvidence", "item.stockCount"],
  ["finding.evidence", "item.stock"],
  ["modelEvidence", "stockCount"],
  ["ModelEvidence", "StockCount"],
  ["const verified = ", "const counted = "],
  ["!verified", "!counted"],
  ["verified.ok === false", "counted.ok === false"],
  ["verified.at", "counted.at"],
  ["ctx.head.committedAt", "ctx.cart.openedAt"],
]

export const siteSwaps = { only, shared }

export function siteWords(source: string, name: string) {
  return [...(only[name] ?? []), ...shared].reduce(
    (text, [find, say]) => (typeof find === "string" ? text.replaceAll(find, () => say) : text.replace(find, say)),
    source,
  )
}
