/**
 * Optional reader-first structured blocks, citation hygiene, and contextual
 * internal-link validation for the shared blog writer.
 *
 * All structured fields (`shortAnswer`, `faq`, `sources`, `lastReviewed`) are
 * strictly opt-in so existing consumers remain backwards-compatible without any
 * config or schema change. Citations and review dates are never fabricated:
 * placeholder hosts, non-HTTPS URLs, tracking parameters, competitor hosts,
 * unapproved external citation hosts, and future review dates fail closed.
 */

import { normalizeHost, parseLinks, resolveStandard } from "./editorialStandard.js";

export const STRUCTURED_BLOCK_KEYS = Object.freeze(["shortAnswer", "faq", "sources"]);
export const SHORT_ANSWER_MIN_CHARS = 20;
export const SHORT_ANSWER_MAX_CHARS = 500;
export const MAX_FAQ_ITEMS = 10;

const ISO_DATE_RE = /^(\d{4})-(\d{2})-(\d{2})$/;
const TRACKING_PARAM_RE =
  /^(?:utm_.+|gclid|dclid|gbraid|wbraid|fbclid|msclkid|mc_cid|mc_eid|_hsenc|_hsmi|yclid|igshid)$/i;
const PLACEHOLDER_HOSTS = new Set([
  "example.com",
  "example.org",
  "example.net",
  "localhost",
  "site.invalid",
  "yourdomain.com",
  "yourwebsite.com",
]);
const PLACEHOLDER_TEXT_RE = /\b(?:lorem ipsum|todo|tbd|placeholder|insert source|insert link)\b/i;

function isValidIsoDate(value) {
  const m = ISO_DATE_RE.exec(String(value ?? "").trim());
  if (!m) return false;
  const year = Number(m[1]);
  const month = Number(m[2]);
  const day = Number(m[3]);
  const d = new Date(Date.UTC(year, month - 1, day));
  return d.getUTCFullYear() === year && d.getUTCMonth() === month - 1 && d.getUTCDate() === day;
}

function hostMatches(host, entry) {
  const s = normalizeHost(String(entry ?? "").trim().replace(/^\./, ""));
  return s !== "" && (host === s || host.endsWith(`.${s}`));
}

function isOwnHost(host, siteHost) {
  return Boolean(siteHost) && (host === siteHost || host.endsWith(`.${siteHost}`));
}

function isPlaceholderHost(host) {
  return PLACEHOLDER_HOSTS.has(host) || host.endsWith(".example") || host.endsWith(".invalid") || host.endsWith(".test");
}

