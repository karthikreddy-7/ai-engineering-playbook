import defaultMdxComponents from 'fumadocs-ui/mdx';
import { Callout } from 'fumadocs-ui/components/callout';
import { Tab, Tabs } from 'fumadocs-ui/components/tabs';
import { Accordion, Accordions } from 'fumadocs-ui/components/accordion';
import type { MDXComponents } from 'mdx/types';
import { Mermaid } from './mermaid';
import { Quiz } from './quiz';
import { Deck, Flashcard } from './flashcards';
import { Grid, GridItem, Hero, Stats } from './landing';

export function getMDXComponents(components?: MDXComponents) {
  return {
    ...defaultMdxComponents,
    // available in every page without an import, so migrated MDX stays clean
    Callout,
    Tabs,
    Tab,
    Accordion,
    Accordions,
    Mermaid,
    Quiz,
    Deck,
    Flashcard,
    // landing page only
    Hero,
    Stats,
    Grid,
    GridItem,
    ...components,
  } satisfies MDXComponents;
}

export const useMDXComponents = getMDXComponents;

declare global {
  type MDXProvidedComponents = ReturnType<typeof getMDXComponents>;
}
