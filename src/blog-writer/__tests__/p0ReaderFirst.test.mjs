import { describe, it } from "node:test";
import assert from "node:assert/strict";

import {
  validateRegistration,
  validateArticle,
  ARTICLE_RESPONSE_SCHEMA,
  buildArticleResponseSchema,
  buildPrompt,
  generateArticle,
  serializeDraft,
  parseStructuredArticleMeta,
  buildFaqPageJsonLd,
  formatExternalLinkAttrs,
  renderReaderFirstSections,
  checkAntiSlop,
  AI_FILLER_PHRASES,
} from "../index.js";
import { parseArticleFrontmatter } from "../article.js";

function baseSite(editorialStandard = undefined) {
  return {
    siteId: "harbor-guide",
    domain: "harborguide.example",
    repository: { owner: "example-org", name: "harbor-guide" },
    laneKey: "blog-writer-harbor",
    blogPath: "/blog",
    keywordSource: { primary: "keywords.csv" },
    contentContext: {
      audience: "homeowners comparing maintenance options",
      voice: "plain, direct, practical",
      prohibitedTerms: [],
      ...(editorialStandard === undefined ? {} : { editorialStandard }),
    },
    imagePolicy: { required: true, provider: "pexels" },
    publication: {
      adapter: "github-repo-commit",
      workflowFile: ".github/workflows/blog-writer-harbor-publish.yml",
      schedulePath: ".siteclinic/automation/blog-writer-harbor/blog-schedule.json",
      draftDir: ".siteclinic/automation/blog-writer-harbor/drafts",
    },
    monitorKey: "blog-writer-harbor",
  };
}

function fillerParagraph(seed) {
  return (
    `${seed} Practical inspection begins with checking drainage grades, flashing seams, and joint seals ` +
    `before moisture spreads into framing timbers. Record measurements after steady rain, compare them ` +
    `with prior seasonal notes, and verify whether runoff clears foundation walls by at least six feet. ` +
    `Consistent field checks keep small maintenance defects from turning into structural repairs. ` +
    `Inspect splash blocks, underground extension pipes, window wells, and driveway pitch during both ` +
    `light showers and heavy storms so pooling areas are documented with exact measurements. ` +
    `Homeowners who track seasonal runoff patterns catch clogged elbows, settled topsoil, and hairline ` +
    `mortar cracks early, avoiding costly waterproofing work later in the year.`
  );
}

function validBody(extra = "") {
  return [
    fillerParagraph("Stormwater planning starts at the roofline and downspout discharge points."),
    "## Inspect roof edges and gutters",
    fillerParagraph("Clear debris from valleys and gutter troughs twice each season."),
    "## Check grading and foundation slope",
    fillerParagraph("Soil settles near basements over time and redirects water toward masonry walls."),
    "## Schedule seasonal maintenance checks",
    `${fillerParagraph("Document repairs with dated photos so you can spot recurring issues.")} ${extra}`.trim(),
  ].join("\n\n");
}

function validArticle(overrides = {}) {
  return {
    title: "Stormwater drainage checks for residential foundations",
    slug: "stormwater-drainage-checks-residential-foundations",
    metaDescription:
      "Learn how to inspect gutters, yard grading, and downspout runoff so rainwater drains away from residential foundations.",
    body: validBody(),
    imageQuery: "residential house roof gutter rain",
    keyword: "stormwater drainage",
    supportingKeywords: ["foundation slope"],
    ...overrides,
  };
}

const CONSTRAINTS = {
  titleMin: 20,
  titleMax: 70,
  metaMin: 70,
  metaMax: 160,
  bodyMinWords: 200,
  bodyMaxWords: 2500,
  minH2Count: 3,
};

