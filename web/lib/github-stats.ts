import { cache } from 'react';
import { gitConfig } from './shared';

export type GitHubStats = {
  stars: number;
  forks: number;
};

export const GITHUB_REPO_URL = `https://github.com/${gitConfig.user}/${gitConfig.repo}`;

export const GITHUB_API_URL = `https://api.github.com/repos/${gitConfig.user}/${gitConfig.repo}`;

/** Compact count: 1234 → "1.2k". */
export function formatCount(n: number): string {
  if (n < 1000) return String(n);
  if (n < 1_000_000) {
    const val = n / 1000;
    const rounded = Math.round(val * 10) / 10;
    return `${Number.isInteger(rounded) ? rounded.toFixed(0) : rounded.toFixed(1)}k`;
  }
  const val = n / 1_000_000;
  const rounded = Math.round(val * 10) / 10;
  return `${Number.isInteger(rounded) ? rounded.toFixed(0) : rounded.toFixed(1)}m`;
}

/**
 * Build-time GitHub star/fork counts for static export.
 * Returns null on any failure so the build never fails offline or rate-limited.
 */
export const getGitHubStats = cache(async (): Promise<GitHubStats | null> => {
  try {
    const headers: Record<string, string> = {
      Accept: 'application/vnd.github+json',
      'User-Agent': 'ai-engineering-playbook',
    };
    if (process.env.GITHUB_TOKEN) {
      headers.Authorization = `Bearer ${process.env.GITHUB_TOKEN}`;
    }

    const res = await fetch(GITHUB_API_URL, {
      headers,
      signal: AbortSignal.timeout(5000),
    });

    if (!res.ok) return null;

    const data = (await res.json()) as {
      stargazers_count?: unknown;
      forks_count?: unknown;
    };

    const stars = data.stargazers_count;
    const forks = data.forks_count;
    if (typeof stars !== 'number' || typeof forks !== 'number') return null;

    return { stars, forks };
  } catch {
    return null;
  }
});
