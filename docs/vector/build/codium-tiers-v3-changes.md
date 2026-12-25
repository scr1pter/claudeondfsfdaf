# Codium tiers: changes on 27 Oct 2026 (supersede v2 where they conflict)

## 1. Why Claude Sonnet 5.5 and Opus 5.5

They were the Claude options in v2, so the top two paid plans include a Claude model. Sonnet is the middle Claude model on Max, and Opus is the largest on Ultra. Both have zero-data-retention (ZDR) routes on Vertex and Bedrock, as of 27 Oct. The owner has not yet approved them; Decision 5 in v2 still stands.

## 2. Add GPT-6 Astra to Max and Ultra (superseded by §8, then restored by §9)

- Max: Astra added alongside Sonnet 5.5 and Sol Deep.
- Ultra: Astra added alongside Opus 5.5 and Sol Deepest.
- Status: NOT VERIFIED. The owner says OpenRouter gives ZDR for everything. On 27 Oct I checked the OpenRouter ZDR list and found no entry for GPT-6.1 Terra, and GPT-6.1 Sol had ZDR only on Azure. So before Astra is listed, confirm on https://openrouter.ai/api/v1/endpoints/zdr that it has a ZDR route, and record its price, context and hold. Until then it stays off the public page.

## 3. Remove top-ups

- No top-up purchases at launch.
- Consequence: the v2 perk "a top-up unlocks Sol, Kimi or Argon on Plus" is removed. Plus users who want Sol must move to Pro.
- Consequence: any model-usage rule that mentions top-up credits no longer applies.

## 4. More than model access

The owner's point: anyone can resell model access, and Vector is not a model company, so the plans need perks that are Vector's own. Current non-model perks: cloud agents (Max, Ultra), scheduled cloud runs, automatic PR reviews (Plus+), Second opinion (Pro+), Vector Labs and early releases (Ultra), first access to Vector Velocity (Max, Ultra), priority queue (Max+).

Candidates still to price and choose (none built):

- Roadmap voting: Max and Ultra vote on the next features. Near-zero cost.
- Vector Brain capacity: more learned skills and longer memory on paid plans. Low cost, local storage.
- Priority queue for cloud agents on Max and up. Low cost.
- Premium desktop themes and keybind packs. Near-zero cost, cheap to build.
- Ultra only: a short onboarding call each month. Costs the owner time, so cap it.
- Founder-named badge and profile mark for Founding members. Near-zero cost.

Rule: every perk must be something Vector can give without paying a model provider for it, or it must be priced into the plan's usage.

## 5. Open items

- ~~Verify Astra's ZDR route, price and context (see section 2).~~ Closed by §8: Astra is not offered.
- Confirm Sonnet and Opus routes (already found, see section 1; re-check before launch).
- Choose which section 4 perks to build.

## 6. Owner decision, 27 Oct (later): @vector on Codium for every plan

