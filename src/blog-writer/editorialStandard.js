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
 * posts that deliver their title; requiring two missing words leaves only posts whose body never
 * mentions a topic the title names.
 */
export const MIN_MISSING_TITLE_TERMS = 2;

/** Configuration keys a site may declare. Anything else is a typo and is refused at registration. */
export const EDITORIAL_STANDARD_KEYS = Object.freeze([
  "brandTerms", "maxPromotionalShare", "allowPromotionalOpening", "minTitleCoverage", "citationHosts", "competitorHosts",
]);

/** Words that carry no promise. A title's promise is in its other words. */
const TITLE_STOPWORDS = new Set([
  "about", "after", "also", "before", "best", "does", "doing", "each", "every", "from", "guide",
  "have", "here", "into", "just", "know", "make", "more", "most", "need", "needs", "should",
  "that", "their", "them", "then", "there", "these", "they", "things", "this", "what",
  "when", "where", "which", "while", "with", "without", "your", "yours", "ways", "will", "can't",
  "don't", "really", "actually", "complete", "ultimate", "simple", "quick", "easy",
  // three-letter function words; other three-letter words ("tax", "law", "ada") carry a promise
  "the", "and", "for", "are", "how", "why", "you", "its", "it's", "can", "was", "not", "but", "all",
  "any", "our", "new", "top", "get", "use", "way", "who", "has", "had", "her", "his", "she", "him",
  "one", "two", "out", "now", "off", "own", "too", "via", "per", "yes", "did", "let", "may", "see",
  "say", "set", "lot", "big", "bad", "few", "vs.", "etc", "don", "won", "isn",
]);

/** Calls to action that read as selling in any industry. Kept conservative on purpose. */
const CTA_PATTERN =
  /\b(?:sign up|buy now|order now|shop now|contact us|call us|free trial|get started today|book (?:a|an|your) (?:appointment|consultation|call|demo|session)|schedule (?:a|an|your) (?:appointment|consultation|call|demo)|our (?:services?|products?|platform|team can)|we offer)\b/i;

/**
 * A brand mention promotes only alongside a selling cue in the same sentence: the site speaking
 * ("we", "our"), commercial vocabulary or a credential claim (SELLING_CUE), or the brand as the
 * subject of an offer or benefit verb (OFFER_VERB, matched within a few words after the brand).
 * Ordinary nouns and the reader addressed are not cues (independent review R02 of PR #70):
 * "In 1990, Avery Quill published a directory of public services" and "You can find the index in
 * The Cedar Manual" are attribution, not promotion.
 */
const SELLING_CUE =
  /\b(?:we|our|ours|pricing|discounts?|free (?:trial|consultation|quote|estimate)|customers|licensed|certified|trusted|leading|award-winning|affordable|top-rated|best-in-class)\b/i;
const OFFER_VERB =
  /^[\s,'’a-z-]{0,40}?\b(?:offers?|provides?|helps?|lets you|makes it (?:easy|simple)|handles?|simplif(?:y|ies)|saves? you|can help|will help|is here to)\b/i;

/** A call to action under a negation is a warning ("Never sign up before checking"), not selling. */
const NEGATION_BEFORE = /\b(?:never|not|don't|do not|avoid|without|before you)\s+(?:[a-z'’]+\s+){0,2}$/i;

/** Any utm_* parameter, plus the click identifiers ad and mail platforms append. */
const TRACKING_PARAM = /^(?:utm_.+|gclid|dclid|gbraid|wbraid|fbclid|msclkid|mc_cid|mc_eid|_hsenc|_hsmi|yclid|igshid)$/i;

/** A host entry: a hostname or a leading-dot suffix (".gov"). No scheme, path, port or spaces. */
const HOST_ENTRY = /^\.?[a-z0-9](?:[a-z0-9-]*[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]*[a-z0-9])?)*$/i;

