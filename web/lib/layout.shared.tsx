import type { BaseLayoutProps } from 'fumadocs-ui/layouts/shared';
import { appName, gitConfig } from './shared';

export function baseOptions(): BaseLayoutProps {
  return {
    nav: {
      // JSX supported
      title: appName,
    },
    githubUrl: `https://github.com/${gitConfig.user}/${gitConfig.repo}`,
    // Header nav, shared by the home and docs layouts. The three links are the
    // entry points people actually arrive wanting: read it, drill it, or apply
    // it. The button is the one call to action.
    links: [
      { text: 'The path', url: '/docs', active: 'nested-url' },
      { text: 'Rapid fire', url: '/docs/11-rapid-fire', active: 'nested-url' },
      { text: 'System design', url: '/docs/10-system-design', active: 'nested-url' },
      { type: 'button', text: 'Start learning', url: '/docs/01-llm-fundamentals' },
    ],
  };
}
