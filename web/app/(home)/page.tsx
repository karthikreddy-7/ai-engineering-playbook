import Link from 'next/link';
import { ArrowRight, BookOpen } from 'lucide-react';
import { ProgressOverview } from '@/components/progress-overview';
import { getSections } from '@/lib/sections';
import { getStats } from '@/lib/stats';
import { gitConfig } from '@/lib/shared';

export default function HomePage() {
  const sections = getSections();
  const stats = getStats();

  const figures = [
    { n: stats.sections, label: 'sections' },
    { n: stats.topicPages, label: 'pages' },
    { n: stats.diagrams, label: 'diagrams' },
    { n: stats.workedDesigns, label: 'worked designs' },
    { n: stats.quizzes, label: 'quiz questions' },
    { n: stats.flashcards, label: 'flashcards' },
  ];

  return (
    <main className="mx-auto w-full max-w-5xl px-4 pb-24">
      {/* hero */}
      <section className="border-b py-16 sm:py-20">
        <h1 className="max-w-3xl text-4xl font-bold tracking-tight sm:text-5xl">
          AI Engineering Playbook
        </h1>
        <p className="mt-4 max-w-2xl text-lg text-fd-muted-foreground">
          A zero-to-100 learning path for applied AI engineering — RAG, embeddings, vector search,
          agents, MCP, and the production engineering that holds it together.
        </p>
        <p className="mt-4 max-w-2xl text-fd-muted-foreground">
          This is the <strong className="font-semibold text-fd-foreground">consumer side</strong> of
          AI engineering: you take models you did not train and build systems that are correct,
          fast, cheap, and safe enough to put in front of real users.
        </p>

        <div className="mt-8 flex flex-wrap gap-3">
          <Link
            href={sections[0]?.url ?? '/docs'}
            className="inline-flex items-center gap-2 rounded-lg bg-fd-primary px-4 py-2.5 text-sm font-medium text-fd-primary-foreground no-underline transition-opacity hover:opacity-90"
          >
            Start the path
            <ArrowRight className="size-4" />
          </Link>
          <Link
            href="/docs"
            className="inline-flex items-center gap-2 rounded-lg border px-4 py-2.5 text-sm font-medium no-underline transition-colors hover:bg-fd-accent hover:text-fd-accent-foreground"
          >
            <BookOpen className="size-4" />
            Browse all sections
          </Link>
          <a
            href={`https://github.com/${gitConfig.user}/${gitConfig.repo}`}
            target="_blank"
            rel="noreferrer"
            className="inline-flex items-center gap-2 rounded-lg border px-4 py-2.5 text-sm font-medium no-underline transition-colors hover:bg-fd-accent hover:text-fd-accent-foreground"
          >
            <GithubMark />
            Source
          </a>
        </div>

        <dl className="mt-10 grid grid-cols-3 gap-px overflow-hidden rounded-xl border bg-fd-border sm:grid-cols-6">
          {figures.map((f) => (
            <div key={f.label} className="flex flex-col items-center gap-1 bg-fd-card px-2 py-4">
              <dt className="order-2 text-center text-xs text-fd-muted-foreground">{f.label}</dt>
              <dd className="order-1 m-0 text-2xl font-semibold tabular-nums text-fd-primary">
                {f.n}
              </dd>
            </div>
          ))}
        </dl>
      </section>

      {/* why it exists */}
      <section className="border-b py-14">
        <h2 className="text-2xl font-semibold tracking-tight">Why this exists</h2>
        <p className="mt-3 max-w-3xl text-fd-muted-foreground">
          Most material on this subject is a pile of definitions. Definitions tell you{' '}
          <em>what</em> something is called. They don&apos;t tell you what breaks without it, what
          it costs, or what you&apos;d reach for instead — and those are the things you actually
          need when you&apos;re the one building it.
        </p>

        <div className="mt-8 grid gap-3 sm:grid-cols-3">
          {[
            {
              q: 'Why does this exist?',
              a: 'The specific pain that makes the concept necessary, and why the obvious alternatives lose.',
            },
            {
              q: 'How does it actually work?',
              a: 'One level down, with a diagram: the mechanism, the parameters, and the maths that matter.',
            },
            {
              q: 'What goes wrong in production?',
              a: 'Scale, cost, latency, failure modes — the things that only show up under real traffic.',
            },
          ].map((item, i) => (
            <div key={item.q} className="rounded-xl border bg-fd-card p-5">
              <span className="text-xs font-medium tabular-nums text-fd-primary">0{i + 1}</span>
              <p className="mt-2 mb-0 font-semibold">{item.q}</p>
              <p className="mt-1.5 mb-0 text-sm leading-relaxed text-fd-muted-foreground">
                {item.a}
              </p>
            </div>
          ))}
        </div>

        <p className="mt-6 max-w-3xl text-sm text-fd-muted-foreground">
          Every page answers those three, in that order — then opens with its{' '}
          <strong className="font-medium text-fd-foreground">prerequisites</strong> and closes with{' '}
          <strong className="font-medium text-fd-foreground">where this connects</strong>, so the
          site is a web you can walk rather than a list you read front to back.
        </p>
      </section>

      {/* who it's for */}
      <section className="border-b py-14">
        <h2 className="text-2xl font-semibold tracking-tight">Who it&apos;s for</h2>
        <div className="mt-6 grid gap-8 sm:grid-cols-2">
          <div>
            <p className="m-0 text-sm font-semibold text-emerald-600 dark:text-emerald-400">
              Written for you if
            </p>
            <ul className="mt-3 space-y-2 text-sm text-fd-muted-foreground">
              <li>You build at the application layer and want to understand these systems properly.</li>
              <li>You can code, and you&apos;ve called an LLM API at least once.</li>
              <li>You&apos;d rather know why a design loses than collect tutorials.</li>
            </ul>
          </div>
          <div>
            <p className="m-0 text-sm font-semibold text-amber-700 dark:text-amber-400">
              Not what this is
            </p>
            <ul className="mt-3 space-y-2 text-sm text-fd-muted-foreground">
              <li>
                Not a machine-learning course. No PyTorch, no training loops, no backprop — model
                internals appear only at <em>survival depth</em>.
              </li>
              <li>Not a substitute for building something. Shipping is what makes it real.</li>
              <li>
                Not evergreen in its specifics. Prices and model names rot; mechanisms and tradeoffs
                don&apos;t.
              </li>
            </ul>
          </div>
        </div>
      </section>

      {/* the sections */}
      <section className="border-b py-14">
        <h2 className="text-2xl font-semibold tracking-tight">The path</h2>
        <p className="mt-3 max-w-3xl text-fd-muted-foreground">
          Eleven sections in dependency order. Each assumes the ones above it, and pages inside a
          section are ordered so nothing is used before it&apos;s introduced.
        </p>

        <ol className="mt-8 grid list-none gap-3 p-0 sm:grid-cols-2">
          {sections.map((section, i) => (
            <li key={section.url} className="m-0">
              <Link
                href={section.url}
                className="group flex h-full gap-4 rounded-xl border bg-fd-card p-4 no-underline transition-colors hover:border-fd-primary/40 hover:bg-fd-accent"
              >
                <span className="mt-0.5 shrink-0 text-sm font-semibold tabular-nums text-fd-muted-foreground">
                  {String(i + 1).padStart(2, '0')}
                </span>
                <span className="min-w-0">
                  <span className="flex items-center gap-1.5 font-semibold text-fd-foreground">
                    {section.title}
                    <ArrowRight className="size-3.5 opacity-0 transition-opacity group-hover:opacity-100" />
                  </span>
                  {section.description && (
                    <span className="mt-1 block text-sm leading-relaxed text-fd-muted-foreground">
                      {section.description}
                    </span>
                  )}
                  <span className="mt-2 block text-xs text-fd-muted-foreground">
                    {section.pages.length} pages
                  </span>
                </span>
              </Link>
            </li>
          ))}
        </ol>
      </section>

      {/* learn, don't just read */}
      <section className="border-b py-14">
        <h2 className="text-2xl font-semibold tracking-tight">Built to be studied, not skimmed</h2>
        <p className="mt-3 max-w-3xl text-fd-muted-foreground">
          Recognising an answer feels almost identical to being able to produce one, and the two
          come apart the moment you have to explain something out loud. So the site makes you
          produce it.
        </p>

        <div className="mt-8 grid gap-3 sm:grid-cols-3">
          <Feature title={`${stats.quizzes} quiz questions`}>
            Scenario questions at the end of every page. Answer out loud, reveal, then grade
            yourself honestly — the grade is what counts, not the recognition.
          </Feature>
          <Feature title={`${stats.flashcards} flashcards`}>
            The rapid-fire decks in drill mode, with shuffle and a &ldquo;weak only&rdquo; filter
            that comes back to exactly what you flagged.
          </Feature>
          <Feature title="Progress that follows you">
            Mark pages understood and watch the path fill in. Stored in your browser — no account,
            nothing sent anywhere.
          </Feature>
        </div>
      </section>

      {/* progress */}
      <section className="py-14">
        <h2 className="text-2xl font-semibold tracking-tight">Where you are</h2>
        <p className="mt-3 max-w-3xl text-fd-muted-foreground">
          Pick up where you left off, or start at the top.
        </p>
        <div className="mt-8">
          <ProgressOverview sections={sections} />
        </div>
      </section>
    </main>
  );
}

