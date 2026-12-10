import type { ModInfo } from '../types';

const tagKey = (tag: string) => tag.toLocaleLowerCase();

export const TAG_SEPARATOR = /[,、，]/;

function normalizeTags(raw: readonly string[]): string[] {
  const tags: string[] = [];
  const seen = new Set<string>();
  for (const value of raw) {
    const tag = value.trim();
    if (!tag) continue;
    const key = tagKey(tag);
    if (seen.has(key)) continue;
    seen.add(key);
    tags.push(tag);
  }
  return tags;
}

export function sameTags(a: string[], b: string[]): boolean {
  if (a.length !== b.length) return false;
  return a.every((tag, index) => tag === b[index]);
}

export function collectTags(mods: readonly ModInfo[]): string[] {
  const seen = new Map<string, string>();
  for (const mod of mods) {
    for (const tag of mod.tags ?? []) {
      const trimmed = tag.trim();
      if (!trimmed) continue;
      const key = tagKey(trimmed);
      if (!seen.has(key)) seen.set(key, trimmed);
    }
  }
  return [...seen.values()].sort((a, b) =>
    a.localeCompare(b, undefined, { sensitivity: 'base', numeric: true }),
  );
}

export function suggestTags(
  known: readonly string[],
  current: readonly string[],
  query: string,
  limit = 8,
): string[] {
  const taken = new Set(current.map(tagKey));
  const q = tagKey(query.trim());
  const prefix: string[] = [];
  const contains: string[] = [];
  for (const tag of known) {
    const key = tagKey(tag);
    if (taken.has(key)) continue;
    if (!q || key.startsWith(q)) prefix.push(tag);
    else if (key.includes(q)) contains.push(tag);
    if (prefix.length >= limit) break;
  }
  return [...prefix, ...contains].slice(0, limit);
}

export function addTag(
  current: readonly string[],
  known: readonly string[],
  input: string,
): string[] {
  const trimmed = input.trim();
  if (!trimmed) return [...current];
  const existing = known.find((tag) => tagKey(tag) === tagKey(trimmed));
  return normalizeTags([...current, existing ?? trimmed]);
}
