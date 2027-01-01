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
 * Two kinds of finding (severity), decided after the third independent review of PR #70
 * (reassessment REASSESSMENT_bwt70_38434012_2026-12-10):
 *
 *   errors (block publication; each is a closed, positive rule a checker can decide exactly)
 *   - link-form             every link uses the one accepted form, [text](https://host/path) or
 *                           [text](/path) on one line; any other link syntax is refused
 *   - tracking-link         no accepted link carries a tracking parameter
 *   - competitor-link       no accepted link points to a host the site has declared a competitor
 *   - citation-host         where a site restricts external sources, every external link obeys it
 *   - editorial-scan-limit  the body is too large to scan in bounded time
 *
 *   advisories (reported with the article, never block it; free-text classification that three
 *   review rounds showed a word list cannot decide without both false refusals and misses)
 *   - title-promise         the body covers what the title names (the title alone does not count)
 *   - promotional-opening   the first paragraph informs; it does not open with the brand or a CTA
 *   - promotional-share     paragraphs that promote the site stay a small share of the body
 *
 * Every threshold is per-site configuration (contentContext.editorialStandard); the defaults
 * below apply when a site declares nothing. A site may relax a default only by declaring it.
 *
 * KNOWN LIMITS (advisories; recorded, not fixed, per the reassessment's closure rule)
 *   - Promotion is a word-list judgement. Neutral prose that names the brand next to "we"/"our"
 *     ("In our archive, Avery Quill is listed as editor") reads as promotion; advice that uses a
 *     call-to-action phrase for something else ("sign up for county emergency alerts") counts;
 *     promotion phrased without a listed cue is missed.
 *   - Title coverage compares one-ending stems. An irregular form ("ran" for "running") is not
 *     covered, and two unrelated words that share a stem after one ending is removed can match.
 *   - Code is exempt from the HTML, autolink, bare-URL and e-mail checks only where codeRanges is
 *     sure it is code. Code it cannot place (a fence in a list item or block quote, a span across
 *     lines, anything after a "<" that can open markup) is checked as prose, so an example there
 *     is refused as link-form even though a renderer would show it as code.
 *   - An e-mail address with a non-ASCII local part ("ü@host") is not detected. cmark-gfm does not
 *     link it; pandoc's GFM reader does (R06 of PR #70, recorded under the closure rule).
 *   - The negation look-back is a 256-character slice, so it can start inside a word. A word that ends
 *     in a negation ("Unnever") exactly at that distance reads as a negation, and that call to action
 *     is not advised (R08 of PR #70, advisory). Promotion only advises, so this can hide an advisory,
 *     never block a draft.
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

/**
 * Bodies longer than this are refused before any pattern runs, so no input can make validation
 * slow (R03 of PR #70 measured 110 ms for 8,192 unmatched "<" under the old tag pattern). The
 * article word limit keeps real bodies far below it.
 */
export const MAX_EDITORIAL_SCAN_CHARS = 200_000;

/** Configuration keys a site may declare. Anything else is a typo and is refused at registration. */
export const EDITORIAL_STANDARD_KEYS = Object.freeze([
  "brandTerms",
  "maxPromotionalShare",
  "allowPromotionalOpening",
  "minTitleCoverage",
  "citationHosts",
  "competitorHosts",
  "antiSlop",
  "requireSources",
  "internalLinkTargets",
  "structuredBlocks",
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
const CTA_PATTERN = new RegExp(
  /\b(?:sign up|buy now|order now|shop now|contact us|call us|free trial|get started today|book (?:a|an|your) (?:appointment|consultation|call|demo|session)|schedule (?:a|an|your) (?:appointment|consultation|call|demo)|our (?:services?|products?|platform|team can)|we offer)\b/
    .source.replace(/ /g, "\\s+"),
  "i",
);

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
const NEGATION_BEFORE = /\b(?:never|not(?!\s+only\b)|don't|do not|avoid|without|before you)\s+(?:[a-z'’]+\s+){0,2}$/i;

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

function normalizeInternalTargets(raw) {
  if (!Array.isArray(raw)) return [];
  return raw
    .map((entry) => {
      if (typeof entry === "string") return { path: entry.trim(), label: null, description: null };
      if (entry && typeof entry === "object" && !Array.isArray(entry) && typeof entry.path === "string") {
        return {
          path: entry.path.trim(),
          label: typeof entry.label === "string" && entry.label.trim() ? entry.label.trim() : null,
          description: typeof entry.description === "string" && entry.description.trim() ? entry.description.trim() : null,
        };
      }
      return null;
    })
    .filter(Boolean);
}

export function resolveStandard(site) {
  const cfg = site.contentContext?.editorialStandard ?? {};
  const declared = Array.isArray(cfg.brandTerms) && cfg.brandTerms.length > 0;
  const blocks = cfg.structuredBlocks && typeof cfg.structuredBlocks === "object" && !Array.isArray(cfg.structuredBlocks)
    ? cfg.structuredBlocks
    : {};
  return {
    brandPatterns: brandTermsFor(site).map((t) => brandPattern(t, declared ? 1 : 4)).filter(Boolean),
    maxPromotionalShare: cfg.maxPromotionalShare ?? DEFAULT_MAX_PROMOTIONAL_SHARE,
    allowPromotionalOpening: cfg.allowPromotionalOpening === true,
    minTitleCoverage: cfg.minTitleCoverage ?? DEFAULT_MIN_TITLE_COVERAGE,
    citationHosts: Array.isArray(cfg.citationHosts) ? cfg.citationHosts : null,
    competitorHosts: Array.isArray(cfg.competitorHosts) ? cfg.competitorHosts : [],
    antiSlop: cfg.antiSlop !== false,
    requireSources: cfg.requireSources === true,
    internalLinkTargets: normalizeInternalTargets(cfg.internalLinkTargets),
    structuredBlocks: {
      shortAnswer: blocks.shortAnswer === true,
      faq: blocks.faq === true,
      sources: blocks.sources === true,
    },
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

/**
 * The one link form an article may use (R03 of PR #70 reassessment): inline, on one line, no title,
 * and a destination with no whitespace, parentheses, angle brackets, quotes, backticks or
 * backslashes. Everything Markdown or HTML can render as a link in any other way is refused as
 * link-form, so the host and tracking rules below only ever see a destination this grammar parsed
 * exactly. Matching is linear: every class excludes its own delimiters. A label holds no line
 * ending (LF or CR: CommonMark ends a line at either) and no backslash, so an escaped "\]" cannot
 * make the label end where CommonMark does not (R05 of PR #70).
 */
const ACCEPTED_LINK = /!?\[([^[\]\\\r\n]*)\]\(([^\s()<>"'`\\]+)\)/g;
/** An accepted destination: an absolute http(s) URL with a host, or a root-relative path. */
const ACCEPTED_DESTINATION = /^(?:https?:\/\/[^/?#]+(?:[/?#].*)?|\/(?!\/).*)$/i;
/** A decoded destination: the raw destination's character class, no controls, no undecoded reference. */
const SAFE_DECODED_DESTINATION = /^(?![^]*&(?:[a-z][a-z0-9]*|#[0-9]+|#x[0-9a-f]+);)[^\s()<>"'`\\\x00-\x1f\x7f]+$/i;
/**
 * Link syntax left in the body once the accepted links are removed. Each entry names a construct
 * that renders, or may render, as a link: inline and reference links ("](", "]["), reference
 * definitions ("]:", whatever line the destination is on), HTML anchors and any href attribute
 * (data-href included: it is refused as link syntax, never read as a host), angle-bracket
 * autolinks, and the bare URLs, www. hosts and
 * e-mail addresses that GitHub-flavoured Markdown links automatically. The third entry marks the
 * forms checked inside code as well; the others are checked outside code only.
 */
const RESIDUAL_LINK_FORMS = [
  ["inline or reference link", /\]\(|\]\[/, true],
  ["reference definition", /\]:/, true],
  ["HTML link", /<a[\s>/]|href\s*=/i],
  // CommonMark's own autolink grammar (R08 of PR #70): "<" + scheme + ":" or "<" + local part + "@",
  // then a run that excludes only C0 controls, space, "<" and ">" (pandoc links through DEL, so DEL
  // stays in the run), closed by ">". A Unicode space (which JavaScript's \s matches and the grammar
  // does not) or a character reference that decodes to a terminator cannot end the match early
  // (R07), and prose such as "<Note: keep clear>" or "x<y@t", which no renderer links, is not
  // refused (R08). An e-mail run that holds a Unicode space is still refused, although CommonMark links
  // none and GFM links only the ASCII address inside it (fail closed, R09 matrix). Read from the raw text
  // first, then the decoded text.
  ["angle-bracket autolink", /<[a-z][a-z0-9+.-]{1,31}:[^\x00-\x20<>]*>|<[^\x00-\x20<>@]+@[^\x00-\x20<>]*>/i],
  // "_www.host" is an italic GFM autolink, so "_" does not hide "www." (R04 of PR #70, second review).
  // GFM extended autolinks accept "_" and "-" in domain labels, and an e-mail autolink's last label
  // may be one character or end in a digit, so neither is required to look like a real host (R05).
  // Linear on any input (R06): the scheme is capped at CommonMark's 32 characters and the e-mail local
  // part starts only where its run starts, so no run is rescanned from every position. An unanchored
  // match still finds the same forms. "." and "-" before "www." do not hide it: pandoc's GFM reader
  // links ".www." and "-www." (R06).
  ["bare URL", /[a-z][a-z0-9+.-]{0,31}:\/\/|(?<![a-z0-9])www\.[a-z0-9_-]/i],
  ["e-mail address", /(?<![a-z0-9._%+-])[a-z0-9._%+-]+@[a-z0-9_-]+(?:\.[a-z0-9_-]+)*\.[a-z0-9_-]*[a-z0-9]/i],
];

/**
 * Where the body has Markdown code that every CommonMark/GFM reading agrees is code. Anything this
 * cannot place exactly is prose, so the checks that skip code fail closed (R04 of PR #70, second
 * review):
 *   - Lines end at LF, CR or CRLF (CommonMark), so a CRLF body is read like an LF body.
 *   - A fenced block counts only when its opening fence starts in column 0 (a fence in column 0 is
 *     always a top-level block) and a closing fence of the same character, at least as long, ends
 *     it. An unclosed fence is prose, not code to the end of the body.
 *   - A code span counts only when every backtick in its paragraph (blank-line delimited) is on
 *     the span's own line, that line has no "|" (a GFM table cell boundary cuts spans), and the
 *     paragraph has no backslash before a backtick. A heading, list item, block quote or thematic
 *     break inside the paragraph then cannot change which backticks pair.
 *   - Everything after the first point where the reading becomes uncertain is prose: a "<" that
 *     can open HTML, a comment or an autolink outside code (an earlier construct can swallow a
 *     backtick or a whole fence), or a line with ``` or ~~~ that is not a column-0 fence (a fence
 *     in a list item, block quote or indented code, whose extent depends on its container).
 * Linear: each line and each backtick run is visited once.
 * @returns {[number, number][]} [start, end) offsets into String(text), in order
 */
export function codeRanges(text) {
  const src = String(text);
  const ranges = [];
  const lines = [];
  const lineRe = /([^\r\n]*)(\r\n|\r|\n|$)/g;
  for (let m = lineRe.exec(src); m; m = lineRe.exec(src)) {
    lines.push({ at: m.index, end: m.index + m[1].length, text: m[1] });
    if (m[2] === "") break;
  }
  let fence = null; // { char, len, lines: [start, end][] }
  let para = []; // the current paragraph's lines
  // Keeps the paragraph's spans that end before `cut`; true when an uncertain point was found.
  const flush = (cut = Infinity) => {
    const stop = paragraphSpans(src, para, cut, ranges);
    para = [];
    return stop;
  };
  for (const line of lines) {
    if (fence) {
      const close = /^ {0,3}(`{3,}|~{3,})[ \t]*$/.exec(line.text);
      fence.lines.push([line.at, line.end]);
      if (close && close[1][0] === fence.char && close[1].length >= fence.len) {
        for (const r of fence.lines) if (r[1] > r[0]) ranges.push(r);
        fence = null;
      }
      continue;
    }
    const open = /^(`{3,}|~{3,})(.*)$/.exec(line.text);
    // A backtick fence's info string cannot contain a backtick; such a line is not a fence.
    if (open && !(open[1][0] === "`" && open[2].includes("`"))) {
      if (flush()) return ranges;
      fence = { char: open[1][0], len: open[1].length, lines: [[line.at, line.end]] };
    } else if (/`{3}|~{3}/.test(line.text)) {
      flush(line.at); // a fence-like line outside column 0: its extent is uncertain
      return ranges;
    } else if (/^[ \t]*$/.test(line.text)) {
      if (flush()) return ranges;
    } else {
      para.push(line);
    }
  }
  if (!fence) flush();
  return ranges;
}

/**
 * Can open raw HTML, an HTML comment or an autolink: "<" not followed by whitespace or line end.
 * "<=" is a comparison only before whitespace or line end; "<=`a@b.c>" is an e-mail autolink
 * ("=" and "`" are legal in its local part), so it ends the exemption (R05 of PR #70).
 */
const MARKUP_START = /<(?![\s]|=(?:\s|$)|$)/gm;

function paragraphSpans(src, para, cut, out) {
  if (para.length === 0) return false;
  const start = para[0].at;
  const end = Math.min(para[para.length - 1].end, cut);
  if (end <= start) return false;
  const withTicks = para.filter((l) => l.text.includes("`"));
  const spans = [];
  const body = src.slice(start, end);
  if (withTicks.length === 1 && !body.includes("\\`") && !withTicks[0].text.includes("|")) {
    lineSpans(src, withTicks[0].at, Math.min(withTicks[0].end, end), spans);
  }
  // The first markup-capable "<" outside a span ends every exemption from that point on.
  // Spans and matches both come in order, so one pointer walks the spans (linear, not spans x "<").
  let stopAt = Infinity;
  let k = 0;
  for (const m of body.matchAll(MARKUP_START)) {
    const at = start + m.index;
    while (k < spans.length && spans[k][1] <= at) k += 1;
    if (!(k < spans.length && at >= spans[k][0])) {
      stopAt = at;
      break;
    }
  }
  for (const s of spans) if (s[1] <= stopAt) out.push(s);
  return stopAt !== Infinity || cut !== Infinity;
}

/** CommonMark run-length pairing of backtick runs within one line. */
function lineSpans(src, start, end, out) {
  const runs = [...src.slice(start, end).matchAll(/`+/g)].map((m) => ({ at: m.index, len: m[0].length }));
  // For each run length, the indices of the runs of that length in order. The closing run for an
  // opener is the next run of the same length, found by advancing a pointer, never by rescanning.
  const byLength = new Map();
  runs.forEach((r, i) => {
    if (!byLength.has(r.len)) byLength.set(r.len, []);
    byLength.get(r.len).push(i);
  });
  const next = new Map();
  let i = 0;
  while (i < runs.length) {
    const run = runs[i];
    const same = byLength.get(run.len);
    let p = next.get(run.len) ?? 0;
    while (p < same.length && same[p] <= i) p += 1;
    next.set(run.len, p);
    if (p >= same.length) {
      i += 1; // no closing run: these backticks are literal text
      continue;
    }
    const close = runs[same[p]];
    out.push([start + run.at, start + close.at + close.len]);
    i = same[p] + 1;
  }
}

/** `text` with every code range blanked to spaces (newlines kept), so offsets are unchanged. */
export function withoutCode(text) {
  const src = String(text);
  let out = "";
  let from = 0;
  for (const [s, e] of codeRanges(src)) {
    out += src.slice(from, s) + src.slice(s, e).replace(/[^\n]/g, " ");
    from = e;
  }
  return out + src.slice(from);
}

/**
 * Parse the body's links against the accepted grammar.
 * @returns {{links: {text: string, destination: string, raw: string}[], refused: {form: string, sample: string}[]}}
 *   `links` are accepted-form links (destination decoded); `refused` lists every other link
 *   construct, including an accepted-form link whose destination is not http(s) or root-relative.
 */
export function parseLinks(body) {
  // codeRanges ends a line at LF, CR or CRLF itself, and every pattern below reads CR as whitespace.
  const text = String(body);
  const links = [];
  const refused = [];
  // Every estate renderer turns [text](url) into a link even inside a code span, so link syntax is
  // parsed in code too. Replacements keep the length, so code offsets still line up with the residue.
  const residue = text.replace(ACCEPTED_LINK, (raw, label, dest, offset) => {
    // A "[" after an odd run of backslashes is literal text, not a link opener, so the destination is
    // prose a GFM renderer may still autolink (R08 of PR #70: "\[a](/p#https://rival/x)"). It stays in
    // the residue, where "](" refuses it. Each match counts only the run just before it: linear.
    // An image opener "![" is never escaped at its "[" (the character before it is "!").
    let bs = 0;
    if (raw[0] === "[") for (let i = offset - 1; i >= 0 && text[i] === "\\"; i--) bs++;
    if (bs % 2 === 1) return raw;
    const destination = decodeEntities(dest);
    // The decoded destination must still satisfy the raw grammar: a reference this module cannot
    // decode, or one that decodes to whitespace, a backslash or a delimiter, could move the host,
    // the path or the query ("/&sol;host" is "//host"; "/&bsol;host" and "/&Tab;/host" reach a
    // browser as "//host").
    if (ACCEPTED_DESTINATION.test(destination) && SAFE_DECODED_DESTINATION.test(destination)) {
      links.push({ text: label, destination, raw });
    } else {
      refused.push({ form: "unsupported destination", sample: raw });
    }
    // The label keeps its column: "[" is one character and "![" two (R05 of PR #70: a one-column
    // shift made code ranges from the text blank the character after a span in the residue).
    return `${raw.startsWith("!") ? "  " : " "}${label}`.padEnd(raw.length, " ");
  });
  // Code is shown as text: an HTML, autolink, bare-URL or e-mail example inside code is not a link
  // (R04 of PR #70: published technical articles show HTML and URL examples in code).
  let outsideCode = "";
  let from = 0;
  for (const [s, e] of codeRanges(text)) {
    outsideCode += residue.slice(from, s) + residue.slice(s, e).replace(/[^\n]/g, " ");
    from = e;
  }
  outsideCode += residue.slice(from);
  // An angle-bracket autolink outranks an inline link in CommonMark and may contain "[", "]", "(" and
  // ")", so "<javascript:x//[](/ok)>" is one autolink. It is read from the text with only code
  // blanked, before accepted links are blanked into spaces that would split it (R06 of PR #70).
  const textOutsideCode = withoutCode(text);
  for (const [form, re, inCode] of RESIDUAL_LINK_FORMS) {
    // Entity-decoded too: "https&#58;//host" can still be auto-linked by a renderer.
    const source = form === "angle-bracket autolink" ? textOutsideCode : inCode ? residue : outsideCode;
    const decoded = decodeEntities(source);
    const hay = form === "angle-bracket autolink" && re.test(source) ? source : decoded;
    const m = re.exec(hay);
    if (m) refused.push({ form, sample: hay.slice(Math.max(0, m.index - 20), m.index + 40).replace(/\s+/g, " ").trim() });
  }
  return { links, refused };
}

/**
 * Reader-visible text: accepted links become their text; reference definitions (and an indented
 * destination on the next line), other link destinations, HTML tags and bare URLs are removed. A
 * URL on the site's own domain is not a brand mention, and a title word hidden in a link target
 * ("/tax/law") does not cover the title (R02, R03 of PR #70). Every pattern is linear: the tag
 * pattern cannot cross another "<", so unmatched "<" cost one step each.
 */
export function visibleText(text) {
  return String(text)
    .replace(ACCEPTED_LINK, " $1 ")
    .replace(/^.*\]:.*(?:\n[ \t]+\S.*)?$/gm, " ")
    .replace(/\]\([^)\n]*\)?/g, "]")
    .replace(/<[^<>]*>/g, " ")
    .replace(/\b(?:[a-z][a-z0-9+.-]{0,31}:)?\/\/[^\s)<>"'\]]+/gi, " ")
    .replace(/(?<![a-z0-9.-])www\.[^\s)<>"'\]]+/gi, " ");
}

/**
 * Quoted text is reported speech ("the ad said 'buy now'"), not the article selling. A single quote
 * opens only after a non-letter and closes only before one, so "don't" and "it's" are not quotes.
 */
function unquoted(text) {
  return text.replace(/"[^"\n]*"|“[^”\n]*”|‘[^’\n]*’|(?<![a-z0-9])'[^'\n]+'(?![a-z0-9])/gi, " ");
}

// Bounded look-around windows keep each hit's check constant-size, so a sentence with many hits is
// scanned in linear time (R07 of PR #70: rescanning the whole sentence per hit was quadratic). The
// negation is a word plus at most two words before the hit; 256 characters covers it unless a word
// is longer than about 120 characters (a known limit of an advisory check). OFFER_VERB is anchored
// and spans at most 40 + 15 characters, so a 96-character window is exact.
const NEGATION_WINDOW = 256;
const OFFER_WINDOW = 96;

function sellsInSentence(sentence) {
  for (const m of sentence.matchAll(new RegExp(CTA_PATTERN.source, "gi"))) {
    if (!NEGATION_BEFORE.test(sentence.slice(Math.max(0, m.index - NEGATION_WINDOW), m.index))) return true;
  }
  return false;
}

function brandSells(sentence, brandPatterns) {
  const cue = SELLING_CUE.test(sentence);
  for (const re of brandPatterns) {
    for (const hit of sentence.matchAll(new RegExp(re.source, "gi"))) {
      if (cue) return true;
      const end = hit.index + hit[0].length;
      if (OFFER_VERB.test(sentence.slice(end, end + OFFER_WINDOW))) return true;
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
 * "policies"/"policy", "filing"/"file", "running"/"run" and "violations"/"violation" compare equal
 * while "contractual"/"contractor", "constraints"/"construction", "costume"/"cost",
 * "county"/"count" and "battery"/"batter" do not. A final "y" or "ies" becomes "i" (so the "y" of
 * "county" is kept, R03 of PR #70), and a doubled consonant left by "-ing", "-ed" or "-er" is
 * undoubled ("runn" -> "run"). Both the title word and each body word go through the same function,
 * and the comparison is equality, never a prefix.
 */
const ENDINGS = ["ations", "ation", "ments", "ment", "ings", "ing", "ions", "ion", "ies", "ers", "er", "ed", "es", "y", "e", "s"];
const UNDOUBLE_AFTER = new Set(["ings", "ing", "ers", "er", "ed"]);
export function stem(word) {
  let w = String(word).toLowerCase().replace(/['’]s$/, "").replace(/['’-]/g, "");
  for (const end of ENDINGS) {
    if (w.endsWith(end) && w.length - end.length >= 3 && !(end === "s" && /(?:ss|us|is)$/.test(w))) {
      w = w.slice(0, -end.length);
      if (end === "ies" || end === "y") w += "i";
      else if (UNDOUBLE_AFTER.has(end) && /([b-df-hj-km-np-rtv-z])\1$/.test(w) && !/(?:ll|ss|zz)$/.test(w)) w = w.slice(0, -1);
      break;
    }
  }
  return w;
}

// Strip leading and trailing apostrophes and hyphens in one pass. The regex form
// /^['-]+|['-]+$/ retried the trailing run from every hyphen of "a-----b", which was quadratic
// (R07 of PR #70).
function trimQuoteHyphen(w) {
  let s = 0;
  let e = w.length;
  while (s < e && (w[s] === "'" || w[s] === "-")) s++;
  while (e > s && (w[e - 1] === "'" || w[e - 1] === "-")) e--;
  return w.slice(s, e);
}

function titleTerms(title) {
  return title
    .toLowerCase()
    .replace(/[’‘]/g, "'")
    .replace(/[^a-z0-9\s'-]/g, " ")
    .split(/\s+/)
    .map(trimQuoteHyphen)
    .filter((w) => (w.length >= 3 || /\d/.test(w)) && !TITLE_STOPWORDS.has(w));
}

/**
 * The stems a body offers for title coverage: every visible word, plus every run of two or three
 * consecutive alphabetic words in the same clause joined, so a hyphenated title term ("x-ray",
 * "e-commerce") is covered by "x ray", "x-ray", "xray" or "ecommerce", and a hyphenated body token
 * ("1099-K") by itself. Separate numbers are never joined and no join crosses punctuation, so
 * "20. 26" does not cover "2026" (R03 of PR #70).
 */
export function bodyStems(body) {
  const stems = new Set();
  for (const clause of visibleText(body).toLowerCase().replace(/’/g, "'").split(/[.!?;:,()[\]{}"“”\n]+/)) {
    const tokens = clause.split(/[^a-z0-9'-]+/).map(trimQuoteHyphen).filter(Boolean);
    // A hyphenated token ("1099-k", "x-ray") is one written word: its joined form always counts.
    for (const t of tokens) if (t.includes("-")) stems.add(stem(t.replace(/-/g, "")));
    const words = tokens.flatMap((w) => w.split("-")).filter(Boolean);
    for (let i = 0; i < words.length; i++) {
      stems.add(stem(words[i]));
      for (let n = 2; n <= 3 && i + n <= words.length; n++) {
        const run = words.slice(i, i + n);
        if (run.every((w) => /^[a-z]+$/.test(w))) stems.add(stem(run.join("")));
      }
    }
  }
  return stems;
}

export function termCovered(term, stems) {
  return stems.has(stem(term.replace(/-/g, "")));
}

/**
 * HTML5 named character references that stand for ASCII characters, by exact (case-sensitive)
 * name, as CommonMark decodes them (R04 of PR #70, second review: "&sol;", "&quest;", "&commat;"
 * and their kind could move a link's host, path or query past the checks). A name not listed
 * stays undecoded, and an accepted link whose destination keeps one is refused as link-form.
 */
const NAMED_ENTITIES = {
  Tab: "\t", NewLine: "\n", excl: "!", quot: '"', QUOT: '"', num: "#", dollar: "$", percnt: "%",
  amp: "&", AMP: "&", apos: "'", lpar: "(", rpar: ")", ast: "*", midast: "*", plus: "+",
  comma: ",", period: ".", sol: "/", colon: ":", semi: ";", lt: "<", LT: "<", equals: "=",
  gt: ">", GT: ">", quest: "?", commat: "@", lsqb: "[", lbrack: "[", bsol: "\\", rsqb: "]",
  rbrack: "]", Hat: "^", lowbar: "_", UnderBar: "_", grave: "`", DiacriticalGrave: "`",
  lcub: "{", lbrace: "{", verbar: "|", vert: "|", VerticalLine: "|", rcub: "}", rbrace: "}",
  fjlig: "fj",
};

/** Decode numeric references and the ASCII named references above; anything else is kept. */
export function decodeEntities(value) {
  return String(value).replace(/&(?:#([0-9]{1,7})|#[xX]([0-9a-fA-F]{1,6})|([A-Za-z][A-Za-z0-9]*));/g, (all, dec, hex, name) => {
    if (name !== undefined) return Object.hasOwn(NAMED_ENTITIES, name) ? NAMED_ENTITIES[name] : all;
    const code = dec !== undefined ? Number(dec) : parseInt(hex, 16);
    return code > 0 && code <= 0x10ffff ? String.fromCodePoint(code) : all;
  });
}

/** The decoded destinations of the body's accepted-form links (see parseLinks). */
export function linksOf(body) {
  return [...new Set(parseLinks(body).links.map((l) => l.destination))];
}

/** @deprecated kept for callers of 0.38.0 prereleases; use linksOf. */
export const externalLinks = linksOf;

function hostMatches(host, entry) {
  const s = normalizeHost(entry.trim().replace(/^\./, ""));
  return s !== "" && (host === s || host.endsWith(`.${s}`));
}

function finding(severity, code, message, detail) {
  return detail === undefined ? { code, severity, message } : { code, severity, message, detail };
}
const error = (...a) => finding("error", ...a);
const advisory = (...a) => finding("advisory", ...a);

/** True when `host` is the site's own host or one of its subdomains. */
function isOwnHost(host, siteHost) {
  return Boolean(siteHost) && (host === siteHost || host.endsWith(`.${siteHost}`));
}

/**
 * @returns {{code:string,severity:"error"|"advisory",message:string,detail?:unknown}[]} every
 *   finding; empty when the article passes. validateArticle blocks on errors and reports
 *   advisories as warnings.
 */
export function checkEditorialStandard({ article, site }) {
  const std = resolveStandard(site);
  const findings = [];
  const body = String(article.body ?? "");
  if (body.length > MAX_EDITORIAL_SCAN_CHARS) {
    return [error(
      "editorial-scan-limit",
      `The body is ${body.length} characters; the editorial check scans at most ${MAX_EDITORIAL_SCAN_CHARS}.`,
      body.length,
    )];
  }

  // ── advisories ────────────────────────────────────────────────────────────
  // title-promise: the BODY's reader-visible text should cover the title's terms. The existing
  // topic-drift check reads title + meta + body together, so a keyword placed only in the title
  // satisfies it; a word only inside a link destination does not count here either.
  const terms = titleTerms(article.title ?? "");
  if (terms.length > 0) {
    const stems = bodyStems(body);
    const missing = terms.filter((t) => !termCovered(t, stems));
    const coverage = (terms.length - missing.length) / terms.length;
    if (coverage < std.minTitleCoverage && missing.length >= MIN_MISSING_TITLE_TERMS) {
      findings.push(advisory(
        "title-promise",
        `The body may not deliver what the title names: ${missing.join(", ")} never appear in it ` +
          `(${Math.floor(coverage * 100)}% of title terms covered, ${Math.floor(std.minTitleCoverage * 100)}% expected).`,
        missing,
      ));
    }
  }

  const paras = paragraphsOf(body);
  if (paras.length > 0) {
    if (!std.allowPromotionalOpening && isPromotional(paras[0], std.brandPatterns)) {
      findings.push(advisory(
        "promotional-opening",
        "The opening paragraph appears to promote the site. Open with the answer or the information the title promises.",
      ));
    }
    const promo = paras.filter((p) => isPromotional(p, std.brandPatterns)).length;
    const share = promo / paras.length;
    if (share > std.maxPromotionalShare) {
      findings.push(advisory(
        "promotional-share",
        `${promo} of ${paras.length} body paragraphs appear to promote the site (${Math.floor(share * 100)}%); ` +
          `the site's limit is ${Math.floor(std.maxPromotionalShare * 100)}%.`,
        { promotional: promo, paragraphs: paras.length },
      ));
    }
  }

  // ── errors: links ─────────────────────────────────────────────────────────
  const { links, refused } = parseLinks(body);
  for (const r of refused) {
    findings.push(error(
      "link-form",
      `Unsupported link syntax (${r.form}): "${r.sample}". Use only [text](https://host/path) or [text](/path) on one line.`,
      r.form,
    ));
  }
  // Root-relative links resolve against the site itself, so "/guide?utm_source=x" is checked for
  // tracking. Protocol-relative "//host" never reaches here: the grammar refuses it.
  const base = `https://${std.siteHost || "site.invalid"}/`;
  for (const { destination } of links) {
    let parsed;
    try { parsed = new URL(destination, base); } catch {
      findings.push(error("link-form", `Link destination is not a valid URL: ${destination}`, "invalid URL"));
      continue;
    }
    const host = normalizeHost(parsed.hostname);
    const tracking = [...parsed.searchParams.keys()].filter((k) => TRACKING_PARAM.test(k));
    if (tracking.length > 0) {
      findings.push(error("tracking-link", `Link carries tracking parameters (${tracking.join(", ")}): ${destination}`, destination));
    }
    // The site's own host (and its subdomains) is always allowed, whatever the lists say.
    if (isOwnHost(host, std.siteHost)) continue;
    if (std.competitorHosts.some((c) => hostMatches(host, c))) {
      // One refusal per link: a competitor is never also reported as an unlisted citation host.
      findings.push(error("competitor-link", `Link to a declared competitor: ${host}`, host));
      continue;
    }
    if (std.citationHosts && !std.citationHosts.some((c) => hostMatches(host, c))) {
      findings.push(error(
        "citation-host",
        std.citationHosts.length === 0
          ? `External link to ${host}; this site allows no external links.`
          : `External link to ${host} is outside this site's allowed sources (${std.citationHosts.join(", ")}).`,
        host,
      ));
    }
  }
  return findings;
}

/**
 * Registration-time validation of the optional editorialStandard block. Returns an error string
 * or null. With the site's domain it also refuses a contradictory policy (R03 of PR #70): a
 * competitor entry naming the site's own host (own-host links are always allowed, so the entry
 * could never apply and the prompt would forbid what validation permits), and a citation entry
 * every host of which is a declared competitor (the prompt would offer a source that is refused).
 */
export function editorialStandardError(cfg, domain) {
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
  const competitors = cfg.competitorHosts ?? [];
  const siteHost = normalizeHost(domain);
  const ownEntry = competitors.find((c) => siteHost && (hostMatches(siteHost, c) || hostMatches(normalizeHost(c.replace(/^\./, "")), siteHost)));
  if (ownEntry !== undefined) {
    return `editorialStandard.competitorHosts entry "${ownEntry}" overlaps the site's own host ${siteHost} or its subdomains, which are always allowed`;
  }
  for (const c of cfg.citationHosts ?? []) {
    const covered = competitors.find((k) => hostMatches(normalizeHost(c.replace(/^\./, "")), k));
    if (covered !== undefined) {
      return `editorialStandard.citationHosts entry "${c}" is entirely inside competitorHosts entry "${covered}"; no link to it could pass`;
    }
  }
  if (cfg.antiSlop !== undefined && typeof cfg.antiSlop !== "boolean") {
    return "editorialStandard.antiSlop must be a boolean";
  }
  if (cfg.requireSources !== undefined && typeof cfg.requireSources !== "boolean") {
    return "editorialStandard.requireSources must be a boolean";
  }
  if (cfg.requireSources === true && Array.isArray(cfg.citationHosts) && cfg.citationHosts.length === 0) {
    return "editorialStandard.requireSources cannot be true when citationHosts is empty (no external source could pass)";
  }
  if (cfg.structuredBlocks !== undefined) {
    if (!cfg.structuredBlocks || typeof cfg.structuredBlocks !== "object" || Array.isArray(cfg.structuredBlocks)) {
      return "editorialStandard.structuredBlocks must be an object";
    }
    const allowedBlocks = new Set(["shortAnswer", "faq", "sources"]);
    for (const [k, v] of Object.entries(cfg.structuredBlocks)) {
      if (!allowedBlocks.has(k)) {
        return `editorialStandard.structuredBlocks has unsupported key "${k}"; allowed: shortAnswer, faq, sources`;
      }
      if (typeof v !== "boolean") {
        return `editorialStandard.structuredBlocks.${k} must be a boolean`;
      }
    }
  }
  if (cfg.internalLinkTargets !== undefined) {
    if (!Array.isArray(cfg.internalLinkTargets)) {
      return "editorialStandard.internalLinkTargets must be an array of site-relative paths or { path, label?, description? } objects";
    }
    const seen = new Set();
    for (const entry of cfg.internalLinkTargets) {
      let p = null;
      if (typeof entry === "string") {
        p = entry.trim();
      } else if (entry && typeof entry === "object" && !Array.isArray(entry) && typeof entry.path === "string") {
        p = entry.path.trim();
        if (entry.label !== undefined && (typeof entry.label !== "string" || !entry.label.trim())) {
          return "editorialStandard.internalLinkTargets[].label must be a non-empty string";
        }
        if (entry.description !== undefined && (typeof entry.description !== "string" || !entry.description.trim())) {
          return "editorialStandard.internalLinkTargets[].description must be a non-empty string";
        }
      } else {
        return "editorialStandard.internalLinkTargets entries must be site-relative path strings or { path } objects";
      }
      if (!p || !/^\/(?!\/)[^\s()<>"'`\\?#]*$/.test(p)) {
        return `editorialStandard.internalLinkTargets entry "${p ?? ""}" must be a clean site-relative path starting with "/" (no scheme, host, query, or whitespace)`;
      }
      const norm = p.replace(/\/+$/, "").toLowerCase() || "/";
      if (seen.has(norm)) {
        return `editorialStandard.internalLinkTargets contains duplicate path "${p}"`;
      }
      seen.add(norm);
    }
  }
  return null;
}
