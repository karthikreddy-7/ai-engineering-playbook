import Link from 'next/link';
import { ArrowRight } from 'lucide-react';
import { ProgressOverview } from '@/components/progress-overview';
import { getSections } from '@/lib/sections';

export default function HomePage() {
  const sections = getSections();

  return (
    <main className="mx-auto w-full max-w-3xl px-4 py-16">
      <p className="text-sm font-medium text-fd-primary">Spike build</p>
      <h1 className="mt-2 text-3xl font-bold tracking-tight">AI Engineering Playbook</h1>
      <p className="mt-3 text-fd-muted-foreground">
        A zero-to-100 learning path for applied AI engineering — RAG, embeddings, vector search,
        agents, MCP, and the production engineering around them.
      </p>

      <div className="mt-8">
        <ProgressOverview sections={sections} />
      </div>

      <Link
        href="/docs/02-embeddings-and-search/ann-indexes"
        className="mt-6 inline-flex items-center gap-2 rounded-lg border px-4 py-2 text-sm font-medium no-underline transition-colors hover:bg-fd-accent hover:text-fd-accent-foreground"
      >
        Open a migrated page
        <ArrowRight className="size-4" />
      </Link>
    </main>
  );
}
