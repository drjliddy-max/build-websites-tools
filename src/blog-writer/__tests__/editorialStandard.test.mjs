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
 * on an unrelated synthetic subject, the same approach the qirofit meta-length regression takes
 * when the original text is not available.
 */
import { test } from "node:test";
import assert from "node:assert/strict";

import { validateArticle } from "../validators.js";
import { validateRegistration, RegistrationError } from "../registry.js";
import { buildPrompt, CORRECTION_INSTRUCTIONS } from "../generator.js";
import {
  brandPattern,
  brandTermsFor,
  checkEditorialStandard,
  DEFAULT_MAX_PROMOTIONAL_SHARE,
  editorialStandardError,
  paragraphsOf,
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

function article({ title, paragraphs }) {
  const sections = ["## What changed", "## Who it affects", "## What to do next"];
  const chunks = [];
  paragraphs.forEach((p, i) => {
    if (i > 0 && i % Math.ceil(paragraphs.length / 3) === 0 && sections.length) chunks.push(sections.shift());
    chunks.push(p);
  });
  while (sections.length) chunks.push(sections.shift(), filler("the remaining steps").repeat(2));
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
  assert.equal(brandPattern("ada"), null, "terms under four letters are too ambiguous to match");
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

test("registration rejects a malformed editorialStandard and accepts a valid one", () => {
  assert.equal(editorialStandardError(undefined), null);
  assert.equal(editorialStandardError({ maxPromotionalShare: 0.2, citationHosts: [".gov"] }), null);
  assert.match(editorialStandardError({ maxPromotionalShare: 2 }), /between 0 and 1/);
  assert.match(editorialStandardError({ brandTerms: [""] }), /non-empty strings/);
  assert.match(editorialStandardError([]), /must be an object/);
  assert.throws(
    () => validateRegistration({ ...SITE, contentContext: { ...SITE.contentContext, editorialStandard: { allowPromotionalOpening: "yes" } } }),
    RegistrationError,
  );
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
