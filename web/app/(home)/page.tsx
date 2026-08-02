import type { ReactNode } from 'react';
import Link from 'next/link';
import { ArrowRight, BookOpen, Check, ListChecks, Repeat, Route, Target, X } from 'lucide-react';
import { ProgressOverview } from '@/components/progress-overview';
import { getReadingOrder, getSections } from '@/lib/sections';
import { getStats } from '@/lib/stats';
import { gitConfig } from '@/lib/shared';

/** The four sections that carry the rest — highlighted on the dependency map. */
const SPINE = ['01-llm-fundamentals', '02-embeddings-and-search', '04-rag', '05-agents'];

export default function HomePage() {
  const sections = getSections();
  const stats = getStats();
  const spine = SPINE.map((slug) => sections.find((s) => s.slug === slug)).filter((s) => s != null);

  return (
    <main className="w-full">
      <Hero stats={stats} firstSection={sections[0]?.url ?? '/docs'} spine={spine} />

      <div className="mx-auto w-full max-w-5xl px-4">
        <WhyItExists />
        <WhoItsFor />
        <ThePath sections={sections} />
        <HowYouStudy stats={stats} />
        <YourProgress sections={sections} />
      </div>
    </main>
  );
}

// ---------------------------------------------------------------------- hero

function Hero({
  stats,
  firstSection,
  spine,
}: {
  stats: ReturnType<typeof getStats>;
  firstSection: string;
  spine: { title: string; url: string }[];
}) {
  const figures = [
    { n: stats.sections, label: 'sections' },
    { n: stats.topicPages, label: 'pages' },
    { n: stats.diagrams, label: 'diagrams' },
    { n: stats.workedDesigns, label: 'worked designs' },
    { n: stats.quizzes, label: 'quiz questions' },
    { n: stats.flashcards, label: 'flashcards' },
  ];

  return (
    <section className="relative overflow-hidden border-b">
      {/* soft wash behind the hero; purely decorative */}
      <div
        aria-hidden
        className="pointer-events-none absolute inset-x-0 -top-40 h-[28rem] bg-[radial-gradient(60%_60%_at_50%_50%,var(--color-fd-primary)_0%,transparent_70%)] opacity-[0.10] dark:opacity-[0.16]"
      />

      <div className="relative mx-auto w-full max-w-5xl px-4 py-20 sm:py-28">
        <span className="inline-flex items-center gap-2 rounded-full border bg-fd-card/80 px-3 py-1 text-xs font-medium text-fd-muted-foreground backdrop-blur">
          <span className="size-1.5 rounded-full bg-fd-primary" />
          Applied AI, from zero to production depth
        </span>

        <h1 className="mt-6 max-w-3xl text-4xl font-bold tracking-tight text-balance sm:text-6xl">
          The AI Engineering Playbook
        </h1>

        <p className="mt-6 max-w-2xl text-lg leading-relaxed text-fd-muted-foreground text-pretty">
          A zero-to-100 learning path for the{' '}
          <strong className="font-semibold text-fd-foreground">consumer side</strong> of AI
          engineering — where you take models you did not train and build systems that are correct,
          fast, cheap, and safe enough to put in front of real users.
        </p>

        <div className="mt-9 flex flex-wrap items-center gap-3">
          <Link
            href={firstSection}
            className="inline-flex items-center gap-2 rounded-lg bg-fd-primary px-5 py-2.5 text-sm font-semibold text-fd-primary-foreground no-underline shadow-sm transition-opacity hover:opacity-90"
          >
            Start the path
            <ArrowRight className="size-4" />
          </Link>
          <Link
            href="/docs"
            className="inline-flex items-center gap-2 rounded-lg border bg-fd-card px-5 py-2.5 text-sm font-semibold no-underline transition-colors hover:bg-fd-accent hover:text-fd-accent-foreground"
          >
            <BookOpen className="size-4" />
            Browse all sections
          </Link>
          <a
            href={`https://github.com/${gitConfig.user}/${gitConfig.repo}`}
            target="_blank"
            rel="noreferrer"
            className="inline-flex items-center gap-2 px-1 text-sm font-medium text-fd-muted-foreground no-underline transition-colors hover:text-fd-foreground"
          >
            <GithubMark />
            Source
          </a>
        </div>

        {/* the spine: the four sections everything else hangs off */}
        {spine.length > 0 && (
          <div className="mt-12">
            <p className="text-xs font-medium tracking-wide text-fd-muted-foreground uppercase">
              If you only have one evening, walk the spine
            </p>
            <div className="mt-3 flex flex-wrap items-center gap-x-1 gap-y-2">
              {spine.map((section, i) => (
                <span key={section.url} className="flex items-center gap-1">
                  {i > 0 && <ArrowRight className="size-3.5 shrink-0 text-fd-muted-foreground" />}
                  <Link
                    href={section.url}
                    className="rounded-lg border bg-fd-card px-3 py-1.5 text-sm font-medium no-underline transition-colors hover:border-fd-primary/50 hover:text-fd-primary"
                  >
                    {section.title}
                  </Link>
                </span>
              ))}
            </div>
          </div>
        )}

        <dl className="mt-14 grid grid-cols-3 gap-x-4 gap-y-8 border-t pt-10 sm:grid-cols-6">
          {figures.map((f) => (
            <div key={f.label}>
              <dd className="m-0 text-3xl font-semibold tracking-tight tabular-nums">{f.n}</dd>
              <dt className="mt-1 text-xs text-fd-muted-foreground">{f.label}</dt>
            </div>
          ))}
        </dl>
      </div>
    </section>
  );
}

