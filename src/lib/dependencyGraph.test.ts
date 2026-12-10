import { describe, expect, it } from 'vitest';
import {
  buildModDependencyGraph,
  modDependencyKey,
  normalizeDependencyToken,
  toDependencyTargetRef,
} from './dependencyGraph';
import type { ModInfo } from '../types';

function makeMod(overrides: Partial<ModInfo> & Pick<ModInfo, 'name'>): ModInfo {
  return {
    version: '1.0.0',
    description: '',
    enabled: true,
    files: [],
    source: null,
    hash: null,
    dependencies: [],
    size_bytes: 0,
    github_url: null,
    nexus_url: null,
    folder_name: overrides.folder_name ?? overrides.name,
    mod_id: overrides.mod_id ?? overrides.name,
    pinned: false,
    ...overrides,
  };
}

describe('dependencyGraph', () => {
  it('normalizes tokens and resolves mod_id, folder_name, display_name, and bundle members', () => {
    expect(normalizeDependencyToken(` 'RitsuLib' `)).toBe('ritsulib');

    const bundle = makeMod({
      name: 'LibBundle',
      folder_name: 'LibBundleDir',
      mod_id: 'bundle.main',
      bundle_member_ids: ['MemberCoreLib'],
    });
    const ritsu = makeMod({
      name: 'RitsuLib',
      display_name: 'Ritsu Lib',
      folder_name: 'STS2-RitsuLib',
      mod_id: 'com.ritsukage.ritsulib',
    });
    const consumer = makeMod({
      name: 'Consumer',
      dependencies: ['COM.RITSUKAGE.RITSULIB', 'sts2-ritsulib', 'membercorelib', 'Ritsu Lib'],
    });

    const graph = buildModDependencyGraph([bundle, ritsu, consumer], true);
    const consumerNode = graph.findNode(consumer);
    expect(consumerNode?.missingDetails).toEqual([]);
    expect(graph.blockedActiveKeys).toEqual([]);
  });

  it('computes transitive resolvable dependencies and respects editable pack boundary for Workshop mods', () => {
    const app = makeMod({
      name: 'AppMod',
      enabled: true,
      dependencies: ['LibA', 'ExternalMissing'],
    });
    const libA = makeMod({
      name: 'LibA',
      enabled: false,
      dependencies: ['WsCore'],
    });
    const wsCore = makeMod({
      name: 'WsCore',
      enabled: false,
      install_source: 'steam_workshop',
      dependencies: ['BaseUtil'],
    });
    const baseUtil = makeMod({
      name: 'BaseUtil',
      enabled: false,
    });

    // 購読ロック時は Workshop が自動有効化できず、その先へも辿らない
    const lockedGraph = buildModDependencyGraph([app, libA, wsCore, baseUtil], false);
    const appLocked = lockedGraph.findNode(app)!;
    expect(appLocked.resolvableDeps.map((d) => [d.name, d.can_auto_enable, d.transitive])).toEqual([
      ['LibA', true, false],
      ['WsCore', false, true],
    ]);
    expect(appLocked.missingExternalTokens).toEqual(['ExternalMissing']);
    expect(lockedGraph.autoResolvableCount).toBe(1);

    // 編集可能パックなら Workshop と連鎖先の BaseUtil まで辿れる
    const editableGraph = buildModDependencyGraph([app, libA, wsCore, baseUtil], true);
    const appEditable = editableGraph.findNode(app)!;
    expect(appEditable.resolvableDeps.map((d) => [d.name, d.can_auto_enable, d.transitive])).toEqual([
      ['LibA', true, false],
      ['WsCore', true, true],
      ['BaseUtil', true, true],
    ]);
    expect(editableGraph.autoResolvableCount).toBe(3);
  });

  it('computes transitive active dependents when disabling a shared dependency', () => {
    const core = makeMod({ name: 'CoreLib', enabled: true });
    const mid = makeMod({ name: 'MidLib', enabled: true, dependencies: ['CoreLib'] });
    const leafActive = makeMod({ name: 'LeafActive', enabled: true, dependencies: ['MidLib'] });
    const leafStored = makeMod({ name: 'LeafStored', enabled: false, dependencies: ['CoreLib'] });

    const graph = buildModDependencyGraph([core, mid, leafActive, leafStored], true);
    const coreNode = graph.findNode(core)!;
    expect(coreNode.directDependents).toEqual(['leafstored', 'midlib']);
    expect(coreNode.activeTransitiveDependents.map((m) => m.name)).toEqual(['LeafActive', 'MidLib']);
  });

  it('detects dependency cycles without looping forever', () => {
    const a = makeMod({ name: 'ModA', dependencies: ['ModB'] });
    const b = makeMod({ name: 'ModB', enabled: false, dependencies: ['ModA'] });

    const graph = buildModDependencyGraph([a, b], true);
    expect(graph.cycles).toEqual([['moda', 'modb', 'moda']]);
    expect(graph.findNode(a)?.cycles).toEqual([['moda', 'modb', 'moda']]);
  });

  it('builds a 120-mod dependency graph cleanly and fast', () => {
    const mods: ModInfo[] = [makeMod({ name: 'Base0', mod_id: 'mod.0', folder_name: 'Base0' })];
    for (let i = 1; i < 120; i++) {
      mods.push(
        makeMod({
          name: `Mod${i}`,
          folder_name: `Mod${i}`,
          mod_id: `mod.${i}`,
          enabled: i % 5 !== 0,
          dependencies: [`mod.${Math.floor((i - 1) / 3)}`],
        }),
      );
    }

    const start = performance.now();
    const graph = buildModDependencyGraph(mods, true);
    const elapsedMs = performance.now() - start;

    expect(graph.nodes).toHaveLength(120);
    expect(graph.hubKeys[0]).toBe('base0');
    expect(graph.findNode({ name: 'Base0', folder_name: 'Base0' })?.directDependents).toHaveLength(3);
    expect(elapsedMs).toBeLessThan(250);
    expect(modDependencyKey(mods[0])).toBe('base0');
    expect(toDependencyTargetRef(mods[0])).toEqual({
      name: 'Base0',
      folder_name: 'Base0',
      mod_id: 'mod.0',
      mod_version_id: null,
    });
  });

  it('handles key collisions, deterministic candidate ordering, transitive missing external tokens, and findNode fallbacks', () => {
    expect(modDependencyKey({ name: '   ', folder_name: null, mod_id: null, mod_version_id: null })).toBe('');

    const dupeLocal1 = makeMod({
      name: 'SharedMod',
      mod_id: 'shared.id',
      folder_name: 'SharedMod',
      mod_version_id: 'ver-shared',
      enabled: false,
      pinned: false,
      version: '1.0.0',
    });
    const dupeWs = makeMod({
      name: 'SharedMod',
      mod_id: 'shared.id',
      folder_name: 'SharedMod',
      mod_version_id: 'ver-shared',
      install_source: 'steam_workshop',
      enabled: false,
      pinned: false,
      version: '1.0.0',
    });
    const dupeLocal2 = makeMod({
      name: 'SharedMod',
      mod_id: 'shared.id',
      folder_name: 'SharedMod',
      mod_version_id: 'ver-shared',
      enabled: false,
      pinned: true,
      version: '2.0.0',
    });
    const dupeLocal3 = makeMod({
      name: 'SharedMod',
      mod_id: 'shared.id',
      folder_name: 'SharedMod',
      mod_version_id: 'ver-shared',
      enabled: false,
      pinned: true,
      version: '3.0.0',
    });
    const dupeLocal4 = makeMod({
      name: 'SharedMod',
      mod_id: 'shared.id',
      folder_name: 'SharedMod',
      mod_version_id: 'ver-shared',
      enabled: false,
      pinned: true,
      version: '4.0.0',
    });
    const betterStored = makeMod({
      name: 'PickMe',
      mod_id: 'pick.me',
      folder_name: 'PickA',
      enabled: false,
      pinned: true,
      version: '1.0.0',
      dependencies: ['  ', 'DeepExternal', 'deepexternal'],
    });
    const worseStored = makeMod({
      name: 'PickMe',
      mod_id: 'pick.me',
      folder_name: 'PickB',
      enabled: false,
      pinned: true,
      version: '1.0.0',
    });
    const consumer = makeMod({
      name: 'Consumer',
      mod_id: 'consumer.id',
      folder_name: 'ConsumerFolder',
      mod_version_id: 'consumer-ver',
      enabled: true,
      dependencies: ['shared.id', 'pick.me'],
    });

    // activeProfileEditable=false: pinned local wins over unpinned / Workshop, transitive DeepExternal surfaces cleanly
    const graph = buildModDependencyGraph(
      [dupeLocal1, dupeWs, dupeLocal2, dupeLocal3, dupeLocal4, worseStored, betterStored, consumer],
      false,
    );

    const keys = graph.nodes.map((n) => n.key);
    expect(new Set(keys).size).toBe(8);
    expect(keys).toContain('ver-shared::workshop');
    expect(keys).toContain('ver-shared::local');
    expect(keys).toContain('ver-shared::2');
    expect(keys).toContain('ver-shared::3');

    const consumerNode = graph.findNode(consumer)!;
    expect(consumerNode.missingExternalTokens).toEqual(['DeepExternal']);

    // findNode fallbacks across mod_version_id, folder_name, mod_id, name, blank, and miss
    expect(graph.findNode({ name: 'x', mod_version_id: 'consumer-ver' })?.key).toBe('consumer-ver');
    expect(graph.findNode({ name: 'x', folder_name: 'ConsumerFolder' })?.key).toBe('consumer-ver');
    expect(graph.findNode({ name: 'x', mod_id: 'consumer.id' })?.key).toBe('consumer-ver');
    expect(graph.findNode({ name: 'Consumer' })?.key).toBe('consumer-ver');
    expect(graph.findNode({ name: 'NoSuchMod' })).toBeUndefined();
    expect(graph.findNode({ name: '   ' })).toBeUndefined();
  });

  it('covers self-dependency skip, diamond transitive edges, tiebreakers, nullable fields, and non-leading cycle rotation', () => {
    // Self-dependency + null optional fields
    const selfMod = makeMod({
      name: 'SelfOnly',
      mod_id: null,
      folder_name: null,
      display_name: null,
      dependencies: ['SelfOnly'],
    });
    const nullableMissing = makeMod({
      name: 'NullStored',
      mod_id: null,
      folder_name: null,
      display_name: null,
      enabled: false,
      dependencies: ['NullDirectMissing'],
    });
    const nullConsumer = makeMod({
      name: 'NullConsumer',
      dependencies: ['NullStored'],
    });

    // Diamond transitive dependency + transitive cycle back to startKey
    const rootApp = makeMod({
      name: 'RootApp',
      enabled: true,
      dependencies: ['BranchA', 'BranchB'],
    });
    const branchA = makeMod({
      name: 'BranchA',
      enabled: false,
      dependencies: ['DiamondLeaf', 'RootApp'],
    });
    const branchB = makeMod({
      name: 'BranchB',
      enabled: false,
      dependencies: ['DiamondLeaf'],
    });
    const diamondLeaf = makeMod({
      name: 'DiamondLeaf',
      enabled: false,
    });

    // compareCandidates tiebreakers with activeProfileEditable=true:
    // Workshop vs Local -> Local wins; Version -> lower wins; Folder/Name -> earlier wins
    const wsCand = makeMod({
      name: 'TieMod',
      mod_id: 'tie.id',
      folder_name: 'TieZ',
      install_source: 'steam_workshop',
      enabled: false,
      pinned: true,
      version: '1.0.0',
    });
    const localHigherVer = makeMod({
      name: 'TieMod',
      mod_id: 'tie.id',
      folder_name: 'TieA',
      enabled: false,
      pinned: true,
      version: '2.0.0',
    });
    const localLowerVerFolderB = makeMod({
      name: 'TieMod',
      mod_id: 'tie.id',
      folder_name: null,
      enabled: false,
      pinned: true,
      version: '1.0.0',
    });
    const localLowerVerNameA = makeMod({
      name: 'ATieMod',
      mod_id: 'tie.id',
      folder_name: null,
      enabled: false,
      pinned: true,
      version: '1.0.0',
    });
    const tieConsumer = makeMod({
      name: 'TieConsumer',
      dependencies: ['tie.id'],
    });

    // Cycle starting on ModZ -> ModA -> ModZ so minIdx > 0 during rotation
    const modZ = makeMod({ name: 'ModZ', enabled: false, dependencies: ['ModA'] });
    const modA = makeMod({ name: 'ModA', enabled: false, dependencies: ['ModZ'] });

    const graph = buildModDependencyGraph(
      [
        selfMod,
        nullableMissing,
        nullConsumer,
        rootApp,
        branchA,
        branchB,
        diamondLeaf,
        wsCand,
        localHigherVer,
        localLowerVerFolderB,
        localLowerVerNameA,
        tieConsumer,
        modZ,
        modA,
      ],
      true,
    );

    expect(graph.findNode(selfMod)?.dependencies).toEqual([]);
    const rootNode = graph.findNode(rootApp)!;
    const leafEntry = rootNode.resolvableDeps.find((d) => d.name === 'DiamondLeaf');
    expect(leafEntry?.required_by).toEqual(['BranchA', 'BranchB']);
    expect(rootNode.resolvableDeps.some((d) => d.name === 'RootApp')).toBe(false);
    expect(graph.findNode(tieConsumer)?.missingDetails[0].target_mod_name).toBe('ATieMod');
    expect(graph.cycles).toContainEqual(['moda', 'modz', 'moda']);
  });
});
