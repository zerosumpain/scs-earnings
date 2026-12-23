// Views kept in the studio's tray, in this browser only.
import type { Ground } from './state';

export interface Kept { hash: string; figure: string; line: string; ground: Ground }
const KEY = 'scs-kept-v1', MOST = 12;

export function keptViews(): Kept[] {
  try {
    const v = JSON.parse(localStorage.getItem(KEY) ?? '[]');
    return Array.isArray(v) ? v.filter((x) => x && typeof x.hash === 'string' && typeof x.figure === 'string' && typeof x.line === 'string').slice(0, MOST) : [];
  } catch { return []; }
}
const save = (list: Kept[]) => { try { localStorage.setItem(KEY, JSON.stringify(list.slice(0, MOST))); } catch { /* storage off: the tray lasts as long as the page */ } };
/** Newest first; keeping the same view twice moves it to the front. */
export const keepView = (k: Kept) => save([k, ...keptViews().filter((x) => x.hash !== k.hash)]);
export const dropView = (hash: string) => save(keptViews().filter((x) => x.hash !== hash));
