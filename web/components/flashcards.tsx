'use client';

import {
  Children,
  isValidElement,
  useCallback,
  useEffect,
  useMemo,
  useState,
  type ReactElement,
  type ReactNode,
} from 'react';
import { ArrowLeft, ArrowRight, CheckCircle2, List, RotateCcw, Shuffle, Layers } from 'lucide-react';
import { gradeCard, type Grade } from '@/lib/progress';
import { useHydrated, useProgress } from './use-progress';
import { cn } from '@/lib/cn';

interface CardProps {
  id: string;
  q: string;
  children: ReactNode;
}

/**
 * One rapid-fire Q -> A pair. Rendered by <Deck>; the standalone branch only
 * runs if a card is used outside a deck.
 */
export function Flashcard({ id, q, children }: CardProps) {
  return (
    <div className="my-4 rounded-xl border bg-fd-card p-4" data-card-id={id}>
      <p className="m-0 font-medium">{q}</p>
      <div className="prose-no-margin mt-2 text-fd-muted-foreground">{children}</div>
    </div>
  );
}

type Mode = 'drill' | 'list';

/**
 * Drill mode for a rapid-fire deck.
 *
 * The MkDocs page told you to cover the answer with your hand and be honest
 * about whether you could produce it. This enforces both halves: the answer is
 * genuinely hidden, and the self-grade drives a "needs review" filter you can
 * drill against on the next pass.
 */
