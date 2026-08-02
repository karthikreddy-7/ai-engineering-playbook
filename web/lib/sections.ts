import { source } from './source';

export interface Section {
  slug: string;
  title: string;
  /** the section index page's own description — the site's voice, reused on the home page */
  description?: string;
  url: string;
  pages: string[];
}

/**
 * The learning path, derived from the numbered directory names the playbook
 * already uses (`01-llm-fundamentals`, `02-embeddings-and-search`, ...). That
 * ordering is load-bearing content, so it stays the single source of truth
 * rather than being restated in config.
 */
export function getSections(): Section[] {
  const groups = new Map<string, Section>();

  for (const page of source.getPages()) {
    const slug = page.slugs[0];
    if (!slug) continue; // the root landing page

    let section = groups.get(slug);
    if (!section) {
      section = { slug, title: slug, url: `/docs/${slug}`, pages: [] };
      groups.set(slug, section);
    }

    // a one-segment slug is the section's own index page: it carries the blurb
    if (page.slugs.length === 1) {
      section.title = page.data.title;
      section.description = page.data.description;
    }
    section.pages.push(page.url);
  }

  return [...groups.values()]
    .sort((a, b) => a.slug.localeCompare(b.slug))
    .map((s) => ({ ...s, pages: s.pages.sort() }));
}

/** Reading order across the whole path, for "next page" links. */
export function getReadingOrder(): { title: string; url: string }[] {
  return getSections().flatMap((section) =>
    section.pages.map((url) => {
      const page = source.getPages().find((p) => p.url === url);
      return { title: page?.data.title ?? url, url };
    }),
  );
}

export function getNextPage(url: string): { title: string; url: string } | undefined {
  const order = getReadingOrder();
  const i = order.findIndex((p) => p.url === url);
  return i === -1 ? undefined : order[i + 1];
}
