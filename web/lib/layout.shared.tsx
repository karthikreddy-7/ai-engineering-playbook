import type {
  BaseLayoutProps,
  LinkItemType,
} from 'fumadocs-ui/layouts/shared';
import { GitHubRepoWidget } from '@/components/github-repo-widget';
import { getGitHubStats } from './github-stats';
import { appName, gitConfig } from './shared';

export type BaseOptionsArgs = {
  /**
   * When true (default), include the secondary GitHub repo widget in `links`
   * for header placement (homepage). Docs layout opts out and places a compact
   * widget in the sidebar footer instead.
   */
  githubWidget?: boolean;
};

export async function baseOptions(
  options: BaseOptionsArgs = {},
): Promise<BaseLayoutProps> {
  const { githubWidget = true } = options;
  const stats = await getGitHubStats();

  // Header nav, shared by the home and docs layouts. The three links are the
  // entry points people actually arrive wanting: read it, drill it, or apply
  // it. The button is the one call to action.
  const links: LinkItemType[] = [
    { text: 'The path', url: '/docs', active: 'nested-url' },
    { text: 'Rapid fire', url: '/docs/11-rapid-fire', active: 'nested-url' },
    { text: 'System design', url: '/docs/10-system-design', active: 'nested-url' },
    { type: 'button', text: 'Start learning', url: '/docs/01-llm-fundamentals' },
  ];

  // Custom secondary replaces githubUrl so the repo widget sits top-right
  // (same slot the plain GitHub icon used). Docs pages strip this and render
  // the widget in sidebar.footer instead.
  if (githubWidget) {
    links.push({
      type: 'custom',
      secondary: true,
      children: (
        <GitHubRepoWidget repoName={gitConfig.repo} initialStats={stats} />
      ),
    });
  }

  return {
    nav: {
      // JSX supported
      title: appName,
    },
    links,
  };
}
