/**
 * Editorial standard: reader value before promotion.
 *
 * Incident: on 2026-12-10 a client reviewer denied a generated draft as reading like an
 * advertisement with no useful information for people who never use the site. Measured on that
 * draft: 4 body paragraphs, 2 promoting the site (50%), and the first paragraph opened with the
 * brand. The replacement had 15 body paragraphs, none promotional, opened with the substantive
 * change itself, and was approved and published on its first submission.
 *
 * This repository is public, so neither the client, its subject nor its text is reproduced. The
 * fixtures below pin the measured quantities (paragraph counts, promotional share, opening type)
 * on an unrelated synthetic subject.
 */
import { test } from "node:test";
import assert from "node:assert/strict";

import { validateArticle } from "../validators.js";
import { validateRegistration, RegistrationError } from "../registry.js";
import { buildPrompt, buildRepairPrompt, CORRECTION_INSTRUCTIONS, linkPolicyLines, readerValueLines } from "../generator.js";
import {
  brandPattern,
  bodyStems,
  brandTermsFor,
  checkEditorialStandard,
  DEFAULT_MAX_PROMOTIONAL_SHARE,
  editorialStandardError,
  isPromotional,
  linksOf,
  MAX_EDITORIAL_SCAN_CHARS,
  paragraphsOf,
  parseLinks,
  resolveStandard,
  stem,
  termCovered,
  codeRanges,
  visibleText,
} from "../editorialStandard.js";

const SITE = {
  siteId: "exampleplumbing",
  name: "Example Plumbing",
  domain: "www.exampleplumbing.com",
  laneKey: "blog-writer-exampleplumbing",
  repository: { owner: "o", name: "r" },
  blogPath: "/blog",
  keywordSource: { primary: "k.csv" },
  contentContext: {
    audience: "homeowners and landlords",
    voice: "plain, precise, practical",
    prohibitedTerms: [],
    editorialStandard: { citationHosts: [".gov", ".mil"] },
  },
};

const NO_HISTORY = { slugs: [], titles: [] };

const filler = (topic) =>
  `This paragraph explains ${topic} in practical terms for a homeowner, with the ` +
  "conditions that change the answer, the records to keep, and the dates that matter for each step. ";

// Three H2 headings spread between the given paragraphs, and nothing else: the body has exactly
// the paragraphs passed in, so the measured counts are the fixture's own (R02 of PR #70 found an
// earlier helper padding 4 paragraphs to 6 and 15 to 16).
function article({ title, paragraphs }) {
  const n = paragraphs.length;
  const at = new Map([1, 2, 3].map((k, j) => [Math.max(k, Math.round((k * n) / 4)), ["## What changed", "## Who it affects", "## What to do next"][j]]));
  assert.equal(at.size, 3, "three distinct heading positions");
  const chunks = [];
  paragraphs.forEach((p, i) => {
    if (at.has(i)) chunks.push(at.get(i));
    chunks.push(p);
  });
  return {
    title,
    slug: title.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, ""),
    metaDescription:
      "What the revised water heater efficiency rules change, which models they cover, and the dates and costs that matter this year.",
    body: chunks.join("\n\n"),
    imageQuery: "water heater in a basement",
  };
}

// Shape of the denied draft: 4 paragraphs, 2 promotional, the first opening with the brand.
const DENIED_SHAPE = article({
  title: "How homeowners replace a water heater",
  paragraphs: [
    "Example Plumbing is a licensed installer of residential water heaters. " + filler("replacing a water heater").repeat(3),
    filler("when homeowners should replace a water heater").repeat(4),
    filler("the permit deadlines").repeat(4),
    "Our services handle disposal too, so get started today with Example Plumbing. " + filler("the order").repeat(2),
  ],
});

// Shape of the approved draft: 15 paragraphs, none promotional, opening with the change itself.
const APPROVED_SHAPE = article({
  title: "2026 water heater rules: new tank and heat pump limits",
  paragraphs: [
    "The 2026 rules for residential water heaters set new limits for tank and heat pump models. " +
      "See [the rule](https://www.energy.gov/example-rule) for the text.",
    ...Array.from({ length: 14 }, (_, i) =>
      filler(i % 2 ? "the new tank limits for water heaters" : "the new heat pump limits for water heaters")),
  ],
});

test("REGRESSION (denied 2026-12-10): a draft that opens with the brand and half-promotes is reported, not blocked", () => {
  // Advisory since the R03 reassessment of PR #70: the customer's approval gate decides; the
  // finding travels with the draft so the reviewer sees it.
  const result = validateArticle({ article: DENIED_SHAPE, site: SITE, history: NO_HISTORY });
  const warned = result.warnings.map((i) => i.code);
  assert.ok(warned.includes("promotional-opening"), warned.join(","));
  assert.ok(warned.includes("promotional-share"), warned.join(","));
  assert.ok(!result.issues.some((i) => i.severity === "advisory"), "no advisory reaches issues");
  assert.ok(result.warnings.every((w) => w.severity === "advisory"));
});

test("the denied-shape fixture measures what it claims: 2 of 4 body paragraphs promotional", () => {
  const paras = paragraphsOf(DENIED_SHAPE.body);
  const { brandPatterns } = resolveStandard(SITE);
  assert.equal(paras.length, 4);
  assert.equal(paras.filter((p) => isPromotional(p, brandPatterns)).length, 2);
  assert.ok(isPromotional(paras[0], brandPatterns), "the first paragraph is the promotional opening");
  const share = checkEditorialStandard({ article: DENIED_SHAPE, site: SITE }).find((i) => i.code === "promotional-share");
  assert.deepEqual(share.detail, { promotional: 2, paragraphs: 4 });
  assert.ok(2 / 4 > DEFAULT_MAX_PROMOTIONAL_SHARE);
});

test("the approved-shape fixture measures what it claims: 0 of 15 body paragraphs promotional", () => {
  const paras = paragraphsOf(APPROVED_SHAPE.body);
  const { brandPatterns } = resolveStandard(SITE);
  assert.equal(paras.length, 15);
  assert.equal(paras.filter((p) => isPromotional(p, brandPatterns)).length, 0);
});

test("REGRESSION (approved 2026-12-10): the reader-first replacement passes the editorial standard", () => {
  assert.deepEqual(checkEditorialStandard({ article: APPROVED_SHAPE, site: SITE }), []);
  const result = validateArticle({ article: APPROVED_SHAPE, site: SITE, history: NO_HISTORY });
  assert.deepEqual(result.warnings, []);
});

test("title-promise: a term that appears only in the title fails", () => {
  const a = { title: "Heat pump rebates for attic installs", body: "## A\n\nThis is about pipe insulation only." };
  const issues = checkEditorialStandard({ article: a, site: SITE });
  const promise = issues.find((i) => i.code === "title-promise");
  assert.ok(promise, JSON.stringify(issues));
  assert.ok(promise.detail.includes("rebates"));
});

test("title-promise: plurals and -ing forms in the body count as coverage", () => {
  const a = { title: "Filing corrected returns", body: "## A\n\nYou file a corrected return when a figure was wrong." };
  assert.equal(checkEditorialStandard({ article: a, site: SITE }).filter((i) => i.code === "title-promise").length, 0);
});

test("title-promise: short plurals and hyphenated words match their body forms", () => {
  const a = { title: "E-commerce returns for hotels", body: "## A\n\nAn ecommerce return at a hotel follows the same rule." };
  assert.equal(checkEditorialStandard({ article: a, site: SITE }).filter((i) => i.code === "title-promise").length, 0);
});

test("title-promise: one missing title word is phrasing, not a broken promise", () => {
  const a = { title: "What Is HSTS and Why It Matters", body: "## A\n\nHSTS tells browsers to use HTTPS only." };
  assert.equal(checkEditorialStandard({ article: a, site: SITE }).filter((i) => i.code === "title-promise").length, 0);
});

