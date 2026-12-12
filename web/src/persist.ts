// Remembers a UI choice (the selected sprint, the open view) across page reloads, in the browser's local storage.
// The storage is passed in so the logic can be tested without a browser. A missing, broken or unwanted value
// quietly falls back to the default, and a storage that throws (private mode) never breaks the page.
export interface KeyValueStore { getItem(key: string): string | null; setItem(key: string, value: string): void }

export function loadSaved(store: KeyValueStore | undefined, key: string, fallback: string, valid: (v: string) => boolean = () => true): string {
  try {
    const v = store?.getItem(key);
    return v != null && valid(v) ? v : fallback;
  } catch { return fallback; }
}

export function save(store: KeyValueStore | undefined, key: string, value: string): void {
  try { store?.setItem(key, value); } catch { /* storage is full or blocked: the choice just is not remembered */ }
}

// The sprint filter is "auto", "all", "backlog" or a sprint id. A saved id of a sprint that no longer exists
// (completed, removed) would show an empty board, so it goes back to "auto".
export function sprintFilterStillValid(filter: string, sprintIds: number[]): string {
  return /^\d+$/.test(filter) && !sprintIds.includes(Number(filter)) ? 'auto' : filter;
}