describe("P0 reader-first: old consumer compatibility", () => {
  it("legacy site registration without new editorialStandard fields remains valid and keeps schema unchanged", () => {
    const legacy = baseSite();
    assert.doesNotThrow(() => validateRegistration(legacy));
    assert.equal(buildArticleResponseSchema(legacy), ARTICLE_RESPONSE_SCHEMA);

    const article = validArticle();
    const res = validateArticle({ article, site: legacy });
    assert.equal(res.ok, true, JSON.stringify(res.issues));
  });

  it("serializeDraft produces byte-identical legacy frontmatter when optional structured fields are absent", () => {
    const article = validArticle();
    const serialized = serializeDraft({
      article,
      image: { url: "/photos/drainage.jpg", alt: "Roof gutter draining rainwater cleanly", provider: "pexels" },
      occurrence: "2027-01-14",
    });
    assert.doesNotMatch(serialized, /^short_answer:/m);
    assert.doesNotMatch(serialized, /^last_reviewed:/m);
    assert.doesNotMatch(serialized, /^sources:/m);
    assert.doesNotMatch(serialized, /^faq:/m);

    const parsed = parseArticleFrontmatter(serialized);
    const structured = parseStructuredArticleMeta(parsed.attributes);
    assert.deepEqual(structured, { shortAnswer: null, lastReviewed: null, sources: [], faq: [] });
    assert.equal(buildFaqPageJsonLd(structured.faq), null);
  });
});

