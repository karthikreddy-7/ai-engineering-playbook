import { createMDX } from 'fumadocs-mdx/next';

const withMDX = createMDX();

/**
 * GitHub Pages serves this project site from a subpath
 * (/ai-engineering-playbook), so that build sets NEXT_PUBLIC_BASE_PATH and
 * Next prefixes every internal link and asset with it. Vercel serves from the
 * domain root, where the variable is unset and basePath stays empty.
 */
const basePath = process.env.NEXT_PUBLIC_BASE_PATH ?? '';

/** @type {import('next').NextConfig} */
const config = {
  output: 'export',
  reactStrictMode: true,
  basePath,
  // Emit `<page>/index.html` rather than `<page>.html`, matching the directory
  // URLs the MkDocs site published. Keeps the trailing slash people bookmarked.
  trailingSlash: true,
};

export default withMDX(config);
