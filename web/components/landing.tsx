import type { ReactNode } from 'react';

/**
 * Presentational pieces for the hand-authored landing page. These replace the
 * `md_in_html` <div> soup the MkDocs version needed to get the same layout.
 */

export function Hero({ children }: { children: ReactNode }) {
  return <div className="not-prose mb-10 border-b pb-10">{children}</div>;
}

export function Stats({ items }: { items: { n: string; label: string }[] }) {
  return (
    <div className="not-prose mt-8 grid grid-cols-2 gap-px overflow-hidden rounded-xl border bg-fd-border sm:grid-cols-4">
      {items.map((item) => (
        <div key={item.label} className="flex flex-col items-center gap-1 bg-fd-card px-4 py-5">
          <span className="text-2xl font-semibold tabular-nums text-fd-primary">{item.n}</span>
          <span className="text-xs text-fd-muted-foreground">{item.label}</span>
        </div>
      ))}
    </div>
  );
}

export function Grid({ children, cols = 3 }: { children: ReactNode; cols?: 2 | 3 | 4 }) {
  const layout = {
    2: 'sm:grid-cols-2',
    3: 'sm:grid-cols-2 lg:grid-cols-3',
    4: 'sm:grid-cols-2 lg:grid-cols-4',
  }[cols];

  return <div className={`not-prose my-6 grid gap-3 ${layout}`}>{children}</div>;
}

export function GridItem({ title, children }: { title: string; children: ReactNode }) {
  return (
    <div className="rounded-xl border bg-fd-card p-4">
      <p className="m-0 text-sm font-semibold text-fd-foreground">{title}</p>
      {/*
        A div, not a p: MDX wraps the children in their own <p>, and a nested
        <p> is invalid HTML that React reports as a hydration error at runtime.
      */}
      <div className="mt-1.5 text-sm leading-relaxed text-fd-muted-foreground [&>p]:m-0">
        {children}
      </div>
    </div>
  );
}
