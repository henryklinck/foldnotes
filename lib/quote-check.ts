import { extractText, getDocumentProxy } from "unpdf";
import {
  RUBRIC_ITEMS,
  type EvidenceReview,
  type Extraction,
  type RubricItem,
} from "@/lib/agents/schemas";

// A plain code check, with no model involved: does each quote the agents
// returned actually appear in the text of the PDF?

export type QuoteCheck = {
  found: boolean;
  // Page of the PDF where the quote starts (counting from 1), when found.
  page: number | null;
};

export type QuoteChecks = {
  // One entry per key claim, in the same order as extraction.key_claims.
  claims: QuoteCheck[];
  // One entry per rubric item; null when the reviewer gave no quote.
  rubric: Record<RubricItem, QuoteCheck | null>;
};

// Text of each page, in order.
export async function extractPdfPages(pdf: Buffer): Promise<string[]> {
  const document = await getDocumentProxy(new Uint8Array(pdf));
  const { text } = await extractText(document, { mergePages: false });
  return text;
}

// PDF text differs from what a reader sees: words are hyphenated across
// lines, spacing is irregular, ligatures and curly quotes are separate
// characters. Both sides are reduced to the same form before comparing:
// compatibility characters folded (NFKC, which also splits ligatures), lower
// case, quotes unified, and every space, line break, hyphen and dash removed.
export function normalizeForMatch(text: string): string {
  return text
    .normalize("NFKC")
    .toLowerCase()
    .replace(/[‘’‚‛′`´]/g, "'")
    .replace(/[“”„‟″«»]/g, '"')
    .replace(/[\s­​-‍﻿]/g, "")
    .replace(/[-‐-―−]/g, "");
}

// The searchable form of a document: all pages joined, plus where each page starts.
export type SearchablePdf = { text: string; pageStarts: number[] };

export function buildSearchablePdf(pages: string[]): SearchablePdf {
  const pageStarts: number[] = [];
  let text = "";
  for (const page of pages) {
    pageStarts.push(text.length);
    // Drop a page number printed on its own last line, so a quote that runs
    // across a page break still matches.
    text += normalizeForMatch(page.replace(/\n\s*\d{1,4}\s*$/, ""));
  }
  return { text, pageStarts };
}

function pageAt(pdf: SearchablePdf, offset: number): number {
  let page = 1;
  for (let i = 0; i < pdf.pageStarts.length; i++) {
    if (pdf.pageStarts[i] <= offset) page = i + 1;
  }
  return page;
}

// Fragments shorter than this (after normalising) are too easy to match by chance.
const MIN_FRAGMENT = 12;

export function findQuote(quote: string, pdf: SearchablePdf): QuoteCheck {
  // A quote with an ellipsis is checked piece by piece, in order.
  const fragments = quote
    .split(/\.{3,}|…|\[\.\.\.\]/)
    .map((part) => normalizeForMatch(part).replace(/^["']+|["'.,;:]+$/g, ""))
    .filter((part) => part.length > 0);
  if (fragments.length === 0 || fragments.join("").length < MIN_FRAGMENT) {
    return { found: false, page: null };
  }

  let from = 0;
  let firstOffset: number | null = null;
  for (const fragment of fragments) {
    let offset = pdf.text.indexOf(fragment, from);
    let end = offset + fragment.length;
    if (offset === -1) {
      const split = findAcrossPageBreak(fragment, pdf);
      if (!split) return { found: false, page: null };
      ({ offset, end } = split);
    }
    firstOffset ??= offset;
    from = end;
  }
  return { found: true, page: pageAt(pdf, firstOffset ?? 0) };
}

// A sentence can be interrupted at a page break by a table, figure caption or
// footnote placed at the top of the next page. This accepts a quote whose
// first part ends a page and whose remainder appears on the following page.
function findAcrossPageBreak(
  fragment: string,
  pdf: SearchablePdf,
): { offset: number; end: number } | null {
  for (let i = 0; i + 1 < pdf.pageStarts.length; i++) {
    const pageEnd = pdf.pageStarts[i + 1];
    const page = pdf.text.slice(pdf.pageStarts[i], pageEnd);
    const nextPage = pdf.text.slice(pageEnd, pdf.pageStarts[i + 2] ?? pdf.text.length);
    const longest = Math.min(fragment.length - MIN_FRAGMENT, page.length);
    for (let length = longest; length >= MIN_FRAGMENT; length--) {
      if (!page.endsWith(fragment.slice(0, length))) continue;
      const restOffset = nextPage.indexOf(fragment.slice(length));
      if (restOffset === -1) break;
      return {
        offset: pageEnd - length,
        end: pageEnd + restOffset + fragment.length - length,
      };
    }
  }
  return null;
}

export function checkQuotes(
  pages: string[],
  extraction: Extraction,
  evidence: EvidenceReview | null,
): QuoteChecks {
  const pdf = buildSearchablePdf(pages);
  const rubric = {} as Record<RubricItem, QuoteCheck | null>;
  for (const item of RUBRIC_ITEMS) {
    const quote = evidence?.rubric[item].quote.trim() ?? "";
    rubric[item] = quote ? findQuote(quote, pdf) : null;
  }
  return {
    claims: extraction.key_claims.map((claim) => findQuote(claim.quote, pdf)),
    rubric,
  };
}

export function countChecks(checks: QuoteChecks): { found: number; total: number } {
  const all = [...checks.claims, ...Object.values(checks.rubric)].filter(
    (check): check is QuoteCheck => check !== null,
  );
  return { found: all.filter((check) => check.found).length, total: all.length };
}
