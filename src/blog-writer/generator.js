/**
 * Article generation. The stage that did not previously exist.
 *
 * Before this module every article in the estate was hand-authored and the
 * "writer" in site-monitor was a template filler with no model behind it. The
 * constraints the publisher enforces were therefore discovered after authoring,
 * by hand. Here they are supplied to the model up front AND re-checked
 * deterministically afterwards, because a model asserting it obeyed a rule is
 * not evidence that it did.
 *
 * PROVIDER BOUNDARY
 *
 * Providers are injected. `local` drives the operator's Ollama instance and
 * needs no hosted credential, which is what makes this provable today; `hosted`
 * is the same interface against an API. Site registrations never name a model:
 * provider choice is a pipeline-level decision, not site configuration.
 *
 * FAIL CLOSED
 *
 * There is no template fallback. If generation or validation fails the pipeline
 * stops. Silent fallback to synthetic prose is precisely how an estate ends up
 * believing it has a writer when it does not.
 */

import { slugify, MIN_H2_COUNT, BODY_MIN_WORDS } from "./validators.js";
import { normalizeHost, resolveStandard } from "./editorialStandard.js";

/**
 * The response contract.
 *
 * `body` used to be a free string with the structure requested in prose. Models
 * complied inconsistently: observed runs returned well-formed JSON, clean
 * endings, and h2=0, which then failed `structure` in the validator. Asking
 * more politely does not fix a contract that cannot express the requirement.
 *
 * Sections are now first-class. The schema requires at least MIN_H2_COUNT of
 * them, each with a heading and prose, and the markdown body is ASSEMBLED here
 * rather than transcribed from the model. Heading count and non-empty sections
 * therefore cannot be violated by a compliant response, because the generator
 * writes the "## " markers itself.
 */
export const ARTICLE_RESPONSE_SCHEMA = {
  type: "object",
  properties: {
    title: { type: "string", description: "Article headline, 20-70 characters, no trailing period." },
    metaDescription: { type: "string", description: "Search snippet, 70-160 characters." },
    introduction: {
      type: "string",
      description:
        "Opening prose before the first heading. Several full sentences, not a single line.",
    },
    sections: {
      type: "array",
      minItems: MIN_H2_COUNT,
      description:
        `At least ${MIN_H2_COUNT} sections. Together with the introduction they must reach ` +
        `${BODY_MIN_WORDS} words of substantive prose.`,
      items: {
        type: "object",
        properties: {
          heading: { type: "string", description: "Short section heading. Do not include '##'." },
          body: {
            type: "string",
            description:
              `Several substantive paragraphs, roughly ${sectionWordTarget()} words. ` +
              "Explain, give concrete detail, do not restate the heading.",
          },
        },
        required: ["heading", "body"],
      },
    },
    imageQuery: { type: "string", description: "3-8 plain words describing an accompanying photograph." },
  },
  required: ["title", "metaDescription", "introduction", "sections", "imageQuery"],
};

/**
 * Words each section must carry to reach the article minimum.
 *
 * Derived, not chosen. The previous contract guaranteed that sections EXIST but
 * said nothing about depth, so a compliant response was three one-paragraph
 * stubs totalling ~250 words against a 400-word minimum. The floor is divided
 * across the sections plus the introduction, with headroom so hitting the target
 * per section clears the total rather than landing exactly on it.
 */
export function sectionWordTarget(minWords = BODY_MIN_WORDS, sections = MIN_H2_COUNT) {
  return Math.ceil((minWords * 1.25) / (sections + 1));
}

/**
 * Build the JSON response schema for a site. Existing sites that do not opt
 * into `editorialStandard.structuredBlocks` receive ARTICLE_RESPONSE_SCHEMA
 * verbatim. Sites that opt in add optional `shortAnswer`, `faq`, and/or
 * `sources`. `lastReviewed` is never requested from the model so review dates
 * cannot be fabricated.
 */
export function buildArticleResponseSchema(site) {
  const blocks = resolveStandard(site ?? {}).structuredBlocks;
  if (!blocks.shortAnswer && !blocks.faq && !blocks.sources) {
    return ARTICLE_RESPONSE_SCHEMA;
  }
  const properties = { ...ARTICLE_RESPONSE_SCHEMA.properties };
  const required = [...ARTICLE_RESPONSE_SCHEMA.required];
  if (blocks.shortAnswer) {
    properties.shortAnswer = {
      type: "string",
      description: "Concise direct answer (20-500 characters) that answers the reader's core question up front.",
    };
    required.push("shortAnswer");
  }
  if (blocks.faq) {
    properties.faq = {
      type: "array",
      maxItems: 10,
      description: "Optional frequently asked questions that match visible article content; omit or return [] if none fit naturally.",
      items: {
        type: "object",
        properties: {
          question: { type: "string" },
          answer: { type: "string" },
        },
        required: ["question", "answer"],
      },
    };
  }
  if (blocks.sources) {
    properties.sources = {
      type: "array",
      description: "Verified primary sources actually cited (never invent URLs, never use placeholder hosts).",
      items: {
        type: "object",
        properties: {
          org: { type: "string" },
          label: { type: "string" },
          url: { type: "string" },
        },
        required: ["org", "label", "url"],
      },
    };
  }
  return { type: "object", properties, required };
}

