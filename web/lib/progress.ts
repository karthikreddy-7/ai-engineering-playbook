/**
 * Learner progress, persisted to localStorage.
 *
 * Deliberately dependency-free and synchronous: the site is a static export, so
 * there is no server to hold this. `useSyncExternalStore` gives us a consistent
 * empty snapshot during SSG and hydration, then the real value on the client.
 */

const KEY = 'aip:progress:v1';

export type Grade = 'got' | 'review';

export interface ProgressState {
  /** page url -> completed */
  pages: Record<string, boolean>;
  /** quiz id -> self-assessed grade */
  quizzes: Record<string, Grade>;
  /** flashcard id -> self-assessed grade */
  cards: Record<string, Grade>;
}

const EMPTY: ProgressState = { pages: {}, quizzes: {}, cards: {} };

let state: ProgressState = EMPTY;
let loaded = false;
const listeners = new Set<() => void>();

function load(): ProgressState {
  if (typeof window === 'undefined') return EMPTY;
  try {
    const raw = window.localStorage.getItem(KEY);
    if (!raw) return EMPTY;
    const parsed = JSON.parse(raw) as Partial<ProgressState>;
    return {
      pages: parsed.pages ?? {},
      quizzes: parsed.quizzes ?? {},
      cards: parsed.cards ?? {},
    };
  } catch {
    return EMPTY;
  }
}

function persist() {
  try {
    window.localStorage.setItem(KEY, JSON.stringify(state));
  } catch {
    // quota or private mode - progress is a nicety, never a hard failure
  }
}

function emit() {
  for (const l of listeners) l();
}

export function subscribe(listener: () => void) {
  if (!loaded) {
    state = load();
    loaded = true;
  }
  listeners.add(listener);

  // keep multiple tabs in sync
  const onStorage = (e: StorageEvent) => {
    if (e.key !== KEY) return;
    state = load();
    emit();
  };
  window.addEventListener('storage', onStorage);

  return () => {
    listeners.delete(listener);
    window.removeEventListener('storage', onStorage);
  };
}

export function getSnapshot(): ProgressState {
  if (!loaded && typeof window !== 'undefined') {
    state = load();
    loaded = true;
  }
  return state;
}

/** Stable empty snapshot so SSG output matches the first client render. */
export function getServerSnapshot(): ProgressState {
  return EMPTY;
}

function update(fn: (s: ProgressState) => ProgressState) {
  state = fn(state);
  persist();
  emit();
}

export function setPageComplete(url: string, complete: boolean) {
  update((s) => {
    const pages = { ...s.pages };
    if (complete) pages[url] = true;
    else delete pages[url];
    return { ...s, pages };
  });
}

export function gradeQuiz(id: string, grade: Grade | null) {
  update((s) => {
    const quizzes = { ...s.quizzes };
    if (grade) quizzes[id] = grade;
    else delete quizzes[id];
    return { ...s, quizzes };
  });
}

export function gradeCard(id: string, grade: Grade | null) {
  update((s) => {
    const cards = { ...s.cards };
    if (grade) cards[id] = grade;
    else delete cards[id];
    return { ...s, cards };
  });
}

export function resetAll() {
  update(() => ({ pages: {}, quizzes: {}, cards: {} }));
}