// -------------------------------------------------------------- why it exists

function WhyItExists() {
  const questions = [
    {
      icon: <Target className="size-4" />,
      q: 'Why does this exist?',
      a: 'The specific pain that makes the concept necessary, and why the obvious alternatives lose.',
    },
    {
      icon: <Route className="size-4" />,
      q: 'How does it actually work?',
      a: 'One level down, with a diagram: the mechanism, the parameters, and the maths that matter.',
    },
    {
      icon: <ListChecks className="size-4" />,
      q: 'What goes wrong in production?',
      a: 'Scale, cost, latency, failure modes — the things that only show up under real traffic.',
    },
  ];

  return (
    <Section eyebrow="The premise" title="Definitions are not understanding">
      <p className="max-w-3xl text-lg leading-relaxed text-fd-muted-foreground text-pretty">
        Most material on this subject is a pile of definitions. Definitions tell you <em>what</em>{' '}
        something is called. They don&apos;t tell you what breaks without it, what it costs, or what
        you&apos;d reach for instead — and those are the things you actually need when you&apos;re
        the one building it.
      </p>

      <div className="mt-10 grid gap-4 sm:grid-cols-3">
        {questions.map((item, i) => (
          <div
            key={item.q}
            className="rounded-xl border bg-fd-card p-5 transition-colors hover:border-fd-primary/30"
          >
            <div className="flex items-center gap-2 text-fd-primary">
              {item.icon}
              <span className="text-xs font-semibold tabular-nums">0{i + 1}</span>
            </div>
            <p className="mt-3 mb-0 font-semibold">{item.q}</p>
            <p className="mt-2 mb-0 text-sm leading-relaxed text-fd-muted-foreground">{item.a}</p>
          </div>
        ))}
      </div>

      <p className="mt-8 max-w-3xl text-sm leading-relaxed text-fd-muted-foreground">
        Every page answers those three, in that order — then opens with its{' '}
        <Emph>prerequisites</Emph> and closes with <Emph>where this connects</Emph>, so the site is
        a web you can walk rather than a list you read front to back.
      </p>
    </Section>
  );
}

// ---------------------------------------------------------------- who it's for