/**
 * Per-site contextual internal-link instructions. Injected only when the site
 * declares `editorialStandard.internalLinkTargets`.
 */
export function internalLinkPolicyLines(site) {
  const targets = resolveStandard(site).internalLinkTargets;
  if (targets.length === 0) return [];
  const formatted = targets.map((t) => {
    const note = [t.label, t.description].filter(Boolean).join(" - ");
    return note ? `${t.path} (${note})` : t.path;
  });
  return [
    `- include 1-2 natural contextual internal links using site-relative paths from this site's approved targets only: ${formatted.join("; ")}`,
    "- do not invent paths that are not listed above",
  ];
}

/**
 * Structured reader-first prompt instructions when opted in.
 */
export function structuredBlockLines(site) {
  const std = resolveStandard(site);
  const lines = [];
  if (std.structuredBlocks.shortAnswer) {
    lines.push("- include `shortAnswer` (20-500 chars): a direct, plain-English answer up front");
  }
  if (std.structuredBlocks.faq) {
    lines.push("- optionally include `faq` ([{\"question\":\"\",\"answer\":\"\"}]) only for real questions answered in the visible article; return [] if none fit");
  }
  if (std.structuredBlocks.sources || std.requireSources) {
    lines.push("- include `sources` ([{\"org\":\"\",\"label\":\"\",\"url\":\"https://...\"}]) only for real, verified primary sources; never invent URLs or dates");
  }
  return lines;
}

/** Assemble markdown from the structured response. The generator owns the H2s. */
export function assembleBody({ introduction, sections }) {
  const parts = [introduction.trim()];
  for (const section of sections) {
    parts.push(`## ${section.heading.trim()}`);
    parts.push(section.body.trim());
  }
  return parts.filter(Boolean).join("\n\n");
}

export class GenerationError extends Error {
  constructor(message, detail) {
    super(message);
    this.name = "GenerationError";
    this.detail = detail;
  }
}

/**
 * Outcome codes a provider can attach to a GenerationError's `detail.code`.
 *
 * PROVIDER_UNFUNDED: the hosted provider answered that the account has no usable
 * credit. Owner decision 2026-11-16: no additional API credit and no auto-reload,
 * so this is a terminal, non-retryable state for the run, not a transient error.
 * LOCAL_MODEL_UNREACHABLE: no model server answered at the local endpoint (for
 * example a GitHub-hosted runner, which has no Ollama). Distinct from a model
 * that answered with a rejected draft.
 */
export const PROVIDER_UNFUNDED = "PROVIDER_UNFUNDED";
export const LOCAL_MODEL_UNREACHABLE = "LOCAL_MODEL_UNREACHABLE";

/**
 * Classify a non-2xx hosted response as a funding failure. Reads only the error
 * TYPE and tests the message against a fixed pattern; the message itself is never
 * returned, logged or stored, because a provider error body can echo the request.
 * Anthropic documents 402 `billing_error`; an exhausted prepaid balance has also
 * been returned as 400 `invalid_request_error` "Your credit balance is too low".
 */
export function isUnfundedResponse(status, body) {
  const type = body?.error?.type;
  const message = typeof body?.error?.message === "string" ? body.error.message : "";
  if (status === 402 || type === "billing_error") return true;
  return status === 400 && /credit balance is too low/i.test(message);
}

/**
 * Build the instruction from the site's registered context. Nothing here is
 * site-coded: every site-specific value arrives through `site`.
 */
/**
 * The LINKS lines: the rules validation enforces, built from the site's resolved editorial
 * standard so the prompt never forbids what validation permits or offers what it refuses
 * (independent review R03 of PR #70: a competitor list naming the site's own host was printed as
 * forbidden although own-host links always pass).
 */