describe("P0 reader-first: anti-slop gate and bounded repair", () => {
  it("rejects em-dash, spaced en-dash, and AI-filler phrases in prose while ignoring fenced code", () => {
    assert.ok(AI_FILLER_PHRASES.length >= 15);
    const emFindings = checkAntiSlop({
      title: "Clear drainage checks",
      body: `Good grading helps\u2014especially after storms.`,
    });
    assert.ok(emFindings.some((f) => f.code === "em-dash"));

    const enFindings = checkAntiSlop({
      title: "Clear drainage checks",
      body: `Good grading helps \u2013 especially after storms.`,
    });
    assert.ok(enFindings.some((f) => f.code === "en-dash-as-em"));

    const fillerFindings = checkAntiSlop({
      title: "Clear drainage checks",
      body: "In today's fast-paced world, let us delve into gutter cleaning.",
    });
    const fillerPhrases = fillerFindings.filter((f) => f.code === "ai-filler").map((f) => f.detail);
    assert.deepEqual(fillerPhrases, ["in today's fast-paced world", "delve into"]);

    const codeOnly = checkAntiSlop({
      title: "Clear drainage checks",
      body: "Normal sentence.\n\n```\n// comment \u2014 delve into\n```\n\nAnother normal sentence.",
    });
    assert.deepEqual(codeOnly, []);
  });

  it("repairs anti-slop violations inside bounded retry loop and fails closed at maxAttempts", async () => {
    const site = baseSite();
    const prompts = [];
    let calls = 0;
    const provider = {
      id: "stub",
      model: "stub-1",
      async complete(prompt) {
        prompts.push(prompt);
        calls += 1;
        const badIntro =
          calls === 1
            ? `In today's fast-paced world, stormwater drainage matters\u2014here is how to check it.`
            : "Stormwater drainage starts at the roofline and downspout discharge points.";
        return JSON.stringify({
          title: "Stormwater drainage checks for residential foundations",
          metaDescription:
            "Learn how to inspect gutters, yard grading, and downspout runoff so rainwater drains away from residential foundations.",
          introduction: `${badIntro} ${fillerParagraph("Check seams carefully.")}`,
          sections: [
            { heading: "Inspect roof edges and gutters", body: fillerParagraph("Clear gutters.") },
            { heading: "Check grading and foundation slope", body: fillerParagraph("Check yard slope.") },
            { heading: "Schedule seasonal maintenance checks", body: fillerParagraph("Keep inspection notes.") },
          ],
          imageQuery: "house roof gutter rain",
        });
      },
    };

    const generated = await generateArticle({
      site,
      keyword: "stormwater drainage",
      occurrence: "2027-01-14",
      provider,
      constraints: CONSTRAINTS,
      validate: (candidate) => validateArticle({ article: candidate, site, occurrence: "2027-01-14" }),
      maxAttempts: 3,
    });
    assert.equal(generated.generation.attempts, 2);
    assert.match(prompts[1], /em-dash|U\+2014/i);
    assert.match(prompts[1], /in today's fast-paced world/i);

    let stubbornCalls = 0;
    const stubborn = {
      id: "stub",
      model: "stub-1",
      async complete() {
        stubbornCalls += 1;
        return JSON.stringify({
          title: "Stormwater drainage checks for residential foundations",
          metaDescription:
            "Learn how to inspect gutters, yard grading, and downspout runoff so rainwater drains away from residential foundations.",
          introduction: `Delve into stormwater drainage\u2014every season. ${fillerParagraph("Check seams.")}`,
          sections: [
            { heading: "Inspect roof edges and gutters", body: fillerParagraph("Clear gutters.") },
            { heading: "Check grading and foundation slope", body: fillerParagraph("Check yard slope.") },
            { heading: "Schedule seasonal maintenance checks", body: fillerParagraph("Keep inspection notes.") },
          ],
          imageQuery: "house roof gutter rain",
        });
      },
    };
    await assert.rejects(
      () =>
        generateArticle({
          site,
          keyword: "stormwater drainage",
          occurrence: "2027-01-14",
          provider: stubborn,
          constraints: CONSTRAINTS,
          validate: (candidate) => validateArticle({ article: candidate, site, occurrence: "2027-01-14" }),
          maxAttempts: 2,
        }),
      /em-dash|ai-filler/,
    );
    assert.equal(stubbornCalls, 2);
  });
});

describe("P0 reader-first: optional shortAnswer, FAQ, sources, lastReviewed", () => {
  it("validates, serializes, round-trips, and renders structured blocks with safe FAQPage JSON-LD", () => {
    const site = baseSite({
      citationHosts: [".gov"],
      requireSources: true,
      structuredBlocks: { shortAnswer: true, faq: true, sources: true },
    });
    assert.doesNotThrow(() => validateRegistration(site));

    const schema = buildArticleResponseSchema(site);
    assert.ok(schema.properties.shortAnswer);
    assert.ok(schema.properties.faq);
    assert.ok(schema.properties.sources);
    assert.equal(schema.properties.lastReviewed, undefined);

    const article = validArticle({
      shortAnswer:
        "Keep gutters clear, extend downspouts at least six feet past foundation walls, and slope soil away from masonry.",
      lastReviewed: "2027-01-10",
      sources: [
        {
          org: "EPA",
          label: "Soak Up the Rain: Disconnect/Redirect Downspouts",
          url: "https://www.epa.gov/soakuptherain/soak-rain-disconnectredirect-downspouts",
        },
      ],
      faq: [
        {
          question: "How far should downspouts discharge from a foundation?",
          answer: "Extend downspouts at least six feet away from foundation walls onto sloped ground.",
        },
      ],
    });

    const validation = validateArticle({ article, site, occurrence: "2027-01-14" });
    assert.equal(validation.ok, true, JSON.stringify(validation.issues));

    const draft = serializeDraft({ article, image: null, occurrence: "2027-01-14" });
    const parsed = parseArticleFrontmatter(draft);
    const meta = parseStructuredArticleMeta(parsed.attributes);
    assert.equal(meta.shortAnswer, article.shortAnswer);
    assert.equal(meta.lastReviewed, "2027-01-10");
    assert.equal(meta.sources.length, 1);
    assert.equal(meta.sources[0].org, "EPA");
    assert.equal(meta.faq.length, 1);

    const jsonLd = buildFaqPageJsonLd(meta.faq);
    assert.equal(jsonLd?.["@type"], "FAQPage");
    assert.equal(jsonLd?.mainEntity.length, 1);

    assert.deepEqual(formatExternalLinkAttrs("https://www.epa.gov/test"), {
      target: "_blank",
      rel: "noopener noreferrer",
    });
    assert.deepEqual(formatExternalLinkAttrs("/contact"), {});

    const html = renderReaderFirstSections(meta);
    assert.match(html, /Last reviewed: 2027-01-10/);
    assert.match(html, /target="_blank" rel="noopener noreferrer"/);
    assert.match(html, /"@type":"FAQPage"/);
  });

  it("refuses fabricated/placeholder sources, non-HTTPS, tracking params, competitor/unlisted hosts, and future review dates", () => {
    const site = baseSite({
      citationHosts: [".gov"],
      competitorHosts: ["rivaldrain.com"],
      requireSources: true,
    });

    // Placeholder host
    const placeholder = validateArticle({
      article: validArticle({
        sources: [{ org: "Agency", label: "Guide", url: "https://example.com/guide" }],
      }),
      site,
      occurrence: "2027-01-14",
    });
    assert.equal(placeholder.ok, false);
    assert.ok(placeholder.issues.some((i) => i.code === "source-placeholder"));

    // Non-HTTPS
    const nonHttps = validateArticle({
      article: validArticle({
        sources: [{ org: "EPA", label: "Guide", url: "http://www.epa.gov/guide" }],
      }),
      site,
      occurrence: "2027-01-14",
    });
    assert.ok(nonHttps.issues.some((i) => i.code === "source-not-https"));

    // Tracking params
    const tracked = validateArticle({
      article: validArticle({
        sources: [{ org: "EPA", label: "Guide", url: "https://www.epa.gov/guide?utm_source=blog" }],
      }),
      site,
      occurrence: "2027-01-14",
    });
    assert.ok(tracked.issues.some((i) => i.code === "tracking-link"));

    // Competitor host
    const comp = validateArticle({
      article: validArticle({
        sources: [{ org: "Rival", label: "Guide", url: "https://rivaldrain.com/guide" }],
      }),
      site,
      occurrence: "2027-01-14",
    });
    assert.ok(comp.issues.some((i) => i.code === "competitor-link"));

    // Unlisted external host
    const unlisted = validateArticle({
      article: validArticle({
        sources: [{ org: "Blog", label: "Guide", url: "https://randomblog.org/guide" }],
      }),
      site,
      occurrence: "2027-01-14",
    });
    assert.ok(unlisted.issues.some((i) => i.code === "citation-host"));

    // Missing required sources
    const missing = validateArticle({
      article: validArticle({ sources: [] }),
      site,
      occurrence: "2027-01-14",
    });
    assert.ok(missing.issues.some((i) => i.code === "sources-missing"));

    // Future review date rejected
    const futureDate = validateArticle({
      article: validArticle({
        lastReviewed: "2027-02-01",
        sources: [{ org: "EPA", label: "Guide", url: "https://www.epa.gov/guide" }],
      }),
      site,
      occurrence: "2027-01-14",
    });
    assert.ok(futureDate.issues.some((i) => i.code === "last-reviewed-invalid"));

    // Contradictory registration rejected
    assert.throws(
      () => validateRegistration(baseSite({ citationHosts: [], requireSources: true })),
      /requireSources cannot be true/,
    );
  });

  it("never adopts a model-invented lastReviewed date unless caller supplies reviewedOn", async () => {
    const site = baseSite();
    const provider = {
      id: "stub",
      model: "stub-1",
      async complete() {
        return JSON.stringify({
          title: "Stormwater drainage checks for residential foundations",
          metaDescription:
            "Learn how to inspect gutters, yard grading, and downspout runoff so rainwater drains away from residential foundations.",
          introduction: fillerParagraph("Stormwater drainage starts at the roofline."),
          sections: [
            { heading: "Inspect roof edges and gutters", body: fillerParagraph("Clear gutters.") },
            { heading: "Check grading and foundation slope", body: fillerParagraph("Check yard slope.") },
            { heading: "Schedule seasonal maintenance checks", body: fillerParagraph("Keep inspection notes.") },
          ],
          imageQuery: "house roof gutter rain",
          lastReviewed: "2027-01-14",
        });
      },
    };
    const withoutHumanDate = await generateArticle({
      site,
      keyword: "stormwater drainage",
      occurrence: "2027-01-14",
      provider,
      constraints: CONSTRAINTS,
      validate: (candidate) => validateArticle({ article: candidate, site, occurrence: "2027-01-14" }),
    });
    assert.equal(withoutHumanDate.lastReviewed, undefined);

    const withHumanDate = await generateArticle({
      site,
      keyword: "stormwater drainage",
      occurrence: "2027-01-14",
      provider,
      constraints: CONSTRAINTS,
      reviewedOn: "2027-01-12",
      validate: (candidate) => validateArticle({ article: candidate, site, occurrence: "2027-01-14" }),
    });
    assert.equal(withHumanDate.lastReviewed, "2027-01-12");
  });
});

describe("P0 reader-first: per-site contextual internal links", () => {
  it("validates internalLinkTargets at registration and injects approved targets into prompt", () => {
    const site = baseSite({
      internalLinkTargets: [
        { path: "/services/drainage", label: "Drainage Inspection", description: "residential inspection checklist" },
        "/contact",
      ],
    });
    assert.doesNotThrow(() => validateRegistration(site));

    const prompt = buildPrompt({
      site,
      keyword: "stormwater drainage",
      occurrence: "2027-01-14",
      history: { titles: [] },
      constraints: CONSTRAINTS,
    });
    assert.match(prompt, /\/services\/drainage \(Drainage Inspection - residential inspection checklist\)/);
    assert.match(prompt, /\/contact/);

    // Invalid targets rejected at registration
    assert.throws(
      () => validateRegistration(baseSite({ internalLinkTargets: ["https://other.com/page"] })),
      /clean site-relative path/,
    );
    assert.throws(
      () => validateRegistration(baseSite({ internalLinkTargets: ["//evil.com/page"] })),
      /clean site-relative path/,
    );
    assert.throws(
      () => validateRegistration(baseSite({ internalLinkTargets: ["/contact?utm_source=x"] })),
      /clean site-relative path/,
    );
    assert.throws(
      () => validateRegistration(baseSite({ internalLinkTargets: ["/contact", "/contact/"] })),
      /duplicate path/,
    );
  });

  it("requires a contextual internal link when configured and repairs boundedly on retry", async () => {
    const site = baseSite({
      internalLinkTargets: ["/services/drainage", "/contact"],
    });
    const missing = validateArticle({ article: validArticle(), site });
    assert.equal(missing.ok, false);
    assert.ok(missing.issues.some((i) => i.code === "missing-internal-link"));

    const present = validateArticle({
      article: validArticle({
        body: validBody("Review our [drainage inspection guide](/services/drainage) before spring rain."),
      }),
      site,
    });
    assert.equal(present.ok, true, JSON.stringify(present.issues));

    let calls = 0;
    const prompts = [];
    const provider = {
      id: "stub",
      model: "stub-1",
      async complete(prompt) {
        prompts.push(prompt);
        calls += 1;
        const closing =
          calls === 1
            ? fillerParagraph("Keep inspection notes.")
            : `${fillerParagraph("Keep inspection notes.")} Reach our team via [contact](/contact) for a site review.`;
        return JSON.stringify({
          title: "Stormwater drainage checks for residential foundations",
          metaDescription:
            "Learn how to inspect gutters, yard grading, and downspout runoff so rainwater drains away from residential foundations.",
          introduction: fillerParagraph("Stormwater drainage starts at the roofline."),
          sections: [
            { heading: "Inspect roof edges and gutters", body: fillerParagraph("Clear gutters.") },
            { heading: "Check grading and foundation slope", body: fillerParagraph("Check yard slope.") },
            { heading: "Schedule seasonal maintenance checks", body: closing },
          ],
          imageQuery: "house roof gutter rain",
        });
      },
    };
    const repaired = await generateArticle({
      site,
      keyword: "stormwater drainage",
      occurrence: "2027-01-14",
      provider,
      constraints: CONSTRAINTS,
      validate: (candidate) => validateArticle({ article: candidate, site, occurrence: "2027-01-14" }),
      maxAttempts: 3,
    });
    assert.equal(repaired.generation.attempts, 2);
    assert.match(prompts[1], /\/services\/drainage, \/contact/);
  });
});