function WhoItsFor() {
  return (
    <Section eyebrow="Fit" title="Who it's for">
      <div className="grid gap-4 sm:grid-cols-2">
        <div className="rounded-xl border bg-fd-card p-6">
          <p className="m-0 flex items-center gap-2 text-sm font-semibold text-emerald-600 dark:text-emerald-400">
            <Check className="size-4" />
            Written for you if
          </p>
          <ul className="mt-4 mb-0 space-y-3 p-0 text-sm leading-relaxed text-fd-muted-foreground">
            <Item tone="yes">
              You build at the application layer and want to understand these systems properly
              rather than assemble them from tutorials.
            </Item>
            <Item tone="yes">You can code, and you&apos;ve called an LLM API at least once.</Item>
            <Item tone="yes">You&apos;d rather know why a design loses than collect more of them.</Item>
          </ul>
        </div>

        <div className="rounded-xl border bg-fd-card p-6">
          <p className="m-0 flex items-center gap-2 text-sm font-semibold text-amber-700 dark:text-amber-400">
            <X className="size-4" />
            Not what this is
          </p>
          <ul className="mt-4 mb-0 space-y-3 p-0 text-sm leading-relaxed text-fd-muted-foreground">
            <Item tone="no">
              Not a machine-learning course. No PyTorch, no training loops, no backprop — model
              internals appear only at <em>survival depth</em>.
            </Item>
            <Item tone="no">
              Not a substitute for building something. Shipping a system is what makes it real.
            </Item>
            <Item tone="no">
              Not evergreen in its specifics. Prices and model names rot within months; mechanisms
              and tradeoffs don&apos;t.
            </Item>
          </ul>
        </div>
      </div>
    </Section>
  );
}

// -------------------------------------------------------------------- the path

function ThePath({ sections }: { sections: ReturnType<typeof getSections> }) {
  return (
    <Section eyebrow="The map" title="Eleven sections, in dependency order">
      <p className="max-w-3xl text-fd-muted-foreground text-pretty">
        Each section assumes the ones above it, and pages inside a section are ordered so nothing is
        used before it&apos;s introduced.
      </p>

      <ol className="mt-10 grid list-none gap-4 p-0 sm:grid-cols-2">
        {sections.map((section, i) => (
          <li key={section.url} className="m-0">
            <Link
              href={section.url}
              className="group flex h-full gap-4 rounded-xl border bg-fd-card p-5 no-underline transition-all hover:-translate-y-0.5 hover:border-fd-primary/40 hover:shadow-sm"
            >
              <span className="flex size-8 shrink-0 items-center justify-center rounded-lg border bg-fd-background text-xs font-semibold tabular-nums text-fd-muted-foreground transition-colors group-hover:border-fd-primary/40 group-hover:text-fd-primary">
                {String(i + 1).padStart(2, '0')}
              </span>
              <span className="min-w-0 flex-1">
                <span className="flex items-center gap-1.5 font-semibold text-fd-foreground">
                  {section.title}
                  <ArrowRight className="size-3.5 -translate-x-1 opacity-0 transition-all group-hover:translate-x-0 group-hover:opacity-100" />
                </span>
                {section.description && (
                  <span className="mt-1.5 block text-sm leading-relaxed text-fd-muted-foreground">
                    {section.description}
                  </span>
                )}
                <span className="mt-3 block text-xs text-fd-muted-foreground">
                  {section.pages.length} pages
                </span>
              </span>
            </Link>
          </li>
        ))}
      </ol>
    </Section>
  );
}

// --------------------------------------------------------------- how you study