test("brand matching tolerates spacing: a domain stem matches the written name", () => {
  assert.ok(brandPattern("harborlightdental").test("Harbor Light Dental sees patients"));
  assert.ok(brandPattern("northfieldroofing").test("Northfield-Roofing inspects the gutters"));
  assert.equal(brandPattern("ada"), null, "a derived domain stem under four letters is too ambiguous to match");
  assert.ok(brandPattern("XYZ", 1).test("XYZ offers a free trial"), "a declared short brand term is matched");
  assert.ok(!brandPattern("XYZ", 1).test("XYZZY is a word"), "matching is on word boundaries");
  assert.deepEqual(brandTermsFor({ domain: "www.exampleplumbing.com", contentContext: {} }), ["exampleplumbing"]);
});

test("promotional share is configurable per site, and 0.25 is the default", () => {
  assert.equal(DEFAULT_MAX_PROMOTIONAL_SHARE, 0.25);
  const loose = { ...SITE, contentContext: { ...SITE.contentContext, editorialStandard: { maxPromotionalShare: 0.6, allowPromotionalOpening: true } } };
  const codes = checkEditorialStandard({ article: DENIED_SHAPE, site: loose }).map((i) => i.code);
  assert.ok(!codes.includes("promotional-share") && !codes.includes("promotional-opening"), codes.join(","));
});

test("links: tracking parameters, competitors and disallowed citation hosts fail", () => {
  const site = { ...SITE, contentContext: { ...SITE.contentContext, editorialStandard: { citationHosts: [".gov"], competitorHosts: ["rivalplumbing.com"] } } };
  const a = {
    title: "Water heater permits",
    body:
      "## A\n\nWater heater permits are covered by [the agency](https://www.energy.gov/x?utm_source=blog), " +
      "[a rival](https://rivalplumbing.com/guide) and [a blog](https://example.org/info). " +
      "[Our own page](https://www.exampleplumbing.com/permits) is fine.",
  };
  const findings = checkEditorialStandard({ article: a, site });
  const codes = findings.map((i) => `${i.code}:${i.detail}`);
  assert.ok(codes.includes("tracking-link:https://www.energy.gov/x?utm_source=blog"), codes.join(" "));
  assert.ok(codes.includes("competitor-link:rivalplumbing.com"), codes.join(" "));
  assert.ok(codes.includes("citation-host:example.org"), codes.join(" "));
  assert.ok(!codes.some((c) => c.endsWith("exampleplumbing.com")), "the site's own host is always allowed");
  assert.ok(findings.filter((f) => /link|citation/.test(f.code)).every((f) => f.severity === "error"));
});

test("a site that declares no citation hosts may cite any non-competitor source", () => {
  const site = { ...SITE, contentContext: { ...SITE.contentContext, editorialStandard: undefined } };
  const a = { title: "Water heater permits", body: "## A\n\nWater heater permits: [details](https://example.org/info)." };
  assert.deepEqual(checkEditorialStandard({ article: a, site }).filter((i) => i.code === "citation-host"), []);
});

test("headings are not paragraphs", () => {
  assert.deepEqual(paragraphsOf("## H\n\nOne.\n\n### H3\n\nTwo."), ["One.", "Two."]);
});

test("editorialStandardError rejects malformed values, unknown keys and non-host entries", () => {
  assert.equal(editorialStandardError(undefined), null);
  assert.equal(editorialStandardError({ maxPromotionalShare: 0.2, citationHosts: [".gov", "www.archives.example"], brandTerms: ["XYZ"] }), null);
  assert.match(editorialStandardError({ maxPromotionalShare: 2 }), /between 0 and 1/);
  assert.match(editorialStandardError({ brandTerms: [""] }), /brandTerms/);
  assert.match(editorialStandardError({ brandTerms: [" Acme"] }), /brandTerms/);
  assert.match(editorialStandardError([]), /must be an object/);
  assert.match(editorialStandardError({ maxPromotionalShrae: 0.4 }), /unknown key\(s\) maxPromotionalShrae/);
  assert.match(editorialStandardError({ citationHosts: ["https://www.irs.gov"] }), /citationHosts/);
  assert.match(editorialStandardError({ citationHosts: ["irs.gov/forms"] }), /citationHosts/);
  assert.match(editorialStandardError({ competitorHosts: ["rival .com"] }), /competitorHosts/);
});

// A registration that is valid in every other respect, so a refusal can only come from the
// editorialStandard check. Asserted to pass first; removing the check fails the refusal cases.
const REGISTRABLE = {
  siteId: "exampleplumbing",
  domain: "www.exampleplumbing.com",
  laneKey: "blog-writer-exampleplumbing",
  repository: { owner: "o", name: "r" },
  blogPath: "/blog",
  keywordSource: { primary: "keywords/primary.csv" },
  contentContext: { audience: "homeowners", voice: "plain", prohibitedTerms: [] },
  imagePolicy: { required: true, provider: "pexels", queryHint: "water heater" },
  publicationEvidence: {
    contract: "PUBLICATION_CONTRACT_V1",
    indexSurface: { path: "/blog" },
    discoverySurface: { path: "/", mustLinkTo: "/blog" },
    sitemap: { path: "/sitemap.xml" },
    heroEvidence: { source: "rendered-markup", fallbackMarkers: ["basement-heater"] },
    applicability: {},
  },
  publication: {
    adapter: "github-repo-commit",
    workflowFile: "blog-writer-exampleplumbing-publish.yml",
    schedulePath: "blog-schedule.json",
    draftDir: ".siteclinic/automation/blog-writer-exampleplumbing/drafts",
  },
  credentials: { github: "GITHUB_TOKEN", pexels: "PEXELS_API_KEY" },
  monitorKey: "blog-writer-exampleplumbing",
};

test("registration refuses a malformed editorialStandard on an otherwise valid site", () => {
  assert.doesNotThrow(() => validateRegistration(REGISTRABLE), "the fixture must be registrable as given");
  assert.doesNotThrow(() => validateRegistration({
    ...REGISTRABLE, contentContext: { ...REGISTRABLE.contentContext, editorialStandard: { citationHosts: [".gov"] } },
  }));
  for (const bad of [{ allowPromotionalOpening: "yes" }, { maxPromotionalShrae: 0.4 }, { citationHosts: ["https://irs.gov"] }]) {
    assert.throws(
      () => validateRegistration({ ...REGISTRABLE, contentContext: { ...REGISTRABLE.contentContext, editorialStandard: bad } }),
      (e) => e instanceof RegistrationError && /editorialStandard/.test(e.message),
      JSON.stringify(bad),
    );
  }
});

test("the prompt separates checked link rules from advisory reader value", () => {
  const prompt = buildPrompt({
    site: SITE,
    keyword: "water heater rules",
    occurrence: "2026-12-10",
    history: NO_HISTORY,
    constraints: { titleMin: 20, titleMax: 70, metaMin: 70, metaMax: 160, bodyMinWords: 400, bodyMaxWords: 2500, minH2Count: 3 },
  });
  const links = prompt.indexOf("LINKS. Checked");
  const reader = prompt.indexOf("READER VALUE. Reviewed, not a rejection rule");
  assert.ok(links >= 0 && reader > links, "both blocks present, links first");
  assert.match(prompt.slice(links, reader), /external links may point only to: \.gov, \.mil/);
  assert.match(prompt.slice(links, reader), /\[text\]\(https:\/\/host\/path\)/);
  assert.match(prompt.slice(links, reader), /links to exampleplumbing\.com and its subdomains are always allowed/);
  assert.match(prompt.slice(reader), /deliver what the title promises/);
  assert.match(prompt.slice(reader), /never buy anything here/);
});

test("every blocking editorial code has a typed correction; advisory codes have none", () => {
  for (const code of ["link-form", "tracking-link", "competitor-link", "citation-host", "editorial-scan-limit"]) {
    assert.equal(typeof CORRECTION_INSTRUCTIONS[code], "function", code);
    assert.ok(CORRECTION_INSTRUCTIONS[code]({ code, detail: ["x"] }).length > 20, code);
  }
  for (const code of ["title-promise", "promotional-opening", "promotional-share"]) {
    assert.equal(CORRECTION_INSTRUCTIONS[code], undefined, `${code} is advisory and never repaired`);
  }
});

