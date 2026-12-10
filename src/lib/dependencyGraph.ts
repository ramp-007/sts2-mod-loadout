import { isWorkshopOwned } from './modIdentity';
import type {
  DependencyEdgeStatus,
  DependencyGraphEdge,
  DependencyTargetRef,
  MissingDependencyDetail,
  MissingDependencyStatus,
  ModInfo,
  ModInstallSource,
  ResolvableDependency,
} from '../types';

export interface DependencyLink {
  token: string;
  targetKey: string | null;
  targetMod: ModInfo | null;
  status: DependencyEdgeStatus;
  canAutoEnable: boolean;
}

export interface DependencyNodeAnalysis {
  key: string;
  mod: ModInfo;
  label: string;
  missingDetails: MissingDependencyDetail[];
  resolvableDeps: ResolvableDependency[];
  missingExternalTokens: string[];
  dependencies: DependencyLink[];
  directDependents: string[];
  activeTransitiveDependents: ModInfo[];
  cycles: string[][];
}

export interface DependencyModRef {
  name: string;
  mod_version_id?: string | null;
  folder_name?: string | null;
  mod_id?: string | null;
}

export interface ClientModDependencyGraph {
  nodes: DependencyNodeAnalysis[];
  nodeByKey: Map<string, DependencyNodeAnalysis>;
  findNode: (mod: DependencyModRef) => DependencyNodeAnalysis | undefined;
  edges: DependencyGraphEdge[];
  cycles: string[][];
  activeProfileEditable: boolean;
  blockedActiveKeys: string[];
  autoResolvableCount: number;
  hubKeys: string[];
}