function HowYouStudy({ stats }: { stats: ReturnType<typeof getStats> }) {
  const features = [
    {
      icon: <ListChecks className="size-5" />,
      title: `${stats.quizzes} quiz questions`,
      body: 'Scenario questions at the end of every page. Answer out loud, reveal, then grade yourself honestly — the grade is what counts, not the recognition.',
    },
    {
      icon: <Repeat className="size-5" />,
      title: `${stats.flashcards} flashcards`,
      body: 'The rapid-fire decks in drill mode, with shuffle and a "weak only" filter that comes straight back to what you flagged.',
    },
    {
      icon: <Target className="size-5" />,
      title: 'Progress that follows you',
      body: 'Mark pages understood and watch the path fill in. Stored in your browser — no account, nothing sent anywhere.',
    },
  ];

  return (
    <Section eyebrow="The method" title="Built to be studied, not skimmed">
      <p className="max-w-3xl text-lg leading-relaxed text-fd-muted-foreground text-pretty">
        Recognising an answer feels almost identical to being able to produce one, and the two come
        apart the moment you have to explain something out loud. So the site makes you produce it.
      </p>

      <div className="mt-10 grid gap-4 sm:grid-cols-3">
        {features.map((f) => (
          <div
            key={f.title}
            className="rounded-xl border bg-fd-card p-5 transition-colors hover:border-fd-primary/30"
          >
            <span className="flex size-10 items-center justify-center rounded-lg bg-fd-primary/10 text-fd-primary">
              {f.icon}
            </span>
            <p className="mt-4 mb-0 font-semibold">{f.title}</p>
            <p className="mt-2 mb-0 text-sm leading-relaxed text-fd-muted-foreground">{f.body}</p>
          </div>
        ))}
      </div>
    </Section>
  );
}

// ------------------------------------------------------------------- progress

function YourProgress({ sections }: { sections: ReturnType<typeof getSections> }) {
  return (
    <Section eyebrow="Your copy" title="Where you are">
      <p className="max-w-3xl text-fd-muted-foreground">
        Pick up where you left off, or start at the top.
      </p>
      <div className="mt-8">
        <ProgressOverview sections={sections} order={getReadingOrder()} />
      </div>
    </Section>
  );
}

// -------------------------------------------------------------------- helpers

function Section({
  eyebrow,
  title,
  children,
}: {
  eyebrow: string;
  title: string;
  children: ReactNode;
}) {
  return (
    <section className="border-b py-16 last:border-b-0 last:pb-24 sm:py-20">
      <p className="m-0 text-xs font-semibold tracking-wide text-fd-primary uppercase">{eyebrow}</p>
      <h2 className="mt-3 mb-6 text-2xl font-semibold tracking-tight text-balance sm:text-3xl">
        {title}
      </h2>
      {children}
    </section>
  );
}

function Item({ tone, children }: { tone: 'yes' | 'no'; children: ReactNode }) {
  return (
    <li className="flex gap-2.5">
      <span
        aria-hidden
        className={
          tone === 'yes'
            ? 'mt-2 size-1.5 shrink-0 rounded-full bg-emerald-500'
            : 'mt-2 size-1.5 shrink-0 rounded-full bg-amber-500'
        }
      />
      <span>{children}</span>
    </li>
  );
}

function Emph({ children }: { children: ReactNode }) {
  return <strong className="font-semibold text-fd-foreground">{children}</strong>;
}

/** lucide dropped brand marks in v1, so the GitHub logo is inlined. */
function GithubMark() {
  return (
    <svg viewBox="0 0 16 16" aria-hidden className="size-4 fill-current">
      <path d="M8 0C3.58 0 0 3.58 0 8c0 3.54 2.29 6.53 5.47 7.59.4.07.55-.17.55-.38 0-.19-.01-.82-.01-1.49-2.01.37-2.53-.49-2.69-.94-.09-.23-.48-.94-.82-1.13-.28-.15-.68-.52-.01-.53.63-.01 1.08.58 1.23.82.72 1.21 1.87.87 2.33.66.07-.52.28-.87.51-1.07-1.78-.2-3.64-.89-3.64-3.95 0-.87.31-1.59.82-2.15-.08-.2-.36-1.02.08-2.12 0 0 .67-.21 2.2.82.64-.18 1.32-.27 2-.27s1.36.09 2 .27c1.53-1.04 2.2-.82 2.2-.82.44 1.1.16 1.92.08 2.12.51.56.82 1.27.82 2.15 0 3.07-1.87 3.75-3.65 3.95.29.25.54.73.54 1.48 0 1.07-.01 1.93-.01 2.2 0 .21.15.46.55.38A8.01 8.01 0 0 0 16 8c0-4.42-3.58-8-8-8Z" />
    </svg>
  );
}
