/**
 * Editorial standard: deterministic checks that an article serves the reader first.
 *
 * WHY THIS EXISTS
 *
 * On 2026-12-10 a client reviewer denied a generated draft as reading like an advertisement
 * with nothing useful for readers who never use the site. Its first paragraph opened with the
 * brand and 2 of its 4 body paragraphs promoted the service. The replacement opened with the
 * substantive change itself, kept promotion out of the body, and was approved on its first
 * submission. Both shapes are pinned, in neutral synthetic wording, in
 * __tests__/editorialStandard.test.mjs (this repository is public; the client text is not here).
 *
 * The lesson transfers to every site in the estate, whatever its subject: an article earns
 * traffic and citations by being useful to a reader who never buys. What follows is the part
 * of that a rule can check without a model. Topic currency, factual accuracy and plain-English
 * quality stay with review.
 *
 *   - title-promise         the body covers what the title names (the title alone does not count)
 *   - promotional-opening   the first paragraph informs; it does not open with the brand or a CTA
 *   - promotional-share     paragraphs that promote the site stay a small share of the body
 *   - tracking-link         no link in the body carries a tracking parameter
 *   - competitor-link       no link to a host the site has declared a competitor
 *   - citation-host         where a site restricts external sources, every external link obeys it
 *
 * Every threshold is per-site configuration (contentContext.editorialStandard); the defaults
 * below apply when a site declares nothing. A site may relax a default only by declaring it.
 */

export const DEFAULT_MAX_PROMOTIONAL_SHARE = 0.25;
export const DEFAULT_MIN_TITLE_COVERAGE = 0.6;
/**
 * One missing title word is usually phrasing ("Why It Matters", "a Full-Time Job"), not a broken
 * promise. Calibrated 2026-12-10 against 178 published posts on 7 sites: a single-word rule flagged
 * 6 posts that deliver their title; requiring two missing words left 3, each naming a topic the
 * body never mentions.
 */
export const MIN_MISSING_TITLE_TERMS = 2;

/** Words that carry no promise. A title's promise is in its other words. */
const TITLE_STOPWORDS = new Set([
  "about", "after", "also", "before", "best", "does", "doing", "each", "every", "from", "guide",
  "have", "here", "into", "just", "know", "make", "more", "most", "need", "needs", "should",
  "that", "their", "them", "then", "there", "these", "they", "things", "this", "what",
  "when", "where", "which", "while", "with", "without", "your", "yours", "ways", "will", "can't",
  "don't", "really", "actually", "complete", "ultimate", "simple", "quick", "easy",
]);

/** Calls to action that read as selling in any industry. Kept conservative on purpose. */
const CTA_PATTERN =
  /\b(?:sign up|buy now|order now|shop now|contact us|call us|free trial|get started today|book (?:a|an|your) (?:appointment|consultation|call|demo|session)|schedule (?:a|an|your) (?:appointment|consultation|call|demo)|our (?:services?|products?|platform|team can)|we offer)\b/i;

const TRACKING_PARAM = /^(?:utm_[a-z_]+|gclid|fbclid|msclkid|mc_cid|mc_eid|_hsenc|_hsmi|yclid|igshid)$/i;