test("promotion: a neutral brand mention and a quoted call to action are not promotion", () => {
  const site = { ...SITE, contentContext: { ...SITE.contentContext, editorialStandard: { brandTerms: ["Avery Quill"] } } };
  const { brandPatterns } = resolveStandard(site);
  assert.equal(isPromotional("Avery Quill published the first edition of the code in 1990.", brandPatterns), false);
  assert.equal(isPromotional('A flyer that says "buy now" before a permit is issued is a warning sign.', brandPatterns), false);
  assert.equal(isPromotional("See the archive at https://www.exampleplumbing.com/blog/permits for older rules.", resolveStandard(SITE).brandPatterns), false);
  assert.equal(isPromotional("Avery Quill offers a free consultation for your project.", brandPatterns), true);
  assert.equal(isPromotional("Buy now while the rebate lasts.", brandPatterns), true);
  const a = {
    title: "Water heater code history",
    body: "## A\n\nAvery Quill published the first edition of the water heater code in 1990.\n\n" +
      'Water heater code history: a flyer that says "buy now" is a warning sign.\n\nWater heater code rules changed again in 2001.',
  };
  const codes = checkEditorialStandard({ article: a, site }).map((i) => i.code);
  assert.ok(!codes.includes("promotional-opening") && !codes.includes("promotional-share"), codes.join(","));
});

test("title-promise: words match at word starts, not inside unrelated words", () => {
  const a = { title: "Heat Cost Estimates", body: "## A\n\nThe tenant cheated on the costume estimate." };
  const issue = checkEditorialStandard({ article: a, site: SITE }).find((i) => i.code === "title-promise");
  assert.ok(issue, "heat and cost are not covered by cheated and costume");
  assert.deepEqual(issue.detail, ["heat", "cost"]);
});

test("title-promise: hyphenated terms match spaced and joined forms; three-letter terms count", () => {
  const xray = { title: "X-ray and T-cell basics", body: "## A\n\nAn X ray shows bone; a T cell is a lymphocyte." };
  assert.equal(checkEditorialStandard({ article: xray, site: SITE }).filter((i) => i.code === "title-promise").length, 0);
  const tax = { title: "Tax Law", body: "## A\n\nThis is about gardening and compost." };
  const issue = checkEditorialStandard({ article: tax, site: SITE }).find((i) => i.code === "title-promise");
  assert.ok(issue, "three-letter title words carry a promise");
  assert.deepEqual(issue.detail, ["tax", "law"]);
});

test("links: relative and uppercase accepted links are checked; protocol-relative and bare URLs are link-form", () => {
  const site = {
    ...SITE,
    contentContext: { ...SITE.contentContext, editorialStandard: { citationHosts: [".gov", "www.archives.example"], competitorHosts: ["rival.example"] } },
  };
  const body =
    "## A\n\nRead [our guide](/guide?utm_source=blog) and [theirs](HTTPS://Rival.Example/x?utm_campaign2=y). " +
    "The rule is at [records](https://records.gov), older copies at [archives](https://archives.example/1990) " +
    "and [ours](https://www.exampleplumbing.com/permits).";
  assert.deepEqual(linksOf(body), [
    "/guide?utm_source=blog", "HTTPS://Rival.Example/x?utm_campaign2=y", "https://records.gov",
    "https://archives.example/1990", "https://www.exampleplumbing.com/permits",
  ]);
  const issues = checkEditorialStandard({ article: { title: "Permits", body }, site }).map((i) => `${i.code}:${i.detail}`);
  assert.ok(issues.includes("tracking-link:/guide?utm_source=blog"), issues.join(" "));
  assert.ok(issues.includes("tracking-link:HTTPS://Rival.Example/x?utm_campaign2=y"), issues.join(" "));
  assert.ok(issues.includes("competitor-link:rival.example"), issues.join(" "));
  assert.ok(!issues.some((c) => c.startsWith("citation-host:records.gov")), issues.join(" "));
  assert.ok(!issues.some((c) => c.startsWith("citation-host:archives.example")), "a www. allowlist entry matches the bare host");
  assert.ok(!issues.some((c) => c.startsWith("link-form")), issues.join(" "));
  for (const bad of ["[theirs](//rival.example/guide)", "See https://records.gov for the rule.", "See www.records.gov today."]) {
    assert.ok(codesFor("Permits", bad, site).includes("link-form"), bad);
  }
});

test("repair prompts tolerate malformed issue details", () => {
  const weird = [{ toString: null }, Object.create(null), [{ toString: null }], undefined, Symbol("s")];
  for (const code of Object.keys(CORRECTION_INSTRUCTIONS)) {
    for (const detail of weird) {
      assert.doesNotThrow(() => CORRECTION_INSTRUCTIONS[code]({ code, detail }), `${code}`);
    }
  }
  const prompt = buildRepairPrompt({
    basePrompt: "BASE",
    previous: { title: "t", metaDescription: "m", imageQuery: "q", body: "b" },
    issues: [{ code: "link-form", detail: { toString: null } }, { code: "unknown-code", message: { toString: null } }],
  });
  assert.match(prompt, /LINK FORM: a link is not allowed/);
});

// ---- Independent review R02 of PR #70: reproduced cases, each pinned as a regression. ----

const PROBE_BASE = { domain: "averyquill.example", contentContext: { audience: "readers", voice: "plain", prohibitedTerms: [] } };
const codesFor = (title, body, site = PROBE_BASE) => checkEditorialStandard({ article: { title, body }, site }).map((i) => i.code);

test("R02 promotion: neutral attribution, a reader-addressed sentence and quoted or negated calls to action are not promotion", () => {
  assert.deepEqual(codesFor("Code", "In 1990, Avery Quill published a directory of public services."), []);
  assert.deepEqual(
    codesFor("Index", "You can find the index in the second edition of The Cedar Manual.", { ...PROBE_BASE, domain: "thecedarmanual.example" }),
    [],
  );
  assert.deepEqual(codesFor("Warning", "A flyer that says 'buy now' before a permit is issued is a warning sign."), []);
  assert.deepEqual(codesFor("Warning", "Never sign up for a service before checking the licensing register."), []);
  assert.deepEqual(codesFor("Warning", "Don't book a consultation before checking the licensing register."), []);
});

test("R02 promotion: the brand still promotes when it offers, sells or the site speaks", () => {
  const { brandPatterns } = resolveStandard(PROBE_BASE);
  assert.equal(isPromotional("Avery Quill offers a free consultation for every project.", brandPatterns), true);
  assert.equal(isPromotional("Avery Quill can help you file on time.", brandPatterns), true);
  assert.equal(isPromotional("At Avery Quill we review every return.", brandPatterns), true);
  assert.equal(isPromotional("Avery Quill is a licensed installer.", brandPatterns), true);
  assert.equal(isPromotional("Sign up before the deadline.", brandPatterns), true, "an unnegated call to action promotes");
  assert.equal(isPromotional("It's simple: book a consultation today.", brandPatterns), true, "an apostrophe is not a quotation");
});

const R02_SITE = {
  ...PROBE_BASE,
  contentContext: {
    ...PROBE_BASE.contentContext,
    editorialStandard: { citationHosts: [".gov", "www.archives.example"], competitorHosts: ["rival.example", "averyquill.example"] },
  },
};