export function linkPolicyLines(site) {
  const std = resolveStandard(site);
  const lines = [
    "- write every link as [text](https://host/path) or [text](/path), on one line, with no title and no spaces, " +
      "parentheses or angle brackets in the destination; no bare URLs, www. addresses, e-mail addresses, " +
      "reference-style links, HTML links or <...> links; put example addresses, URLs and markup in a fenced code block " +
      "(``` at the start of its own line, not indented, closed by ```), or in `code` on a single line of its paragraph",
    "- links carry no tracking parameters (utm_*, gclid, fbclid and similar click identifiers)",
  ];
  if (std.siteHost) lines.push(`- links to ${std.siteHost} and its subdomains are always allowed`);
  if (std.citationHosts === null) {
    lines.push("- cite authoritative primary sources for facts and figures where they exist");
  } else if (std.citationHosts.length === 0) {
    lines.push(`- no other external links: name sources in the text without linking to them`);
  } else {
    lines.push(`- cite primary sources for facts and figures; other external links may point only to: ${std.citationHosts.join(", ")}`);
  }
  const ownHost = (c) => std.siteHost && normalizeHost(c.replace(/^\./, "")) &&
    (std.siteHost === normalizeHost(c.replace(/^\./, "")) || std.siteHost.endsWith(`.${normalizeHost(c.replace(/^\./, ""))}`) ||
      normalizeHost(c.replace(/^\./, "")).endsWith(`.${std.siteHost}`));
  const competitors = std.competitorHosts.filter((c) => !ownHost(c));
  if (competitors.length) lines.push(`- never link to: ${competitors.join(", ")}`);
  return lines;
}

/**
 * The READER VALUE lines: editorial advice that is reported, never enforced (title coverage and
 * promotion are advisories since the R03 reassessment of PR #70). Built from the same resolved
 * standard, and percentages are floored so a 0.999 limit reads "99%", not "100%".
 */
export function readerValueLines(site) {
  const std = resolveStandard(site);
  const name = site.name ?? site.domain;
  const share = std.maxPromotionalShare;
  const lines = ["- write for a reader who will never buy anything here: the article must be useful on its own"];
  if (std.minTitleCoverage > 0) {
    lines.push("- deliver what the title promises: explain each important word of the title in the body text");
  }
  if (!std.allowPromotionalOpening) {
    lines.push("- open with the answer or the key information, not with the site, the business or a call to action");
  }
  if (share < 1) {
    lines.push(share === 0
      ? `- do not promote ${name} or its services anywhere in the body`
      : `- mention ${name} or its services at most briefly, near the end; keep promotion to at most ${Math.floor(share * 100)}% of paragraphs`);
  }
  return lines;
}

export function buildPrompt({ site, keyword, supportingKeywords = [], occurrence, history, constraints, plannedTopic = null }) {
  const ctx = site.contentContext;
  const prohibited = [...new Set([...(ctx.prohibitedTerms ?? [])])];

  return [
    `You are writing one article for ${site.domain}.`,
    "",
    `AUDIENCE: ${ctx.audience}`,
    `VOICE: ${ctx.voice}`,
    ctx.expertise ? `EXPERTISE ANCHOR: ${ctx.expertise}` : null,
    "",
    `PRIMARY KEYWORD: ${keyword}`,
    plannedTopic ? `SCHEDULED TOPIC: ${plannedTopic.title}. Write this topic, not an alternative.` : null,
    plannedTopic?.description ? `SCHEDULED BRIEF: ${plannedTopic.description}` : null,
    supportingKeywords.length ? `SUPPORTING KEYWORDS: ${supportingKeywords.join("; ")}` : null,
    `PUBLICATION DATE: ${occurrence}`,
    "",
    "HARD CONSTRAINTS. Output violating any of these is rejected:",
    `- title: ${constraints.titleMin}-${constraints.titleMax} characters, no trailing period`,
    `- metaDescription: ${constraints.metaMin}-${constraints.metaMax} characters`,
    `- body: ${constraints.bodyMinWords}-${constraints.bodyMaxWords} words of Markdown`,
    `- body: at least ${constraints.minH2Count} '## ' sections, and NO '# ' H1`,
    "- body must end on a complete sentence",
    "- use the primary keyword naturally in the title and the opening paragraph",
    "- no placeholder text, no TODO, no bracketed instructions",
    prohibited.length
      ? `- these words and phrases are FORBIDDEN anywhere: ${prohibited.join(", ")}`
      : null,
    "- forbidden everywhere: cure, cures, guarantee, guaranteed, miracle, clinically proven, FDA approved",
    "- make no claim you cannot support; do not invent statistics, studies, names, or outcomes",
    resolveStandard(site).antiSlop
      ? "- no em-dashes, no spaced en-dashes, and no AI-filler phrases (write in plain, direct prose)"
      : null,
    "",
    "LINKS. Checked; an article that breaks one of these is rejected:",
    ...linkPolicyLines(site),
    ...internalLinkPolicyLines(site),
    ...(structuredBlockLines(site).length > 0
      ? ["", "READER-FIRST STRUCTURED FIELDS:", ...structuredBlockLines(site)]
      : []),
    "",
    "READER VALUE. Reviewed, not a rejection rule; departures are reported with the article:",
    ...readerValueLines(site),
    "",
    history.titles.length
      ? `ALREADY PUBLISHED. Do not repeat or near-duplicate these topics:\n${history.titles.map((t) => `- ${t}`).join("\n")}`
      : null,
    "",
    "Return ONE JSON object and nothing else, with exactly these keys:",
    '{"title":"","metaDescription":"","introduction":"","sections":[{"heading":"","body":""}],"imageQuery":""}',
    "",
    `sections: at least ${constraints.minH2Count} entries. Each needs a distinct heading and`,
    "  several substantive paragraphs. Do NOT write '## ' yourself: headings come from the",
    "  heading field and the markdown is assembled for you.",
    "introduction: the opening paragraphs, before the first heading.",
    "",
    "LENGTH IS A HARD REQUIREMENT AND IS THE MOST COMMON REASON OUTPUT IS REJECTED.",
    `The introduction plus all section bodies must total ${constraints.bodyMinWords}-${constraints.bodyMaxWords} words.`,
    `Write about ${sectionWordTarget(constraints.bodyMinWords, constraints.minH2Count)} words in the introduction AND in EACH section.`,
    "That means several paragraphs each, with concrete specifics: what to look for, what it",
    "means, what to do about it, and what changes with circumstances. Depth, not repetition.",
    "imageQuery: 3-8 plain words describing a photograph to accompany the article.",
    "Do not wrap the JSON in Markdown fences.",
  ]
    .filter((line) => line !== null)
    .join("\n");
}

