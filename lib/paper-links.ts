// Parsing and title lookup for pasted arXiv and bioRxiv links.
// Only these two sites are accepted, and every outgoing request is built from
// the parsed id, never from the raw URL the user typed.

export type PaperLink = {
  source: "arxiv" | "biorxiv";
  id: string;
  canonicalUrl: string;
  fallbackTitle: string;
};

const ARXIV_HOSTS = new Set(["arxiv.org", "www.arxiv.org", "export.arxiv.org"]);
const BIORXIV_HOSTS = new Set(["biorxiv.org", "www.biorxiv.org"]);

const ARXIV_PATH =
  /^\/(?:abs|pdf|html)\/(\d{4}\.\d{4,5}|[a-z-]+(?:\.[A-Z]{2})?\/\d{7})(v\d+)?(?:\.pdf)?\/?$/;
const BIORXIV_PATH =
  /^\/content\/(?:biorxiv\/early\/\d{4}\/\d{2}\/\d{2}\/)?(10\.\d{4,9}\/[A-Za-z0-9.\-_]+?)(v\d+)?(?:\.full\.pdf\+html|\.full\.pdf|\.full-text|\.full|\.abstract)?\/?$/;

export function parsePaperLink(input: string): PaperLink | null {
  let url: URL;
  try {
    url = new URL(input.trim());
  } catch {
    return null;
  }
  if (url.protocol !== "https:" && url.protocol !== "http:") return null;
  const host = url.hostname.toLowerCase();

  if (ARXIV_HOSTS.has(host)) {
    const match = ARXIV_PATH.exec(url.pathname);
    if (!match) return null;
    const id = match[1] + (match[2] ?? "");
    return {
      source: "arxiv",
      id,
      canonicalUrl: `https://arxiv.org/abs/${id}`,
      fallbackTitle: `arXiv:${id}`,
    };
  }

  if (BIORXIV_HOSTS.has(host)) {
    const match = BIORXIV_PATH.exec(url.pathname);
    if (!match) return null;
    const doi = match[1];
    const version = match[2] ?? "";
    return {
      source: "biorxiv",
      id: doi,
      canonicalUrl: `https://www.biorxiv.org/content/${doi}${version}`,
      fallbackTitle: `bioRxiv ${doi}`,
    };
  }

  return null;
}

// Where the PDF for a parsed link lives. bioRxiv needs a version; v1 is used
// when the pasted link did not name one.
export function pdfUrlFor(link: PaperLink): string {
  if (link.source === "arxiv") return `https://arxiv.org/pdf/${link.id}`;
  const hasVersion = /v\d+$/.test(link.canonicalUrl);
  return `${link.canonicalUrl}${hasVersion ? "" : "v1"}.full.pdf`;
}

// Best-effort title lookup from the public metadata APIs. Any failure returns
// the fallback title; the review agent can correct the title later.
export async function fetchPaperTitle(link: PaperLink): Promise<string> {
  try {
    const signal = AbortSignal.timeout(4000);
    if (link.source === "arxiv") {
      const res = await fetch(
        `https://export.arxiv.org/api/query?id_list=${encodeURIComponent(link.id)}`,
        { signal },
      );
      if (!res.ok) return link.fallbackTitle;
      const xml = await res.text();
      const entry = /<entry>([\s\S]*?)<\/entry>/.exec(xml)?.[1] ?? "";
      const title = /<title>([\s\S]*?)<\/title>/.exec(entry)?.[1];
      return cleanTitle(title) ?? link.fallbackTitle;
    }
    const res = await fetch(
      `https://api.biorxiv.org/details/biorxiv/${link.id}`,
      { signal },
    );
    if (!res.ok) return link.fallbackTitle;
    const json: unknown = await res.json();
    const collection = (json as { collection?: { title?: unknown }[] })
      .collection;
    const last = collection?.[collection.length - 1]?.title;
    return cleanTitle(typeof last === "string" ? last : undefined) ?? link.fallbackTitle;
  } catch {
    return link.fallbackTitle;
  }
}

function cleanTitle(raw: string | undefined): string | null {
  if (!raw) return null;
  const title = raw
    .replace(/&amp;/g, "&")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&#39;|&apos;/g, "'")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, 500);
  return title.length > 0 && title !== "Error" ? title : null;
}