test("R02/R03 links: every non-accepted link form is refused as link-form (locked table)", () => {
  // Acceptance list item 1 of the R03 reassessment. Each row: body, expected error codes (sorted,
  // advisories excluded). Adding a row is how a newly found rendered-link form is closed.
  const TABLE = [
    ["[Guide][source]\n\n[source]: /guide?utm_source=blog", ["link-form", "link-form"]],
    ["[Guide][source]\n\n[source]:\n  //rival.example/guide", ["link-form", "link-form"]],
    ["[Guide](/guide_(archive)?utm_source=blog)", ["link-form"]],
    ["[Guide](/archive_(v2_(final))?utm_source=blog)", ["link-form"]],
    ['<a href="/guide?section=1&amp;utm_source=blog">Guide</a>', ["link-form"]],
    ["<a href=//rival.example/guide>Guide</a>", ["link-form"]],
    ['<span data-href="#top">Guide</span>', ["link-form"]],
    ['[Rule](<https://notgov.com/x> "t")', ["link-form", "link-form", "link-form"]],
    ['[Rule](https://records.gov/x "title")', ["link-form", "link-form"]],
    ["[theirs](//rival.example/guide)", ["link-form"]],
    ["<https://rival.example/x>", ["link-form", "link-form"]],
    ["<help@rival.example>", ["link-form", "link-form"]],
    ["Write to help@rival.example for a copy.", ["link-form"]],
    ["Visit https&#58;//rival.example today.", ["link-form"]],
    ["[mail](mailto:help@records.gov)", ["link-form"]],
    ["[js](javascript:alert)", ["link-form"]],
    ["[Guide](HTTPS://RIVAL.EXAMPLE/x)", ["competitor-link"]],
    ["[Guide](/guide?section=1&amp;utm_source=blog)", ["tracking-link"]],
    // R04 (second review): HTML5 named references decode in a destination, so they are decoded
    // before the checks, and a destination that decodes to a different shape is refused.
    ["[Rival](/&sol;rival.example/guide)", ["link-form"]],
    ["[Rival](/&bsol;rival.example/guide)", ["link-form"]],
    ["[Rival](/&Tab;/rival.example/guide)", ["link-form"]],
    ["[Rival](/guide&unknownname;x)", ["link-form"]],
    // Names are case-sensitive: "&Colon;" is U+2237, not ":", so it stays undecoded and is refused.
    ["[Rival](/guide&Colon;x)", ["link-form"]],
    ["[Rival](/guide&#0;x)", ["link-form"]],
    ["[Guide](/guide&quest;utm_source=blog&amp;fbclid=abc)", ["tracking-link"]],
    ["[Guide](/guide?section=1&amp;utm&lowbar;source=blog)", ["tracking-link"]],
    ["[Guide](/guide&#x3F;utm_source=blog)", ["tracking-link"]],
    ["[Agency](https://records.gov/rule&quest;gclid=12345)", ["tracking-link"]],
    ["[Rival](https://rival&period;example/x)", ["competitor-link"]],
    ["[Rival](https://exampleplumbing.com&commat;rival.example/x)", ["competitor-link"]],
    // An italic GFM www autolink: "_" does not hide "www.".
    ["Compare _www.rival.example/promo?utm_source=blog_ carefully.", ["link-form"]],
    // R05: "<=" followed by a non-space opens an e-mail autolink ("=" and "`" are local-part characters),
    // so it ends the code exemption; each case renders anchors in CommonMark or GFM.
    ["<=`a@b.c> <a href=\"https://rival.example/?utm_source=blog\">Rival</a> `", ["link-form","link-form","link-form","link-form"]],
    ["<=`a@b.c> <https://rival.example/?utm_source=blog> `", ["link-form","link-form","link-form"]],
    ["<=`a@b.c> https://rival.example/?utm_source=blog `", ["link-form","link-form","link-form"]],
    ["<=`a@rival.example> `", ["link-form","link-form"]],
    // R05: a label never ends in "\\" (CommonMark reads "\\]" as text, so the interior is live prose).
    ["![`x`<javascript:alert(1)>\\](/ok)", ["link-form","link-form"]],
    ["![`x`<tel:+15551234567>\\](/ok)", ["link-form","link-form"]],
    ["![`x`<mailto:help@sub_1.rival.example>\\](/ok)", ["link-form","link-form","link-form"]],
    ["![`x`<a onclick=1>R</a>\\](/ok)", ["link-form","link-form"]],
    // R05: GFM extended autolinks allow "_" and "-" in labels and a one-character or digit last label.
    ["Compare www._sub.rival.example/promo?utm_source=blog carefully.", ["link-form"]],
    ["Compare www.-sub.rival.example/promo carefully.", ["link-form"]],
    ["www._sub.rival.example/` <a href=\"https://rival.example/\">R</a> `", ["link-form"]],
    ["Contact help@sub_1.rival.example for pricing.", ["link-form"]],
    ["Contact help@rival.x1 for pricing.", ["link-form"]],
    ["Contact help@rival.x for pricing.", ["link-form"]],
    // R05: a CR inside a label is a line ending, so the link spans two lines and is not accepted.
    ["[Line1\rLine2](/guide)", ["link-form"]],
    // R06: an angle-bracket autolink may contain an accepted-link shape; it outranks the inline link.
    ["<javascript:alert(1)//[](/ok)>", ["link-form"]],
    ["<javascript:alert(1)//![](/ok)>", ["link-form"]],
    ["<mailto:sales[](/ok)@rival.example>", ["link-form"]],
    ["<mailto:sales%40rival.example?[](/ok)>", ["link-form"]],
    ["<tel:+15551234567#[](/ok)>", ["link-form"]],
    ["<data:text/html;base64,PGh0bWw+[](/ok)>", ["link-form"]],
    ["<http:rival.example/[](/ok)>", ["link-form"]],
    // R06: pandoc's GFM reader links "www." after "." or "-".
    [".www.rival.example/promo?utm_source=blog", ["link-form"]],
    ["-www.rival.example/promo?utm_source=blog", ["link-form"]],
    // R07: the angle-autolink opener refuses whatever follows it, so a Unicode space or a character
    // reference that decodes to a space or "<" cannot end the match before the competitor host.
    ["<http:rival.example/a&#32;b?utm_source=blog>", ["link-form"]],
    ["<http:rival.example/a\u00a0b?utm_source=blog>", ["link-form"]],
    ["<http:rival.example/a\u2003b?utm_source=blog>", ["link-form"]],
    ["<http:rival.example/a&lt;b?utm_source=blog>", ["link-form"]],
    ["<http:rival.example/a&NewLine;b?utm_source=blog>", ["link-form"]],
    ["<sales&#32;team@rival.example>", ["link-form", "link-form"]],
    // R08 (mutation matrix): the e-mail form does not stop at a Unicode space; an opener written as a
    // character reference is still refused (a pipeline that decodes entities before rendering would
    // link it); an accepted link inside the opener cannot split it. An unclosed "<" is not an
    // autolink (R08 review F2), so only the bare-address form refuses the next row.
    ["<sales\u00a0team@rival.example>", ["link-form", "link-form"]],
    ["Write to <sales@rival.example for a quote.", ["link-form"]],
    ["&lt;javascript:alert(1)&gt;", ["link-form"]],
    ["<sales[](/ok)@rival.example>", ["link-form"]],
    // R08 review F1: a "[" after an odd run of backslashes is literal, so its destination is prose that
    // GFM autolinks (pandoc gfm links rival.example in each refused row; commonmark links nothing).
    ["\\[guide](/archive#https://rival.example/x?utm_source=blog)", ["link-form", "link-form"]],
    ["\\\\\\[guide](/archive/https://rival.example/x)", ["link-form", "link-form"]],
    ["\\[guide](/archive;www.rival.example/x)", ["link-form", "link-form"]],
    ["\\[guide](/;person@rival.example)", ["link-form", "link-form"]],
    // Literal link syntax that renders no link is refused like any other residual "](" (fail closed).
    ["!\\[a](/x)", ["link-form"]],
    // R08 review F2: the angle form follows CommonMark's grammar, which pandoc also links through DEL.
    ["<Note:Keep>", ["link-form"]],
    ["<y@t>", ["link-form"]],
    ["<http:rival.example/a\u007fb>", ["link-form"]],
    // A Unicode space inside an angle e-mail run does not end the run: CommonMark links none of these,
    // GFM links the ASCII address inside the brackets, and both the run and the address are refused.
    ["Write <sales@rival.example\u00a0x> today.", ["link-form", "link-form"]],
    ["Write <x@rival.example\u3000> today.", ["link-form", "link-form"]],
    // R08 controls: an even backslash run leaves an ordinary link (both readers link the relative
    // destination), "\\![" is a link after a literal "!", and prose with "<" that no reader links passes.
    ["\\\\[guide](/archive#https://rival.example/x?utm_source=blog)", []],
    ["\\![a](/x)", []],
    ["Some manuals print <Note: Keep this vent clear> beside the diagram.", []],
    ["The recovered label reads <Note: Keep the intake clear.", []],
    ["The formula is x<y@t while the valve is open.", []],
    ["The printed notation is &lt;Note: Check the fitting.", []],
    ["If a<b:c, use the larger value.", []],
    ["Read the value in <Water Heater Model> first.", []],
    ["<http:rival.example/a\t b>", []],
    // R07 controls: a genuine code span and a lone "<" beside accepted links still pass.
    ["Type `<http:rival.example/a b>` to see the raw form.", []],
    ["a<b and [Ours](https://averyquill.example/permits)", []],
    ["[Rule](https://records.gov/a&amp;b)", []],
    ["[Rule](https://records.gov/x)", []],
    ["![Chart](/images/chart.png)", []],
    ["[Ours](/permits)", []],
  ];
  for (const [body, expected] of TABLE) {
    const errors = checkEditorialStandard({ article: { title: "Code", body }, site: R02_SITE })
      .filter((f) => f.severity === "error").map((f) => f.code).sort();
    assert.deepEqual(errors, expected, body);
    const refused = expected.includes("link-form");
    // Through the shared validator on an otherwise valid article: ok follows the link rules alone.
    const full = { ...APPROVED_SHAPE, body: `${APPROVED_SHAPE.body}\n\n${body}\n\nThose are the sources for this guide.` };
    const v = validateArticle({ article: full, site: R02_SITE, history: NO_HISTORY });
    assert.equal(v.ok, expected.length === 0, `${body} -> ${v.issues.map((i) => i.code)}`);
    assert.equal(v.issues.some((i) => i.code === "link-form"), refused, `${body} -> ${v.issues.map((i) => i.code)}`);
  }
});

