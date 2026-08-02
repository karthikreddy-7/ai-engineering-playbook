import { source } from '@/lib/source';
import { DocsLayout } from 'fumadocs-ui/layouts/docs';
import { ThemeSwitch } from 'fumadocs-ui/layouts/shared/slots/theme-switch';
import { GitHubRepoWidget } from '@/components/github-repo-widget';
import { getGitHubStats } from '@/lib/github-stats';
import { baseOptions } from '@/lib/layout.shared';
import { gitConfig } from '@/lib/shared';

export default async function Layout({ children }: LayoutProps<'/docs'>) {
  // Strip the secondary header widget so it does not land in the sidebar link
  // list. Homepage keeps baseOptions() defaults (widget in the top-right nav).
  const [options, stats] = await Promise.all([
    baseOptions({ githubWidget: false }),
    getGitHubStats(),
  ]);

  // Fumadocs puts themeSwitch inside a bordered footer row; sidebar.footer is a
  // sibling below that row, not inside it. Disable the built-in switch and
  // supply one row with both the compact GitHub widget and ThemeSwitch so they
  // share a single container (desktop sidebar footer + mobile drawer footer).
  return (
    <DocsLayout
      tree={source.getPageTree()}
      {...options}
      themeSwitch={{ enabled: false }}
      sidebar={{
        footer: (
          <div className="flex items-center justify-between gap-2 rounded-lg border bg-fd-secondary/50 p-0.5 text-fd-muted-foreground">
            <GitHubRepoWidget
              repoName={gitConfig.repo}
              initialStats={stats}
              variant="compact"
            />
            <ThemeSwitch className="shrink-0 border-y-0 border-e-0 px-1 py-0 rounded-none *:rounded-md" />
          </div>
        ),
      }}
    >
      {children}
    </DocsLayout>
  );
}
