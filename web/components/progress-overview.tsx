'use client';

import Link from 'next/link';
import { ArrowRight } from 'lucide-react';
import { useProgress, useHydrated } from './use-progress';
import { resetAll } from '@/lib/progress';

export interface SectionSummary {
  title: string;
  url: string;
  pages: string[];
}

export interface PageRef {
  title: string;
  url: string;
}

/**
 * The learning-path dashboard. This is the surface a docs theme can't give you:
 * it needs to know both the page tree (server) and what the learner has done
 * (client), and it only means anything once quizzes feed it.
 */
export function ProgressOverview({
  sections,
  order = [],
}: {
  sections: SectionSummary[];
  /** full reading order, used to work out which page to resume on */
  order?: PageRef[];
}) {
  const progress = useProgress();
  const hydrated = useHydrated();

  const all = sections.flatMap((s) => s.pages);
  const done = all.filter((url) => progress.pages[url]).length;
  const pct = all.length === 0 ? 0 : Math.round((done / all.length) * 100);

  const quizzes = Object.values(progress.quizzes);
  const weak = quizzes.filter((g) => g === 'review').length;

  // resume on the first page not yet marked understood; if everything is done,
  // send them back to the top rather than nowhere
  const next = order.find((p) => !progress.pages[p.url]) ?? order[0];
  const started = hydrated && done > 0;

  return (
    <div className="rounded-xl border bg-fd-card">
      <div className="flex flex-wrap items-center gap-5 border-b p-5">
        <Ring pct={hydrated ? pct : 0} />
        <div className="min-w-0 flex-1">
          <p className="m-0 font-medium">Your path</p>
          <p className="m-0 text-sm text-fd-muted-foreground">
            {hydrated ? (
              <>
                {done} of {all.length} pages understood
                {weak > 0 && <> · {weak} answers flagged for review</>}
              </>
            ) : (
              <>{all.length} pages</>
            )}
          </p>
        </div>

        {next && (
          <div className="flex shrink-0 items-center gap-4">
            {started && (
              <button
                type="button"
                onClick={resetAll}
                className="text-xs text-fd-muted-foreground underline underline-offset-4 hover:text-fd-foreground"
              >
                Reset
              </button>
            )}
            <Link
              href={next.url}
              className="inline-flex items-center gap-2 rounded-lg bg-fd-primary px-4 py-2 text-sm font-semibold text-fd-primary-foreground no-underline transition-opacity hover:opacity-90"
            >
              <span className="max-w-56 truncate">
                {started ? `Continue: ${next.title}` : 'Start at the top'}
              </span>
              <ArrowRight className="size-4 shrink-0" />
            </Link>
          </div>
        )}
      </div>

      <div className="divide-y">
        {sections.map((section) => {
          const n = section.pages.filter((url) => progress.pages[url]).length;
          const p = section.pages.length === 0 ? 0 : (n / section.pages.length) * 100;

          return (
            <Link
              key={section.url}
              href={section.url}
              className="flex items-center gap-4 p-3 px-5 text-sm no-underline transition-colors hover:bg-fd-accent"
            >
              <span className="min-w-0 flex-1 truncate text-fd-foreground">{section.title}</span>
              <span className="h-1.5 w-24 shrink-0 overflow-hidden rounded-full bg-fd-muted">
                <span
                  className="block h-full rounded-full bg-fd-primary transition-all"
                  style={{ width: `${hydrated ? p : 0}%` }}
                />
              </span>
              <span className="w-12 shrink-0 text-right text-xs tabular-nums text-fd-muted-foreground">
                {hydrated ? n : 0}/{section.pages.length}
              </span>
            </Link>
          );
        })}
      </div>
    </div>
  );
}

function Ring({ pct }: { pct: number }) {
  const r = 26;
  const c = 2 * Math.PI * r;

  return (
    <div className="relative size-16 shrink-0">
      <svg viewBox="0 0 64 64" className="size-16 -rotate-90">
        <circle cx="32" cy="32" r={r} fill="none" strokeWidth="6" className="stroke-fd-muted" />
        <circle
          cx="32"
          cy="32"
          r={r}
          fill="none"
          strokeWidth="6"
          strokeLinecap="round"
          strokeDasharray={c}
          strokeDashoffset={c - (pct / 100) * c}
          className="stroke-fd-primary transition-all duration-500"
        />
      </svg>
      <span className="absolute inset-0 flex items-center justify-center text-sm font-semibold tabular-nums">
        {pct}%
      </span>
    </div>
  );
}