test("R02 links: the site's own host keeps precedence over its own competitor entry", () => {
  // The checker keeps precedence; registration now refuses such an entry outright (see below).
  for (const body of [
    "[Ours](https://www.averyquill.example/permits)",
    "[Help](https://support.averyquill.example/x)",
    "[Ours](/permits)",
  ]) {
    assert.deepEqual(checkEditorialStandard({ article: { title: "Code", body }, site: R02_SITE }), [], body);
  }
});

test("R02 title coverage: unrelated words sharing a prefix do not cover a title term", () => {
  const issue = checkEditorialStandard({ article: { title: "Contractual Constraints", body: "A contractor oversaw construction." }, site: PROBE_BASE })
    .find((i) => i.code === "title-promise");
  assert.ok(issue, "contractor/construction do not cover contractual/constraints");
  assert.deepEqual(issue.detail, ["contractual", "constraints"]);
});

test("R02 title coverage: a title word only inside a link destination is not covered", () => {
  const issue = checkEditorialStandard({ article: { title: "Tax Law", body: "Read the gardening guide [here](https://records.gov/tax/law)." }, site: PROBE_BASE })
    .find((i) => i.code === "title-promise");
  assert.ok(issue, "reader-visible text must carry the title");
  assert.deepEqual(issue.detail, ["tax", "law"]);
  const ref = checkEditorialStandard({ article: { title: "Tax Law", body: "Gardening [guide][g].\n\n[g]: https://records.gov/tax/law" }, site: PROBE_BASE });
  assert.ok(ref.some((i) => i.code === "title-promise"), "nor inside a reference definition");
  const next = checkEditorialStandard({ article: { title: "Tax Law", body: "Gardening [guide][g].\n\n[g]:\n   /tax/law" }, site: PROBE_BASE });
  assert.ok(next.some((i) => i.code === "title-promise"), "nor inside a next-line reference destination (R03)");
  const spaced = checkEditorialStandard({ article: { title: "Tax Law", body: "Gardening [here]( /tax/law)." }, site: PROBE_BASE });
  assert.ok(spaced.some((i) => i.code === "title-promise"), "nor inside a destination with a leading space (R03)");
});

test("R02 title coverage: plural and singular forms cover each other", () => {
  assert.deepEqual(codesFor("Taxes and Policies", "The tax depends on the local policy."), []);
  assert.deepEqual(codesFor("Tax Policy", "Taxes depend on local policies."), []);
  assert.equal(stem("violations"), stem("violation"));
  assert.notEqual(stem("contractual"), stem("contractor"));
  assert.notEqual(stem("costume"), stem("cost"));
});

test("R02 prompt: the link and reader-value lines describe the site's declared policy, not the defaults", () => {
  const relaxed = {
    ...PROBE_BASE,
    contentContext: {
      ...PROBE_BASE.contentContext,
      editorialStandard: { brandTerms: ["Avery Quill"], allowPromotionalOpening: true, maxPromotionalShare: 1, minTitleCoverage: 0, citationHosts: [], competitorHosts: ["rival.example"] },
    },
  };
  const links = linkPolicyLines(relaxed).join("\n");
  const reader = readerValueLines(relaxed).join("\n");
  assert.doesNotMatch(links, /cite (?:authoritative )?primary sources/, "no external links are allowed, so none may be requested");
  assert.match(links, /no other external links/);
  assert.match(links, /never link to: rival\.example/);
  assert.doesNotMatch(reader, /open with the answer/, "a promotional opening is allowed on this site");
  assert.doesNotMatch(reader, /at most briefly|do not promote/, "promotion share is not limited on this site");
  assert.doesNotMatch(reader, /title promises/, "title coverage is not reviewed on this site");

  const defaults = { ...PROBE_BASE, contentContext: { ...PROBE_BASE.contentContext } };
  assert.match(linkPolicyLines(defaults).join("\n"), /cite authoritative primary sources/);
  assert.match(readerValueLines(defaults).join("\n"), /open with the answer/);
  assert.match(readerValueLines(defaults).join("\n"), /at most 25% of paragraphs/);
  assert.match(readerValueLines(defaults).join("\n"), /title promises/);
  assert.match(readerValueLines({ ...PROBE_BASE, contentContext: { ...PROBE_BASE.contentContext, editorialStandard: { maxPromotionalShare: 0 } } }).join("\n"), /do not promote/);
});

// ---------------------------------------------------------------------------------------------
// R03 reassessment of PR #70: acceptance items 2-4. Reader-value checks are advisory: they are
// reported with the draft and never decide `ok`. The rows marked LIMIT are known limits of a
// word-list judgement, pinned so a change in behaviour is visible; they are not targets to chase.
// ---------------------------------------------------------------------------------------------

const ADVISORY_SITE = {
  ...PROBE_BASE,
  contentContext: { ...PROBE_BASE.contentContext, editorialStandard: { brandTerms: ["Avery Quill"] } },
};
const SILENT_SITE = {
  ...PROBE_BASE,
  contentContext: {
    ...PROBE_BASE.contentContext,
    editorialStandard: { brandTerms: ["Avery Quill"], allowPromotionalOpening: true, maxPromotionalShare: 1, minTitleCoverage: 0 },
  },
};

test("R03 advisories: locked promotion and title table; advisories never change ok or issues", () => {
  const TABLE = [
    // [title, body, expected advisory codes]
    ["Code", "Avery Quill offers the best permit help. Sign up today.", ["promotional-opening", "promotional-share"]],
    ["Code", "The code changed in 2026.\n\nBuy\nnow from the county.", ["promotional-share"]], // soft line break
    ["Code", "The code changed in 2026. It covers tanks.\n\nNot only sign up today, also read the rule.", ["promotional-share"]],
    ["Water Heater Permit Rules", "Gardening tips for spring planting and soil care.", ["title-promise"]],
    ["Water Heater Permit Rules", "Water heater permit rules changed. The water heater permit now covers new rules.", []],
    ["County Battery Permit", "The count went up. A batter may apply for a permit.", ["title-promise"]], // count/batter cover nothing
    ["Heater Permit 2026", "Heater rules apply in 20. 26 counties.", ["title-promise"]], // "20. 26" is not 2026
    // LIMIT: an offer phrased outside the word lists is not seen.
    ["Code", "The code changed in 2026.\n\nAvery Quill can file it for you. Get started now.", []],
    // LIMIT: a neutral archive mention with "our" reads as the site speaking.
    ["Code", "The code changed in 2026.\n\nIn our archive, Avery Quill lists every permit.", ["promotional-share"]],
    // LIMIT: a public-service call to action reads as selling.
    ["Code", "The code changed in 2026.\n\nSign up for county emergency alerts.", ["promotional-share"]],
    // LIMIT: one-ending stems do not relate irregular forms ("ran"/"running", "swam"/"swimming").
    ["Running and Swimming Permits", "Pools need permits. Anyone who ran or swam there must register; permits are issued by the county.", ["title-promise"]],
    // LIMIT (R08): the 256-character negation slice can start inside a word, so "Unnever" at exactly
    // that distance reads as "never"; one space fewer or more and the call to action is advised.
    ["Code", "The code changed in 2026.\n\nUnnever" + " ".repeat(250) + " sign up today.", []],
    ["Code", "The code changed in 2026.\n\nUnnever" + " ".repeat(251) + " sign up today.", ["promotional-share"]],
    // LIMIT: code spans are scanned as text.
    ["Code", "The code changed in 2026, so check the rule.\n\n`Avery Quill can file it; sign up today`", ["promotional-share"]],
  ];
  for (const [title, body, expected] of TABLE) {
    const findings = checkEditorialStandard({ article: { title, body }, site: ADVISORY_SITE });
    assert.deepEqual(findings.map((f) => f.code).sort(), [...expected].sort(), `${title} | ${body}`);
    assert.ok(findings.every((f) => f.severity === "advisory"), `${title} | ${body}`);
    const article = { ...APPROVED_SHAPE, title, body };
    const reported = validateArticle({ article, site: ADVISORY_SITE, history: NO_HISTORY });
    const silent = validateArticle({ article, site: SILENT_SITE, history: NO_HISTORY });
    assert.equal(reported.ok, silent.ok, `${title} | ${body}`);
    assert.deepEqual(reported.issues, silent.issues, `${title} | ${body}`);
    assert.deepEqual(reported.warnings.map((w) => w.code).sort(), [...expected].sort(), `${title} | ${body}`);
  }
});