function escapeRegExp(s) {
  return s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

/**
 * A brand term matches with or without spaces or hyphens between its letters, so the domain
 * stem "harborlightdental" matches "Harbor Light Dental" and "Harbor-Light Dental".
 */
export function brandPattern(term) {
  const letters = term.toLowerCase().replace(/[^a-z0-9]/g, "").split("");
  if (letters.length < 4) return null;
  return new RegExp(`\\b${letters.map(escapeRegExp).join("[\\s-]?")}\\b`, "i");
}

export function brandTermsFor(site) {
  const declared = site.contentContext?.editorialStandard?.brandTerms;
  if (Array.isArray(declared) && declared.length > 0) return declared;
  const stem = String(site.domain ?? "").toLowerCase().replace(/^www\./, "").split(".")[0];
  return stem ? [stem] : [];
}

export function resolveStandard(site) {
  const cfg = site.contentContext?.editorialStandard ?? {};
  return {
    brandPatterns: brandTermsFor(site).map(brandPattern).filter(Boolean),
    maxPromotionalShare: cfg.maxPromotionalShare ?? DEFAULT_MAX_PROMOTIONAL_SHARE,
    allowPromotionalOpening: cfg.allowPromotionalOpening === true,
    minTitleCoverage: cfg.minTitleCoverage ?? DEFAULT_MIN_TITLE_COVERAGE,
    citationHosts: Array.isArray(cfg.citationHosts) ? cfg.citationHosts : null,
    competitorHosts: Array.isArray(cfg.competitorHosts) ? cfg.competitorHosts : [],
    siteHost: String(site.domain ?? "").toLowerCase().replace(/^www\./, ""),
  };
}

/** Body paragraphs: blank-line separated, headings and list-free blank lines excluded. */
export function paragraphsOf(body) {
  return String(body)
    .split(/\n\s*\n/)
    .map((p) => p.trim())
    .filter((p) => p && !/^#{1,6}\s/.test(p));
}

export function isPromotional(paragraph, brandPatterns) {
  return CTA_PATTERN.test(paragraph) || brandPatterns.some((re) => re.test(paragraph));
}

function titleTerms(title) {
  return title
    .toLowerCase()
    .replace(/[^a-z0-9\s'-]/g, " ")
    .split(/\s+/)
    .map((w) => w.replace(/^['-]+|['-]+$/g, ""))
    .filter((w) => (w.length >= 4 || /\d/.test(w)) && !TITLE_STOPWORDS.has(w));
}

/** Hyphens are dropped on both sides, so "e-commerce" matches "ecommerce" and "full-time" matches "full time" written with a hyphen. */
function compact(text) {
  return text.replace(/-/g, "");
}

/**
 * A term counts as covered when the body contains its stem: the term without a plural ending,
 * cut to six letters. "hotels" matches "hotel", "violations" matches "violation", "running" matches "runner".
 */
function covered(term, compactBody) {
  let base = compact(term);
  if (/(?:ses|xes|ches|shes)$/.test(base) && base.length > 5) base = base.slice(0, -2);
  else if (/[^s]s$/.test(base) && base.length > 3) base = base.slice(0, -1);
  const stem = base.length > 6 ? base.slice(0, 6) : base;
  return compactBody.includes(stem);
}

function hostMatches(host, suffix) {
  const s = suffix.toLowerCase().replace(/^\./, "");
  return host === s || host.endsWith(`.${s}`);
}

export function externalLinks(body) {
  return [...String(body).matchAll(/https?:\/\/[^\s)<>"'\]]+/g)].map((m) => m[0]);
}

function issue(code, message, detail) {
  return detail === undefined ? { code, message } : { code, message, detail };
}

/**
 * @returns {{code:string,message:string,detail?:unknown}[]} issues; empty when the article passes.
 */
export function checkEditorialStandard({ article, site }) {
  const std = resolveStandard(site);
  const issues = [];
  const body = article.body ?? "";
  const lowerBody = body.toLowerCase();
  const compactBody = compact(lowerBody);

  // title-promise: the BODY must cover the title's terms. The existing topic-drift check
  // reads title + meta + body together, so a keyword placed only in the title satisfies it.
  const terms = titleTerms(article.title ?? "");
  if (terms.length > 0) {
    const missing = terms.filter((t) => !covered(t, compactBody));
    const coverage = (terms.length - missing.length) / terms.length;
    if (coverage < std.minTitleCoverage && missing.length >= MIN_MISSING_TITLE_TERMS) {
      issues.push(issue(
        "title-promise",
        `The body does not deliver what the title names: ${missing.join(", ")} never appear in it ` +
          `(${Math.round(coverage * 100)}% of title terms covered, ${Math.round(std.minTitleCoverage * 100)}% required).`,
        missing,
      ));
    }
  }

  const paras = paragraphsOf(body);
  if (paras.length > 0) {
    if (!std.allowPromotionalOpening && isPromotional(paras[0], std.brandPatterns)) {
      issues.push(issue(
        "promotional-opening",
        "The opening paragraph promotes the site. Open with the answer or the information the title promises.",
      ));
    }
    const promo = paras.filter((p) => isPromotional(p, std.brandPatterns)).length;
    const share = promo / paras.length;
    if (share > std.maxPromotionalShare) {
      issues.push(issue(
        "promotional-share",
        `${promo} of ${paras.length} body paragraphs promote the site (${Math.round(share * 100)}%); ` +
          `at most ${Math.round(std.maxPromotionalShare * 100)}% may.`,
        { promotional: promo, paragraphs: paras.length },
      ));
    }
  }

  for (const url of externalLinks(body)) {
    let parsed;
    try { parsed = new URL(url); } catch { continue; }
    const host = parsed.hostname.toLowerCase().replace(/^www\./, "");
    const tracking = [...parsed.searchParams.keys()].filter((k) => TRACKING_PARAM.test(k));
    if (tracking.length > 0) {
      issues.push(issue("tracking-link", `Link carries tracking parameters (${tracking.join(", ")}): ${url}`, url));
    }
    if (std.competitorHosts.some((c) => hostMatches(host, c))) {
      issues.push(issue("competitor-link", `Link to a declared competitor: ${host}`, host));
    }
    if (std.citationHosts && host !== std.siteHost && !std.citationHosts.some((c) => hostMatches(host, c))) {
      issues.push(issue(
        "citation-host",
        `External link to ${host} is outside this site's allowed sources (${std.citationHosts.join(", ")}).`,
        host,
      ));
    }
  }
  return issues;
}

/** Registration-time validation of the optional editorialStandard block. Returns an error string or null. */
export function editorialStandardError(cfg) {
  if (cfg === undefined) return null;
  if (!cfg || typeof cfg !== "object" || Array.isArray(cfg)) return "contentContext.editorialStandard must be an object";
  const share = cfg.maxPromotionalShare;
  if (share !== undefined && !(typeof share === "number" && share >= 0 && share <= 1)) {
    return "editorialStandard.maxPromotionalShare must be a number between 0 and 1";
  }
  const cov = cfg.minTitleCoverage;
  if (cov !== undefined && !(typeof cov === "number" && cov >= 0 && cov <= 1)) {
    return "editorialStandard.minTitleCoverage must be a number between 0 and 1";
  }
  if (cfg.allowPromotionalOpening !== undefined && typeof cfg.allowPromotionalOpening !== "boolean") {
    return "editorialStandard.allowPromotionalOpening must be a boolean";
  }
  for (const key of ["brandTerms", "citationHosts", "competitorHosts"]) {
    const v = cfg[key];
    if (v !== undefined && (!Array.isArray(v) || v.some((s) => typeof s !== "string" || s.trim() === ""))) {
      return `editorialStandard.${key} must be an array of non-empty strings`;
    }
  }
  return null;
}
