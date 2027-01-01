# Changelog

Get notified of major releases by subscribing at [siteclinic.io](https://siteclinic.io).

## [Unreleased]

- `blog-writer` (P0 EFileForMe reader-first learnings):
  - Added deterministic anti-AI-slop gate (`antiSlop.js`, enabled by default on newly generated articles, configurable via `editorialStandard.antiSlop: false` if ever needed): blocks em-dashes (U+2014), spaced en-dashes (U+2013), and 20 curated AI-filler phrases outside code blocks, with typed bounded repair instructions in `generator.js`.
  - Added opt-in structured reader-first blocks (`readerFirst.js`): `shortAnswer`, `faq`, `sources`, and human/caller-supplied `lastReviewed` (never requested from or accepted from model output to prevent date fabrication). Enforces HTTPS-only, non-placeholder, non-tracked, competitor-free, citation-host-compliant sources; emits `FAQPage` JSON-LD only when visible FAQ entries exist; leaves existing consumers byte-identical when not opted in.
  - Added per-site `editorialStandard.internalLinkTargets` registration validation, prompt injection, and bounded repair (`missing-internal-link`).
  - Existing published content is never re-validated or modified.

## [0.38.0] - 2027-01-01

Release attestation for `v0.38.0` (includes PR #70 reader-first editorial standard, PR #71 cookieless purchase-attribution module, and PR #72 HTML-entity `<title>` decoding in `publicationEvidence.js`).

- `blog-writer` (PR #72): `collectPublicationEvidence` in `publicationEvidence.js` decodes standard named and numeric HTML entities in rendered `<title>` elements in a single pass before identity comparison, preventing false `ARTICLE_IDENTITY_INVALID` live-verification failures on Next.js SSR-encoded apostrophes (`&#x27;`), ampersands (`&amp;`), and quotes (`&quot;`).
- `purchase-attribution` (PR #71): new opt-in reusable cookieless purchase-attribution module exported at `build-websites-tools/purchase-attribution`.

**BREAKING for generated articles only** (published posts are never re-checked). `validateArticle` now applies a reader-first editorial standard to every newly generated article on every site, with per-site configuration. Its findings are split into errors and advisories. An error goes through the existing correction pass; an article that still has an error is not published, so a lane's cadence can slip until its config fits its voice. An advisory never changes `ok`: it is returned in the new `warnings` array, recorded in the run's proof, and never sent to the model as a correction.

- `blog-writer`: new module `editorialStandard.js`, called from `validateArticle`. `validateArticle` now always returns `warnings` (an empty array when there are none, including on the missing-field path).
  - Errors (block publication):
    - `link-form`: a link is written in a form the estate renderers would not treat as an accepted inline link. Only `[text](/path)` and `[text](https://host/...)` are accepted. Reference-style links, reference definitions, HTML links, `<...>` autolinks, bare URLs, `www.` addresses and e-mail addresses written in prose are refused. An autolink follows CommonMark's grammar: `<`, a scheme and `:` (or an address local part and `@`), then a run with no C0 control, space, `<` or `>`, closed by `>`. It is read both before and after character references are decoded, so a Unicode space or a reference that decodes to a space or `<` cannot end it before the host, while prose such as `<Note: keep clear>` or `x<y@t`, which no reader links, is not refused. Link syntax is read after HTML character references are decoded (`https&#58;//` still counts). In an accepted link's destination, numeric references and every HTML5 named reference that stands for an ASCII character (`&sol;`, `&quest;`, `&commat;`, `&Tab;`, ...) are decoded, case-sensitively, before the host, path and query are checked; a destination that still holds a reference, or that decodes to whitespace, a backslash or a delimiter, is `link-form`. A `www.` address after `_`, `*`, `~` or `(` is a bare URL. GFM extended autolinks allow `_` and `-` in domain labels and a one-character or digit final e-mail label, so those count too. A link text holds no line ending (LF or CR) and no backslash, so an escaped `\]` cannot end it early. A `[` after an odd number of backslashes is literal text, so `\[text](/path#https://host/)` is not an accepted link: GFM links the URL inside it, and it is `link-form`.
    - `tracking-link`: an accepted link carries any `utm_*` parameter, `gclid`, `fbclid` or a similar click identifier.
    - `competitor-link`: an accepted link points at a host in `competitorHosts`.
    - `citation-host`: an external accepted link points outside `citationHosts`. Applies only when the site declares `citationHosts`. Hosts are compared without `www.` on both sides. The site's own host (and its subdomains) is always allowed and takes precedence over both lists. Registration refuses a contradictory policy: a `competitorHosts` entry that overlaps the site's own host, and a `citationHosts` entry every host of which is a declared competitor.
    - `editorial-scan-limit`: the body is longer than the editorial scan bound, so it is refused rather than half-checked.
  - Advisories (never block):
    - `title-promise`: the body covers too few of the title's terms. Link destinations and markup do not count; text inside code counts as written. A term matches a whole word after one common ending is removed ("heat" is not found in "cheated", and "contractual" does not match "contractor"); plurals and common endings are accepted, and hyphenated terms match spaced or joined forms. It is reported below `minTitleCoverage` (default 0.6) and only when at least two title words are missing.
    - `promotional-opening`: the first paragraph promotes the site.
    - `promotional-share`: more than `maxPromotionalShare` (default 0.25) of body paragraphs promote the site. A paragraph promotes when it carries a call to action outside quotation marks, or names the brand in a sentence with a selling cue. Neutral attribution and reported speech do not count.
  - Code is shown as text where every CommonMark/GFM reading agrees it is code. There, an HTML, `<...>`, bare-URL or e-mail example is not a link and is not refused. Link syntax (`[text](url)`, `[text][ref]`, `[ref]:`) is still checked inside code, because every estate renderer turns `[text](url)` into a link even inside a code span; a competitor link written in a code span is still `competitor-link`. The exemption fails closed: lines end at LF, CR or CRLF; a fenced block (```` ``` ```` or `~~~`) counts only when it opens in column 0 and a fence of the same character, at least as long, closes it (an unclosed fence is prose); a code span counts only when all backticks of its paragraph are on its own line, that line has no `|`, and the paragraph has no escaped backtick; and everything after a `<` that can open HTML, a comment or an autolink (including `<=` followed by anything but whitespace, which can open an e-mail autolink), or after a line with ```` ``` ```` or `~~~` that is not a column-0 fence, is prose. An example the exemption cannot place is refused as `link-form`, and the fix is a column-0 fenced block.
  - `why`: on 2026-12-10 a client reviewer denied a generated draft whose opening and half of its paragraphs promoted the site, then approved a reader-first rewrite of the same topic. The owner directed that a lesson learned on one site applies to every site's blog. The incident text is not reproduced here because this repository is public; the tests use neutral synthetic text. Independent review (three rounds) then showed that reader-value judgments (title coverage, promotion) produce false positives on neutral prose, while link form and link targets can be decided exactly, so the former became advisories and the latter stayed errors.
  - `config`: optional `contentContext.editorialStandard` in `site.config.json`: `brandTerms` (default: the domain stem), `maxPromotionalShare`, `allowPromotionalOpening`, `minTitleCoverage`, `citationHosts`, `competitorHosts`. `validateRegistration` rejects malformed values, unknown keys and host entries with a scheme, path or whitespace.
  - `generator`: the prompt gains a READER VALUE block and a link policy that states the site's effective lists and asks for example addresses, URLs and markup to be put in an unindented fenced code block or in `code` on a single line of its paragraph (the places the code exemption is sure of). Each error code has a correction instruction; advisories have none. Every correction instruction renders a malformed issue detail as a fallback phrase instead of throwing.
  - `known limits`: the residual link detector is a closed list of forms. A renderer-specific form outside it would pass; the closure rule is that such a form is added to the detector, not argued case by case. An e-mail address with a non-ASCII local part is not detected (cmark-gfm does not link it; pandoc's GFM reader does). `title-promise` and promotion are heuristics and only advise. Promotion looks back at most 256 characters from a call to action for a negation and at most 96 characters after a brand mention for an offer verb, so a negation separated by unusually long words is not seen (the paragraph is then advised as promotional, never blocked), and a word that ends in a negation ("Unnever") exactly at the look-back edge reads as a negation (that call to action is then not advised). An `<...@...>` run that holds a Unicode space is refused even where no renderer links it (fail closed). The scan cost is linear (measured about 1.6 µs per word, dominated by stemming).
  - `calibration`: report-only run on 2026-12-10 over the 194 drafts (178 published) of the seven shared-engine lanes. Published posts with an error: 3, all `link-form`, all an example address written in prose (two `name@example.com`, one `www.yourbusiness.com`). Published posts with an advisory: 4, all `title-promise`. Two published posts that show an HTML example in a fenced block and a `curl` URL in a code span are not flagged. Published posts are reported, not rewritten.
  - `migration`: advance the pin. When a published post is next edited, put example addresses in `code`. If the site's normal voice names the brand often, set `brandTerms` to the terms that actually read as promotion, or raise `maxPromotionalShare` (advisory only). Set `citationHosts` only on sites where every factual claim needs a primary source (tax, legal, medical).
  - `tests`: `src/blog-writer/__tests__/editorialStandard.test.mjs` (45 cases, including a 50-row code-exemption table, a 90-row link table and a direct line-ending test of `codeRanges`). An 87-mutant matrix over `editorialStandard.js`, `generator.js`, `validators.js` and `registry.js` (registration, title matching, promotion, link grammar, the angle-autolink grammar, escaped-bracket parity, character-reference decoding and the decoded-destination check, line endings, the code exemption, fence and span rules, the markup stop, advisory routing, the angle-autolink source, the linear-scan bounds and the promotion look-back and look-ahead windows): 86 killed, 0 harness errors, 0 anchor drift, and 1 equivalent (removing the 96-character bound on the offer-verb look-ahead changes nothing, because the offer-verb pattern is anchored at the brand and any match ends within 55 characters). A repair-loop probe with a stub provider: every error code reaches the correction prompt, no advisory does, and the second draft is accepted. Blog-writer suite 323 tests, 315 pass, 0 fail, 8 skipped; `npm test` 718 tests, 710 pass, 0 fail, 8 skipped (run serially on a loaded host; in a parallel run at a load average of 40 or more, the 250 ms bound for 200,000 characters of `a-` can fail, and it fails the same way on the previous head); `npm run typecheck` clean. The code exemption and link parsing stay linear on adversarial inputs (80,000 to 300,000 characters of nested backticks, `<`, fences, references or CRLF lines: at most 25 ms each). Long runs with no delimiter (200,000 characters of `a`, `a-` or an `a@_._` local part) take at most 22 ms in `parseLinks` and 13 ms in `visibleText`.
  - Consumers get this only by advancing their pin.

## [0.37.0] - 2026-12-03

**BREAKING for any consumer with an orphaned sitemap route.** Measured on production 2026-12-03 across all eight consumers: two are exposed, adaauditreport-web (`/success-stories`) and daily-rise (`/contact`, fixed in daily-rise on the same day). The other six have zero orphans.

- `gate-seo`: new check, "sitemap routes have an inbound internal link". Every sitemap route except `/` must be linked by `<a href>` from at least one OTHER checked page (configured + sitemap routes); a self-link does not count.
  - `why`: the internal-link check only ran one way: a linked page missing from the sitemap failed, but a sitemap page with no link to it passed. daily-rise.com/contact sat in the sitemap with only its own canonical pointing at it, drew zero search impressions for 91 days (2026-09-02 to 2026-12-01), and Google's page-indexing report (2026-11-29) showed 21 "Crawled - currently not indexed" for the site. A sitemap entry is a discovery hint; internal links are how a page earns importance.
  - `config`: optional `allowedOrphanRoutes` (`string[]`, each starting with `/`) records a deliberate exception instead of failing.
  - `migration`: link the page from a page that is already linked (a footer works), or list it in `allowedOrphanRoutes`. Failure output names each orphan.
  - `config`: `allowedOrphanRoutes` entries are normalized like every link and sitemap path, so `/contact/` exempts `/contact`.
  - `tests`: `src/__tests__/gate-seo.test.ts` (7 cases, against the exported `findOrphanedSitemapRoutes`); neutering the helper fails 4 of them. `gate-cleanup-on-exit.test.ts` gains a real-binary `seo-orphan` fixture mode (`/contact` linked only from itself): the gate exits 1 with exactly one failure naming `/contact`, and removing the failure count in `main()` fails that test.
  - `known limits` (independent review, not changed): links are credited only when same-origin with the gate's `baseUrl`, so a page linked solely by absolute production URLs reads as orphaned under a localhost `baseUrl` (no consumer has such a page today, measured 2026-12-03); pages in `allowedOffSitemapRoutes` are not fetched, so their links do not count; if a route's HTML fails to load, routes linked only from it are also reported (the gate is already failing).
  - Consumers get this only by advancing their pin.

## [0.36.0] - 2026-11-16

- `blog-writer`: provider failures now name their cause. A hosted response that says the account has no usable credit (HTTP 402 `billing_error`, or HTTP 400 whose message says the credit balance is too low) fails with `PROVIDER_UNFUNDED`: one call, no repair retries, route outcome `hosted:unfunded`, and the run's failure reason starts with `PROVIDER_UNFUNDED:`. A local model server that does not answer (for example a GitHub-hosted runner with no Ollama) is `local:unreachable` with code `LOCAL_MODEL_UNREACHABLE`; a timeout abort is not reclassified.
  - `why`: owner decision 2026-11-16: no additional Anthropic credit, no auto-reload, no replacement usage-billed API. When the existing credit runs out the hosted channel must stop safely and say so. Before this, an exhausted balance read "Hosted model returned 400." inside "local:rejected ×3 -> hosted:rejected", indistinguishable from a bad request or a validation failure.
  - The provider's error text is read only to classify and is never surfaced (it can echo the request). A non-billing 400, or an unparseable body, keeps the old status-only message.
  - Ten tests in `src/blog-writer/__tests__/providerUnfunded.test.mjs`; five mutants of the new logic each fail them.
  - New: `BLOG_WRITER_LOCAL_MODEL_ENDPOINT` moves the local model endpoint (default `http://127.0.0.1:11434`; an explicit `endpoint` argument still wins). A job running in a container on the Mac reaches the host Ollama at `http://host.docker.internal:11434`, which was measured working on 2026-11-16.
  - The local endpoint must be plain http to loopback, `host.docker.internal`, `host.lima.internal` or an RFC 1918 address; anything else fails with `LOCAL_ENDPOINT_NOT_LOCAL` before a byte is sent, and the host is not echoed. Keeps the route's "local" and the zero-spend claims true (lane 64 review, LOW).
  - Consumers get this only by advancing their pin.

## [0.35.0] - 2026-11-15

- `conversion-relay`: new opt-in `persistFallbackId: false`. A visitor without `_ga` cookies (declined or undecided) gets a fresh client id on every request, no fallback cookie is set, and a fallback cookie set earlier is ignored and expired (`Max-Age=0`, `Path=/`). Clicks are still counted, one by one, but never linked across visits. Consented visitors are unaffected.
  - `why`: owner decision 2026-11-15 for babymilestonejournal.com: a visitor who declines analytics must not carry a persistent identifier. The relay had been giving every non-consenting visitor a 2-year `<site>_cid` cookie, which contradicts a banner saying analytics load only after you accept.
  - The expiry is sent on EVERY response (including 400, 503 and 502), with exactly `Path=/` and no `Domain`, matching how the cookie was set.
  - The default stays `true`: the handler returned is the same function as before, so no consumer changes until it opts in AND advances its pin. Eight new tests in `src/__tests__/conversion-relay.test.ts`; mutants of the new logic (reuse the old cookie, persist anyway, skip the expiry, skip the wrapper, flip the default, expire with `Path=/api` or a `Domain`) each fail them.

- `gate-ada`: when Playwright's bundled Chromium is not installed, the gate now tries the machine's installed Google Chrome (`channel: "chrome"`) before it falls back to html-snapshot mode.
  - `why`: found in the 2026-11-03 Alder & Stone acceptance build. On a developer Mac with Chrome but no `npx playwright install`, `gate:ada` reported `PASS [html-snapshot mode; color-contrast not evaluated]` with a working browser sitting right there.
  - Hosts with neither browser, such as stock cloud build images, behave exactly as before, so `ada.requireBrowserMode` is unchanged.
  - Local runs on machines that have Chrome can now evaluate color-contrast, and so can surface contrast findings the snapshot mode hid. That is the intended coverage.
  - `launchChromiumWithFallback` is exported and unit-tested; three new tests in `src/__tests__/gate-ada.test.ts`.
  - Consumers get this only by advancing their pin to a release that includes it.
- `blog-writer` (OBJ-d23f3769adcc PE-1): a run that carries a Site Monitor dispatch identity must be addressed to this lane and this slot. `dispatch.jobKey` must equal the lane key, and `dispatch.idempotencyKey` must equal the occurrence's own key (`<laneKey>:<occurrence>:1`, the same template Site Monitor's registry uses). Otherwise the run fails at the new stage `correlate-dispatch`, before anything publishes, and the refused identity stays in the FAILED proof.
  - A null dispatch is unchanged (dry-runs, library callers).
  - `why`: Site Monitor finds a run by the triple echoed into its proof. A well-formed triple for another lane or slot would therefore verify that other job record.
  - Consumers get this only by advancing their pin.
- `contracts/publication-proof-v2.schema.json` (PE-1): the machine form of the proof v2 that `buildProof` writes. A test keeps the two from drifting.
- `gate-blog-canonical` (PE-2): now also inspects each participant's publish workflow at origin/main. It requires:
  - a `workflow_dispatch` trigger and no `schedule:`;
  - the four inputs `jobKey`, `idempotencyKey`, `correlationId` and `targetDate`, each `required: true`;
  - those flags plus `--proofOutputPath` forwarded to the lane's `runWorkflow.mjs`;
  - the proof artifact named `<laneKey>-proof-${{ github.run_id }}`;
  - the completion step enforcing version 2, `canonical-blog-writer` and `COMPLETE`.

  All seven participants pass at their current origin/main (checked 2026-10-16). `checkParticipant` and `checkEstate` take the new `checkWorkflow` option and keep prior behavior without it.

## [0.34.0] - 2026-10-13

- `blog-writer`: new opt-in `publication.publishMode: "staged"` (C56). The publication commit is pushed to a temporary `blog-writer/stage-<sha12>` branch. The publisher waits for every `publication.requiredContexts` status to be `success` on that exact SHA; the default required context is `["Vercel"]`. It then fast-forwards the default branch, and the staging branch is deleted.
- `why`: participation-effect-site requires the `Vercel` status on a protected `main`. The direct-push publisher was refused with GH006 on 2026-10-11 (run 38099821039), because a status can only exist after a push. The staged path keeps protection intact and needs no PAT and no setting change.
- `proven`: in an isolated repo with classic protection and enforce_admins on (run 38404319076), using GITHUB_TOKEN:
  - a direct push was refused;
  - the fast-forward after `Vercel=success` was accepted;
  - the fast-forward after `Vercel=failure` was refused.
- `fail-closed`: each case resets the local commit and deletes the staging branch.

  | Case | Stage |
  |---|---|
  | Preview failure or error | `preview` |
  | No `success` within the 360s budget (an unreadable status API counts as pending) | `preview` |
  | Refused fast-forward | `promote` |
  | Failed staging push | `stage` |

- `unchanged`: `publishMode` defaults to `"direct"`, today's behaviour. No other site changes unless it opts in. The publication result now carries `publishMode` and `stagedVia`.
- `consumer requirements to adopt staged`:
  - the publish workflow needs `statuses: read`;
  - `GITHUB_TOKEN` in the publish step's env;
  - a step bound long enough for the preview build plus the existing live verification.
- `tests`: `src/blog-writer/__tests__/staged-publish.test.mjs` has 10 cases. They cover call order, exact SHA, each fail-closed path, exact context matching, and registration validation. Full suite 607/607; typecheck clean.

## [0.33.0] - 2026-10-07

- `gates`: `gate-build-determinism-source` is now COMPOSED into `gate-dashboard-parity`'s `REQUIRED_READINESS_GATES`. It therefore runs on every production build of every consumer. `gate:all` is still three commands; it now runs nine gates, and the meta-gate spawns six leaves.
- `why one release later`: v0.32.0 shipped the gate UNCOMPOSED because SIX of nine consumers failed it that day. Composing immediately would have reddened two thirds of the estate at once. The precondition was every exposed consumer migrated, deployed, and the estate re-measured green, and that is what happened: qirofit-web#40, participation-effect-site#43, jeffrystein-web#42, siteclinic-web#57, adaauditreport-web#47 and bmj-marketing#37 all merged, all six Production deployments confirmed `success` at their merge SHAs, and the gate then exited 0 on 9/9 consumers freshly synced to `origin/main`.
- `verified by execution`: the local meta-gate run in qirofit-web's cwd spawns all six leaves and exits 0, with `gate:build-determinism-source PASS: 1/1` among them. Not inferred from the array.
- `tests`: the `gate-dashboard-parity` no-silent-drop assertion now requires exactly six scripts, updated deliberately rather than relaxed.
- `side effect worth recording`: bmj-marketing had carried a failed Production deployment since 2026-10-02 (its own issue #35). Its font-migration merge deployed successfully, clearing it. The original log was never read, so the font dependency is not claimed as that failure's cause, only that the repo carried the defect and now deploys.
- Consumers adopt this only by advancing their pin and reinstalling. Releasing the tag does not change any site.


## [0.32.0] - 2026-10-07

- `gates`: NEW `gate-build-determinism-source`. One invariant for now, `noRemoteFontFetch`: no source file may import `next/font/google`, which fetches font files from Google AT BUILD TIME in order to self-host them. `next/font/local` is the supported alternative and is explicitly fine.
- `why`: a build that reaches out to someone else's server at build time is not a build, it is a bet. It passes on a laptop, fails intermittently in CI, and the failure never names the real cause. Proven on this estate 2026-10-07: qirofit-web failed production (560 font errors, surfaced as `gate:ai-instrumentation FAIL / jsonLd: homepage returned HTTP 500`) and preview (280 errors, every gate PASSED and the real compile failed after them), and siteclinic-web failed GitHub Actions on a DIFFERENT family (`geist_*.module.css`) within the same hour. Two symptoms, one cause, neither naming the font.
- `blast radius`: SIX of nine consumers imported it, so two thirds of the estate's production builds depended on that fetch. Four had not failed yet; they were unfailed exposed instances, not robust ones. All six are migrated to self-hosted woff2 + `next/font/local`.
- `cause, with three hypotheses rejected`: not the v0.31.0 pin advance (the first failure predates it, at a commit still pinned v0.29.2); not Next.js drift through the `^16.2.6` caret range (lockfiles pinned 16.2.7 on both sides and local builds passed on 16.2.7); not a Google Fonts outage (the endpoint returned 200 and real `fonts.gstatic.com` URLs throughout). Surviving: identical code and lockfile pass from a residential IP and fail intermittently from cloud builders on TWO independent providers, consistent with rate limiting of shared datacenter IP ranges. Record: #51.
- `false positives deliberately guarded`: a mention inside a COMMENT is not flagged, which matters because every migrated consumer now carries a comment naming `next/font/google` three times explaining why it must not return. Comments are blanked before matching while strings are preserved, so the module specifier in a real import still matches. Also not flagged: `next/font/local`, a runtime `fetch()` of a Google URL, and anything under `node_modules` or a dot-directory.
- `measured load-bearing on real code`, not only fixtures: run against siteclinic-web's pre-migration `origin/main` source it FAILS, naming `src/app/layout.tsx:2`; run against all nine consumers' migrated trees it PASSES 9/9.
- `tests`: 14 cases named after the real sites and the real false positives, covering single-family and two-families-in-one-import shapes, the side-effect / `require` / dynamic-import forms, multi-file reporting, line attribution, and every guarded false positive.
- `not composed`: deliberately absent from `gate-dashboard-parity` in this release. Six consumers still carry the defect on `origin/main`, so composing now would redden them. Same sequence as v0.30.0 -> v0.31.0: ship uncomposed, fix the estate, re-measure green, then compose.
- Consumers adopt this only by advancing their pin and reinstalling. Releasing the tag does not change any site.


## [0.31.0] - 2026-10-07

- `gates`: `gate-indexability-source` is now COMPOSED into `gate-dashboard-parity`'s `REQUIRED_READINESS_GATES`. It therefore runs on every production build of every consumer that wires `gate:dashboard-parity`, which is all of them. `gate:all` is still three commands; it now runs eight gates, and the meta-gate spawns five leaves.
- `why one release later`: v0.30.0 deliberately shipped the gate UNCOMPOSED because three consumers failed it that day (participation-effect-site `/chapter-one`, qirofit-web `/blog`, jeffrystein-web `/the-belief-game`, all undeclared and therefore uncovered). Composing it immediately would have converted a useful new invariant into an estate-wide red build. The precondition for composition was an estate re-measured green, and that is what happened: after participation-effect-site#41, qirofit-web#37 and jeffrystein-web#40 merged and deployed, `gate-indexability-source` was run against all nine consumers freshly synced to `origin/main` and exited 0 on 9/9.
- `tests`: the `gate-dashboard-parity` no-silent-drop assertion now requires exactly five scripts. That test exists so the composed set cannot change by accident, so it was updated deliberately rather than loosened.
- `precondition to repeat`: any future addition to `REQUIRED_READINESS_GATES` should follow the same sequence - ship the gate uncomposed, fix the estate, re-measure green on current `origin/main`, then compose. Composing a gate the estate fails reddens every consumer at once.
- Consumers adopt this only by advancing their pin and reinstalling. Releasing the tag does not change any site.


## [0.30.0] - 2026-10-07

- `gates`: NEW `gate-indexability-source`. Asserts every static route a site ships is deliberately classified: present in `gate.config.json` `routes` (sitemapped, must stay indexable) or in `allowedOffSitemapRoutes` (must resolve to `noindex`). A route in neither fails. Two further invariants: a declared-public route must not carry `noindex`, and a rendering route must not be both robots.txt-`Disallow`ed and reliant on `noindex` - a `Disallow` stops the crawler reading the `noindex`, so the URL is indexed from inbound links with no directive applied.
- `why`: `gate-seo` already forbids `noindex`, but only on routes the site DECLARES - its `routes` array plus whatever appears in the generated sitemap. A route that exists in the app directory and is declared nowhere is invisible to it, and `gate-seo` cannot fail on a page it never visits. On daily-rise.com (GSC 2026-10-07: 18 "Crawled - currently not indexed", 1 "Indexed, though blocked by robots.txt") the root layout set `index: true` as the global default and only four routes overrode it; six app/auth routes silently inherited "indexable" while the site's own `allowedOffSitemapRoutes` already listed all eleven. `gate-seo` passed before AND after the repair. The same sweep flagged theparticipationeffect.com `/chapter-one`, qirofit-web `/blog` and jeffrystein-web `/the-belief-game`. **Correction (2026-10-07, same day):** these were first reported as live SEO defects, `/chapter-one` specifically as "absent from the sitemap". That was a MEASUREMENT ERROR, not a site defect: that sitemap emits www-prefixed URLs and the check grepped the non-www form, so it matched nothing. Re-verified host-agnostically, all three are in-sitemap and `index, follow`. They were COVERAGE gaps: real public pages declared in neither list, so no gate ever visited them. The gate's value is unchanged, and so is every test; only the characterisation of these three examples was wrong.
- `false positives deliberately guarded`: config entries whose bare route has no page file (adaauditreport-web declares `/verify`, but only `/verify/[leadId]` exists and `/verify` 404s - flagging it was wrong); declared-but-absent routes (siteclinic-web declares 34 against 19 in source, the surplus being content URLs, so the gate checks source -> config and never the reverse); dynamic segments; and route groups, which add no path segment.
- `measured`: load-bearing on the real estate, not just fixtures - exits 1 on participation-effect-site (`/chapter-one`), qirofit-web (`/blog`) and jeffrystein-web (`/the-belief-game`); exits 0 on daily-rise, adaauditreport-web, siteclinic-web, bmj-marketing, liddy-podiatry-site and bwt-sample-site.
- `config`: optional `indexability` block - `skip` for a whole-gate exemption, `checks` for per-invariant toggles, `allowUnclassified` as a recorded staged-migration path for a route whose classification is genuinely pending.
- `not composed`: deliberately absent from `gate-dashboard-parity` and from any site's `gate:all` in this release. Wiring it is a separate, operator-approved step, because three consumers fail it today and composing it immediately would redden their builds.
- Consumers adopt this only by advancing their pin and reinstalling. Releasing the tag does not change any site.


## [0.29.2] - 2026-09-27

- `gates`: `gate-seo` (FAIL) and `gate-ada` (route load failure, blocking violations) no longer leave via `process.exit(1)` inside the `try` whose `finally` stops the server `ensureBaseUrlReady()` launched. They set `process.exitCode = 1` and return, so the server is stopped and the command still exits 1. `ensureBaseUrlReady()` also registers a last-resort `exit` hook that SIGKILLs the launched process group. Before this, a failing gate orphaned `next dev`, which held the caller's stdout pipe open; the blog-writer publisher's `execFile("npm", ["run", "gate:seo"])` never returned and the 2026-09-24 book and ADA publish runs hung until their 20-minute timeout (site-monitor#273, FND-0091). Landed in #42.
- `tests`: `gate-cleanup-on-exit.test.ts` runs the real `gate-seo` and `gate-ada` binaries through `execFile("npm", ["run", ...])` against a launched fixture site and asserts bounded termination, the exit code (1 on failure, 0 on pass), a dead server, and that the server received the gate's own SIGTERM. Each defect path hangs on v0.29.1 source; with only the exit hook, the SIGTERM assertion still fails.
- Consumers adopt this only by advancing their pin and reinstalling. Releasing the tag does not change any site.

## [0.29.1] - 2026-09-21

- `blog-writer`: use the scheduled queue topic and preassigned slug before generation; refuse ambiguous or malformed scheduled identity. Preserve publication identity and content validation guards.
- `tests`: reproduce the September 10 scheduled-topic identity failure and reject ambiguous queue rows before generation.
- Recovery requires separate consumer adoption and a fresh scheduled publication proof; releasing this package alone does not establish production recovery.

## Earlier unreleased maintenance

- `gates`: `gate-seo` gains the canonical entry-point guard (it self-executed on import; tracked exception `KNOWN_SELF_EXECUTING` is now empty). The four modules on the older `isCli` idiom converge on the canonical guard. No behavior change when invoked from the CLI.
- `tests`: the no-long-dashes guard now scans `docs/` as well as `src`, `bin` and the top-level docs; the one offender (`docs/CONSUMER_HANDOFF_v0.12.0.md`) is repaired.
- `ci`: public GitHub Actions workflow (`.github/workflows/ci.yml`) running typecheck + the full detection-pattern test suite on every push and PR, with a README badge. The test-suite claim is now continuously reproduced in public, per the trust-stack reproducibility rule. Companion workflow on [bwt-sample-site](https://github.com/drjliddy-max/bwt-sample-site) runs all five gates end to end weekly and on push.
- `docs`: GitHub Releases published for every tag v0.2.0 through v0.4.1, notes sourced from this changelog.

## [0.28.0] - 2026-08-22

### Fixed
- `blog-writer/cadence`: `resolveCadenceAnchor` now ACCEPTS an explicit
  `schedule.cadence_anchor` that is earlier than the latest real publication
  when that publication sits ON the anchor's own lattice (anchor + 14n). That is
  the steady state after the first canonical publication - the schedule keeps
  `cadence_anchor: 2026-08-13` while `published[].target_date` advances to
  2026-08-27, 09-10, … - and v0.26.1-v0.27.0 threw
  "re-basing may only move the lattice forward" there, which would have failed
  the SECOND canonical occurrence of every lane. Only an earlier anchor OFF the
  history's lattice still throws. Found while repairing the 2026-08-22 estate
  incident (site-monitor PR #205): the dispatcher, the canonical publisher and
  consumer readiness were computing three different calendars.
- `blog-writer/cadence`: `CADENCE_MIGRATION_ACTIVATION_DATE` mirror constant
  updated to `2026-08-13` (the re-authorised window in
  site-monitor `contracts/publication-cadence.json`); it was still `2026-08-08`.

### Added
- Package subpath export `build-websites-tools/blog-writer/cadence` so a
  consumer's readiness script (or any governance check) can import the
  canonical cadence primitive WITHOUT loading the generator/publisher index.
  Consumers' lane-local `cadence.mjs` should re-export from it rather than
  carry a copy - one publication clock.
- Tests: the Tue 2026-08-25 / Thu 2026-08-27 matrix through the pipeline
  (`resolve-occurrence` refuses 08-25 and 08-22 against an explicit 08-13
  anchor; accepts 08-27 and 09-10), and the steady-state acceptance above.

## [0.27.0] - 2026-08-13

### Added
- `gate-ada`: `ada.requireBrowserMode` in `gate.config.json`. When true, the gate
  FAILS if Playwright's Chromium cannot launch instead of silently continuing in
  jsdom `html-snapshot` mode, which cannot run axe color-contrast. Defaults to
  **false**, so no consumer changes behaviour. A stock cloud build image ships no
  browser, so enabling it without also running `npx playwright install chromium`
  in that consumer's install step would fail every build; that is why it cannot
  be the default. Rationale: production was running a strictly weaker
  accessibility gate than any developer machine, announced only in a build-log
  line. Observed on Vercel deployment `dpl_EqYxc4AuYChqN2Gp8CP4iyEBstmx`.
- `src/__tests__/gate-import-safety.test.ts`: repository-wide invariant that every
  `src/gate-*.ts` is importable without side effects, enforced per module in a
  child process. Carries a self-cleaning exception set: a listed module must still
  be broken, so a fix cannot leave a stale amnesty behind. `gate-seo.ts` is listed
  (pre-existing, classified separately, not repaired here).
- `src/__tests__/gate-ada.test.ts`: first unit tests this gate has ever had.

### Fixed
- `gate-ada`: the module called `main()` at top level, so importing it executed
  the entire gate (config load, server launch, route scan, `process.exit`). That
  is why it was the only gate with no test file: writing one was impossible. Now
  guarded by the same direct-invocation check `gate-dashboard-parity` uses.
  CLI behaviour is unchanged, because `bin/_run.mjs` spawns the `.ts` file as a
  subprocess, so `argv[1]` is the module's own path.

- `gate-ada`: the browser-mode refusal set an exit code and returned instead of
  exiting immediately. Exiting inside the `try` skipped the `finally` that calls
  `stopServer()`, orphaning the dev server `ensureBaseUrlReady()` had started.
  Every consumer sets `launchCommand`, so the leak would have hit exactly the
  builds the refusal exists to stop. Pinned by a source-structure test.
  (The same pattern remains on the pre-existing `totalBlocking > 0` path and is
  tracked separately; it is older than this release and is not repaired here.)
- `gate-import-safety` test: the child now runs from a throwaway directory rather
  than inheriting the repo root, and `IMPORT_OK` must be the child's ONLY output.
  Previously an unguarded gate that found a `gate.config.json` in cwd could run to
  completion and still be recorded as import-safe.

### Docs
- README documents the jsdom degradation explicitly instead of in a parenthetical.
- `AGENTS.md`: the onboarding `gate:all` example wired only four gates directly and
  pinned `v0.3.1`. It now matches what every production consumer actually runs
  (three commands, seven gates, meta-gate included), so a copied example cannot
  silently drop `gate:sitemap-source` and `gate:dashboard-parity`.
- `docs/GATE_MODULE_CONTRACT.md`: the dual-role (CLI + library) contract every
  gate module must satisfy, the canonical guard, the two idioms currently in the
  tree, and the test that enforces the invariant.

## [0.26.1] - 2026-08-11

FND-0008 repair, BWT half (RMD-0007, operator option (a), authorized 2026-08-11).

### Added
- blog-writer cadence: explicit `schedule.cadence_anchor` re-basing. The derived
  anchor (2026-08-08, a Saturday) produced a lattice the Tue/Thu dispatcher can
  never reach. An explicit anchor is reviewed consumer DATA; fail-closed both
  ways: invalid format throws, and a backdated anchor (earlier than real
  publication history) is refused so re-basing can only move the lattice
  forward. Production re-base: 2026-08-13 (Thursday lattice, wake-reachable).
- approvedPins -> ["v0.26.1"].

## [0.26.0] - 2026-08-11

Governed repairs of confirmed Blog Writer findings FND-0003 and FND-0005
(portfolio-os sources/lifecycle; RMD-0003 / RMD-0005, operator-authorized
implement+PR 2026-08-11). Releases 0.12.0 through 0.25.0 predate this entry;
their record lives in git tags and the canonicalization log.

### Changed
- blog-writer proof (FND-0003): optional `dispatch` identity block
  {jobKey, idempotencyKey, correlationId}, all-or-nothing validated; threaded
  through every pipeline proof (complete, dry-run, failure).
- canonical entrypoint (new reference artifact
  `contracts/blog-writer-entrypoint/runWorkflow.mjs`): consumes the
  dispatcher's identity flags, passes them into the pipeline, and writes the
  resulting proof to `--proofOutputPath` on every run so the workflow's
  truthful-completion step and Site Monitor's artifact verifier read what
  actually happened.
- gate-blog-canonical / estateGuard: byte-identity enforcement of consumer
  entrypoints against the canonical reference (`entrypoint-drift`); signature
  checks retained.
- publisher (FND-0005): the publish commit no longer stages the proof path.
  A truthful proof records the publication's own outcome (including push), so
  it cannot exist before the commit it describes; durable proof lives in the
  reporter sink and the uploaded workflow artifact.
- approvedPins -> ["v0.26.0"]. Merge order: this release first, then the seven
  consumer restamp PRs (pin bump + entrypoint restamp + workflow updates).

## [0.11.3] - 2026-08-03

- `fix(conversion-relay)`: **trim env values** before using them. The measurement id and `GA4_API_SECRET` are now read through a trimming accessor. WHY: `jeffrystein.com`'s Vercel Production `NEXT_PUBLIC_GA_MEASUREMENT_ID` held a trailing newline. Untrimmed it became `measurement_id=G-GF3DML4X1Z%0A`; GA4 does not recognise that id, answered `204`, and stored nothing - indistinguishable at the wire from success. Every conversion that site ever relayed was discarded. Proven by runtime instrumentation, then repaired and re-verified end to end (`_audit-vault` F-20260803-01).
- The trap: the site's CLIENT tag was unaffected, because its `layout.tsx` calls `.trim()` and stray whitespace inside a `gtag('config', ...)` string is harmless. So the property received pageviews while its conversions vanished - which is exactly what makes a malformed env value look innocent. **A working client tag is not evidence that the same value works server-side.**
- A value that is only whitespace now resolves to missing, so the handler returns its honest `503` rather than sending a blank id.
- `test`: 2 regression tests, verified RED against the exact production URL (`measurement_id=%20%20G-E9VHN7LTXB%0A`).
- **No gate accompanies this**, deliberately: a build-time gate cannot observe a production environment value. The defensive read in the module is the only place this class can be caught.

## [0.11.2] - 2026-08-03

Docs only. No source change; `npm test` 197/197 and typecheck unchanged from v0.11.1.

- `docs`: install examples corrected from `#v0.5.2` to the current tag. They were six minor versions stale, so a new consumer following the README would have wired a version carrying every delivery defect fixed since - the `user_ip_address`/`User-Agent` silent discard and the dotted `session_id`.
- `docs`: `conversion-relay` documented under Shared modules with its adoption snippet, why `forwardIpAddress`/`forwardUserAgent` are off by default, and the fact that a Measurement Protocol secret is valid only for the stream it was created on while a deleted secret is indistinguishable from a valid one at the wire.
- `docs`: v0.10.x to v0.11.1 migration section giving the verification order that actually proves delivery - direct-to-GA4 first, since it partitions GA4/secret from your own code in one step.
- Released as its own tag because the docs correction landed after the `v0.11.1` tag, leaving `main` and that tag both claiming 0.11.1 while differing. Consumers on `v0.11.1` need no bump: the shipped code is byte-identical.

## [0.11.1] - 2026-08-03

- `fix(conversion-relay)`: mint `session_id` as a **bare integer**, separate from `client_id`. WHY: GA4 wants two different shapes - `client_id` is dotted `"<random>.<epoch>"` mirroring the `_ga` cookie, `session_id` is a plain integer. One generator was used for both. A CONSENTING visitor was unaffected, because their `session_id` is read from `_ga_<CONTAINER>` and is already an integer - which is exactly why the 2026-08-01 end-to-end proof passed. A NON-consenting visitor got a dotted `session_id`, and GA4 returned 204 and discarded the event. Proven 2026-08-03: the same production relay that delivers for a consented click delivered nothing for a cookieless request. That is the entire population the relay exists to serve, and on `adaauditreport-web` - which has no client gtag fallback - it is 100% of conversions.
- `feat(conversion-relay)`: `generateSessionId` option, defaulting to epoch seconds.
- `test`: regression test asserting a minted `session_id` matches `/^\d+$/` while `client_id` keeps the dotted form.

## [0.11.0] - 2026-08-01

- `feat(gate-conversion-instrumentation-source)`: fifth invariant **`deliverySafePayload`**. Fails the build when the `/api/track` implementation sends `user_ip_address`, forwards a `"User-Agent"` header to the collect endpoint, or opts back in via `forwardIpAddress`/`forwardUserAgent: true`. WHY: every one of the previous four invariants passed on all nine sites while GA4 discarded 100% of the events (v0.10.4). This is the only invariant in the gate that exists because of a defect **no runtime signal could reveal** - the wire response for a discarded event is byte-identical to the response for a stored one, so source is the only place it is visible. Comments are stripped before matching, so documenting the prohibited fields is not itself a violation. Per-site escape hatch: `conversionInstrumentation.source.checks.deliverySafePayload: false`.
- `test`: 4 tests, verified RED against the exact relay shape that was live on all nine sites on the morning of 2026-08-01.

## [0.10.4] - 2026-08-01

**This is the release that makes the relay actually deliver. Every consumer should bump.**

- `fix(conversion-relay)`: stop sending `user_ip_address` and stop forwarding the visitor's `User-Agent` by default. Both are now opt-in (`forwardIpAddress`, `forwardUserAgent`), default `false`. WHY: GA4 returned `204` for every server-relayed conversion and silently discarded it. Proven 2026-08-01 by sending a byte-identical payload by hand from a laptop to the same `measurement_id` with the same `api_secret` - it appeared in Realtime within seconds. The only difference was these two extras. Both were present in the pre-2026-07-31 implementation as well, which is why **no conversion event has ever reached any property in this portfolio** - the ADA funnel built 2026-06-19 has never recorded a single data point. The failure mode is a silent `204`, so no runtime check, status code, or gate could ever have caught it; only an end-to-end delivery test could.
- **Cost of the fix**: with no `user_ip_address`, GA4 derives geo from the sender - the serverless region - so server-relayed conversions carry the function's location, not the visitor's. An attributable conversion with wrong geo beats a correctly-geolocated conversion that does not exist. Re-enable per consumer only after re-proving delivery on that property.
- `test`: 2 regression tests lock the default off, plus 2 covering the opt-in path. One pre-existing test asserted `user_ip_address` WAS forwarded - it had locked in the defect - and was corrected with a note.

## [0.10.3] - 2026-07-31

- `feat(conversion-relay)`: `createTrackHandler` accepts `measurementIdEnvKeys`, the env var names to read the GA4 measurement id from, in order. Default `["GA4_MEASUREMENT_ID", "NEXT_PUBLIC_GA_MEASUREMENT_ID"]` - unchanged behaviour for consumers that do not pass it. WHY: consumers predate this module and resolve the id from their own names; `adaauditreport-web` uses `GA4_MEASUREMENT_ID || NEXT_PUBLIC_GA4_ID`. Hardcoding two names would have 503'd that site's relay on a live revenue path if only the site-specific name were set on the project. Renaming env vars across nine production projects to suit a shared module is the riskier direction, so the module accommodates the consumer. Undeclared names are still never probed: an id present only under an unlisted key fails closed with 503, and the 503 message now names the keys actually checked.
- `test`: 2 tests - a declared site-specific key resolves and reaches the Measurement Protocol URL, and an undeclared key still 503s.

## [0.10.2] - 2026-07-31

- `fix(gate-conversion-instrumentation-source)`: `singleDelivery` no longer fires on a `gtag("event", ...)` that appears only in a COMMENT. WHY: the corrected `TrackedLink.tsx` on participation-effect-site explains in a comment that it "used to also call `window.gtag('event', ...)`", and the gate failed on its own remediation note. A gate that punishes the explanation of a fix teaches people to delete the explanation. `gate-sitemap-source` already applied this rule; this gate now reuses its helper rather than reimplementing it.
- `feat(gate-sitemap-source)`: `stripCommentsAndStrings` takes an optional `{ strings?: boolean }`. Default `true` - existing sitemap behaviour is byte-identical. `strings: false` blanks comments only, for scans where the string literal IS the signal. String literals are still traversed in both modes, so a `//` inside `"https://example.com"` can never be mistaken for a comment and blank the rest of the line.
- `test`: 4 regression tests - comment-only gtag passes, real gtag alongside comments still fails, `strings: false` preserves string bodies while blanking comments and preserving offsets, and code after a URL survives in both modes.

## [0.10.1] - 2026-07-31

- `fix(gate-conversion-instrumentation-source)`: `relaySecret` now also passes when the route delegates to `build-websites-tools/conversion-relay` instead of naming `GA4_API_SECRET` itself. WHY: v0.10.0 moved the secret read INTO the shared handler, so the migration target documented in that same release failed its own gate. Found immediately on migrating participation-effect-site - the first time the gate ran against a real repo rather than a fixture. Every fixture inlined the secret, so the 182-test suite was green while the documented path was broken. The invariant still fails a route that neither reads the secret nor adopts the shared relay, which is the risk it exists to catch (a relay quietly depending on client gtag).
- `test`: 2 regression tests - the shared-relay migration target passes all four invariants, and a route doing neither still fails.

## [0.10.0] - 2026-07-31

**BREAKING for every consumer.** `gate-conversion-instrumentation-source` enforced a defect; correcting it fails each site until it migrates. Migration path in README "Migration: v0.9.0 to v0.10.0".

- `fix(gate-conversion-instrumentation-source)`: the `relayInvoked` invariant required the client to **dual-fire** - to call `gtag("event", ...)` *and* POST to `/api/track`. That encoded an implementation SHAPE instead of an OUTCOME, and the shape was wrong. WHY: reviewing a GA4 report email for theparticipationeffect.com on 2026-07-31 (41 active users, 3.0K events, +236%) traced the numbers to their source. For a consenting visitor both paths deliver, under two different `client_id`s - the `_ga` cookie for gtag, a relay-minted `participation_cid` for the Measurement Protocol - so GA4 counted one Amazon click as two events and two users. The gate could not fail on this; worse, a site that fixed it would have failed `prebuild` with zero dual-fire callers. Replaced by `singleDelivery`: the relay must be invoked AND no invoker may also fire a client gtag event. `gtag` stays legitimate for engagement-only telemetry that never reaches the relay. The invocation-detection primitive (`evaluateRelayInvoked`) and all its edge cases - comment-only mentions, relay-dir helpers, top-level `lib/` - are unchanged and still tested.
- `feat(gate-conversion-instrumentation-source)`: new `sessionParams` invariant. The relay must send `session_id` and `engagement_time_msec`. WHY: all nine instrumented repos sent `{client_id, events}` and nothing else. GA4 answers `204` either way - accepted is not attributed - so events landed attached to no session, session-scoped dimensions read `(not set)`, and conversions could never be traced to a landing page, source, or campaign. Only a static check catches this, because the wire response is identical. Satisfied by adopting `build-websites-tools/conversion-relay` or by carrying both params in the site's own relay.
- `feat(conversion-relay)`: new `build-websites-tools/conversion-relay` subpath export, extracted from nine near-identical copies of `src/app/api/track/{route,logic}.ts` under the extract-on-third-consumer rule. `createTrackHandler` (framework-agnostic Web `Request` to `Response`), `resolveIdentity`, `buildMeasurementProtocolPayload`, `readGaClientId`, `readGaSessionId`, `parseCookies`, `sanitizeParams`, `isAllowedEvent`. Reuses the visitor's real `_ga` client id and `_ga_<CONTAINER>` session id when present (both GS1 and GS2 cookie formats), so server-sent events join the session GA4 already has instead of forking a parallel one; mints and persists a first-party id otherwise. Declares `consent: {ad_user_data: DENIED, ad_personalization: DENIED}` and withholds the IP for non-consenting visitors. Returns `503` with a named gap on missing config rather than a silent `200`, and treats any non-`204` upstream as `502`.
- `test`: 21 new `conversion-relay` tests and 8 new gate-contract tests. The gate-contract tests were written first and verified RED against v0.9.0 - `evaluateSource` returned `pass: true` for the exact shape shipped to seven repos - per the rule that an assertion which cannot fail on the defect proves nothing.
- **Backwards compatibility**: a `gate.config.json` carrying `checks.relayInvoked: false` still opts out of the renamed `singleDelivery` check, so an existing exception does not silently start failing.
- Audit trail: `_audit-vault` findings F-20260731-01 through -05, pattern `Pattern-Instrumented-But-Report-Never-Validated`.

## [0.9.0] - 2026-07-27

**BREAKING for any consumer whose sitemap does not already declare truthful dates.** Enforcement is on by default; see the staged-migration path below and in `docs/SITEMAP_LASTMOD_STANDARD.md`.

- `feat(sitemap-standard)`: the portfolio-wide rule that **`lastmod` = the last substantive content change**. Build time, deploy time, process start time, framework execution time, and "current time for every route" are not valid sources on their own. WHY: an audit of siteclinic.io on 2026-07-27 found 33 of its 54 sitemap URLs carrying one identical timestamp - `2026-07-23T08:15:38.802Z`, the moment of the last deploy - because `src/app/sitemap.ts` computed `const now = new Date()` once and reused it for every non-blog entry. Next re-evaluates the sitemap every build, so twice-weekly blog-publish commits restamped `/privacy` and `/about` (unchanged since May) as modified that morning. Google uses `lastmod` only while it is consistently accurate and discounts it site-wide once a sitemap over-reports freshness; Search Console showed 35 of that site's URLs in "Discovered - currently not indexed" with no trustworthy freshness hint. An honest but stale date costs nothing; an always-fresh date costs the whole signal.
- `feat(gate-sitemap-source)`: new static gate (no running server) that reads the sitemap's SOURCE and rejects the construct rather than the symptom. Detects `build-scoped-shared-date` (`const now = new Date()` reused across routes), `bare-new-date` (`new Date()` / `new Date().toISOString()`), and `date-now` (`Date.now()` as freshness). Reports file, line, matched source line, and remediation for each. Deliberately does NOT flag the supported freshness sources: `new Date(post.updatedAt)`, `new Date(entry.published ?? entry.target_date)`, and literal dates all pass - a gate that failed those would be disabled, and a disabled gate enforces nothing. Comments and string literals are blanked before matching (line numbers preserved), so documenting the prohibited pattern is not itself a violation. Per-line escape hatch `// bwt-allow-build-time-date` for a genuine clock read; per-line on purpose, there is no file-wide switch. Bin: `gate-sitemap-source`.
- `feat(gate-seo)`: sitemap.xml is now parsed as **structured records** (`loc` + `lastmod` + `changefreq` + `priority`) via a real XML parser instead of `/<loc>([^<]+)<\/loc>/g`. Beyond enabling the `lastmod` checks, this fixes two latent parsing defects: entity-escaped URLs (`&amp;` in a query string) were returned raw, and namespace-prefixed documents (`<sm:loc>`) were invisible. Extension namespaces are handled by matching direct children only, so a nested `<image:loc>` can never be mistaken for the page URL. A `<sitemapindex>` at `/sitemap.xml` is now reported explicitly rather than silently yielding zero URLs. All existing route-parity, redirect-contract, and internal-link-canonicality behaviour is unchanged.
- `feat(gate-seo)`: runtime `lastmod` validation against the served sitemap. Codes: `missing-lastmod`, `invalid-lastmod`, `future-lastmod`, `duplicate-loc`, `build-time-cluster` (N routes sharing one build-shaped instant), `build-time-smear` (N distinct build-shaped instants inside one build window - per-route `new Date()`), and `suspicious-lastmod-cluster` (N routes sharing one calendar day, above the configured threshold). The last two are separated on purpose: a shared calendar day is plausible and only tunable-reported, while a shared sub-second instant is a build stamp and fails regardless of threshold. Exact URLs are printed for every finding.
- `feat(sitemap)`: new `build-websites-tools/sitemap` subpath export. `defineSitemap` (typed route metadata to a stably-ordered, duplicate-checked entry list), `newestDate` (newest-child derivation for listing pages), `contentDate` (read stored content metadata), `normalizeIsoDate` / `normalizeIsoDay` (deterministic ISO normalization), `toNextSitemap` (Next.js `MetadataRoute.Sitemap` shape), and `validateSitemapEntries` - the same validator `gate-seo` runs, exported so a site can check itself. It **never** defaults `lastModified` to the current time: a missing date with no configured `fallbackLastModified` is a loud build failure, not a silent clock read. Pure, deterministic, dependency-free; two builds of unchanged content produce byte-identical output.
- `feat(config)`: `sitemap` block in `gate.config.json`. `enforce` (default `true`), `requireLastModified` (default `true`), `maxFutureSkewMinutes` (default `10`), `maxIdenticalLastmodCluster` (default `10`), `allowMissingLastmodRoutes`, `dynamicListingRoutes`.
- **Migration**: bump the pin and set `{"sitemap": {"enforce": false}}`. Both gates still run and print every finding in full, with exact URLs and source lines, but do not fail the build. There is deliberately no way to silence the findings - the only choice is whether they block. Fix the sitemap with `defineSitemap`, then delete the flag. Full guide: `docs/SITEMAP_LASTMOD_STANDARD.md`.
- `test`: 43 new cases (27 helper, 13 parser, 18 source-gate; 152 total suite). Every date-dependent test injects `now` rather than reading a clock - a test that passed only "today" would be the defect under audit.

## [0.7.1] - 2026-07-08

- `fix(related-content)`: drop the `[key: string]: unknown` index signature from the exported `ScheduleEntryLike` type. It forced a consumer's own schedule-entry type to declare a matching index signature or the whole array failed to typecheck when passed to `selectRelatedPosts` (`TS2345: Index signature for type 'string' is missing`). The helper only needs `{ slug, title, cluster? }`; without the index signature a consumer's richer entry type (keywords, dates, etc.) is structurally assignable with no cast. Found immediately on the first consumer (qirofit-web). Runtime behaviour unchanged; types-only.

## [0.7.0] - 2026-07-08

- `feat(related-content)`: new reusable related-content / internal-linking selection helper, exposed as the `build-websites-tools/related-content` subpath export. Pure, deterministic, framework-agnostic (no React, no DOM, no new deps, no build step) - consumers render the returned data with their own components so each site's design and copy tone stay site-owned. Operates on the standard blog-schedule shape (`{ slug, title, cluster? }`). API: `selectRelatedPosts` (same-cluster siblings, current-post excluded, optional cross-cluster fill), `relatedServices` (cluster→service mapping with per-slug override + default fallback), `featuredPosts` (homepage featured), `servicePageEducationLinks` (cornerstone-first). Configurable limits (defaults 3 related articles / 2 services / 3 featured / 6 service-education) and per-site overrides. WHY: liddy-podiatry-site and qirofit-web independently showed the identical builder-pattern gap - near-orphaned blog posts with no post→sibling, post→service, or service→post links - triggering the extract-before-duplicate rule (PROJECT_MAP builder-framework section). First consumer: qirofit-web. Unit-tested (8 cases: sibling selection, current-post exclusion, limit enforcement, empty/missing-cluster fallback, cluster→service mapping, service→post mapping, per-slug override, determinism). No gate behaviour changed; purely additive - sites on v0.6.0 are unaffected until they opt in.

## [0.6.0] - 2026-06-22

- `feat(gate-dashboard-parity)`: new site-side dashboard-readiness meta-gate (Phase 3, Option A). Composes the existing readiness gates - `gate:ada`, `gate:seo`, `gate:ai-instrumentation-source`, `gate:conversion-instrumentation-source` - by spawning them and aggregating; fails the build (naming the gap) if a marketing site is missing any surface a Site Clinic dashboard reads. Does not duplicate gate logic - it orchestrates them so a site cannot ship sub-parity. The **site side** of board parity (MASTER_VISIBILITY_MATRIX §17.3.1.2, three-pillar standard); the **board side** is enforced by site-monitor's `billableClientParity` contract test. The shared-manifest Option B is deferred. Bin: `gate-dashboard-parity`. Policy (required-surface set + aggregation) is unit-tested, including the missing-surface fail case. Not yet wired into any consumer's `gate:all` (per-site rollout - it replaces the individual readiness-gate calls). Docs: `docs/GATE_DASHBOARD_PARITY.md`. babymilestonejournal.com promotion context: site-monitor PR #66.

## [0.5.2] - 2026-06-17

- `fix(gate-conversion-instrumentation-source)`: `relayInvoked` now walks the whole consumer tree from cwd instead of a fixed `["src","app",...]` root list, so it finds dual-fires in top-level `lib/` and `components/` dirs of app-router projects that have no `src/` dir. Found 2026-06-17 wiring daily-rise (apps/web), whose dual-fire lives in `lib/client/bookAnalytics.ts` and was invisible to the old scan (false FAIL on relayInvoked). Sites with `src/`-nested code (the other consumers) were never mis-evaluated. Regression test added; 64/64 suite green. Fix-the-class per MASTER_VISIBILITY_MATRIX §17.3.1.2.

## [0.5.1] - 2026-06-17

- `fix(gate-conversion-instrumentation-source)`: `relayInvoked` now requires an HTTP-call token (`fetch(`/`sendBeacon`/`XMLHttpRequest`/`axios`/`.post(`) alongside the `/api/track` reference, so a bare mention of the relay path in a COMMENT no longer falsely counts as a dual-fire. Found 2026-06-17 wiring bmj-marketing: a `Button` component documenting the relay in a comment satisfied the old string-only check. Without the fix a site with a comment-only mention and no real dual-fire could falsely pass. Regression test added (comment-only mention must not count). 63/63 suite green. Fix-the-class per MASTER_VISIBILITY_MATRIX §17.3.1.2 propagation rule.

## [0.5.0] - 2026-06-17

- `feat(gate-conversion-instrumentation-source)`: new static gate enforcing the Conversion Instrumentation Contract (MASTER_VISIBILITY_MATRIX §17.3.1.2, added 2026-06-17). Three plumbing invariants, no running server required: (1) exactly one `/api/track` route, (2) the route forwards server-side via `GA4_API_SECRET` (a consent-independent GA4 Measurement Protocol relay, not consent-gated client gtag), (3) client code outside the relay directory dual-fires to `/api/track`. Catches the failure class found on liddy-podiatry-site 2026-06-17: conversion clicks fired only through `window.gtag` were dropped for non-consenting visitors, so the dashboard showed zero conversions despite wiring being present. The fix (proven on Liddy, live in production) is the server-side relay this gate enforces. Which events a site emits is deliberately NOT checked here (site-specific; enforced downstream by Site Monitor's dogfood contract). NOT added to any consumer's `gate:all` yet: only sites that have wired the relay should enable it (per-site rollout), since a hard gate on a site without a relay would break its build. Bin: `gate-conversion-instrumentation-source`. Config: `conversionInstrumentation.source` in gate.config.json (skip reason or per-check toggles), mirroring `aiInstrumentation.source`. 7 detection-pattern tests; 62/62 suite green.

## [0.4.1] - 2026-06-09

- `fix(ensure-base-url)`: gate server cleanup now kills the whole launch process group (spawn `detached: true` + `process.kill(-pid)`), not just the wrapper process. When `launchCommand` is an npm wrapper (`npm run dev ...`), the old `child.kill` left the grandchild `next-server` orphaned; it held the inherited stdio pipes open and hung any caller waiting on the gate through `execFile` pipes. Observed 2026-06-09: jeffrystein-web blog-writer publish runs 26807810529 and 27193501696 cancelled at the 10-minute job timeout with an orphaned `next-server (v16.2.7)` in the runner teardown. Regression test `src/__tests__/ensure-base-url.test.ts` launches a real wrapper -> grandchild-server tree and asserts the grandchild dies after cleanup (red on the old code, green on the fix). POSIX-only semantics; gates run on macOS dev machines and ubuntu CI. Also tagged as `v0.3.3` (same fix cherry-picked onto `v0.3.2`) for consumers still pinned to the 0.3.x line.

## [0.4.0] - 2026-06-08

- `feat(gate-source)`: per-site GA4 property uniqueness invariant in `gate-ai-instrumentation-source`.
- `feat(gate-ada)`: terminal PASS and FAIL lines now annotate the scan mode when the gate falls back to html-snapshot (`gate:ada  PASS  [html-snapshot mode; color-contrast not evaluated, rerun in browser mode for full WCAG 2.1 AA coverage]`). The early-run warning is unchanged; this duplicates it on the terminal line that most operators scan first in long build logs. Triggered by siteclinic-web commit `7bb07a6` (2026-06-08), which shipped a serious color-contrast violation through a green Vercel build because the early warning was buried in the build log. Browser-mode output is unchanged. Same exit codes.
- `fix(sonar)`: 4 launcher `main()` calls converted from `.catch()` promise chain to top-level `try { await main() } catch` (S7785). Module target is ES2022, so top-level await is supported natively by both tsx and Node 20. Smoke-tested all 4 bins from `/tmp`; behavior unchanged.
- `chore(fallow)`: `.fallowrc.json` declares the 12 entry points (4 bin launchers, 4 src gate programs, 4 tests) so `fallow dead-code` reports zero issues instead of the previous 8 false-positive "unused files."
- `docs(readme)`: added a "Common pitfalls" section covering the three onboarding gaps a fresh consumer hits during the first integration. https-canonical override, Next.js openGraph wholesale-replacement, and the `aiInstrumentation.checks.ga4: false` opt-out for no-analytics sites. Each pitfall ships with the minimum code or config snippet that resolves it. Source: end-to-end audit at https://github.com/drjliddy-max/bwt-sample-site (live demo at https://bwt-sample-site.vercel.app), where the same three failures surfaced before docs were extended.
- `docs(readme)`: extended the Config schema table with `aiInstrumentation.checks` and `aiInstrumentation.skip` rows. The opt-out paths existed in source since `v0.2.0` but were not documented at the consumer surface. The only way to discover them was to read `src/gate-ai-instrumentation.ts`.

## [0.3.2] - 2026-06-08

- `chore(hygiene)`: portfolio audit (Sonar + Fallow + Graphify) cleanup. Removed 146 em/en dashes from source, tests, and bin wrappers per the portfolio no-long-dashes rule. Added `src/__tests__/no-long-dashes.test.ts` as a drift-prevention guard on src, bin, and top-level docs.
- `fix(sonar)`: unnecessary backtick escape removed from two regex character classes (`gate-ai-instrumentation-source.ts`). Nested template literal in `gate-seo.ts:249` lifted to a local. In-place `.sort()` in tests replaced with `[...arr].sort()` to avoid mutation (S4043).
- `refactor(bin)`: extracted shared spawn-tsx launcher to `bin/_run.mjs`. The four bin entries are now 3 to 7 lines each, delegating to `runGate({ binFileUrl, scriptName, gateLabel })`. Net 86 lines removed from bin/.
- No behavior change. 47/47 tests pass (46 prior plus the new dash guard).

## [0.3.1] - 2026-06-07

- Reworked `README.md` in the lead-magnet shape used by `design-os-template`: opens with problem framing, walks the four-gate process, includes "Used by" live customer list, lays out the free / paid boundary (gates free, Site Clinic monitoring paid), and adds a creator-credit section linking back to Site Clinic.
- Added `CHANGELOG.md` for release-history visibility.
- No code change; docs and release-process improvements only.

## [0.3.0] - 2026-06-07

First public release of the package. Repo flipped public; consumers migrate from vendored `file:tools/build-websites-tools` to versioned GitHub pin `github:drjliddy-max/build-websites-tools#v0.3.0`. Same four gates; consumption topology changed to close the vendoring drift class.

- Added `LICENSE` (MIT).
- Added `AGENTS.md` for standardized AI-agent onboarding (Claude Code, Codex, Cursor, Aider).
- Added `CLAUDE.md` for Claude-Code-specific contributor notes.
- Added `llms.txt` for AI-ingestion discoverability at the repo root.
- Added `templates/` directory with copyable `gate.config.json` shapes per site type (`marketing-site.json`, `blog.json`, `app-with-protected-routes.json`).
- Polished `README.md` for public-facing audience: problem framing, four-gate process, Used By list, "what Site Clinic adds on top" upsell, Free / Paid framing, creator credit.
- Package `package.json` updated: removed `private: true`, added license, author, repository, homepage, bugs, keywords for npm and GitHub discoverability.
- No code changes; same four gate bins behave identically.

## [0.2.2] - 2026-06-05

- `fix(bin)`: `require.resolve("tsx")` not `"tsx/dist/loader.mjs"` (subpath not exported); carry `launchCommand` support in `gate-ai-instrumentation`.

## [0.2.1] - 2026-06-05

- `fix(bin)`: resolve tsx via `createRequire` so the bin works for both `file:` and github-tarball install topologies.

## [0.2.0] - 2026-06-05

- `refactor(gate-ai-instrumentation)`: decouple from `loadGateConfig()`, read `gate.config.json` directly for the `aiInstrumentation` field. Orthogonal concerns separated.
- `feat(load-config)`: required-pages check now enforces `/`, `/privacy`, `/terms`, `/accessibility`, `/contact` per the build-websites-template build standard. No opt-out flag.
- `feat(matrix §17.3.1.2)`: `gate:ai-instrumentation-source` static prevention gate added. Catches refactor regressions that drop AI Instrumentation Contract surfaces before they ever launch a server.

## [0.1] - 2026-04 (initial)

- Initial release: `gate-ada` + `gate-seo` consumed by `siteclinic-web` only.