export function Deck({ children, title }: { children: ReactNode; title?: string }) {
  const cards = useMemo(
    () =>
      Children.toArray(children)
        .filter((c): c is ReactElement<CardProps> => isValidElement(c) && 'q' in (c.props as CardProps))
        .map((c) => c.props),
    [children],
  );

  const [mode, setMode] = useState<Mode>('drill');
  const [order, setOrder] = useState<number[]>(() => cards.map((_, i) => i));
  const [pos, setPos] = useState(0);
  const [revealed, setRevealed] = useState(false);
  const [reviewOnly, setReviewOnly] = useState(false);

  const progress = useProgress();
  const hydrated = useHydrated();

  const active = useMemo(() => {
    if (!reviewOnly) return order;
    const filtered = order.filter((i) => progress.cards[cards[i].id] !== 'got');
    return filtered.length > 0 ? filtered : order;
  }, [order, reviewOnly, progress.cards, cards]);

  const index = active[Math.min(pos, active.length - 1)] ?? 0;
  const card = cards[index];

  const graded = hydrated ? cards.filter((c) => progress.cards[c.id] === 'got').length : 0;

  const go = useCallback(
    (delta: number) => {
      setRevealed(false);
      setPos((p) => Math.min(Math.max(p + delta, 0), active.length - 1));
    },
    [active.length],
  );

  const grade = useCallback(
    (g: Grade) => {
      gradeCard(card.id, g);
      if (pos < active.length - 1) go(1);
      else setRevealed(false);
    },
    [card, pos, active.length, go],
  );

  useEffect(() => {
    if (mode !== 'drill') return;
    const onKey = (e: KeyboardEvent) => {
      if (e.target instanceof HTMLElement && ['INPUT', 'TEXTAREA'].includes(e.target.tagName)) return;
      if (e.key === 'ArrowRight') go(1);
      else if (e.key === 'ArrowLeft') go(-1);
      else if (e.key === ' ') {
        e.preventDefault();
        if (revealed) go(1);
        else setRevealed(true);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [mode, revealed, go]);

  if (cards.length === 0) return null;

  return (
    <div className="my-6 rounded-xl border bg-fd-card">
      <div className="flex flex-wrap items-center gap-2 border-b px-4 py-3">
        <span className="mr-auto text-sm font-medium">
          {title ?? 'Deck'}
          <span className="ml-2 font-normal text-fd-muted-foreground">
            {hydrated ? `${graded} / ${cards.length} solid` : `${cards.length} cards`}
          </span>
        </span>

        <ToolbarButton active={mode === 'drill'} onClick={() => setMode('drill')} label="Drill">
          <Layers className="size-3.5" />
        </ToolbarButton>
        <ToolbarButton active={mode === 'list'} onClick={() => setMode('list')} label="Read all">
          <List className="size-3.5" />
        </ToolbarButton>
        {mode === 'drill' && (
          <>
            <ToolbarButton
              active={reviewOnly}
              onClick={() => {
                setReviewOnly((v) => !v);
                setPos(0);
                setRevealed(false);
              }}
              label="Weak only"
            >
              <RotateCcw className="size-3.5" />
            </ToolbarButton>
            <ToolbarButton
              active={false}
              label="Shuffle"
              onClick={() => {
                const next = [...order];
                for (let i = next.length - 1; i > 0; i--) {
                  const j = Math.floor(Math.random() * (i + 1));
                  [next[i], next[j]] = [next[j], next[i]];
                }
                setOrder(next);
                setPos(0);
                setRevealed(false);
              }}
            >
              <Shuffle className="size-3.5" />
            </ToolbarButton>
          </>
        )}
      </div>

      {mode === 'list' ? (
        <div className="divide-y">
          {cards.map((c) => (
            <div key={c.id} className="p-4">
              <p className="m-0 font-medium">{c.q}</p>
              <div className="prose-no-margin mt-2 text-fd-muted-foreground">{c.children}</div>
            </div>
          ))}
        </div>
      ) : (
        <>
          <div className="h-0.5 bg-fd-muted">
            <div
              className="h-full bg-fd-primary transition-all"
              style={{ width: `${((pos + 1) / active.length) * 100}%` }}
            />
          </div>

          <div className="p-5">
            <p className="text-xs text-fd-muted-foreground">
              Card {Math.min(pos + 1, active.length)} of {active.length}
              {reviewOnly && ' (weak only)'}
            </p>

            <p className="mt-2 mb-0 text-lg font-medium">{card.q}</p>

            {revealed ? (
              <>
                <div className="prose-no-margin mt-4 border-t pt-4 text-fd-muted-foreground">{card.children}</div>
                <div className="mt-5 flex flex-wrap gap-2">
                  <button
                    type="button"
                    onClick={() => grade('got')}
                    className="inline-flex items-center gap-1.5 rounded-lg border border-emerald-500/40 bg-emerald-500/10 px-3 py-1.5 text-sm font-medium text-emerald-600 transition-colors hover:bg-emerald-500/20 dark:text-emerald-400"
                  >
                    <CheckCircle2 className="size-4" />I said it that cleanly
                  </button>
                  <button
                    type="button"
                    onClick={() => grade('review')}
                    className="inline-flex items-center gap-1.5 rounded-lg border border-amber-500/50 bg-amber-500/10 px-3 py-1.5 text-sm font-medium text-amber-700 transition-colors hover:bg-amber-500/20 dark:text-amber-400"
                  >
                    <RotateCcw className="size-4" />
                    Not fluent yet
                  </button>
                </div>
              </>
            ) : (
              <button
                type="button"
                onClick={() => setRevealed(true)}
                className="mt-4 rounded-lg border px-3 py-1.5 text-sm font-medium transition-colors hover:bg-fd-accent hover:text-fd-accent-foreground"
              >
                Answer out loud, then reveal
                <kbd className="ml-2 rounded border px-1 text-xs text-fd-muted-foreground">space</kbd>
              </button>
            )}
          </div>

          <div className="flex items-center gap-2 border-t px-4 py-3">
            <button
              type="button"
              onClick={() => go(-1)}
              disabled={pos === 0}
              className="inline-flex items-center gap-1.5 rounded-lg border px-2.5 py-1 text-sm transition-colors hover:bg-fd-accent disabled:opacity-40"
            >
              <ArrowLeft className="size-3.5" />
              Prev
            </button>
            <button
              type="button"
              onClick={() => go(1)}
              disabled={pos >= active.length - 1}
              className="inline-flex items-center gap-1.5 rounded-lg border px-2.5 py-1 text-sm transition-colors hover:bg-fd-accent disabled:opacity-40"
            >
              Next
              <ArrowRight className="size-3.5" />
            </button>
          </div>
        </>
      )}
    </div>
  );
}

function ToolbarButton({
  active,
  onClick,
  label,
  children,
}: {
  active: boolean;
  onClick: () => void;
  label: string;
  children: ReactNode;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      aria-pressed={active}
      className={cn(
        'inline-flex items-center gap-1.5 rounded-lg border px-2 py-1 text-xs font-medium transition-colors',
        active ? 'bg-fd-primary/10 border-fd-primary/40 text-fd-primary' : 'text-fd-muted-foreground hover:bg-fd-accent',
      )}
    >
      {children}
      {label}
    </button>
  );
}
