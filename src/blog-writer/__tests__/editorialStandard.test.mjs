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
import { buildPrompt, buildRepairPrompt, CORRECTION_INSTRUCTIONS, readerValueLines } from "../generator.js";
import {
  brandPattern,
  brandTermsFor,
  checkEditorialStandard,
  DEFAULT_MAX_PROMOTIONAL_SHARE,
  editorialStandardError,
  isPromotional,
  linksOf,
  paragraphsOf,
  resolveStandard,
  stem,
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
      "See https://www.energy.gov/example-rule for the rule.",
    ...Array.from({ length: 14 }, (_, i) =>
      filler(i % 2 ? "the new tank limits for water heaters" : "the new heat pump limits for water heaters")),
  ],
});

test("REGRESSION (denied 2026-12-10): a draft that opens with the brand and half-promotes fails", () => {
  const codes = validateArticle({ article: DENIED_SHAPE, site: SITE, history: NO_HISTORY }).issues.map((i) => i.code);
  assert.ok(codes.includes("promotional-opening"), codes.join(","));
  assert.ok(codes.includes("promotional-share"), codes.join(","));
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
  const issues = checkEditorialStandard({ article: APPROVED_SHAPE, site: SITE });
  assert.deepEqual(issues, []);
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
      "## A\n\nWater heater permits are covered at https://www.energy.gov/x?utm_source=blog and " +
      "https://rivalplumbing.com/guide and https://example.org/info. Our own page https://www.exampleplumbing.com/permits is fine.",
  };
  const codes = checkEditorialStandard({ article: a, site }).map((i) => `${i.code}:${i.detail}`);
  assert.ok(codes.includes("tracking-link:https://www.energy.gov/x?utm_source=blog"), codes.join(" "));
  assert.ok(codes.includes("competitor-link:rivalplumbing.com"), codes.join(" "));
  assert.ok(codes.includes("citation-host:example.org"), codes.join(" "));
  assert.ok(!codes.some((c) => c.endsWith("exampleplumbing.com")), "the site's own host is always allowed");
});