function escapeRegExp(s) {
  return s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

/**
 * A brand term matches with or without spaces or hyphens between its letters, so the domain
 * stem "harborlightdental" matches "Harbor Light Dental" and "Harbor-Light Dental".
 * A derived domain stem under four letters is too ambiguous to match and yields null; a term the
 * site declares itself is matched at any length.
 */
export function brandPattern(term, minLength = 4) {
  const letters = String(term).toLowerCase().replace(/[^a-z0-9]/g, "").split("");
  if (letters.length === 0 || letters.length < minLength) return null;
  return new RegExp(`\\b${letters.map(escapeRegExp).join("[\\s-]?")}\\b`, "i");
}

export function brandTermsFor(site) {
  const declared = site.contentContext?.editorialStandard?.brandTerms;
  if (Array.isArray(declared) && declared.length > 0) return declared;
  const stem = normalizeHost(site.domain).split(".")[0];
  return stem ? [stem] : [];
}

/** Lower-case, no scheme, path or port, no trailing dot, no leading "www.". */
export function normalizeHost(value) {
  return String(value ?? "")
    .trim()
    .toLowerCase()
    .replace(/^[a-z]+:\/\//, "")
    .replace(/[/:?#].*$/, "")
    .replace(/\.$/, "")
    .replace(/^www\./, "");
}

export function resolveStandard(site) {
  const cfg = site.contentContext?.editorialStandard ?? {};
  const declared = Array.isArray(cfg.brandTerms) && cfg.brandTerms.length > 0;
  return {
    brandPatterns: brandTermsFor(site).map((t) => brandPattern(t, declared ? 1 : 4)).filter(Boolean),
    maxPromotionalShare: cfg.maxPromotionalShare ?? DEFAULT_MAX_PROMOTIONAL_SHARE,
    allowPromotionalOpening: cfg.allowPromotionalOpening === true,
    minTitleCoverage: cfg.minTitleCoverage ?? DEFAULT_MIN_TITLE_COVERAGE,
    citationHosts: Array.isArray(cfg.citationHosts) ? cfg.citationHosts : null,
    competitorHosts: Array.isArray(cfg.competitorHosts) ? cfg.competitorHosts : [],
    siteHost: normalizeHost(site.domain),
  };
}

/** Body paragraphs: blank-line separated, headings excluded. */
export function paragraphsOf(body) {
  return String(body)
    .split(/\n\s*\n/)
    .map((p) => p.trim())
    .filter((p) => p && !/^#{1,6}\s/.test(p));
}

/** A Markdown reference definition: "[label]: destination". */
const REFERENCE_DEFINITION = /^ {0,3}\[[^\]\n]+\]:[ \t]*<?([^\s>]+)>?.*$/gm;

/**
 * Reader-visible text: no link destinations (inline, reference definitions, href attributes, bare
 * URLs) and no HTML tags. A URL on the site's own domain is not a brand mention, and a title word
 * hidden in a link target ("/tax/law") does not cover the title (R02 of PR #70).
 */
export function visibleText(text) {
  return String(text)
    .replace(REFERENCE_DEFINITION, " ")
    .replace(/\]\((?:[^()\s]|\([^()\s]*\))*(?:\s+["'][^"']*["'])?\s*\)/g, "]")
    .replace(/<[^>]*>/g, " ")
    .replace(/\b(?:https?:)?\/\/[^\s)<>"'\]]+/gi, " ");
}

/**
 * Quoted text is reported speech ("the ad said 'buy now'"), not the article selling. A single quote
 * opens only after a non-letter and closes only before one, so "don't" and "it's" are not quotes.
 */
function unquoted(text) {
  return text.replace(/"[^"\n]*"|“[^”\n]*”|‘[^’\n]*’|(?<![a-z0-9])'[^'\n]+'(?![a-z0-9])/gi, " ");
}

function sellsInSentence(sentence) {
  for (const m of sentence.matchAll(new RegExp(CTA_PATTERN.source, "gi"))) {
    if (!NEGATION_BEFORE.test(sentence.slice(0, m.index))) return true;
  }
  return false;
}

function brandSells(sentence, brandPatterns) {
  for (const re of brandPatterns) {
    const m = new RegExp(re.source, "gi");
    for (const hit of sentence.matchAll(m)) {
      if (SELLING_CUE.test(sentence) || OFFER_VERB.test(sentence.slice(hit.index + hit[0].length))) return true;
    }
  }
  return false;
}

export function isPromotional(paragraph, brandPatterns) {
  const sentences = unquoted(visibleText(paragraph)).split(/(?<=[.!?])\s+/);
  return sentences.some((s) => sellsInSentence(s) || (brandPatterns.length > 0 && brandSells(s, brandPatterns)));
}

/**
 * Reduce a word to a comparison stem by removing one common ending, so "taxes"/"tax",
 * "policies"/"policy", "filing"/"file" and "violations"/"violation" compare equal while
 * "contractual"/"contractor", "constraints"/"construction", "costume"/"cost" and
 * "cheated"/"heat" do not. Both the title word and each body word go through the same function,
 * and the comparison is equality, never a prefix (R02 of PR #70 reproduced six-letter prefix
 * matches between unrelated words).
 */
const ENDINGS = ["ations", "ation", "ments", "ment", "ings", "ing", "ions", "ion", "ies", "ers", "er", "ed", "es", "ly", "y", "e", "s"];
export function stem(word) {
  let w = String(word).toLowerCase().replace(/['’]s$/, "").replace(/['’-]/g, "");
  for (const end of ENDINGS) {
    if (w.endsWith(end) && w.length - end.length >= 3 && !(end === "s" && /(?:ss|us|is)$/.test(w))) {
      w = w.slice(0, -end.length);
      break;
    }
  }
  return w;
}

function titleTerms(title) {
  return title
    .toLowerCase()
    .replace(/[’‘]/g, "'")
    .replace(/[^a-z0-9\s'-]/g, " ")
    .split(/\s+/)
    .map((w) => w.replace(/^['-]+|['-]+$/g, ""))
    .filter((w) => (w.length >= 3 || /\d/.test(w)) && !TITLE_STOPWORDS.has(w));
}

/**
 * The stems a body offers for title coverage: every visible word, plus every run of two or three
 * consecutive words joined, so a hyphenated title term ("x-ray", "e-commerce") is covered by
 * "x ray", "x-ray", "xray" or "ecommerce".
 */
export function bodyStems(body) {
  const words = visibleText(body).toLowerCase().replace(/’/g, "'").split(/[^a-z0-9']+/).map((w) => w.replace(/^'+|'+$/g, "")).filter(Boolean);
  const stems = new Set();
  for (let i = 0; i < words.length; i++) {
    for (let n = 1; n <= 3 && i + n <= words.length; n++) stems.add(stem(words.slice(i, i + n).join("")));
  }
  return stems;
}

export function termCovered(term, stems) {
  return stems.has(stem(term.replace(/-/g, "")));
}

/** Decode the HTML character references a link destination can carry ("&amp;", "&#38;", "&#x26;"). */
export function decodeEntities(value) {
  const named = { amp: "&", quot: '"', apos: "'", lt: "<", gt: ">" };
  return String(value).replace(/&(?:#(\d+)|#x([0-9a-f]+)|([a-z]+));/gi, (all, dec, hex, name) => {
    const code = dec ? Number(dec) : hex ? parseInt(hex, 16) : null;
    if (code !== null) return code > 0 && code <= 0x10ffff ? String.fromCodePoint(code) : all;
    return named[name.toLowerCase()] ?? all;
  });
}

/**
 * Every link target in the body: inline Markdown links (one level of parentheses inside the
 * destination, "/guide_(archive)?x"), Markdown reference definitions ("[source]: //host/x"), href
 * attributes quoted or not, and bare URLs. Trailing sentence punctuation is not part of a bare URL
 * ("see https://records.gov."). HTML character references are decoded, so "&amp;utm_source" is
 * read as the tracking parameter it is (R02 of PR #70).
 */
export function linksOf(body) {
  const text = String(body);
  const found = new Set();
  const add = (v) => { if (v) found.add(decodeEntities(v)); };
  for (const m of text.matchAll(/\]\(\s*<?((?:[^()\s<>]|\([^()\s]*\))+)>?(?:\s+["'][^"']*["'])?\s*\)/g)) add(m[1]);
  for (const m of text.matchAll(REFERENCE_DEFINITION)) add(m[1]);
  for (const m of text.matchAll(/\bhref\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'>]+))/gi)) add(m[1] ?? m[2] ?? m[3]);
  for (const m of text.matchAll(/\bhttps?:\/\/[^\s)<>"'\]]+/gi)) add(m[0].replace(/[.,;:!?]+$/, ""));
  return [...found];
}

/** @deprecated kept for callers of 0.38.0 prereleases; use linksOf. */
export const externalLinks = linksOf;

function hostMatches(host, entry) {
  const s = normalizeHost(entry.trim().replace(/^\./, ""));
  return s !== "" && (host === s || host.endsWith(`.${s}`));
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
  const body = String(article.body ?? "");

  // title-promise: the BODY's reader-visible text must cover the title's terms. The existing
  // topic-drift check reads title + meta + body together, so a keyword placed only in the title
  // satisfies it; a word only inside a link destination does not count here either.
  const terms = titleTerms(article.title ?? "");
  if (terms.length > 0) {
    const stems = bodyStems(body);
    const missing = terms.filter((t) => !termCovered(t, stems));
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

  // Relative and protocol-relative links resolve against the site itself, so "/guide?utm_source=x"
  // is checked for tracking and "//rival.example" is checked as the external host it is.
  const base = `https://${std.siteHost || "site.invalid"}/`;
  for (const raw of linksOf(body)) {
    let parsed;
    try { parsed = new URL(raw, base); } catch { continue; }
    if (parsed.protocol !== "http:" && parsed.protocol !== "https:") continue;
    const host = normalizeHost(parsed.hostname);
    const tracking = [...parsed.searchParams.keys()].filter((k) => TRACKING_PARAM.test(k));
    if (tracking.length > 0) {
      issues.push(issue("tracking-link", `Link carries tracking parameters (${tracking.join(", ")}): ${raw}`, raw));
    }
    // The site's own host (and its subdomains) is always allowed, whatever the lists say.
    if (std.siteHost && (host === std.siteHost || host.endsWith(`.${std.siteHost}`))) continue;
    if (std.competitorHosts.some((c) => hostMatches(host, c))) {
      issues.push(issue("competitor-link", `Link to a declared competitor: ${host}`, host));
    }
    if (std.citationHosts && !std.citationHosts.some((c) => hostMatches(host, c))) {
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
  const unknown = Object.keys(cfg).filter((k) => !EDITORIAL_STANDARD_KEYS.includes(k));
  if (unknown.length > 0) {
    return `editorialStandard has unknown key(s) ${unknown.join(", ")}; allowed: ${EDITORIAL_STANDARD_KEYS.join(", ")}`;
  }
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
  const bt = cfg.brandTerms;
  if (bt !== undefined && (!Array.isArray(bt) || bt.some((s) => typeof s !== "string" || s !== s.trim() || !/[a-z0-9]/i.test(s)))) {
    return "editorialStandard.brandTerms must be an array of trimmed strings, each with a letter or digit";
  }
  for (const key of ["citationHosts", "competitorHosts"]) {
    const v = cfg[key];
    if (v !== undefined && (!Array.isArray(v) || v.some((s) => typeof s !== "string" || !HOST_ENTRY.test(s)))) {
      return `editorialStandard.${key} must be an array of host names or ".suffix" entries (no scheme, path or spaces)`;
    }
  }
  return null;
}