/**
 * Re-prompt after a deterministic validation failure.
 *
 * The model is told exactly which rules it broke and given its own previous
 * output to repair. This is bounded. The pipeline caps attempts and then fails
 * closed. It is NOT a fallback: a repair that still fails validation publishes
 * nothing.
 */
/**
 * Issue details come from validators, but a repair prompt must never crash on a malformed one
 * (an object without toString, a cyclic value): render what is printable, else a fallback phrase.
 */
function detailText(detail, fallback) {
  const one = (v) => {
    if (typeof v === "string") return v.trim() || null;
    if (typeof v === "number" || typeof v === "boolean") return String(v);
    return null;
  };
  const parts = (Array.isArray(detail) ? detail : [detail]).map(one).filter(Boolean);
  return parts.length > 0 ? parts.join(", ") : fallback;
}

export const CORRECTION_INSTRUCTIONS = {
  "body-too-short": (issue) => {
    const actual = Number(detailText(issue.detail, "0")) || 0;
    const deficit = Math.max(0, BODY_MIN_WORDS - actual);
    return (
      `LENGTH: actualWords=${actual}, requiredWords=${BODY_MIN_WORDS}, deficitWords=${deficit}. ` +
      `Expand substantive explanation across the EXISTING sections, roughly ` +
      `${Math.ceil(deficit / MIN_H2_COUNT)} more words in each. Keep the same topic and the same ` +
      "section structure. Add concrete detail: specifics, conditions, what changes the answer. " +
      "Do not add filler, do not restate what is already written, do not make unsupported claims."
    );
  },
  "body-too-long": () => "LENGTH: the article is too long. Tighten, do not delete a whole section.",
  structure: (issue) =>
    `STRUCTURE: only ${detailText(issue.detail, "too few")} sections were usable. Return at least ` +
    `${MIN_H2_COUNT} entries in "sections", each with a distinct heading and real prose.`,
  "truncated-body": () => "TERMINATION: the last section stopped mid-sentence. Finish it.",
  "topic-drift": (issue) =>
    `TOPIC: the article did not cover its assigned keyword "${detailText(issue.detail, "")}". Rewrite so the ` +
    `keyword is the actual subject, used naturally in the title and opening paragraph.`,
  "prohibited-term": (issue) =>
    `FORBIDDEN WORDING: "${detailText(issue.detail, "")}" is not permitted on this site. Express the idea ` +
    `differently. Do NOT simply delete the word and leave a sentence that no longer makes sense.`,
  "title-length": (issue) =>
    `TITLE: ${detailText(issue.detail, "the wrong number of")} characters. Rewrite it to fit the stated range, no trailing period.`,
  "meta-length": (issue) =>
    `META DESCRIPTION: ${detailText(issue.detail, "the wrong number of")} characters. Rewrite it to fit the stated range.`,
  "duplicate-title": () => "DUPLICATE: that title is already published. Choose a different angle.",
  "duplicate-slug": () => "DUPLICATE: that slug is already published. Choose a different angle.",
  "placeholder-residue": () => "PLACEHOLDER: remove template or model residue and write the real text.",
  // title-promise, promotional-opening and promotional-share are advisories: they are reported
  // with the article and never reach a repair prompt, so they have no correction here.
  "tracking-link": (issue) => `LINKS: remove tracking parameters from ${detailText(issue.detail, "the flagged link")}.`,
  "competitor-link": (issue) => `LINKS: remove the link to ${detailText(issue.detail, "the flagged host")}; it is a competitor.`,
  "citation-host": (issue) =>
    `SOURCES: the link to ${detailText(issue.detail, "the flagged host")} is not an allowed source for this site. Cite an allowed ` +
    "authoritative source instead, or remove the link.",
  "link-form": (issue) =>
    `LINK FORM: ${detailText(issue.detail, "a link")} is not allowed. Write every link as [text](https://host/path) or ` +
    "[text](/path) on one line, with no title and no spaces, parentheses or angle brackets in the destination. " +
    "Do not write bare URLs, www. addresses, e-mail addresses, reference-style links or HTML links; " +
    "put an example address, URL or markup in a fenced code block (``` at the start of its own line, not indented, closed by ```), " +
    "or in `code` on a single line of its paragraph.",
  "editorial-scan-limit": () => "LENGTH: the body is far too long. Rewrite it within the stated word range.",
  "em-dash": () =>
    "STYLE: remove every em-dash (U+2014) from title, metaDescription, body, shortAnswer, and faq. Use commas, periods, colons, or parentheses.",
  "en-dash-as-em": () =>
    "STYLE: remove every spaced en-dash used as an em-dash. Use commas, periods, or parentheses.",
  "ai-filler": (issue) =>
    `STYLE: remove the AI-filler phrase "${detailText(issue.detail, "flagged phrase")}" and rewrite the sentence in plain, direct language.`,
  "short-answer-invalid": () =>
    "SHORT ANSWER: provide a concise, direct `shortAnswer` (20-500 characters) with no placeholder text or disallowed links.",
  "faq-invalid": () =>
    "FAQ: keep `faq` to at most 10 real question/answer pairs grounded in visible article content, each with a question (>=8 chars) and answer (>=20 chars).",
  "source-invalid": () =>
    "SOURCES: each source must include non-empty `org`, `label`, and a valid `https://` `url`. Never fabricate citations.",
  "source-placeholder": (issue) =>
    `SOURCES: remove placeholder source "${detailText(issue.detail, "flagged URL")}". Cite only real authoritative sources.`,
  "source-not-https": (issue) =>
    `SOURCES: replace non-HTTPS source "${detailText(issue.detail, "flagged URL")}" with an https:// primary source.`,
  "sources-missing": () =>
    "SOURCES: provide at least one verified primary source matching this site's allowed citation hosts.",
  "last-reviewed-invalid": () =>
    "REVIEW DATE: omit `lastReviewed` unless a valid non-future YYYY-MM-DD review date was explicitly provided.",
  "missing-internal-link": (issue) =>
    `INTERNAL LINKS: add 1-2 natural contextual site-relative links using only these approved targets: ${detailText(issue.detail, "the site's approved paths")}.`,
};