test("a site that declares no citation hosts may cite any non-competitor source", () => {
  const site = { ...SITE, contentContext: { ...SITE.contentContext, editorialStandard: undefined } };
  const a = { title: "Water heater permits", body: "## A\n\nWater heater permits: https://example.org/info." };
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

test("the prompt asks for reader value and the declared citation hosts", () => {
  const prompt = buildPrompt({
    site: SITE,
    keyword: "water heater rules",
    occurrence: "2026-12-10",
    history: NO_HISTORY,
    constraints: { titleMin: 20, titleMax: 70, metaMin: 70, metaMax: 160, bodyMinWords: 400, bodyMaxWords: 2500, minH2Count: 3 },
  });
  assert.match(prompt, /deliver exactly what the title promises/);
  assert.match(prompt, /never buy anything here/);
  assert.match(prompt, /external links may point only to: \.gov, \.mil/);
});

test("every new issue code has a typed correction", () => {
  for (const code of ["title-promise", "promotional-opening", "promotional-share", "tracking-link", "competitor-link", "citation-host"]) {
    assert.equal(typeof CORRECTION_INSTRUCTIONS[code], "function", code);
    assert.ok(CORRECTION_INSTRUCTIONS[code]({ code, detail: ["x"] }).length > 20, code);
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

test("links: relative, protocol-relative, uppercase and punctuated links are all checked", () => {
  const site = {
    ...SITE,
    contentContext: { ...SITE.contentContext, editorialStandard: { citationHosts: [".gov", "www.archives.example"], competitorHosts: ["rival.example", "exampleplumbing.com"] } },
  };
  const body =
    "## A\n\nRead [our guide](/guide?utm_source=blog) and [theirs](//rival.example/guide). " +
    "Also HTTPS://Rival.Example/x?utm_campaign2=y and the rule at https://records.gov. " +
    "Older copies live at https://archives.example/1990 and [ours](https://www.exampleplumbing.com/permits).";
  const found = linksOf(body);
  assert.ok(found.includes("/guide?utm_source=blog") && found.includes("//rival.example/guide"), found.join(" "));
  assert.ok(found.includes("https://records.gov"), "trailing sentence punctuation is not part of the URL");
  const issues = checkEditorialStandard({ article: { title: "Permits", body }, site }).map((i) => `${i.code}:${i.detail}`);
  assert.ok(issues.includes("tracking-link:/guide?utm_source=blog"), issues.join(" "));
  assert.ok(issues.includes("tracking-link:HTTPS://Rival.Example/x?utm_campaign2=y"), issues.join(" "));
  assert.ok(issues.includes("competitor-link:rival.example"), issues.join(" "));
  assert.ok(!issues.some((c) => c.startsWith("citation-host:records.gov")), issues.join(" "));
  assert.ok(!issues.some((c) => c.startsWith("citation-host:archives.example")), "a www. allowlist entry matches the bare host");
  assert.ok(!issues.some((c) => /exampleplumbing\.com/.test(c)), "the site's own host wins over its own competitor entry");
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
    issues: [{ code: "promotional-share", detail: { promotional: { toString: null }, paragraphs: 4 } }, { code: "unknown-code", message: { toString: null } }],
  });
  assert.match(prompt, /PROMOTION: too many of 4 paragraphs/);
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

test("R02 links: reference definitions, parenthesized destinations and entity-encoded queries are checked", () => {
  const issues = (body) => checkEditorialStandard({ article: { title: "Code", body }, site: R02_SITE }).map((i) => `${i.code}:${i.detail}`);
  assert.ok(issues("[Guide][source]\n\n[source]: /guide?utm_source=blog").includes("tracking-link:/guide?utm_source=blog"));
  assert.ok(issues("[Guide][source]\n\n[source]: //rival.example/guide").includes("competitor-link:rival.example"));
  assert.ok(issues("[Guide](/guide_(archive)?utm_source=blog)").includes("tracking-link:/guide_(archive)?utm_source=blog"));
  assert.ok(issues('<a href="/guide?section=1&amp;utm_source=blog">Guide</a>').includes("tracking-link:/guide?section=1&utm_source=blog"));
  assert.ok(issues("<a href=//rival.example/guide>Guide</a>").includes("competitor-link:rival.example"));
  assert.ok(issues('[Rule](<https://notgov.com/x> "t")').includes("citation-host:notgov.com"));
});

test("R02 links: the site's own host keeps precedence over its own competitor entry in every link form", () => {
  for (const body of [
    "[Ours][o]\n\n[o]: https://www.averyquill.example/permits",
    '<a href="https://support.averyquill.example/x">Help</a>',
    "[Ours](/permits_(2026))",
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
});

test("R02 title coverage: plural and singular forms cover each other", () => {
  assert.deepEqual(codesFor("Taxes and Policies", "The tax depends on the local policy."), []);
  assert.deepEqual(codesFor("Tax Policy", "Taxes depend on local policies."), []);
  assert.equal(stem("violations"), stem("violation"));
  assert.notEqual(stem("contractual"), stem("contractor"));
  assert.notEqual(stem("costume"), stem("cost"));
});

test("R02 prompt: the reader-value lines describe the site's declared policy, not the defaults", () => {
  const relaxed = {
    ...PROBE_BASE,
    contentContext: {
      ...PROBE_BASE.contentContext,
      editorialStandard: { brandTerms: ["Avery Quill"], allowPromotionalOpening: true, maxPromotionalShare: 1, minTitleCoverage: 0, citationHosts: [], competitorHosts: ["rival.example"] },
    },
  };
  const lines = readerValueLines(relaxed).join("\n");
  assert.doesNotMatch(lines, /cite (?:authoritative )?primary sources/, "no external links are allowed, so none may be requested");
  assert.match(lines, /allows no external links/);
  assert.doesNotMatch(lines, /open with the answer/, "a promotional opening is allowed on this site");
  assert.doesNotMatch(lines, /at most briefly|do not promote/, "promotion share is not limited on this site");
  assert.doesNotMatch(lines, /every important word of the title/, "title coverage is not checked on this site");
  assert.match(lines, /never point to: rival\.example/);

  const defaults = readerValueLines({ ...PROBE_BASE, contentContext: { ...PROBE_BASE.contentContext } }).join("\n");
  assert.match(defaults, /cite authoritative primary sources/);
  assert.match(defaults, /open with the answer/);
  assert.match(defaults, /no more than 25% of paragraphs/);
  assert.match(defaults, /every important word of the title/);
  assert.match(readerValueLines({ ...PROBE_BASE, contentContext: { ...PROBE_BASE.contentContext, editorialStandard: { maxPromotionalShare: 0 } } }).join("\n"), /do not promote/);
});
