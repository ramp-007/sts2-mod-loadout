import { describe, expect, it } from 'vitest';

import { libraryTagsByUse, parseManagerTags, suggestTags } from './tagSuggestions';

const mod = (overrides: Partial<Parameters<typeof suggestTags>[0]> = {}) => ({
  name: 'Plain',
  display_name: null,
  description: '',
  display_description: null,
  folder_name: 'Plain',
  files: ['Plain.dll', 'mod_manifest.json'],
  bundle_members: [],
  ...overrides,
});

describe('suggestTags', () => {
  it('suggests Skin from skin wording in the name or description', () => {
    expect(suggestTags(mod({ name: 'Ironclad Outfits' }), [], []).suggested).toEqual(['Skin']);
    expect(
      suggestTags(mod({ description: 'A full retexture of the Silent.' }), [], []).suggested,
    ).toEqual(['Skin']);
    expect(suggestTags(mod({ display_name: '新しい衣装' }), [], []).suggested).toEqual(['Skin']);
  });

  it('splits identifier words so folder names like CoolSkinPack still match', () => {
    expect(suggestTags(mod({ name: 'X', folder_name: 'CoolSkinPack' }), [], []).suggested).toEqual([
      'Skin',
    ]);
    expect(suggestTags(mod({ name: 'X', folder_name: 'my_skin_pack' }), [], []).suggested).toEqual([
      'Skin',
    ]);
  });

  it('suggests NSFW from adult wording', () => {
    expect(suggestTags(mod({ description: 'Lewd art, 18+ only' }), [], []).suggested).toEqual([
      'NSFW',
    ]);
    expect(suggestTags(mod({ name: 'R-18 Pack' }), [], []).suggested).toEqual(['NSFW']);
  });

  it('does not fire on words that only contain a keyword', () => {
    const result = suggestTags(
      mod({
        name: 'Skinny Unlewdable Relicsmith',
        description: 'Makes the skinny hero unlewdable and the core loop faster.',
      }),
      [],
      [],
    );
    expect(result.suggested).toEqual([]);
  });

  it('keeps weak words like core or ui to the name, not the description', () => {
    expect(
      suggestTags(mod({ description: 'Changes the core UI of the game' }), [], []).suggested,
    ).toEqual([]);
    expect(suggestTags(mod({ name: 'BaseLib' }), [], []).suggested).toEqual(['Library']);
  });

  it('does not suggest Library or UI from bundled files or bundle members', () => {
    expect(
      suggestTags(
        mod({ files: ['Foo.Core.dll', 'UIStrings.json'], bundle_members: ['BaseLib'] }),
        [],
        [],
      ).suggested,
    ).toEqual([]);
  });

  it('does not read イエロー as adult wording', () => {
    expect(suggestTags(mod({ description: 'イエローのカード' }), [], []).suggested).toEqual([]);
    expect(suggestTags(mod({ description: 'エロ絵' }), [], []).suggested).toEqual(['NSFW']);
  });

  it('suggests Skin for a pck-only mod with no dll', () => {
    expect(suggestTags(mod({ files: ['Art.pck', 'mod_manifest.json'] }), [], []).suggested).toEqual([
      'Skin',
    ]);
    expect(suggestTags(mod({ files: ['Art.pck', 'Art.dll'] }), [], []).suggested).toEqual([]);
  });

  it('uses the library spelling when a suggestion already exists in any case', () => {
    expect(suggestTags(mod({ name: 'Reskin' }), ['skin', 'nsfw'], []).suggested).toEqual(['skin']);
  });

  it('drops tags the user already entered, in any case', () => {
    const result = suggestTags(mod({ name: 'Lewd Reskin' }), ['Favorite', 'Skin'], ['SKIN', 'favorite']);
    expect(result.suggested).toEqual(['NSFW']);
    expect(result.existing).toEqual([]);
  });

  it('returns existing library tags even when no rule matches, without repeating suggestions', () => {
    const result = suggestTags(mod({ name: 'Reskin' }), ['Favorite', 'Skin', 'Beta'], ['Beta']);
    expect(result.suggested).toEqual(['Skin']);
    expect(result.existing).toEqual(['Favorite']);
  });
});

describe('libraryTagsByUse', () => {
  it('orders tags by how many mods use them and merges case variants', () => {
    expect(
      libraryTagsByUse([
        { tags: ['Skin', 'Beta'] },
        { tags: ['skin'] },
        { tags: ['NSFW', 'Skin'] },
        { tags: ['nsfw'] },
        {},
      ]),
    ).toEqual(['Skin', 'NSFW', 'Beta']);
  });
});

describe('parseManagerTags', () => {
  it('splits on commas, trims, and drops case-insensitive duplicates', () => {
    expect(parseManagerTags('a, b,, A , c,')).toEqual(['a', 'b', 'c']);
  });
});