/**
 * Re-prompt after a deterministic validation failure.
 *
 * Each failure code maps to a TYPED correction naming the measured quantity, so
 * the retry targets the condition that actually failed instead of re-rolling the
 * same request. Raw validator objects are never handed to the model.
 *
 * Bounded: the pipeline caps attempts and then fails closed. A correction is
 * never permission to relax a requirement.
 */
export function buildRepairPrompt({ basePrompt, previous, issues }) {
  const corrections = issues.map((issue) => {
    const build = CORRECTION_INSTRUCTIONS[issue.code];
    return `- ${build ? build(issue) : detailText(issue.message, "Fix the reported problem.")}`;
  });
  return [
    basePrompt,
    "",
    "YOUR PREVIOUS ATTEMPT WAS REJECTED. Fix exactly these problems:",
    ...corrections,
    "",
    "Keep everything that was already acceptable. Previous attempt, for reference:",
    JSON.stringify(
      {
        title: previous.title,
        metaDescription: previous.metaDescription,
        imageQuery: previous.imageQuery,
        bodyExcerpt: `${previous.body.slice(0, 500)}...`,
      },
      null,
      1,
    ),
    "",
    "Return the same JSON object shape.",
  ].join("\n");
}

/** Extract the JSON object from a model response that may carry stray prose. */
export function parseModelJson(raw) {
  if (typeof raw !== "string" || raw.trim() === "") {
    throw new GenerationError("Model returned an empty response.");
  }
  let text = raw.trim();
  const fence = text.match(/```(?:json)?\s*([\s\S]*?)```/);
  if (fence) {
    text = fence[1].trim();
  }
  const start = text.indexOf("{");
  const end = text.lastIndexOf("}");
  if (start === -1 || end === -1 || end <= start) {
    throw new GenerationError("Model response contained no JSON object.", raw.slice(0, 400));
  }
  let parsed;
  try {
    parsed = JSON.parse(text.slice(start, end + 1));
  } catch (error) {
    throw new GenerationError(`Model response was not valid JSON: ${error.message}`, raw.slice(0, 400));
  }
  for (const key of ["title", "metaDescription", "introduction", "imageQuery"]) {
    if (typeof parsed[key] !== "string") {
      throw new GenerationError(`Model response is missing "${key}".`, Object.keys(parsed).join(","));
    }
  }
  if (!Array.isArray(parsed.sections) || parsed.sections.length === 0) {
    throw new GenerationError("Model response has no sections.", Object.keys(parsed).join(","));
  }
  for (const [index, section] of parsed.sections.entries()) {
    if (typeof section?.heading !== "string" || section.heading.trim() === "") {
      throw new GenerationError(`Section ${index + 1} has no heading.`);
    }
    if (typeof section?.body !== "string" || section.body.trim() === "") {
      throw new GenerationError(`Section ${index + 1} ("${section.heading}") has no body.`);
    }
  }
  return parsed;
}

