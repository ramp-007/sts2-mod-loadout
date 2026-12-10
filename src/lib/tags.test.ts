import { describe, expect, it } from 'vitest';

import { collectTags, suggestTags } from './tags';
import type { ModInfo } from '../types';

describe('tags', () => {
  it('collects every distinct tag across mods, sorted', () => {
    const mods = [{ tags: ['visual', 'QoL'] }, { tags: ['qol', 'Cards'] }, {}] as ModInfo[];
    expect(collectTags(mods)).toEqual(['Cards', 'QoL', 'visual']);
  });

  it('suggests prefix matches first, skips tags already set, and caps the list for hundreds of tags', () => {
    const known = ['balance', 'card art', 'cards', 'qol', 'wildcard'];
    expect(suggestTags(known, ['cards'], 'car')).toEqual(['card art', 'wildcard']);
    const many = Array.from({ length: 300 }, (_, i) => `tag-${i}`);
    expect(suggestTags(many, [], 'tag-1')).toHaveLength(8);
  });
});
