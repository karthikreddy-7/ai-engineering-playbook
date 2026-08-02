import fs from 'node:fs';
import path from 'node:path';

const DOCS = path.resolve(process.cwd(), 'content', 'docs');

export interface Stats {
  sections: number;
  topicPages: number;
  workedDesigns: number;
  decks: number;
  quizzes: number;
  flashcards: number;
  diagrams: number;
}

function walk(dir: string): string[] {
  return fs.readdirSync(dir, { withFileTypes: true }).flatMap((e) => {
    const full = path.join(dir, e.name);
    if (e.isDirectory()) return walk(full);
    return e.name.endsWith('.mdx') ? [full] : [];
  });
}

/**
 * Counted from the content at build time rather than written down, so the
 * numbers on the home page can never drift from what is actually published.
 * Runs once during the static export.
 */
export function getStats(): Stats {
  const files = walk(DOCS);
  const count = (source: string, re: RegExp) => (source.match(re) ?? []).length;

  let quizzes = 0;
  let flashcards = 0;
  let diagrams = 0;

  for (const file of files) {
    const source = fs.readFileSync(file, 'utf8');
    quizzes += count(source, /<Quiz\b/g);
    flashcards += count(source, /<Flashcard\b/g);
    diagrams += count(source, /<Mermaid\b/g);
  }

  const rel = (f: string) => path.relative(DOCS, f).split(path.sep).join('/');
  const inSection = (prefix: string) =>
    files.filter((f) => rel(f).startsWith(prefix) && !rel(f).endsWith('index.mdx'));

  return {
    sections: fs.readdirSync(DOCS, { withFileTypes: true }).filter((e) => e.isDirectory()).length,
    // every page that isn't a section index or the root landing page
    topicPages: files.filter((f) => !rel(f).endsWith('index.mdx')).length,
    workedDesigns: inSection('10-system-design/').filter((f) => rel(f).includes('/design-')).length,
    decks: inSection('11-rapid-fire/').length,
    quizzes,
    flashcards,
    diagrams,
  };
}