/**
 * Ollama provider. The local lane. Requires no hosted credential, which is why
 * the generator is provable on this machine today.
 */
/**
 * Where the local model server lives. Defaults to this machine's Ollama. A
 * containerized runner cannot reach the host's loopback as 127.0.0.1, so it
 * names the host gateway here (for example http://host.docker.internal:11434)
 * instead of each consumer entrypoint growing its own endpoint logic.
 */
export const LOCAL_MODEL_ENDPOINT_ENV = "BLOG_WRITER_LOCAL_MODEL_ENDPOINT";
export const LOCAL_ENDPOINT_NOT_LOCAL = "LOCAL_ENDPOINT_NOT_LOCAL";

/**
 * The route calls this provider "local", and the zero-spend claim depends on it. So the endpoint
 * must be plain http to loopback, the container host gateway names, or an RFC 1918 address. A
 * remote URL here would send site content to someone else's model while the proof still said
 * "local" (lane 64 review of PR #64, LOW).
 */
export function isLocalModelEndpoint(value) {
  let url;
  try { url = new URL(value); } catch { return false; }
  if (url.protocol !== "http:") return false;
  const host = url.hostname.replace(/^\[|\]$/g, "");
  if (["localhost", "::1", "host.docker.internal", "host.lima.internal"].includes(host)) return true;
  const m = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/.exec(host);
  if (!m) return false;
  const [a, b] = [Number(m[1]), Number(m[2])];
  if (m.slice(1).some((o) => Number(o) > 255)) return false;
  return a === 127 || a === 10 || (a === 172 && b >= 16 && b <= 31) || (a === 192 && b === 168);
}
function defaultLocalEndpoint() {
  return process.env[LOCAL_MODEL_ENDPOINT_ENV]?.trim() || "http://127.0.0.1:11434";
}

export function createLocalProvider({ model = "phi4:14b", endpoint = defaultLocalEndpoint(), fetchImpl = fetch } = {}) {
  return {
    id: "local",
    model,
    async complete(prompt, { timeoutMs = 600_000, schema = ARTICLE_RESPONSE_SCHEMA } = {}) {
      if (!isLocalModelEndpoint(endpoint)) {
        // Refused before any byte is sent; the host is not echoed into the proof.
        throw new GenerationError(
          `${LOCAL_ENDPOINT_NOT_LOCAL}: the local model endpoint is not a loopback, host-gateway or private http address.`,
          { code: LOCAL_ENDPOINT_NOT_LOCAL },
        );
      }
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), timeoutMs);
      try {
        let response;
        try {
          response = await fetchImpl(`${endpoint}/api/generate`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            model,
            prompt,
            stream: false,
            // A JSON SCHEMA, not merely "json". Asking a mid-size local model to
            // remember four key names across a long prompt loses a field often
            // enough to matter; constraining decoding makes the shape mechanical
            // instead of hoped-for. Validation still runs afterwards.
            // Constrained decoding against the article contract. The section
            // array is what makes heading structure mechanical rather than
            // hoped-for.
            format: schema,
            options: { temperature: 0.7, num_predict: 4096 },
          }),
          signal: controller.signal,
          });
        } catch (error) {
          // A timeout abort is a slow model, not a missing one; keep it as-is.
          if (error?.name === "AbortError") throw error;
          throw new GenerationError(
            `${LOCAL_MODEL_UNREACHABLE}: no local model server answered at ${endpoint}.`,
            { code: LOCAL_MODEL_UNREACHABLE },
          );
        }
        if (!response.ok) {
          throw new GenerationError(`Local model returned ${response.status}.`);
        }
        const payload = await response.json();
        return payload.response ?? "";
      } finally {
        clearTimeout(timer);
      }
    },
  };
}

