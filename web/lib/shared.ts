export const appName = 'AI Engineering Playbook';

/**
 * Canonical public URL, used to resolve Open Graph and Twitter card images.
 * Override with NEXT_PUBLIC_SITE_URL for preview deployments.
 */
export const siteUrl =
  process.env.NEXT_PUBLIC_SITE_URL ?? 'https://karthikreddy-7.github.io/ai-engineering-playbook';

export const docsRoute = '/docs';
export const docsImageRoute = '/og/docs';
export const docsContentRoute = '/llms.mdx/docs';

// fill this with your actual GitHub info, for example:
export const gitConfig = {
  user: 'karthikreddy-7',
  repo: 'ai-engineering-playbook',
  branch: 'main',
};
