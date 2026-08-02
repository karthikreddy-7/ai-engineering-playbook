'use client';

import { useEffect, useId, useState } from 'react';

/**
 * Mermaid rendering for the 49 diagrams in the playbook.
 *
 * Theme is read off the `dark` class on <html> rather than from next-themes, so
 * this stays independent of however the theme provider is wired. Diagrams
 * re-render on theme change because the source already carries explicit
 * `classDef` colours chosen to stay legible in both schemes.
 */
export function Mermaid({ chart }: { chart: string }) {
  const id = useId().replace(/:/g, '');
  const [svg, setSvg] = useState<string | null>(null);
  const [dark, setDark] = useState(false);

  useEffect(() => {
    const root = document.documentElement;
    const read = () => setDark(root.classList.contains('dark'));
    read();

    const observer = new MutationObserver(read);
    observer.observe(root, { attributes: true, attributeFilter: ['class'] });
    return () => observer.disconnect();
  }, []);

  useEffect(() => {
    let cancelled = false;

    void (async () => {
      const { default: mermaid } = await import('mermaid');

      mermaid.initialize({
        startOnLoad: false,
        securityLevel: 'strict',
        theme: dark ? 'dark' : 'default',
        fontFamily: 'inherit',
        themeVariables: {
          // only the chrome mermaid draws itself; node fills come from classDef
          lineColor: dark ? '#8b93a7' : '#5b6478',
          textColor: dark ? '#e6e8f0' : '#22242e',
        },
      });

      try {
        const { svg } = await mermaid.render(`mermaid-${id}`, chart);
        if (!cancelled) setSvg(svg);
      } catch (error) {
        if (!cancelled) {
          setSvg(null);
          console.error('Mermaid failed to render diagram', error);
        }
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [chart, dark, id]);

  return (
    <div className="my-6 overflow-x-auto rounded-xl border bg-fd-card p-4">
      {svg ? (
        <div className="flex justify-center [&_svg]:max-w-full" dangerouslySetInnerHTML={{ __html: svg }} />
      ) : (
        <div className="h-32 animate-pulse rounded-lg bg-fd-muted" />
      )}
    </div>
  );
}