/**
 * Hosted provider, same interface, an API behind it. The key is read from the
 * environment BY NAME at call time and never logged, echoed, or stored on the
 * returned object.
 */
export function createHostedProvider({ model, endpoint, apiKeyEnv, fetchImpl = fetch }) {
  if (!model || !endpoint || !apiKeyEnv) {
    throw new GenerationError("Hosted provider needs model, endpoint and apiKeyEnv.");
  }
  return {
    id: "hosted",
    model,
    /** Routing skips an unavailable provider rather than failing the run. */
    isAvailable() {
      return Boolean(process.env[apiKeyEnv]?.trim());
    },
    async complete(prompt, { timeoutMs = 300_000 } = {}) {
      const apiKey = process.env[apiKeyEnv]?.trim();
      if (!apiKey) {
        throw new GenerationError(`${apiKeyEnv} is not set; hosted generation unavailable.`);
      }
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), timeoutMs);
      try {
        const response = await fetchImpl(endpoint, {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            "x-api-key": apiKey,
            "anthropic-version": "2023-06-01",
          },
          body: JSON.stringify({
            model,
            // Adaptive thinking (the model's default when `thinking` is
            // omitted) spends output tokens before the article JSON, and both
            // count against this cap. 4096 left the article at risk of
            // mid-JSON truncation once thinking ran; the raw-fetch transport
            // has no SDK timeout to protect, so give the response room.
            max_tokens: 16000,
            // Latency is a CONTRACT here, not a preference: the call sits
            // inside a CI job budget, behind a 300s per-attempt abort, with a
            // bounded repair loop. Left to its default effort the model can
            // think past the abort on a hard prompt - the book lane burned two
            // full job budgets (10 then 20 minutes, 2026-08-27) on exactly
            // that while six sibling lanes generated in under 90 seconds.
            // Low effort keeps generation in seconds; article QUALITY is owned
            // by the validators and the typed repair loop, never by effort.
            output_config: { effort: "low" },
            messages: [{ role: "user", content: prompt }],
          }),
          signal: controller.signal,
        });
        if (!response.ok) {
          // Status only. A provider error body can echo the request, so the body
          // is read for classification and then discarded, never surfaced.
          let errorBody = null;
          try { errorBody = await response.json(); } catch { errorBody = null; }
          if (isUnfundedResponse(response.status, errorBody)) {
            throw new GenerationError(
              `${PROVIDER_UNFUNDED}: hosted provider ${model} has no usable credit (HTTP ${response.status}). ` +
                "No additional AI spend is authorized; nothing was generated and the run stops here.",
              { code: PROVIDER_UNFUNDED, status: response.status },
            );
          }
          throw new GenerationError(`Hosted model returned ${response.status}.`);
        }
        const payload = await response.json();
        // The response is a content-block ARRAY and the first block is not
        // necessarily text: claude-sonnet-5 runs adaptive thinking by default,
        // so a `thinking` block precedes the text. Reading content[0].text
        // turned every valid response into "" and failed all seven estate
        // lanes on 2026-08-27. Collect the text blocks, wherever they sit.
        const text = Array.isArray(payload.content)
          ? payload.content
              .filter((block) => block?.type === "text")
              .map((block) => block.text ?? "")
              .join("")
          : "";
        if (text.trim() === "") {
          if (payload.stop_reason === "refusal") {
            throw new GenerationError("Hosted model refused the request (stop_reason=refusal).");
          }
          if (payload.stop_reason === "max_tokens") {
            throw new GenerationError(
              "Hosted response hit max_tokens before any text was produced.",
            );
          }
        }
        return text;
      } finally {
        clearTimeout(timer);
      }
    },
  };
}

/**
 * Generate one article. Returns structured output plus generation metadata; it
 * does NOT validate. The caller runs `validateArticle` so that generation can
 * never mark its own work acceptable.
 */
/**
 * Route generation across an ordered provider list.
 *
 * `liddy` exhausted its retries on two local models without ever producing a
 * body that met the length and structure rules. The answer is a stronger
 * provider, not a weaker validator: the constraints describe what a publishable
 * article is, and lowering them to fit a 12B model would publish worse articles
 * on all seven sites.
 *
 * Each provider gets the full repair budget before the next is tried. A
 * provider that cannot run at all (missing credential) is skipped and recorded,
 * so an absent hosted key degrades the route rather than failing the run.
 */