- @vector (and /vector) in GitHub runs on Codium for every paid plan: Plus, Pro, Max and Ultra. No API key or repo secret is needed on any plan.
- Free users can still use @vector with their own API key as a repo secret (GitHub's computers are never sold).
- Max and Ultra add more: more runs at once, longer runs, scheduled overnight runs, the premium models (Sonnet/Opus/Astra), and the cloud-agent hours in the v3 table.
- The Codium usage of @vector runs comes out of the plan's normal percentage, with the plan's normal caps.
- Default trigger: "@vector" alongside "/vector" and "/vs" (the bot handle depends on the GitHub App name the owner registers).

## 7. Owner decision, 27 Oct (latest): @vector is the cloud-agents feature, limited per plan, built by Codex

- @vector is part of Codium's cloud agents and is limited per plan. Proposed defaults: Plus 5 h/mo (1 at once, 30-min runs), Pro 15 h (1, 45 min), Max 40 h (2, 45 min, 5 scheduled/day), Ultra 120 h (6, 120 min, 20 scheduled/day). Free works only with the user's own key.
- The owner hands the @vector build (GitHub triggers, workflow generator, run tokens, Run in GitHub from the app, scheduled runs, docs) to a Codex session on branch `vector-at-mention`. Brief: the session folder's codex-vector-mention-prompt.md.
- Claude's Codium build must NOT build the @vector/GitHub cloud-agent pieces. It keeps the entitlements, gateway, billing pipeline and the rest. Codex reads the plan through a new api/\_lib/cloud-agents-entitlement.ts, which the Codium entitlements module should later back.

## 8. Owner decision, 30 Oct: Sol in; Terra and Astra out (the lists are superseded by §9)

The owner, 30 Oct: "Sol is ZDR on OpenRouter; Terra and Astra are not (they are on Azure, and Vector uses only OpenRouter, not Azure directly), so add Sol to the model list."

- **GPT-6.1 Sol stays.** Sol (High) on Pro and up, Sol Deep on Max, Sol Deepest on Ultra. Its roles are unchanged: the Auto ceilings, the review confirm models and the Second opinion judges on Pro, Max and Ultra.
- **GPT-6.1 Terra is removed from Plus.** It was optional and manual only. Plus keeps DeepSeek V4.1 Flash, Claude Haiku 5.5 and GPT-6 Luna: still three labs.
- **GPT-6 Astra (Max) and GPT-6 Astra Long (Ultra) are removed,** with their in-flight caps (Max 4, Ultra 8). The per-model-group in-flight cap existed only for Astra and is retired with it.
- **What this replaces.** §8 supersedes §2 and the first open item in §5. In §6, "the premium models (Sonnet/Opus/Astra)" now reads Sonnet/Opus. The older tier documents (`codium-tiers.md`, `codium-tiers-v2.md`, `codium-tiers-v3.md`) and the label plan keep their history; where they list Terra or Astra, this section wins.
- **Sol is not activated by this decision.** It stays a staged candidate, and `ROUTE_ACCEPTANCES` stays empty, until captured OpenRouter ZDR endpoint evidence for Sol is committed and accepted (A60): the exact provider tag, the native context, the maximum output including reasoning, the prompt, completion, cache-read, cache-write and reasoning prices, and `xhigh`/`max` effort support on that endpoint for Sol Deep and Sol Deepest. On 30 Oct the coordinator could not capture it, because this environment's network policy blocks openrouter.ai; the owner was asked to allow it. No provider, metadata or inference call was made.

**Open question (does not block the removal).** On 27 Oct the ZDR check recorded Sol's only OpenRouter ZDR endpoints as served by OpenRouter's `azure` provider (`codium-tiers-v3.md` §0 "On 'OpenRouter provides ZDR for everything'" and §1a; §2 above; `codium-build-spec.md` §8.1 risk 8). That is the same kind of route recorded for Terra (`azure/eu`) and Astra (`azure`, `azure/us`), and the kind active Luna already uses (`azure` in the 23 Oct capture). If the new capture confirms that Sol is ZDR on OpenRouter only through that `azure` provider tag, may Sol be accepted on it, as Luna is? Terra and Astra stay out either way; the answer decides only whether Sol can ever be activated. The build spec lists it as §8.3 open item 9.

## 9. Owner decision, 23 Dec: the lists match the pricing page

The owner, 23 Dec, for the page: "make sure the first two plans get Terra, DeepSeek, Luna, Haiku, Grok and Gemini models whilst the next plans get Sol, Astra, Fable, Opus and Sonnet models", and then: "make Codium's real model lists match the page too." This supersedes the model lists of §2, §8 and `codium-build-spec.md` §1.1 and §4.12.

| Plan          | Base models                                                                                |
| ------------- | ------------------------------------------------------------------------------------------ |
| Plus and Pro  | GPT-6.1 Terra, DeepSeek V4.1 Flash, GPT-6 Luna, Claude Haiku 5.5, Grok 4.7, Gemini 4 Argon |
| Max and Ultra | those, and GPT-6.1 Sol, GPT-6 Astra, Claude Fable 5.1, Claude Opus 5.5, Claude Sonnet 5.5  |

`model-plan-entitlements.test.ts` compares the catalog with `PLANNED_EVERYDAY` and `PLANNED_PREMIUM`, so the page and the catalog cannot drift apart again.

**What moved.** Gemini 4 Argon from Pro to Plus. Sol from Pro to Max. Opus from Ultra to Max. Terra and Astra are back. Grok and Fable are new. Kimi, Kimi Long and Kimi Fast are gone, from the runtime list as well, because a runtime model without a tier entry would fall back to every plan.

**What stays by plan.** The variants are more of the same models: Argon Long on Pro and up; Sol Deep, DeepSeek Long and Argon Fast on Max and up; Sol Deepest on Ultra.

**What follows from the moves.** With Sol on Max, Pro's roles need other models:

- Codium Auto's strongest model on Pro is Argon.
- Pro's review: DeepSeek finds, Argon confirms, Haiku is the panel judge (three labs, all in the 23 Oct capture).
- Pro's Second opinion: Argon judges every other lab's model, and Terra judges Argon.
- Plus, Max and Ultra keep their roles. Astra and Fable are picked by a person only: never by Auto, a helper, a review or a judge.

**Nothing is served by this decision.** `ROUTE_ACCEPTANCES` stays empty, `zdr: true` stays on every request, and `MODEL_PLANS_ENABLED` stays off. Each model needs its captured OpenRouter ZDR endpoint first. What is known:

- **Terra, Astra, Sol:** on 27 Oct their only ZDR endpoints were OpenRouter's `azure` tags. §8's open question about accepting that provider now covers all three.
- **Grok:** no ZDR endpoint is recorded. The entry has no provider tag, so the audit must find one.
- **Fable:** Anthropic lists it as needing 30-day retention and not available under ZDR. As long as that holds, it can be on the list but is refused. The page calls every model planned and gives no date; before sales open, either a ZDR route exists or the owner takes Fable off both lists.

**A largest request per model (decided 24 Dec under the owner's delegation).** Before a request starts, the gateway sets aside the most it can cost, once per possible attempt: one on Plus and Pro, two on Max and Ultra. Until 24 Dec that was the model's whole native window for every request, so a plan's day could refuse a model the plan includes. Now each model has a largest request (`LARGEST_REQUESTS` in `api/_lib/codium-reservations.ts`), the gateway refuses anything longer, and the amount set aside is the price of that request, or of the real one when it is smaller. With the planned allowances and daily shares:

| Model                         | Largest prompt / reply (tokens) | Set aside, one attempt  | Smallest day of the lowest plan that lists it |
| ----------------------------- | ------------------------------- | ----------------------- | --------------------------------------------- |
| DeepSeek V4.1 Flash           | 245,760 / 16,384                | 0.33 (captured)         | Plus: 1.50                                    |
| Claude Haiku 5.5              | 48,000 / 16,000                 | 0.25 (captured)         | Plus: 1.50                                    |
| GPT-6 Luna                    | 247,808 / 8,192                 | 0.14 to 0.27 (captured) | Plus: 1.50                                    |
| Gemini 4 Argon                | 119,808 / 8,192                 | 1.24 (captured)         | Plus: 1.50                                    |
| GPT-6.1 Terra                 | 100,000 / 8,192                 | 1.42                    | Plus: 1.50                                    |
| Grok 4.7                      | 70,000 / 8,192                  | 1.47                    | Plus: 1.50                                    |
| Argon Long                    | 759,808 / 8,192                 | 2.38 (captured)         | Pro: 8.25                                     |
| Argon Fast                    | 119,808 / 8,192                 | 2.23                    | Max, first 72 hours: 8.64 for two attempts    |
| DeepSeek Long                 | 751,616 / 16,384                | 0.33 (captured)         | Max, first 72 hours: 8.64 for two attempts    |
| Claude Sonnet 5.5             | 183,616 / 16,384                | 2.41                    | Max, first 72 hours: 8.64 for two attempts    |
| GPT-6.1 Sol                   | 119,808 / 8,192                 | 3.09                    | Max, first 72 hours: 8.64 for two attempts    |
| Sol Deep                      | 111,616 / 16,384                | 3.07                    | Max, first 72 hours: 8.64 for two attempts    |
| Claude Opus 5.5               | 144,000 / 32,768                | 4.22                    | Max, first 72 hours: 8.64 for two attempts    |
| GPT-6 Astra, Claude Fable 5.1 | 55,000 / 16,384                 | 4.26                    | Max, first 72 hours: 8.64 for two attempts    |
| Sol Deepest                   | 223,232 / 32,768                | 6.13                    | Ultra, first 72 hours: 18.00 for two attempts |

- **Every model starts on every plan that lists it**, a new plan's first 72 hours included (`POOL_RAMP`). A test holds this at the planned allowances. A full-length request to Terra or Grok on Plus, or to Opus, Astra or Fable in a new Max plan's first 72 hours, needs nearly the whole day, so it starts only while little of that day is used. Shorter ones set aside less.
- **The rule for the numbers:** a model keeps its present window wherever that fits. Five are shorter: Terra (its window goes from 128,000 to 108,192 tokens), Grok (from 104,000 to 78,192), Opus (from 200,000 to 176,768), Astra (from 128,000 to 71,384) and Fable (from 200,000 to 71,384). Clients read the window from `/models` and compact at it.
- **What the amount covers.** The gateway has no tokenizer, so it counts one token for each byte of the request, although real text is about a quarter of that. Tool-call arguments and tool results count as sent or as a provider writes their JSON out again, whichever is longer. This is the most a provider can bill only if it writes JSON compactly, as JavaScript does; how each provider writes it is a question for its acceptance, below. For Gemini the amount includes the storage its cache write adds to the prompt price. A test per model compares the amount with the worst bill for twelve kinds of prompt.
- **Not captured yet:** Terra, Grok, Sol, Astra, Fable, Opus, Sonnet and Argon Fast use the price ceilings in the catalog, and twice those where the vendor charges more for long prompts. If a captured price is higher, its table entry must be lowered; the test shows it.
- **A smaller allowance than planned** can still leave a model's largest request above a day. Then the model is chosen by name only on that plan (`exceedsPlanDay`), the pricing page gives no task estimate for it, and a request that does not fit gets the reason and is asked to shorten the conversation.
- **A cloud-agent run** also has a ceiling of a tenth of the month (0.60 on Plus, 3.30 on Pro, 7.20 on Max, 15.00 on Ultra). The largest requests of DeepSeek, Luna and Haiku fit on Plus, every model's on Pro and Ultra, and all but Opus, Astra and Fable on Max. The others run there while their conversation is short.
- **To undo it,** empty `LARGEST_REQUESTS`: every model sets aside its whole native window again. The table's tests and the amounts pinned in others fail then, on purpose.

**To answer with captured evidence before any route is accepted:**

- **How does the provider write a request's tools, tool-call arguments and tool results into the prompt it bills?** The amount set aside covers their JSON as sent, and arguments and results also as JavaScript writes them out again. A provider that puts a space after every comma, writes `é` as `\u00e9` or a number too large for it as `Infinity` can bill more than that. In an upper estimate for Gemini these came to 1.02, 2.03 and 1.35 times the amount. If a provider does so, the count (`billablePrompt`) must cover its form first.
- **Does the provider bill a request it refuses before it streams anything?** Until that is known, a refusal uses up the whole amount (`codium-deviations.md`, "What a refusal uses up").

**Two more things to know before sales.** On Pro, Argon judges every other lab's models and Terra judges only Argon's: switching Gemini off takes Second opinion off every plan's listing until it is back. And before Terra, Astra or Sol (30 minutes) or Fable, Opus or Sonnet (5 minutes) is served, the owner must approve wording for their explicit prompt caches on the privacy page, which today names only Haiku, Gemini and Luna.