/** lucide dropped brand marks in v1, so the GitHub logo is inlined. */
function GithubMark() {
  return (
    <svg viewBox="0 0 16 16" aria-hidden className="size-4 fill-current">
      <path d="M8 0C3.58 0 0 3.58 0 8c0 3.54 2.29 6.53 5.47 7.59.4.07.55-.17.55-.38 0-.19-.01-.82-.01-1.49-2.01.37-2.53-.49-2.69-.94-.09-.23-.48-.94-.82-1.13-.28-.15-.68-.52-.01-.53.63-.01 1.08.58 1.23.82.72 1.21 1.87.87 2.33.66.07-.52.28-.87.51-1.07-1.78-.2-3.64-.89-3.64-3.95 0-.87.31-1.59.82-2.15-.08-.2-.36-1.02.08-2.12 0 0 .67-.21 2.2.82.64-.18 1.32-.27 2-.27s1.36.09 2 .27c1.53-1.04 2.2-.82 2.2-.82.44 1.1.16 1.92.08 2.12.51.56.82 1.27.82 2.15 0 3.07-1.87 3.75-3.65 3.95.29.25.54.73.54 1.48 0 1.07-.01 1.93-.01 2.2 0 .21.15.46.55.38A8.01 8.01 0 0 0 16 8c0-4.42-3.58-8-8-8Z" />
    </svg>
  );
}

function Feature({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <div className="rounded-xl border bg-fd-card p-5">
      <p className="m-0 font-semibold">{title}</p>
      <p className="mt-1.5 mb-0 text-sm leading-relaxed text-fd-muted-foreground">{children}</p>
    </div>
  );
}