export async function generateWithProviderRouting({ providers, ...args }) {
  if (!Array.isArray(providers) || providers.length === 0) {
    throw new GenerationError("Provider routing needs at least one provider.");
  }
  const route = [];
  let lastError = null;

  for (const provider of providers) {
    if (typeof provider.isAvailable === "function" && !provider.isAvailable()) {
      route.push({ providerId: provider.id, model: provider.model, outcome: "unavailable" });
      continue;
    }
    try {
      const article = await generateArticle({ ...args, provider });
      return {
        ...article,
        generation: { ...article.generation, route: [...route, { providerId: provider.id, model: provider.model, outcome: "accepted" }] },
      };
    } catch (error) {
      lastError = error;
      const code = error?.detail?.code;
      route.push({
        providerId: provider.id,
        model: provider.model,
        outcome: code === PROVIDER_UNFUNDED ? "unfunded"
          : code === LOCAL_MODEL_UNREACHABLE ? "unreachable"
          : "rejected",
        reason: error.message,
      });
    }
  }

  const summary =
    `All ${providers.length} provider(s) failed to produce a valid article. ` +
    `Route: ${route.map((r) => `${r.providerId}:${r.outcome}`).join(" -> ")}`;
  // The last resort was unfunded: say so first, so the proof's failure reason and
  // the workflow summary name the cause instead of a generic provider failure.
  const unfunded = route.length > 0 && route[route.length - 1].outcome === "unfunded";
  throw new GenerationError(
    unfunded ? `${PROVIDER_UNFUNDED}: ${summary}` : summary,
    { route, lastError: lastError?.message ?? null, ...(unfunded ? { code: PROVIDER_UNFUNDED } : {}) },
  );
}

export async function generateArticle({
  site,
  keyword,
  supportingKeywords = [],
  plannedTopic = null,
  occurrence,
  history = { slugs: [], titles: [] },
  provider,
  constraints,
  validate,
  maxAttempts = 3,
  reviewedOn = null,
}) {
  if (!provider || typeof provider.complete !== "function") {
    throw new GenerationError("A provider with complete() is required.");
  }
  const basePrompt = buildPrompt({ site, keyword, supportingKeywords, occurrence, history, constraints, plannedTopic });
  const schema = buildArticleResponseSchema(site);
  const startedAt = new Date().toISOString();
  const attempts = [];
  let prompt = basePrompt;
  let article = null;
  let lastIssues = null;

  for (let attempt = 1; attempt <= maxAttempts; attempt += 1) {
    const parsed = parseModelJson(await provider.complete(prompt, { schema }));
    article = {
      title: parsed.title.trim(),
      // A scheduled URL is input identity, not a model-generated headline.
      slug: plannedTopic?.slug ?? slugify(parsed.title),
      metaDescription: parsed.metaDescription.trim(),
      body: assembleBody(parsed),
      imageQuery: parsed.imageQuery.trim(),
      keyword,
      supportingKeywords,
      ...(typeof parsed.shortAnswer === "string" && parsed.shortAnswer.trim()
        ? { shortAnswer: parsed.shortAnswer.trim() }
        : {}),
      ...(Array.isArray(parsed.faq) && parsed.faq.length > 0 ? { faq: parsed.faq } : {}),
      ...(Array.isArray(parsed.sources) && parsed.sources.length > 0 ? { sources: parsed.sources } : {}),
      // Human/caller-supplied review date only; model output is never trusted for lastReviewed.
      ...(typeof reviewedOn === "string" && reviewedOn.trim() ? { lastReviewed: reviewedOn.trim() } : {}),
    };

    // No validator supplied means the caller validates; return the first draft.
    if (typeof validate !== "function") {
      lastIssues = null;
      attempts.push({ attempt, issues: null });
      break;
    }

    const result = validate(article);
    attempts.push({ attempt, issues: result.ok ? null : result.issues.map((i) => i.code) });
    if (result.ok) {
      lastIssues = null;
      break;
    }
    lastIssues = result.issues;
    prompt = buildRepairPrompt({ basePrompt, previous: article, issues: result.issues });
  }

  if (lastIssues) {
    throw new GenerationError(
      `Generation failed validation after ${maxAttempts} attempts: ` +
        lastIssues.map((i) => i.code).join(", "),
      lastIssues,
    );
  }

  return {
    ...article,
    generation: {
      providerId: provider.id,
      model: provider.model,
      promptChars: basePrompt.length,
      attempts: attempts.length,
      attemptLog: attempts,
      startedAt,
      completedAt: new Date().toISOString(),
    },
  };
}