export function normalizeDependencyToken(token: string): string {
  return token
    .trim()
    .replace(/^['"`]+|['"`]+$/g, '')
    .toLowerCase();
}

export function modDisplayLabel(
  mod: Pick<ModInfo, 'display_name' | 'name'>,
): string {
  const custom = mod.display_name?.trim();
  return custom || mod.name;
}

export function modIdentityTokens(mod: ModInfo): string[] {
  const raw = [
    mod.name,
    mod.display_name,
    mod.folder_name,
    mod.mod_id,
    ...(mod.bundle_member_ids ?? []),
  ];
  const tokens: string[] = [];
  for (const item of raw) {
    const trimmed = item?.trim();
    if (trimmed) tokens.push(trimmed);
  }
  return tokens;
}

export function modDependencyKey(mod: DependencyModRef): string {
  for (const candidate of [
    mod.mod_version_id,
    mod.folder_name,
    mod.mod_id,
    mod.name,
  ]) {
    const trimmed = candidate?.trim();
    if (trimmed) return trimmed.toLowerCase();
  }
  return '';
}

export function toDependencyTargetRef(mod: DependencyModRef): DependencyTargetRef {
  return {
    name: mod.name,
    folder_name: mod.folder_name ?? null,
    mod_id: mod.mod_id ?? null,
    mod_version_id: mod.mod_version_id ?? null,
  };
}

function installSourceFor(mod: ModInfo): ModInstallSource {
  return isWorkshopOwned(mod) ? 'steam_workshop' : 'local';
}

function canAutoEnableCandidate(
  mod: ModInfo,
  activeProfileEditable: boolean,
): boolean {
  return isWorkshopOwned(mod) ? activeProfileEditable : true;
}

function inactiveStatusFor(mod: ModInfo): MissingDependencyStatus {
  return isWorkshopOwned(mod) ? 'workshop_disabled' : 'stored_local';
}

function assignUniqueNodeKeys(mods: ModInfo[]): string[] {
  const used = new Set<string>();
  const keys: string[] = [];
  for (const mod of mods) {
    const base = modDependencyKey(mod) || 'mod';
    let candidate = base;
    if (used.has(candidate)) {
      const suffix = isWorkshopOwned(mod) ? 'workshop' : 'local';
      const withSource = `${candidate}::${suffix}`;
      if (!used.has(withSource)) {
        candidate = withSource;
      } else {
        let index = 2;
        while (used.has(`${candidate}::${index}`)) {
          index += 1;
        }
        candidate = `${candidate}::${index}`;
      }
    }
    used.add(candidate);
    keys.push(candidate);
  }
  return keys;
}

function compareCandidates(
  left: ModInfo,
  right: ModInfo,
  activeProfileEditable: boolean,
): number {
  const leftAuto = canAutoEnableCandidate(left, activeProfileEditable) ? 0 : 1;
  const rightAuto = canAutoEnableCandidate(right, activeProfileEditable) ? 0 : 1;
  if (leftAuto !== rightAuto) return leftAuto - rightAuto;

  const leftPin = left.pinned ? 0 : 1;
  const rightPin = right.pinned ? 0 : 1;
  if (leftPin !== rightPin) return leftPin - rightPin;

  const leftWs = isWorkshopOwned(left) ? 1 : 0;
  const rightWs = isWorkshopOwned(right) ? 1 : 0;
  if (leftWs !== rightWs) return leftWs - rightWs;

  const versionCmp = (left.version ?? '')
    .toLowerCase()
    .localeCompare((right.version ?? '').toLowerCase());
  if (versionCmp !== 0) return versionCmp;

  const folderCmp = (left.folder_name ?? left.name)
    .toLowerCase()
    .localeCompare((right.folder_name ?? right.name).toLowerCase());
  if (folderCmp !== 0) return folderCmp;

  return left.name.toLowerCase().localeCompare(right.name.toLowerCase());
}

function pushUniqueToken(list: string[], value: string): void {
  const norm = normalizeDependencyToken(value);
  if (!norm) return;
  if (!list.some((item) => normalizeDependencyToken(item) === norm)) {
    list.push(value);
  }
}

function detectDependencyCycles(
  nodeKeys: string[],
  adjacency: Map<string, string[]>,
): string[][] {
  const UNVISITED = 0;
  const VISITING = 1;
  const VISITED = 2;
  const color = new Map<string, number>();
  for (const key of nodeKeys) color.set(key, UNVISITED);

  const stack: string[] = [];
  const seenSignatures = new Set<string>();
  const cycles: string[][] = [];

  function dfs(node: string): void {
    color.set(node, VISITING);
    stack.push(node);

    for (const next of adjacency.get(node) ?? []) {
      const nextColor = color.get(next) ?? UNVISITED;
      if (nextColor === UNVISITED) {
        dfs(next);
      } else if (nextColor === VISITING) {
        const startIdx = stack.indexOf(next);
        if (startIdx !== -1) {
          const rawCycle = stack.slice(startIdx);
          let minIdx = 0;
          for (let i = 1; i < rawCycle.length; i++) {
            if (rawCycle[i] < rawCycle[minIdx]) minIdx = i;
          }
          const rotated = [
            ...rawCycle.slice(minIdx),
            ...rawCycle.slice(0, minIdx),
            rawCycle[minIdx],
          ];
          const signature = rotated.join(' -> ');
          if (!seenSignatures.has(signature)) {
            seenSignatures.add(signature);
            cycles.push(rotated);
          }
        }
      }
    }

    stack.pop();
    color.set(node, VISITED);
  }

  for (const key of nodeKeys) {
    if ((color.get(key) ?? UNVISITED) === UNVISITED) {
      dfs(key);
    }
  }
  return cycles;
}

/** インストール済み Mod 一覧から依存先・依存元・自動解消候補・循環を O(V+E) 寄りで構築する */
export function buildModDependencyGraph(
  mods: ModInfo[],
  activeProfileEditable: boolean,
): ClientModDependencyGraph {
  const nodeKeys = assignUniqueNodeKeys(mods);
  const keyToMod = new Map<string, ModInfo>();
  const keyToIndex = new Map<string, number>();

  const activeByToken = new Map<string, number[]>();
  const inactiveByToken = new Map<string, number[]>();

  mods.forEach((mod, idx) => {
    const key = nodeKeys[idx];
    keyToMod.set(key, mod);
    keyToIndex.set(key, idx);
    const targetMap = mod.enabled ? activeByToken : inactiveByToken;
    for (const token of modIdentityTokens(mod)) {
      const norm = normalizeDependencyToken(token);
      if (!norm) continue;
      let bucket = targetMap.get(norm);
      if (!bucket) {
        bucket = [];
        targetMap.set(norm, bucket);
      }
      bucket.push(idx);
    }
  });

  // 各トークンの最良無効候補は一度だけ選んでキャッシュする
  const bestInactiveCache = new Map<string, number | null>();
  function pickInactiveIndex(depNorm: string): number | null {
    if (bestInactiveCache.has(depNorm)) {
      return bestInactiveCache.get(depNorm) ?? null;
    }
    const indices = inactiveByToken.get(depNorm);
    if (!indices || indices.length === 0) {
      bestInactiveCache.set(depNorm, null);
      return null;
    }
    let best = indices[0];
    for (let i = 1; i < indices.length; i++) {
      if (compareCandidates(mods[indices[i]], mods[best], activeProfileEditable) < 0) {
        best = indices[i];
      }
    }
    bestInactiveCache.set(depNorm, best);
    return best;
  }

  const edges: DependencyGraphEdge[] = [];
  const adjacency = new Map<string, string[]>();
  const directDependentsMap = new Map<string, Set<string>>();
  const activeReverseAdj = new Map<string, Set<string>>();
  const linksByNodeKey = new Map<string, DependencyLink[]>();
  const missingDetailsByNodeKey = new Map<string, MissingDependencyDetail[]>();

  for (let idx = 0; idx < mods.length; idx++) {
    const mod = mods[idx];
    const fromKey = nodeKeys[idx];
    const seenDeps = new Set<string>();
    const links: DependencyLink[] = [];
    const missingDetails: MissingDependencyDetail[] = [];

    for (const depRaw of mod.dependencies ?? []) {
      const depNorm = normalizeDependencyToken(depRaw);
      if (!depNorm || seenDeps.has(depNorm)) continue;
      seenDeps.add(depNorm);

      const activeMatches = activeByToken.get(depNorm) ?? [];
      const activeIdx = activeMatches.find((otherIdx) => otherIdx !== idx);

      if (activeIdx !== undefined) {
        const targetMod = mods[activeIdx];
        const toKey = nodeKeys[activeIdx];
        const edge: DependencyGraphEdge = {
          from_key: fromKey,
          to_token: depRaw.trim(),
          to_key: toKey,
          status: 'active',
          can_auto_enable: false,
        };
        edges.push(edge);
        links.push({
          token: depRaw.trim(),
          targetKey: toKey,
          targetMod,
          status: 'active',
          canAutoEnable: false,
        });
        let adj = adjacency.get(fromKey);
        if (!adj) {
          adj = [];
          adjacency.set(fromKey, adj);
        }
        adj.push(toKey);

        let rev = directDependentsMap.get(toKey);
        if (!rev) {
          rev = new Set();
          directDependentsMap.set(toKey, rev);
        }
        rev.add(fromKey);
        if (mod.enabled) {
          let activeRev = activeReverseAdj.get(toKey);
          if (!activeRev) {
            activeRev = new Set();
            activeReverseAdj.set(toKey, activeRev);
          }
          activeRev.add(fromKey);
        }
        continue;
      }

      const inactiveIdx = pickInactiveIndex(depNorm);
      if (inactiveIdx !== null && inactiveIdx !== idx) {
        const candidate = mods[inactiveIdx];
        const toKey = nodeKeys[inactiveIdx];
        const status = inactiveStatusFor(candidate);
        const canAutoEnable = canAutoEnableCandidate(candidate, activeProfileEditable);
        edges.push({
          from_key: fromKey,
          to_token: depRaw.trim(),
          to_key: toKey,
          status,
          can_auto_enable: canAutoEnable,
        });
        links.push({
          token: depRaw.trim(),
          targetKey: toKey,
          targetMod: candidate,
          status,
          canAutoEnable,
        });
        missingDetails.push({
          dependency: depRaw.trim(),
          status,
          can_auto_enable: canAutoEnable,
          target_mod_name: candidate.name,
          target_display_name: candidate.display_name ?? null,
          target_folder_name: candidate.folder_name ?? null,
          target_mod_id: candidate.mod_id ?? null,
          target_mod_version_id: candidate.mod_version_id ?? null,
          install_source: installSourceFor(candidate),
        });
        let adj = adjacency.get(fromKey);
        if (!adj) {
          adj = [];
          adjacency.set(fromKey, adj);
        }
        adj.push(toKey);

        let rev = directDependentsMap.get(toKey);
        if (!rev) {
          rev = new Set();
          directDependentsMap.set(toKey, rev);
        }
        rev.add(fromKey);
        if (mod.enabled) {
          let activeRev = activeReverseAdj.get(toKey);
          if (!activeRev) {
            activeRev = new Set();
            activeReverseAdj.set(toKey, activeRev);
          }
          activeRev.add(fromKey);
        }
        continue;
      }

      // 自己参照を未導入扱いしない
      if (modIdentityTokens(mod).some((tok) => normalizeDependencyToken(tok) === depNorm)) {
        continue;
      }

      edges.push({
        from_key: fromKey,
        to_token: depRaw.trim(),
        to_key: null,
        status: 'missing_external',
        can_auto_enable: false,
      });
      links.push({
        token: depRaw.trim(),
        targetKey: null,
        targetMod: null,
        status: 'missing_external',
        canAutoEnable: false,
      });
      missingDetails.push({
        dependency: depRaw.trim(),
        status: 'missing_external',
        can_auto_enable: false,
        target_mod_name: null,
        target_display_name: null,
        target_folder_name: null,
        target_mod_id: null,
        target_mod_version_id: null,
        install_source: null,
      });
    }

    linksByNodeKey.set(fromKey, links);
    missingDetailsByNodeKey.set(fromKey, missingDetails);
  }

  const cycles = detectDependencyCycles(nodeKeys, adjacency);
  const cyclesByNodeKey = new Map<string, string[][]>();
  for (const cycle of cycles) {
    const uniqueInCycle = new Set(cycle);
    for (const member of uniqueInCycle) {
      let bucket = cyclesByNodeKey.get(member);
      if (!bucket) {
        bucket = [];
        cyclesByNodeKey.set(member, bucket);
      }
      bucket.push(cycle);
    }
  }

  function analyzeTransitiveResolvable(startKey: string): {
    resolvableDeps: ResolvableDependency[];
    missingExternalTokens: string[];
  } {
    const startLinks = linksByNodeKey.get(startKey) ?? [];
    const startMod = keyToMod.get(startKey);
    const startLabel = startMod ? modDisplayLabel(startMod) : startKey;

    const resolvableOrder: string[] = [];
    const resolvableMap = new Map<string, ResolvableDependency>();
    const externalTokens: string[] = [];
    const queue: Array<{ key: string; label: string; transitive: boolean }> = [];
    const visited = new Set<string>([startKey]);

    for (const link of startLinks) {
      if (link.status === 'active') continue;
      if (link.status === 'missing_external' || !link.targetKey || !link.targetMod) {
        pushUniqueToken(externalTokens, link.token);
        continue;
      }
      const targetKey = link.targetKey;
      const candidate = link.targetMod;
      let entry = resolvableMap.get(targetKey);
      if (!entry) {
        resolvableOrder.push(targetKey);
        entry = {
          dependency: link.token,
          status: link.status,
          can_auto_enable: link.canAutoEnable,
          name: candidate.name,
          display_name: candidate.display_name ?? null,
          version: candidate.version,
          folder_name: candidate.folder_name ?? null,
          mod_id: candidate.mod_id ?? null,
          mod_version_id: candidate.mod_version_id ?? null,
          install_source: installSourceFor(candidate),
          required_by: [],
          transitive: false,
        };
        resolvableMap.set(targetKey, entry);
      }
      pushUniqueToken(entry.required_by, startLabel);
      if (link.canAutoEnable && !visited.has(targetKey)) {
        visited.add(targetKey);
        queue.push({ key: targetKey, label: modDisplayLabel(candidate), transitive: true });
      }
    }

    while (queue.length > 0) {
      const curr = queue.shift()!;
      for (const link of linksByNodeKey.get(curr.key) ?? []) {
        if (link.status === 'active') continue;
        if (link.status === 'missing_external' || !link.targetKey || !link.targetMod) {
          pushUniqueToken(externalTokens, link.token);
          continue;
        }
        const targetKey = link.targetKey;
        if (targetKey === startKey) continue;
        const candidate = link.targetMod;
        let entry = resolvableMap.get(targetKey);
        if (!entry) {
          resolvableOrder.push(targetKey);
          entry = {
            dependency: link.token,
            status: link.status,
            can_auto_enable: link.canAutoEnable,
            name: candidate.name,
            display_name: candidate.display_name ?? null,
            version: candidate.version,
            folder_name: candidate.folder_name ?? null,
            mod_id: candidate.mod_id ?? null,
            mod_version_id: candidate.mod_version_id ?? null,
            install_source: installSourceFor(candidate),
            required_by: [],
            transitive: true,
          };
          resolvableMap.set(targetKey, entry);
        }
        pushUniqueToken(entry.required_by, curr.label);
        if (link.canAutoEnable && !visited.has(targetKey)) {
          visited.add(targetKey);
          queue.push({ key: targetKey, label: modDisplayLabel(candidate), transitive: true });
        }
      }
    }

    return {
      resolvableDeps: resolvableOrder.map((k) => resolvableMap.get(k)!),
      missingExternalTokens: externalTokens,
    };
  }

  const nodeByKey = new Map<string, DependencyNodeAnalysis>();
  const byVersionId = new Map<string, DependencyNodeAnalysis>();
  const byFolder = new Map<string, DependencyNodeAnalysis>();
  const byModId = new Map<string, DependencyNodeAnalysis>();
  const byName = new Map<string, DependencyNodeAnalysis>();

  const nodes: DependencyNodeAnalysis[] = mods.map((mod, idx) => {
    const key = nodeKeys[idx];
    const directDependents = [...(directDependentsMap.get(key) ?? [])].sort();

    // オフにしたとき連鎖的に壊れる有効モッドを逆向き BFS で求める
    const activeDepKeys = new Set<string>();
    const bfs: string[] = [...(activeReverseAdj.get(key) ?? [])];
    for (const k of bfs) {
      if (k !== key) activeDepKeys.add(k);
    }
    const queue = [...activeDepKeys];
    while (queue.length > 0) {
      const curr = queue.shift()!;
      for (const next of activeReverseAdj.get(curr) ?? []) {
        if (next !== key && !activeDepKeys.has(next)) {
          activeDepKeys.add(next);
          queue.push(next);
        }
      }
    }
    const activeTransitiveDependents = [...activeDepKeys]
      .sort()
      .map((k) => keyToMod.get(k)!)
      .filter(Boolean);

    const { resolvableDeps, missingExternalTokens } = analyzeTransitiveResolvable(key);
    const analysis: DependencyNodeAnalysis = {
      key,
      mod,
      label: modDisplayLabel(mod),
      missingDetails: missingDetailsByNodeKey.get(key) ?? [],
      resolvableDeps,
      missingExternalTokens,
      dependencies: linksByNodeKey.get(key) ?? [],
      directDependents,
      activeTransitiveDependents,
      cycles: cyclesByNodeKey.get(key) ?? [],
    };
    nodeByKey.set(key, analysis);
    if (mod.mod_version_id?.trim()) {
      const k = mod.mod_version_id.trim().toLowerCase();
      if (!byVersionId.has(k)) byVersionId.set(k, analysis);
    }
    if (mod.folder_name?.trim()) {
      const k = mod.folder_name.trim().toLowerCase();
      if (!byFolder.has(k)) byFolder.set(k, analysis);
    }
    if (mod.mod_id?.trim()) {
      const k = mod.mod_id.trim().toLowerCase();
      if (!byModId.has(k)) byModId.set(k, analysis);
    }
    const nameKey = mod.name.trim().toLowerCase();
    if (nameKey && !byName.has(nameKey)) byName.set(nameKey, analysis);

    return analysis;
  });

  const blockedActiveKeys = nodes
    .filter((n) => n.mod.enabled && n.missingDetails.length > 0)
    .map((n) => n.key);

  const uniqueActiveResolvables = new Set<string>();
  for (const key of blockedActiveKeys) {
    const node = nodeByKey.get(key);
    if (!node) continue;
    for (const dep of node.resolvableDeps) {
      if (dep.can_auto_enable) {
        uniqueActiveResolvables.add(
          modDependencyKey({
            name: dep.name,
            folder_name: dep.folder_name,
            mod_id: dep.mod_id,
            mod_version_id: dep.mod_version_id,
          }),
        );
      }
    }
  }

  const hubKeys = [...nodes]
    .filter((n) => n.directDependents.length > 0)
    .sort(
      (a, b) =>
        b.directDependents.length - a.directDependents.length ||
        a.label.localeCompare(b.label),
    )
    .map((n) => n.key);

  function findNode(ref: DependencyModRef): DependencyNodeAnalysis | undefined {
    const primary = modDependencyKey(ref);
    if (primary && nodeByKey.has(primary)) return nodeByKey.get(primary);
    if (ref.mod_version_id?.trim()) {
      const hit = byVersionId.get(ref.mod_version_id.trim().toLowerCase());
      if (hit) return hit;
    }
    if (ref.folder_name?.trim()) {
      const hit = byFolder.get(ref.folder_name.trim().toLowerCase());
      if (hit) return hit;
    }
    if (ref.mod_id?.trim()) {
      const hit = byModId.get(ref.mod_id.trim().toLowerCase());
      if (hit) return hit;
    }
    if (ref.name?.trim()) {
      return byName.get(ref.name.trim().toLowerCase());
    }
    return undefined;
  }

  return {
    nodes,
    nodeByKey,
    findNode,
    edges,
    cycles,
    activeProfileEditable,
    blockedActiveKeys,
    autoResolvableCount: uniqueActiveResolvables.size,
    hubKeys,
  };
}
