'use client';

import { useState, type ReactNode } from 'react';
import { CheckCircle2, RotateCcw, HelpCircle } from 'lucide-react';
import { gradeQuiz, type Grade } from '@/lib/progress';
import { useHydrated, useProgress } from './use-progress';
import { cn } from '@/lib/cn';

interface QuizProps {
  /** stable id: `<page-slug>-q<n>`, emitted by the migration script */
  id: string;
  question: string;
  children: ReactNode;
}

/**
 * The interactive replacement for MkDocs' `??? question` collapsed answer.
 *
 * The old block only hid the answer. This one makes you commit: you reveal,
 * then grade yourself, and the grade is what feeds section progress. Recognising
 * an answer and being able to produce one are different things, and only the
 * self-grade captures the difference.
 */
export function Quiz({ id, question, children }: QuizProps) {
  const [revealed, setRevealed] = useState(false);
  const progress = useProgress();
  const hydrated = useHydrated();
  const grade = hydrated ? progress.quizzes[id] : undefined;

  return (
    <div
      className={cn(
        'my-6 rounded-xl border bg-fd-card transition-colors',
        grade === 'got' && 'border-emerald-500/40',
        grade === 'review' && 'border-amber-500/50',
      )}
    >
      <div className="flex gap-3 p-4">
        <HelpCircle className="mt-0.5 size-5 shrink-0 text-fd-muted-foreground" />
        <p className="m-0 font-medium text-fd-foreground">{question}</p>
      </div>

      {!revealed ? (
        <div className="px-4 pb-4 pl-12">
          <button
            type="button"
            onClick={() => setRevealed(true)}
            className="rounded-lg border px-3 py-1.5 text-sm font-medium transition-colors hover:bg-fd-accent hover:text-fd-accent-foreground"
          >
            Say it out loud, then reveal
          </button>
        </div>
      ) : (
        <div className="px-4 pb-4 pl-12">
          <div className="prose-no-margin border-t pt-4 text-fd-muted-foreground">{children}</div>

          <div className="mt-4 flex flex-wrap items-center gap-2">
            <span className="text-xs text-fd-muted-foreground">Did you say it that cleanly?</span>
            <GradeButton
              active={grade === 'got'}
              onClick={() => gradeQuiz(id, grade === 'got' ? null : 'got')}
              tone="got"
            >
              <CheckCircle2 className="size-3.5" />I had it
            </GradeButton>
            <GradeButton
              active={grade === 'review'}
              onClick={() => gradeQuiz(id, grade === 'review' ? null : 'review')}
              tone="review"
            >
              <RotateCcw className="size-3.5" />
              Needs review
            </GradeButton>
          </div>
        </div>
      )}
    </div>
  );
}

function GradeButton({
  active,
  tone,
  onClick,
  children,
}: {
  active: boolean;
  tone: Grade;
  onClick: () => void;
  children: ReactNode;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      aria-pressed={active}
      className={cn(
        'inline-flex items-center gap-1.5 rounded-lg border px-2.5 py-1 text-xs font-medium transition-colors',
        !active && 'text-fd-muted-foreground hover:bg-fd-accent hover:text-fd-accent-foreground',
        active && tone === 'got' && 'border-emerald-500/40 bg-emerald-500/10 text-emerald-600 dark:text-emerald-400',
        active && tone === 'review' && 'border-amber-500/50 bg-amber-500/10 text-amber-700 dark:text-amber-400',
      )}
    >
      {children}
    </button>
  );
}