test("R03 prompt and policy agree for every combination of the five settings (180 cases)", () => {
  const constraints = { titleMin: 20, titleMax: 70, metaMin: 70, metaMax: 160, bodyMinWords: 400, bodyMaxWords: 2500, minH2Count: 3 };
  const errorsFor = (site, body) => checkEditorialStandard({ article: { title: "Water heater permits", body }, site })
    .filter((f) => f.severity === "error").map((f) => f.code);
  let cases = 0;
  for (const share of [0, 0.25, 0.5, 0.999, 1]) {
    for (const opening of [false, true]) {
      for (const coverage of [0, 0.6, 1]) {
        for (const citations of [null, [], [".gov"]]) {
          for (const competitors of [[], ["rival.example"]]) {
            cases += 1;
            const editorialStandard = { maxPromotionalShare: share, allowPromotionalOpening: opening, minTitleCoverage: coverage, competitorHosts: competitors };
            if (citations !== null) editorialStandard.citationHosts = citations;
            assert.equal(editorialStandardError(editorialStandard, SITE.domain), null, JSON.stringify(editorialStandard));
            const site = { ...SITE, contentContext: { ...SITE.contentContext, editorialStandard } };
            const label = JSON.stringify(editorialStandard);
            const prompt = buildPrompt({ site, keyword: "water heater rules", occurrence: "2026-12-10", history: NO_HISTORY, constraints });
            const at = prompt.indexOf("LINKS. Checked");
            const rv = prompt.indexOf("READER VALUE. Reviewed, not a rejection rule");
            assert.ok(at >= 0 && rv > at, label);
            const links = prompt.slice(at, rv);
            const reader = prompt.slice(rv);

            // Own host: accepted, and the prompt says so.
            assert.deepEqual(errorsFor(site, "[Ours](https://www.exampleplumbing.com/x) and [help](/help)."), [], label);
            assert.match(links, /links to exampleplumbing\.com and its subdomains are always allowed/, label);

            // Citation policy.
            const listed = errorsFor(site, "[Rule](https://records.gov/x).");
            const unlisted = errorsFor(site, "[Blog](https://example.org/x).");
            if (citations === null) {
              assert.deepEqual(listed, [], label);
              assert.deepEqual(unlisted, [], label);
              assert.match(links, /cite authoritative primary sources/, label);
            } else if (citations.length === 0) {
              assert.deepEqual(listed, ["citation-host"], label);
              assert.deepEqual(unlisted, ["citation-host"], label);
              assert.match(links, /no other external links/, label);
              assert.doesNotMatch(links, /cite (?:authoritative )?primary sources/, label);
            } else {
              assert.deepEqual(listed, [], label);
              assert.deepEqual(unlisted, ["citation-host"], label);
              assert.match(links, /external links may point only to: \.gov/, label);
            }

            // Competitor policy: refused, listed, and never also a citation finding.
            const rival = errorsFor(site, "[Rival](https://rival.example/x).");
            if (competitors.length > 0) {
              assert.deepEqual(rival, ["competitor-link"], label);
              assert.match(links, /never link to: rival\.example/, label);
            } else {
              assert.ok(!rival.includes("competitor-link"), label);
              assert.doesNotMatch(links, /never link to/, label);
            }
            assert.doesNotMatch(links, /never link to:[^\n]*\.gov/, label);

            // Reader value: advisory text only in its own block, matching the declared values.
            if (share === 0) assert.match(reader, /do not promote/, label);
            else if (share >= 1) assert.doesNotMatch(reader, /at most briefly|do not promote/, label);
            else assert.match(reader, new RegExp(`at most ${Math.floor(share * 100)}% of paragraphs`), label);
            if (opening) assert.doesNotMatch(reader, /open with the answer/, label);
            else assert.match(reader, /open with the answer/, label);
            if (coverage > 0) assert.match(reader, /title promises/, label);
            else assert.doesNotMatch(reader, /title promises/, label);
            assert.doesNotMatch(links, /promot|title promises|open with the answer/i, label);
            assert.doesNotMatch(reader, /tracking|never link to/i, label);
          }
        }
      }
    }
  }
  assert.equal(cases, 180);
});

test("R03 registration refuses competitor entries that overlap the site's own host and citations inside a competitor", () => {
  const withStandard = (editorialStandard) => ({ ...REGISTRABLE, contentContext: { ...REGISTRABLE.contentContext, editorialStandard } });
  const own = normalizeTestHost(REGISTRABLE.domain);
  for (const bad of [
    { competitorHosts: [own] },
    { competitorHosts: [`www.${own}`] },
    { competitorHosts: [`shop.${own}`] },
    { competitorHosts: [`.${own.split(".").slice(-1)[0]}`] },
    { competitorHosts: ["rival.example"], citationHosts: ["docs.rival.example"] },
  ]) {
    assert.throws(() => validateRegistration(withStandard(bad)), RegistrationError, JSON.stringify(bad));
  }
  // A competitor inside an allowed citation suffix narrows it; that is allowed.
  assert.doesNotThrow(() => validateRegistration(withStandard({ competitorHosts: ["records.gov"], citationHosts: [".gov"] })));
});

function normalizeTestHost(domain) {
  return String(domain).toLowerCase().replace(/^www\./, "");
}

test("R03 scan limit: an over-cap body is refused without being scanned; a body at the cap is scanned", () => {
  const site = { ...PROBE_BASE };
  const over = checkEditorialStandard({ article: { title: "Water Heater Permit", body: "a".repeat(MAX_EDITORIAL_SCAN_CHARS + 1) }, site });
  assert.deepEqual(over.map((f) => [f.code, f.severity]), [["editorial-scan-limit", "error"]]);
  const at = checkEditorialStandard({ article: { title: "Water Heater Permit", body: "a ".repeat(MAX_EDITORIAL_SCAN_CHARS / 2) }, site });
  assert.ok(!at.some((f) => f.code === "editorial-scan-limit"));
});

test("R03 timing: pathological link punctuation is checked in linear time", () => {
  const site = { ...PROBE_BASE };
  const best = (body) => {
    let ms = Infinity;
    for (let i = 0; i < 5; i += 1) {
      const t = performance.now();
      checkEditorialStandard({ article: { title: "Water Heater Permit", body }, site });
      ms = Math.min(ms, performance.now() - t);
    }
    return ms;
  };
  assert.ok(best("<".repeat(8192)) < 10, "8,192 '<' under 10 ms");
  // R06: long runs with no delimiter ("a", "a-") and an e-mail local part that never finds a host.
  for (const unit of ["<", "[", "](", "<a", "[x](", "href=", "`", "``x`", "```\n", "`a`\n\n", "a", "a-", "_."]) {
    const small = best(unit.repeat(Math.ceil(8192 / unit.length)));
    const large = best(unit.repeat(Math.ceil(32768 / unit.length)));
    // Four times the input: linear stays near 4x; quadratic would be near 16x.
    assert.ok(large < Math.max(small * 10, 5), `${unit}: ${small.toFixed(2)} ms -> ${large.toFixed(2)} ms`);
  }
  // R06: the CHANGELOG bound holds at the scan cap on the runs that were quadratic.
  for (const body of ["a".repeat(200_000), "a-".repeat(100_000), `a@${"_.".repeat(99_998)}_`]) {
    assert.ok(best(body) < 250, `${body.slice(0, 4)}... at ${body.length} chars`);
    for (const fn of [parseLinks, visibleText]) {
      const t = performance.now();
      fn(body);
      assert.ok(performance.now() - t < 100, `${fn.name} on ${body.slice(0, 4)}...`);
    }
  }
});

