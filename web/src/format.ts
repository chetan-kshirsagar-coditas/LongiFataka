export const repoName = (p: string): string => p.replace(/\\/g, '/').split('/').filter(Boolean).pop() || p;

export const clock = (iso: string): string => new Date(iso).toTimeString().slice(0, 8);

export const secs = (ms?: number): string => (ms == null ? '' : `${(ms / 1000).toFixed(0)}s`);