function normalizeInternalPath(pathValue) {
  const raw = String(pathValue ?? "").trim();
  if (!raw.startsWith("/") || raw.startsWith("//")) return null;
  const clean = raw.split(/[?#]/)[0].replace(/\/+$/, "");
  return (clean || "/").toLowerCase();
}

function validateLinkSurface(text, std, findings, contextLabel) {
  const { links, refused } = parseLinks(text);
  for (const r of refused) {
    findings.push({
      code: "link-form",
      severity: "error",
      message: `${contextLabel} contains unsupported link syntax (${r.form}): "${r.sample}".`,
      detail: r.form,
    });
  }
  const base = `https://${std.siteHost || "site.invalid"}/`;
  for (const { destination } of links) {
    let parsed;
    try {
      parsed = new URL(destination, base);
    } catch {
      findings.push({
        code: "link-form",
        severity: "error",
        message: `${contextLabel} link destination is not a valid URL: ${destination}`,
        detail: "invalid URL",
      });
      continue;
    }
    const host = normalizeHost(parsed.hostname);
    const tracking = [...parsed.searchParams.keys()].filter((k) => TRACKING_PARAM_RE.test(k));
    if (tracking.length > 0) {
      findings.push({
        code: "tracking-link",
        severity: "error",
        message: `${contextLabel} link carries tracking parameters (${tracking.join(", ")}): ${destination}`,
        detail: destination,
      });
    }
    if (isOwnHost(host, std.siteHost)) continue;
    if (isPlaceholderHost(host)) {
      findings.push({
        code: "source-placeholder",
        severity: "error",
        message: `${contextLabel} links to placeholder host ${host}. Never fabricate URLs.`,
        detail: host,
      });
      continue;
    }
    if (std.competitorHosts.some((c) => hostMatches(host, c))) {
      findings.push({
        code: "competitor-link",
        severity: "error",
        message: `${contextLabel} links to a declared competitor: ${host}`,
        detail: host,
      });
      continue;
    }
    if (std.citationHosts && !std.citationHosts.some((c) => hostMatches(host, c))) {
      findings.push({
        code: "citation-host",
        severity: "error",
        message:
          std.citationHosts.length === 0
            ? `${contextLabel} links externally to ${host}; this site allows no external links.`
            : `${contextLabel} links to ${host}, outside allowed sources (${std.citationHosts.join(", ")}).`,
        detail: host,
      });
    }
  }
}

/**
 * Validate optional reader-first structured fields (`shortAnswer`, `faq`,
 * `sources`, `lastReviewed`) and per-site `internalLinkTargets`.
 */
export function validateStructuredFields({ article, site, occurrence = null }) {
  const std = resolveStandard(site);
  const findings = [];
  const err = (code, message, detail) =>
    findings.push(detail === undefined ? { code, severity: "error", message } : { code, severity: "error", message, detail });

  // ── shortAnswer ──────────────────────────────────────────────────────────
  if (article.shortAnswer !== undefined) {
    if (typeof article.shortAnswer !== "string") {
      err("short-answer-invalid", "shortAnswer must be a string.");
    } else {
      const trimmed = article.shortAnswer.trim();
      if (trimmed.length < SHORT_ANSWER_MIN_CHARS || trimmed.length > SHORT_ANSWER_MAX_CHARS) {
        err(
          "short-answer-invalid",
          `shortAnswer must be ${SHORT_ANSWER_MIN_CHARS}-${SHORT_ANSWER_MAX_CHARS} characters (got ${trimmed.length}).`,
          trimmed.length,
        );
      } else if (PLACEHOLDER_TEXT_RE.test(trimmed)) {
        err("short-answer-invalid", "shortAnswer contains placeholder text.");
      } else {
        validateLinkSurface(trimmed, std, findings, "shortAnswer");
      }
    }
  } else if (std.structuredBlocks.shortAnswer) {
    err("short-answer-invalid", "This site requires a concise shortAnswer block.");
  }

  // ── lastReviewed (human/caller-supplied only; never fabricated) ─────────
  if (article.lastReviewed !== undefined && article.lastReviewed !== null) {
    const rawDate = String(article.lastReviewed).trim();
    if (!isValidIsoDate(rawDate)) {
      err("last-reviewed-invalid", `lastReviewed must be a real YYYY-MM-DD calendar date (got "${rawDate}").`, rawDate);
    } else {
      const referenceDay = isValidIsoDate(occurrence) ? String(occurrence).trim() : new Date().toISOString().slice(0, 10);
      if (rawDate > referenceDay) {
        err(
          "last-reviewed-invalid",
          `lastReviewed (${rawDate}) cannot be in the future relative to ${referenceDay}. Do not fabricate review dates.`,
          rawDate,
        );
      }
    }
  }

  // ── sources ──────────────────────────────────────────────────────────────
  if (article.sources !== undefined) {
    if (!Array.isArray(article.sources)) {
      err("source-invalid", "sources must be an array of { org, label, url } objects.");
    } else {
      if (std.requireSources && article.sources.length === 0) {
        err("sources-missing", "This site requires at least one verified source citation.");
      }
      for (const [idx, s] of article.sources.entries()) {
        if (!s || typeof s !== "object" || Array.isArray(s)) {
          err("source-invalid", `sources[${idx}] must be an object with org, label, and url.`);
          continue;
        }
        const org = typeof s.org === "string" ? s.org.trim() : "";
        const label = typeof s.label === "string" ? s.label.trim() : "";
        const url = typeof s.url === "string" ? s.url.trim() : "";
        if (!org || !label || !url) {
          err("source-invalid", `sources[${idx}] must include non-empty org, label, and url.`);
          continue;
        }
        if (PLACEHOLDER_TEXT_RE.test(`${org} ${label} ${url}`)) {
          err("source-placeholder", `sources[${idx}] contains placeholder text. Never fabricate citations.`, url);
          continue;
        }
        let parsed;
        try {
          parsed = new URL(url);
        } catch {
          err("source-invalid", `sources[${idx}].url is not a valid URL: ${url}`, url);
          continue;
        }
        if (parsed.protocol !== "https:") {
          err("source-not-https", `Source ${url} must use https://.`, url);
          continue;
        }
        const host = normalizeHost(parsed.hostname);
        if (isPlaceholderHost(host)) {
          err("source-placeholder", `Source ${url} points to placeholder host ${host}. Never fabricate citations.`, host);
          continue;
        }
        const tracking = [...parsed.searchParams.keys()].filter((k) => TRACKING_PARAM_RE.test(k));
        if (tracking.length > 0) {
          err("tracking-link", `Source ${url} carries tracking parameters (${tracking.join(", ")}).`, url);
        }
        if (!isOwnHost(host, std.siteHost)) {
          if (std.competitorHosts.some((c) => hostMatches(host, c))) {
            err("competitor-link", `Source points to a declared competitor: ${host}`, host);
            continue;
          }
          if (std.citationHosts && !std.citationHosts.some((c) => hostMatches(host, c))) {
            err(
              "citation-host",
              std.citationHosts.length === 0
                ? `Source links externally to ${host}; this site allows no external links.`
                : `Source host ${host} is outside this site's allowed sources (${std.citationHosts.join(", ")}).`,
              host,
            );
          }
        }
      }
    }
  } else if (std.requireSources) {
    err("sources-missing", "This site requires at least one verified source citation.");
  }

  // ── faq (optional, must reflect real visible content) ───────────────────
  if (article.faq !== undefined) {
    if (!Array.isArray(article.faq)) {
      err("faq-invalid", "faq must be an array of { question, answer } objects.");
    } else if (article.faq.length > MAX_FAQ_ITEMS) {
      err("faq-invalid", `faq may contain at most ${MAX_FAQ_ITEMS} items (got ${article.faq.length}).`, article.faq.length);
    } else {
      for (const [idx, item] of article.faq.entries()) {
        if (!item || typeof item !== "object" || Array.isArray(item)) {
          err("faq-invalid", `faq[${idx}] must be an object with question and answer.`);
          continue;
        }
        const q = typeof item.question === "string" ? item.question.trim() : "";
        const a = typeof item.answer === "string" ? item.answer.trim() : "";
        if (q.length < 8 || a.length < 20) {
          err("faq-invalid", `faq[${idx}] must have a real question (>=8 chars) and answer (>=20 chars).`);
          continue;
        }
        if (PLACEHOLDER_TEXT_RE.test(`${q} ${a}`)) {
          err("faq-invalid", `faq[${idx}] contains placeholder text.`);
          continue;
        }
        validateLinkSurface(`${q}\n${a}`, std, findings, `faq[${idx}]`);
      }
    }
  }

  // ── per-site contextual internal links ───────────────────────────────────
  if (std.internalLinkTargets.length > 0) {
    const allowedPaths = new Set(std.internalLinkTargets.map((t) => normalizeInternalPath(t.path)).filter(Boolean));
    const linkableText = [
      String(article.body ?? ""),
      typeof article.shortAnswer === "string" ? article.shortAnswer : "",
      ...(Array.isArray(article.faq) ? article.faq.map((f) => String(f?.answer ?? "")) : []),
    ].join("\n");
    const { links } = parseLinks(linkableText);
    let matchedTarget = false;
    for (const { destination } of links) {
      if (destination.startsWith("/") && !destination.startsWith("//")) {
        const norm = normalizeInternalPath(destination);
        if (norm && allowedPaths.has(norm)) matchedTarget = true;
      } else if (std.siteHost) {
        try {
          const parsed = new URL(destination);
          if (isOwnHost(normalizeHost(parsed.hostname), std.siteHost)) {
            const norm = normalizeInternalPath(parsed.pathname);
            if (norm && allowedPaths.has(norm)) matchedTarget = true;
          }
        } catch {
          // already flagged by link-form
        }
      }
    }
    if (!matchedTarget) {
      const targetList = std.internalLinkTargets.map((t) => t.path).join(", ");
      err(
        "missing-internal-link",
        `Article does not include a contextual internal link to any of this site's approved targets (${targetList}).`,
        targetList,
      );
    }
  }

  return findings;
}

/**
 * Serialize optional structured reader-first fields to flat YAML frontmatter
 * lines. Returns an empty array when none are present so existing consumers get
 * byte-identical frontmatter.
 */
export function serializeStructuredFrontmatter(article) {
  const esc = (value) => String(value).replace(/\\/g, "\\\\").replace(/"/g, '\\"').replace(/\r?\n/g, " ").trim();
  const lines = [];
  if (typeof article?.shortAnswer === "string" && article.shortAnswer.trim()) {
    lines.push(`short_answer: "${esc(article.shortAnswer)}"`);
  }
  if (typeof article?.lastReviewed === "string" && article.lastReviewed.trim()) {
    lines.push(`last_reviewed: "${esc(article.lastReviewed)}"`);
  }
  if (Array.isArray(article?.sources) && article.sources.length > 0) {
    const encoded = article.sources
      .filter((s) => s && s.org && s.label && s.url)
      .map((s) => `${s.org.trim()}::${s.label.trim()}::${s.url.trim()}`)
      .join(" || ");
    if (encoded) lines.push(`sources: "[${esc(encoded)}]"`);
  }
  if (Array.isArray(article?.faq) && article.faq.length > 0) {
    const encoded = article.faq
      .filter((f) => f && f.question && f.answer)
      .map((f) => `${f.question.trim()}::${f.answer.trim()}`)
      .join(" || ");
    if (encoded) lines.push(`faq: "[${esc(encoded)}]"`);
  }
  return lines;
}

/**
 * Parse optional structured reader-first attributes from parsed frontmatter.
 * Backwards-compatible: returns empty/null defaults when absent.
 */
export function parseStructuredArticleMeta(attributes = {}) {
  const unesc = (s) => String(s ?? "").replace(/\\"/g, '"').replace(/\\\\/g, "\\").trim();
  const shortAnswer =
    typeof attributes.short_answer === "string" && attributes.short_answer.trim()
      ? unesc(attributes.short_answer)
      : null;
  const lastReviewed =
    typeof attributes.last_reviewed === "string" && isValidIsoDate(attributes.last_reviewed)
      ? attributes.last_reviewed.trim()
      : null;

  const sources = [];
  if (typeof attributes.sources === "string" && attributes.sources.trim()) {
    const raw = unesc(attributes.sources).replace(/^\[|\]$/g, "");
    for (const entry of raw.split("||")) {
      const parts = entry.split("::").map((p) => p.trim());
      if (parts.length === 3 && parts.every(Boolean)) {
        sources.push({ org: parts[0], label: parts[1], url: parts[2] });
      }
    }
  }

  const faq = [];
  if (typeof attributes.faq === "string" && attributes.faq.trim()) {
    const raw = unesc(attributes.faq).replace(/^\[|\]$/g, "");
    for (const pair of raw.split("||")) {
      const idx = pair.indexOf("::");
      if (idx === -1) continue;
      const question = pair.slice(0, idx).trim();
      const answer = pair.slice(idx + 2).trim();
      if (question && answer) faq.push({ question, answer });
    }
  }

  return { shortAnswer, lastReviewed, sources, faq };
}

/**
 * Build valid `FAQPage` JSON-LD only when visible FAQ entries exist.
 * Returns `null` when empty so pages never emit hidden or empty FAQ schema.
 */
export function buildFaqPageJsonLd(faq) {
  if (!Array.isArray(faq)) return null;
  const valid = faq.filter(
    (item) =>
      item &&
      typeof item.question === "string" &&
      item.question.trim() &&
      typeof item.answer === "string" &&
      item.answer.trim(),
  );
  if (valid.length === 0) return null;
  return {
    "@context": "https://schema.org",
    "@type": "FAQPage",
    mainEntity: valid.map((item) => ({
      "@type": "Question",
      name: item.question.trim(),
      acceptedAnswer: {
        "@type": "Answer",
        text: item.answer.trim(),
      },
    })),
  };
}

/** External https:// citations open in a new window with noopener noreferrer. */
export function formatExternalLinkAttrs(url) {
  return /^https?:\/\//i.test(String(url ?? "").trim())
    ? { target: "_blank", rel: "noopener noreferrer" }
    : {};
}

function escapeHtml(text) {
  return String(text ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

/**
 * Render optional reader-first structured blocks as semantic, dependency-free
 * HTML fragments (plus safe `FAQPage` JSON-LD only when visible FAQ items are
 * rendered). Sites may use these fragments directly or render from
 * `parseStructuredArticleMeta()` with their own components.
 */
export function renderReaderFirstSections({ shortAnswer = null, lastReviewed = null, sources = [], faq = [] } = {}) {
  const parts = [];
  if (typeof lastReviewed === "string" && isValidIsoDate(lastReviewed)) {
    parts.push(`<p class="bwt-last-reviewed">Last reviewed: ${escapeHtml(lastReviewed)}</p>`);
  }
  if (typeof shortAnswer === "string" && shortAnswer.trim()) {
    parts.push(
      `<section class="bwt-short-answer" aria-label="Short answer"><h2>Short answer</h2><p>${escapeHtml(shortAnswer.trim())}</p></section>`,
    );
  }
  const validFaq = Array.isArray(faq)
    ? faq.filter((f) => f && typeof f.question === "string" && f.question.trim() && typeof f.answer === "string" && f.answer.trim())
    : [];
  if (validFaq.length > 0) {
    const items = validFaq
      .map(
        (f, i) =>
          `<details${i === 0 ? " open" : ""}><summary>${escapeHtml(f.question.trim())}</summary><p>${escapeHtml(f.answer.trim())}</p></details>`,
      )
      .join("\n");
    parts.push(`<section class="bwt-faq"><h2>Frequently asked questions</h2>\n${items}\n</section>`);
  }
  const validSources = Array.isArray(sources)
    ? sources.filter((s) => s && s.org && s.label && typeof s.url === "string" && /^https:\/\//i.test(s.url.trim()))
    : [];
  if (validSources.length > 0) {
    const items = validSources
      .map((s) => {
        const attrs = formatExternalLinkAttrs(s.url);
        const attrStr = attrs.target ? ` target="${attrs.target}" rel="${attrs.rel}"` : "";
        return `<li>${escapeHtml(s.org.trim())}: <a href="${escapeHtml(s.url.trim())}"${attrStr}>${escapeHtml(s.label.trim())}</a></li>`;
      })
      .join("\n");
    parts.push(`<section class="bwt-sources"><h2>Sources</h2>\n<ul>\n${items}\n</ul>\n</section>`);
  }
  const faqJsonLd = buildFaqPageJsonLd(validFaq);
  if (faqJsonLd) {
    parts.push(`<script type="application/ld+json">${JSON.stringify(faqJsonLd).replace(/</g, "\\u003c")}</script>`);
  }
  return parts.join("\n");
}
