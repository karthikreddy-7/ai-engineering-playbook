'use client';

import Link from 'next/link';
import { ArrowRight, Check, Circle } from 'lucide-react';
import { setPageComplete } from '@/lib/progress';
import { useHydrated, useProgress } from './use-progress';
import { cn } from '@/lib/cn';

export function PageComplete({
  url,
  next,
}: {
  url: string;
  next?: { title: string; url: string };
}) {
  const progress = useProgress();
  const hydrated = useHydrated();
  const done = hydrated && progress.pages[url] === true;

  return (
    <div className="mt-12 flex flex-wrap items-center gap-3 border-t pt-6">
      <button
        type="button"
        onClick={() => setPageComplete(url, !done)}
        aria-pressed={done}
        className={cn(
          'inline-flex items-center gap-2 rounded-lg border px-3 py-1.5 text-sm font-medium transition-colors',
          done
            ? 'border-emerald-500/40 bg-emerald-500/10 text-emerald-600 dark:text-emerald-400'
            : 'hover:bg-fd-accent hover:text-fd-accent-foreground',
        )}
      >
        {done ? <Check className="size-4" /> : <Circle className="size-4" />}
        {done ? 'Marked as understood' : 'Mark as understood'}
      </button>

      {next && (
        <Link
          href={next.url}
          className="ml-auto inline-flex items-center gap-2 rounded-lg border px-3 py-1.5 text-sm font-medium no-underline transition-colors hover:bg-fd-accent hover:text-fd-accent-foreground"
        >
          {next.title}
          <ArrowRight className="size-4" />
        </Link>
      )}
    </div>
  );
}