test("R08 trims and windows: quotes and hyphens are trimmed at both ends; a negation two words back still counts", () => {
  // Body side: a leading or trailing quote or hyphen is not part of the word.
  const stems = bodyStems("'Permits' and contractors' rules for -inspections-");
  for (const term of ["permits", "contractors", "inspections"]) assert.ok(termCovered(term, stems), term);
  assert.deepEqual([...stems].filter((s) => /['-]/.test(s)), []);
  // Title side: quoted and possessive title words are covered by the plain words in the body.
  const article = { title: "'Permits' Contractors' -Inspections-", body: "Permits, contractors and inspections are covered here." };
  const codes = checkEditorialStandard({ article, site: R02_SITE }).map((f) => f.code);
  assert.ok(!codes.includes("title-promise"), codes.join(","));
  // The negation window reaches back past two ordinary words (more than 12 characters).
  const { brandPatterns } = resolveStandard(R02_SITE);
  assert.equal(isPromotional("Never casually sign up for a card you cannot pay off.", brandPatterns), false);
  assert.equal(isPromotional("Casually sign up for a card you cannot pay off.", brandPatterns), true, "control: unnegated");
});

test("R08 trims are observable: a trimmed title fragment is too short to be a term; a trimmed body word can join", () => {
  // stem() drops every quote and hyphen, so the trim shows only where the UNSTEMMED word is read:
  // the title filter (length >= 3, stopwords) and the alphabetic test before body words are joined.
  const body = "Permits are covered here.";
  const promise = (title, b = body) =>
    checkEditorialStandard({ article: { title, body: b }, site: R02_SITE }).map((f) => f.code).includes("title-promise");
  // Trailing: "ab-" trims to "ab" (two letters), which is not a title term.
  assert.equal(promise("Permits ab- cd- ef-"), false, "trailing hyphen trimmed");
  assert.equal(promise("Permits ab' cd' ef'"), false, "trailing quote trimmed");
  assert.equal(promise("Permits abx cdx efx"), true, "control: three-letter terms the body lacks do trigger");
  // Leading: "'ab" and "-ab" trim the same way.
  assert.equal(promise("Permits 'ab 'cd 'ef"), false, "leading quote trimmed");
  assert.equal(promise("Permits -ab -cd -ef"), false, "leading hyphen trimmed");
  // Body join: "'e commerce" joins to "ecommerce" only once the leading quote is trimmed.
  const stems = bodyStems("Read about 'e commerce today.");
  assert.ok(termCovered("ecommerce", stems), "leading-quote word joined");
  assert.ok(termCovered("ecommerce", bodyStems("Read about e commerce today.")), "control: plain join");
  assert.ok(!termCovered("ecommerce", bodyStems("Read about e. commerce today.")), "control: no join across punctuation");
});

test("R07 timing: title cleanup and brand matching scale linearly through validateArticle", () => {
  const best = ([title, body]) => {
    let ms = Infinity;
    for (let i = 0; i < 3; i += 1) {
      const t = performance.now();
      const article = { ...APPROVED_SHAPE, title: title ?? APPROVED_SHAPE.title, body: `${APPROVED_SHAPE.body}\n\n${body}` };
      const v = validateArticle({ article, site: R02_SITE, history: NO_HISTORY });
      ms = Math.min(ms, performance.now() - t);
      assert.ok(Array.isArray(v.warnings));
    }
    return ms;
  };
  // A pasted identifier "a----...b": the trailing-token trim retried from every hyphen (R07 F2).
  // A long sentence of brand hits: the selling cue was rescanned per hit (R07 F2).
  // A sentence of negated calls to action: the negation was re-read from the sentence start per match.
  const inputs = {
    "hyphen run in the title": (n) => [`Water Heater a${"-".repeat(n)}b`, "Water heaters need permits."],
    "hyphen run in the body": (n) => [null, `Identifier a${"-".repeat(n)}b appears here.`],
    "brand hits in one sentence": (n) => [null, `${"averyquill ".repeat(Math.ceil(n / 11))}today.`],
    "negated calls to action": (n) => [null, `${"don't sign up, ".repeat(Math.ceil(n / 15))}then read on.`],
  };
  for (const [name, make] of Object.entries(inputs)) {
    const small = best(make(16_000));
    const large = best(make(64_000));
    // Four times the input: linear stays near 4x; quadratic would be near 16x.
    assert.ok(large < Math.max(small * 10, 20), `${name}: ${small.toFixed(1)} ms -> ${large.toFixed(1)} ms`);
    assert.ok(large < 250, `${name} at 64k: ${large.toFixed(1)} ms`);
  }
});

test("R03 parseLinks: accepted links keep their destination; every refusal names its form", () => {
  const { links, refused } = parseLinks("See [the rule](https://records.gov/x), [ours](/p) and www.rival.example.");
  assert.deepEqual(links.map((l) => [l.text, l.destination]), [["the rule", "https://records.gov/x"], ["ours", "/p"]]);
  assert.deepEqual(refused.map((r) => r.form), ["bare URL"]);
});

test("R03 validateArticle always returns a warnings array, including on a missing-field refusal", () => {
  const result = validateArticle({ article: { title: "x" }, site: SITE, history: NO_HISTORY });
  assert.equal(result.ok, false);
  assert.deepEqual(result.warnings, []);
});

test("R03 linkPolicyLines never forbids the site's own host, even for a config that skipped registration", () => {
  const site = { ...SITE, contentContext: { ...SITE.contentContext, editorialStandard: { competitorHosts: ["rival.example", "www.exampleplumbing.com", "shop.exampleplumbing.com"] } } };
  const lines = linkPolicyLines(site).join("\n");
  assert.match(lines, /never link to: rival\.example$/m);
  assert.doesNotMatch(lines, /never link to:[^\n]*exampleplumbing/);
});

// R04 of PR #70: the estate audit refused published technical articles for an HTML example in a
// fenced html block and a "curl https://..." code span. Code is shown as text, so the HTML,
// autolink, bare-URL and e-mail checks skip it. Link syntax is still checked inside code, because
// every estate renderer turns [text](url) into a link inside a code span too. Each row: body, the
// refused forms, the accepted destinations.
const R04_CODE_TABLE = [
  ["fenced HTML example", "Use this:\n\n```html\n<a href=\"/guide\">Read more</a>\n```\n\nThen test it.", [], []],
  ["tilde fence, URL", "~~~\ncurl -sSI https://rival.example/\n~~~", [], []],
  ["code span URL", "Run `curl -sSI https://rival.example/` first.", [], []],
  ["code span e-mail", "Type `name@example.com` in the field.", [], []],
  ["code span www", "Compare `www.example.com` with `example.com`.", [], []],
  ["double-backtick span", "The ``a ` https://rival.example`` call.", [], []],
  ["link syntax inside code is still a link", "Write `[guide](https://rival.example/x)` like this.", [], ["https://rival.example/x"]],
  ["refused link syntax inside code", "Not `[guide][ref]` either.", ["inline or reference link"], []],
  ["prose URL", "Visit https://rival.example/ today.", ["bare URL"], []],
  ["prose e-mail", "Type name@example.com in the field.", ["e-mail address"], []],
  ["prose www", "Compare www.example.com with example.com.", ["bare URL"], []],
  ["unclosed backtick", "A ` then https://rival.example/", ["bare URL"], []],
  ["span across a blank line is not a span", "A `b\n\nhttps://rival.example c` d", ["bare URL"], []],
  ["escaped backtick: paragraph checked as prose", "\\`x `https://rival.example`", ["bare URL"], []],
  // CommonMark: the escaped backtick is literal, the last one has no partner, the URL is prose.
  // Pairing the two backticks naively would hide it.
  ["escaped backtick is not an opener", "\\`https://rival.example`", ["bare URL"], []],
  // A span whose backticks are on two lines is not exempt (R04, second review: a list item,
  // heading or block quote between them changes the pairing), so the URL is checked as prose.
  ["span across lines is prose", "a `b\n[](/p)\nhttps://rival.example c` d", ["bare URL"], ["/p"]],
  ["span pairing read from the original text", "`[`](/p) https://rival.example `", ["bare URL"], ["/p"]],
  // An unclosed fence is prose, not code to the end of the body (R04, second review).
  ["unclosed fence is prose", "```\n<a href=x>", ["HTML link"], []],
  ["shorter closing fence does not close", "````\n```\nhttps://rival.example\n````\nok", [], []],
  ["four-space fence is not a fence", "    ```\nhttps://rival.example", ["bare URL"], []],
  ["fence of the other character does not close", "```\nx\n~~~\n<a href=x>\n```\nhttps://rival.example", ["bare URL"], []],
  ["backtick in a backtick fence info string: inline code", "```js`\nhttps://rival.example", ["bare URL"], []],
  // R04 (second review): every reproduced fail-open of the code exemption, then the valid cases.
  ["CRLF: blank lines end the paragraph", "Note `one.\r\n\r\n<a href=\"https://rival.example/\">Rival</a>\r\n\r\nNote `two.", ["HTML link", "bare URL"], []],
  ["CRLF closing fence closes", "```\nx\n```\r\n<a href=\"https://rival.example/\">Rival</a>", ["HTML link", "bare URL"], []],
  ["CRLF fenced HTML example is code", "```html\r\n<a href=\"/guide\">Read more</a>\r\n```", [], []],
  ["lone CR ends a line", "Note `one.\r\r<https://rival.example/>\r\rNote `two.", ["angle-bracket autolink", "bare URL"], []],
  ["list items between backticks", "- Check `item one\n- Visit <a href=\"https://rival.example/\">Rival</a> or <https://rival.example/?utm_source=blog>\n- Check `item three`", ["HTML link", "angle-bracket autolink", "bare URL"], []],
  ["heading between backticks", "Note `alpha\n### Details\n<a href=\"https://rival.example/\">Rival</a>\nNote `beta`", ["HTML link", "bare URL"], []],
  ["thematic break between backticks", "Note `alpha\n---\n<https://rival.example/>\nNote `beta`", ["angle-bracket autolink", "bare URL"], []],
  ["indented fence lines", "    ```\n<https://rival.example/>\n    ```", ["angle-bracket autolink", "bare URL"], []],
  ["block quote fence", "> ```\n> code\n<a href=\"https://rival.example/\">Rival</a>\n> ```", ["HTML link", "bare URL"], []],
  ["list item fence ends at the dedent", "- Example:\n  ```\n  code\n\n<a href=\"https://rival.example/\">Rival</a>", ["HTML link", "bare URL"], []],
  ["fence inside an HTML comment", "<!--\n```\n-->\n<a href=\"https://rival.example/\">Rival</a>", ["HTML link", "bare URL"], []],
  ["HTML attribute holds the first backtick", "<span title=\"`\"><a href=\"https://rival.example/?utm_source=blog\">Rival</a></span> `", ["HTML link", "bare URL"], []],
  ["HTML comment holds the first backtick", "<!-- ` --><a href=\"https://rival.example/\">Rival</a> and <https://rival.example/x> `", ["HTML link", "angle-bracket autolink", "bare URL"], []],
  ["table cell boundary cuts the span", "| a `b | <a href=\"https://rival.example/\">R</a> ` |", ["HTML link", "bare URL"], []],
  ["markup before a fence ends the exemption", "<div>\n\n```\n<a href=\"https://rival.example/\">R</a>\n```", ["HTML link", "bare URL"], []],
  ["HTML inside a span is code", "Use `<a href=\"https://rival.example/\">` here.", [], []],
  ["comparison operators are not markup", "If a < b and c <= d, run `curl https://rival.example/`.", [], []],
  ["code before markup stays code", "Run `curl https://rival.example/` first.\n\n<b>Note</b> then.", [], []],
  ["code after markup is prose", "<b>Note</b> then run `curl https://rival.example/` first.", ["bare URL"], []],
  // A fence that does not open in column 0 ends the exemption: here the column-0 line closes the
  // indented fence, so the HTML is prose in CommonMark, and the last line opens an unclosed fence.
  ["indented fence closed by a column-0 fence", "  ```\n```\n<a href=\"https://rival.example/\">Rival</a>\n```", ["HTML link", "bare URL"], []],
  ["list item fence closed after the list ends", "- Example:\n  ```\n  code\n\n<a href=\"https://rival.example/\">Rival</a>\n  ```", ["HTML link", "bare URL"], []],
  ["closed fence with a backtick in its info string is not a fence", "```js`\nhttps://rival.example\n```", ["bare URL"], []],
  // R05: an image label keeps its column, so code after an image is still code.
  // Label text is checked like prose ("![see https://x](/p)" is refused); after a code span in an
  // image label it still is, because the label keeps its column.
  ["image label text after a code span", "![`x`www.rival.example](/ok)", ["bare URL"], ["/ok"]],
  ["image before a code span", "![Chart](/images/chart.png) and `curl https://rival.example/`", [], ["/images/chart.png"]],
  // R05: code ranges come from the text, not the residue. "~~~" in an accepted destination is a
  // fence-like line in the text, so the exemption ends there and the URL is checked as prose.
  ["fence-like destination ends the exemption", "See [a](/~~~) then `curl https://rival.example/`.", ["bare URL"], ["/~~~"]],
  ["comparison then an e-mail autolink", "If a <= b, mail <=`a@b.c> `", ["angle-bracket autolink", "e-mail address"], []],
  ["each paragraph pairs its own spans", "Run `curl https://rival.example/` first.\n\nThen type `x`.", [], []],
  // Known limit, failing closed: two lines with backticks in one paragraph are checked as prose.
  ["two lines with backticks: checked as prose", "Run `curl https://rival.example/` first.\nThen type `x`.", ["bare URL"], []],
];

test("R04 code: HTML, autolink, URL and e-mail examples in code are text; link syntax in code is still checked", () => {
  for (const [name, body, forms, dests] of R04_CODE_TABLE) {
    const { links, refused } = parseLinks(body);
    assert.deepEqual(refused.map((r) => r.form), forms, name);
    assert.deepEqual(links.map((l) => l.destination), dests, name);
  }
});

test("R04 code: a competitor link written inside a code span is still refused", () => {
  const site = { ...PROBE_BASE };
  const body = "Write `[guide](https://rival.example/x)` like this.";
  const comp = { ...site, contentContext: { ...site.contentContext, editorialStandard: { ...site.contentContext.editorialStandard, competitorHosts: ["rival.example"] } } };
  const codes = checkEditorialStandard({ article: { title: "Water Heater Permit", body }, site: comp }).map((f) => f.code);
  assert.ok(codes.includes("competitor-link"), codes.join(","));
});

test("R04 codeRanges: ranges are ordered, disjoint and inside the text", () => {
  const body = "a `x` b\n\n```\ny\n```\n`z` ``w``";
  const ranges = codeRanges(body);
  let last = 0;
  for (const [s, e] of ranges) {
    assert.ok(s >= last && e > s && e <= body.length, JSON.stringify(ranges));
    last = e;
  }
  assert.deepEqual(ranges.map(([s, e]) => body.slice(s, e)), ["`x`", "```", "y", "```", "`z`", "``w``"]);
});

test("R05 codeRanges: a lone CR and a CRLF end a line", () => {
  for (const nl of ["\r", "\r\n"]) {
    const body = ["```", "<a>", "```", "x `y`"].join(nl);
    assert.deepEqual(codeRanges(body).map(([s, e]) => body.slice(s, e)), ["```", "<a>", "```", "`y`"], JSON.stringify(nl));
  }
});
