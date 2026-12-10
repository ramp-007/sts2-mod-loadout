import type { ModInfo } from '../types';

type TagSource = Pick<
  ModInfo,
  | 'name'
  | 'display_name'
  | 'description'
  | 'display_description'
  | 'folder_name'
  | 'files'
  | 'bundle_members'
>;

interface TagRule {
  tag: string;
  scope: 'text' | 'name';
  patterns: RegExp[];
}

const TAG_RULES: readonly TagRule[] = [
  {
    tag: 'Skin',
    scope: 'text',
    patterns: [
      /\bskins?\b/i,
      /\boutfits?\b/i,
      /\bcostumes?\b/i,
      /\bportraits?\b/i,
      /\bretextures?\b/i,
      /\breskins?\b/i,
      /スキン/,
      /衣装/,
      /皮肤/,
    ],
  },
  {
    tag: 'NSFW',
    scope: 'text',
    patterns: [
      /\bnsfw\b/i,
      /\blewd\b/i,
      /\bnude\b/i,
      /\bhentai\b/i,
      /\b18\+/,
      /\br[- ]?18\b/i,
      /\becchi\b/i,
      /(?<!イ)エロ(?!ー)/,
      /成人/,
    ],
  },
  {
    tag: 'Gameplay',
    scope: 'text',
    patterns: [
      /\bgameplay\b/i,
      /\brebalance[sd]?\b/i,
      /\bnew (?:cards?|relics?|potions?|events?)\b/i,
      /\bdifficulty\b/i,
      /ゲームプレイ/,
      /玩法/,
    ],
  },
  {
    tag: 'QoL',
    scope: 'text',
    patterns: [/\bqol\b/i, /\bquality of life\b/i, /便利/, /快適/, /便捷/],
  },
  {
    tag: 'UI',
    scope: 'name',
    patterns: [/\bui\b/i, /\bhud\b/i, /\binterface\b/i, /\boverlay\b/i, /界面/],
  },
  {
    tag: 'Library',
    scope: 'name',
    patterns: [
      /\blib\b/i,
      /\blibrary\b/i,
      /\bapi\b/i,
      /\bframework\b/i,
      /\bcore\b/i,
      /前置/,
      /依赖/,
    ],
  },
  {
    tag: 'Cheat',
    scope: 'text',
    patterns: [
      /\bcheats?\b/i,
      /\btrainer\b/i,
      /\bgod ?mode\b/i,
      /\binfinite (?:gold|energy|hp|health)\b/i,
      /チート/,
      /作弊/,
      /修改器/,
    ],
  },
  {
    tag: 'Translation',
    scope: 'text',
    patterns: [
      /\btranslations?\b/i,
      /\blocali[sz]ation\b/i,
      /\blanguage pack\b/i,
      /翻訳/,
      /日本語化/,
      /汉化/,
      /翻译/,
      /русификатор/i,
    ],
  },
];

const SKIN_TAG = 'Skin';
const MAX_SUGGESTED = 6;
const MAX_EXISTING = 12;

export interface TagSuggestions {
  suggested: string[];
  existing: string[];
}

export function parseManagerTags(input: string): string[] {
  const tags: string[] = [];
  const seen = new Set<string>();
  for (const raw of input.split(',')) {
    const tag = raw.trim();
    if (!tag) continue;
    const key = tag.toLocaleLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    tags.push(tag);
  }
  return tags;
}

export function libraryTagsByUse(mods: readonly Pick<ModInfo, 'tags'>[]): string[] {
  const counts = new Map<string, { tag: string; count: number }>();
  for (const mod of mods) {
    for (const tag of mod.tags ?? []) {
      const trimmed = tag.trim();
      if (!trimmed) continue;
      const key = trimmed.toLocaleLowerCase();
      const entry = counts.get(key);
      if (entry) entry.count += 1;
      else counts.set(key, { tag: trimmed, count: 1 });
    }
  }
  return [...counts.values()]
    .sort(
      (a, b) =>
        b.count - a.count ||
        a.tag.localeCompare(b.tag, undefined, { sensitivity: 'base', numeric: true }),
    )
    .map((entry) => entry.tag);
}

function splitIdentifierWords(value: string): string {
  return value
    .replace(/([a-z0-9])([A-Z])/g, '$1 $2')
    .replace(/([A-Z]+)([A-Z][a-z])/g, '$1 $2')
    .replace(/[_.\-/\\]+/g, ' ');
}

function fileBaseName(path: string): string {
  return path.split(/[/\\]/).pop() ?? path;
}

function looksLikeVisualReplacement(files: readonly string[]): boolean {
  const lower = files.map((file) => file.toLocaleLowerCase());
  return lower.some((file) => file.endsWith('.pck')) && !lower.some((file) => file.endsWith('.dll'));
}

function ruleMatches(rule: TagRule, nameText: string, fullText: string): boolean {
  const haystack = rule.scope === 'name' ? nameText : fullText;
  return rule.patterns.some((pattern) => pattern.test(haystack));
}

export function suggestTags(
  mod: TagSource,
  libraryTags: readonly string[],
  currentTags: readonly string[],
): TagSuggestions {
  const nameText = [mod.name, mod.display_name ?? '', mod.folder_name ?? '']
    .map(splitIdentifierWords)
    .join('\n');
  const fullText = [
    nameText,
    ...[...(mod.bundle_members ?? []), ...(mod.files ?? []).map(fileBaseName)].map(
      splitIdentifierWords,
    ),
    mod.description ?? '',
    mod.display_description ?? '',
  ].join('\n');

  const matched = TAG_RULES.filter((rule) => ruleMatches(rule, nameText, fullText)).map(
    (rule) => rule.tag,
  );
  if (looksLikeVisualReplacement(mod.files ?? []) && !matched.includes(SKIN_TAG)) {
    matched.unshift(SKIN_TAG);
  }

  const librarySpelling = new Map<string, string>();
  for (const tag of libraryTags) {
    const key = tag.toLocaleLowerCase();
    if (!librarySpelling.has(key)) librarySpelling.set(key, tag);
  }
  const taken = new Set(currentTags.map((tag) => tag.trim().toLocaleLowerCase()));

  const suggested: string[] = [];
  for (const tag of matched) {
    const key = tag.toLocaleLowerCase();
    if (taken.has(key)) continue;
    taken.add(key);
    suggested.push(librarySpelling.get(key) ?? tag);
    if (suggested.length >= MAX_SUGGESTED) break;
  }

  const existing: string[] = [];
  for (const [key, tag] of librarySpelling) {
    if (taken.has(key)) continue;
    taken.add(key);
    existing.push(tag);
    if (existing.length >= MAX_EXISTING) break;
  }

  return { suggested, existing };
}
