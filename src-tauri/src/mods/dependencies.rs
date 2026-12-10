//! 依存関係の照合・連鎖解消・つながりグラフ構築を一元化するモジュール。
//! 起動前チェックとライブラリ画面、既存の check_dependencies / get_dependents が
//! 同じ識別子規則を使うようにする。

use std::collections::{BTreeMap, BTreeSet, VecDeque};
use std::path::Path;

use serde::{Deserialize, Serialize};

use crate::error::Result;
use crate::mods::{
    scan_installed_mods_with_workshop, scan_mods, scan_workshop_mods_for_mods_path,
    validate_mod_root_pair, ModInfo, ModInstallSource,
};
use crate::profiles::Profile;

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum MissingDependencyStatus {
    StoredLocal,
    WorkshopDisabled,
    MissingExternal,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum DependencyEdgeStatus {
    Active,
    StoredLocal,
    WorkshopDisabled,
    MissingExternal,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct MissingDependencyDetail {
    pub dependency: String,
    pub status: MissingDependencyStatus,
    pub can_auto_enable: bool,
    pub target_mod_name: Option<String>,
    pub target_display_name: Option<String>,
    pub target_folder_name: Option<String>,
    pub target_mod_id: Option<String>,
    pub target_mod_version_id: Option<String>,
    pub install_source: Option<ModInstallSource>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct ResolvableDependency {
    pub dependency: String,
    pub status: MissingDependencyStatus,
    pub can_auto_enable: bool,
    pub name: String,
    pub display_name: Option<String>,
    pub version: String,
    pub folder_name: Option<String>,
    pub mod_id: Option<String>,
    pub mod_version_id: Option<String>,
    pub install_source: ModInstallSource,
    pub required_by: Vec<String>,
    pub transitive: bool,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct DependencyTargetRef {
    pub name: String,
    pub folder_name: Option<String>,
    pub mod_id: Option<String>,
    pub mod_version_id: Option<String>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct ResolvedDependencyItem {
    pub name: String,
    pub display_name: Option<String>,
    pub folder_name: Option<String>,
    pub mod_id: Option<String>,
    pub mod_version_id: Option<String>,
    pub install_source: ModInstallSource,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct ResolveDependencyFailure {
    pub name: String,
    pub folder_name: Option<String>,
    pub error: String,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct ResolveDependenciesResult {
    pub active_profile_id: Option<String>,
    pub enabled: Vec<ResolvedDependencyItem>,
    pub enabled_profile_entries: Vec<ResolvedDependencyItem>,
    pub still_missing_external: Vec<String>,
    pub failed: Vec<ResolveDependencyFailure>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct DependencyGraphNode {
    pub key: String,
    pub name: String,
    pub display_name: Option<String>,
    pub version: String,
    pub folder_name: Option<String>,
    pub mod_id: Option<String>,
    pub mod_version_id: Option<String>,
    pub enabled: bool,
    pub install_source: ModInstallSource,
    pub dependencies: Vec<String>,
    pub missing_details: Vec<MissingDependencyDetail>,
    pub direct_dependents: Vec<String>,
    pub transitive_active_dependents: Vec<String>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct DependencyGraphEdge {
    pub from_key: String,
    pub to_token: String,
    pub to_key: Option<String>,
    pub status: DependencyEdgeStatus,
    pub can_auto_enable: bool,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct ModDependencyGraph {
    pub nodes: Vec<DependencyGraphNode>,
    pub edges: Vec<DependencyGraphEdge>,
    pub cycles: Vec<Vec<String>>,
    pub active_profile_editable: bool,
}

pub(crate) struct DependencyResolutionPaths<'a> {
    pub mods_path: &'a Path,
    pub disabled_path: &'a Path,
    pub profiles_path: &'a Path,
    pub config_path: &'a Path,
}

pub(crate) struct MissingDependencyAnalysis {
    pub missing_by_seed_key: BTreeMap<String, Vec<MissingDependencyDetail>>,
    pub resolvable: Vec<ResolvableDependency>,
    pub still_missing_external: Vec<String>,
}

pub(crate) fn normalize_dependency_token(token: &str) -> String {
    token
        .trim()
        .trim_matches(|c: char| c == '\'' || c == '"' || c == '`')
        .to_ascii_lowercase()
}

pub(crate) fn mod_identity_tokens(info: &ModInfo) -> Vec<String> {
    let mut tokens = Vec::new();
    tokens.push(info.name.clone());
    if let Some(display_name) = info.display_name.as_ref() {
        tokens.push(display_name.clone());
    }
    if let Some(folder_name) = info.folder_name.as_ref() {
        tokens.push(folder_name.clone());
    }
    if let Some(mod_id) = info.mod_id.as_ref() {
        tokens.push(mod_id.clone());
    }
    tokens.extend(info.bundle_member_ids.clone());
    tokens
}

pub(crate) fn mod_dependency_key(info: &ModInfo) -> String {
    [
        info.mod_version_id.as_deref(),
        info.folder_name.as_deref(),
        info.mod_id.as_deref(),
    ]
    .into_iter()
    .flatten()
    .map(str::trim)
    .find(|value| !value.is_empty())
    .unwrap_or(info.name.as_str())
    .trim()
    .to_ascii_lowercase()
}

pub(crate) fn mod_display_label(info: &ModInfo) -> String {
    info.display_name
        .as_deref()
        .map(str::trim)
        .filter(|value| !value.is_empty())
        .unwrap_or(info.name.as_str())
        .to_string()
}

pub(crate) fn mod_matches_dependency_token(info: &ModInfo, token: &str) -> bool {
    let token = normalize_dependency_token(token);
    if token.is_empty() {
        return false;
    }
    mod_identity_tokens(info)
        .into_iter()
        .any(|candidate| normalize_dependency_token(&candidate) == token)
}

pub(crate) fn active_dependency_tokens(active_mods: &[ModInfo]) -> BTreeSet<String> {
    active_mods
        .iter()
        .flat_map(mod_identity_tokens)
        .map(|token| normalize_dependency_token(&token))
        .filter(|token| !token.is_empty())
        .collect()
}

pub(crate) fn missing_dependencies_for_mod(
    info: &ModInfo,
    available_dependencies: &BTreeSet<String>,
) -> Vec<String> {
    let mut seen = BTreeSet::new();
    let mut missing = Vec::new();
    for dependency in &info.dependencies {
        let normalized = normalize_dependency_token(dependency);
        if normalized.is_empty() || !seen.insert(normalized.clone()) {
            continue;
        }
        if !available_dependencies.contains(&normalized) {
            missing.push(dependency.trim().to_string());
        }
    }
    missing
}

fn non_empty_trimmed(value: Option<&str>) -> Option<&str> {
    value.map(str::trim).filter(|v| !v.is_empty())
}

fn mod_matches_target_ref(info: &ModInfo, target: &DependencyTargetRef) -> bool {
    if let (Some(left), Some(right)) = (
        non_empty_trimmed(info.mod_version_id.as_deref()),
        non_empty_trimmed(target.mod_version_id.as_deref()),
    ) {
        return left.eq_ignore_ascii_case(right);
    }
    if let (Some(left), Some(right)) = (
        non_empty_trimmed(info.folder_name.as_deref()),
        non_empty_trimmed(target.folder_name.as_deref()),
    ) {
        return left.eq_ignore_ascii_case(right);
    }
    if let (Some(left), Some(right)) = (
        non_empty_trimmed(info.mod_id.as_deref()),
        non_empty_trimmed(target.mod_id.as_deref()),
    ) {
        return left.eq_ignore_ascii_case(right);
    }
    info.name
        .trim()
        .eq_ignore_ascii_case(target.name.trim())
}

fn mod_in_profile(
    info: &ModInfo,
    active_profile: Option<&Profile>,
    config_path: Option<&Path>,
) -> bool {
    let Some(profile) = active_profile else {
        return false;
    };
    profile.mods.iter().any(|pm| {
        if let Some(cfg) = config_path {
            if crate::profiles::profile_mod_matches_installed_with_registry(pm, info, cfg) {
                return true;
            }
        }
        pm.mod_version_id
            .as_deref()
            .zip(info.mod_version_id.as_deref())
            .is_some_and(|(l, r)| !l.trim().is_empty() && l.eq_ignore_ascii_case(r))
            || pm
                .folder_name
                .as_deref()
                .zip(info.folder_name.as_deref())
                .is_some_and(|(l, r)| l.eq_ignore_ascii_case(r))
            || pm
                .mod_id
                .as_deref()
                .zip(info.mod_id.as_deref())
                .is_some_and(|(l, r)| l.eq_ignore_ascii_case(r))
            || pm.name.eq_ignore_ascii_case(&info.name)
    })
}

fn can_auto_enable_candidate(info: &ModInfo, active_profile_editable: bool) -> bool {
    if info.install_source.is_workshop() {
        active_profile_editable
    } else {
        true
    }
}

fn select_best_candidate<'a>(
    dep_token: &str,
    candidates: &[&'a ModInfo],
    active_profile: Option<&Profile>,
    active_profile_editable: bool,
    config_path: Option<&Path>,
) -> Option<&'a ModInfo> {
    candidates
        .iter()
        .copied()
        .filter(|info| mod_matches_dependency_token(info, dep_token))
        .min_by(|left, right| {
            let left_rank = (
                if mod_in_profile(left, active_profile, config_path) {
                    0u8
                } else {
                    1u8
                },
                if can_auto_enable_candidate(left, active_profile_editable) {
                    0u8
                } else {
                    1u8
                },
                if left.pinned { 0u8 } else { 1u8 },
                if left.install_source.is_local() { 0u8 } else { 1u8 },
                left.version.to_ascii_lowercase(),
                left.folder_name
                    .as_deref()
                    .unwrap_or(&left.name)
                    .to_ascii_lowercase(),
                left.name.to_ascii_lowercase(),
            );
            let right_rank = (
                if mod_in_profile(right, active_profile, config_path) {
                    0u8
                } else {
                    1u8
                },
                if can_auto_enable_candidate(right, active_profile_editable) {
                    0u8
                } else {
                    1u8
                },
                if right.pinned { 0u8 } else { 1u8 },
                if right.install_source.is_local() { 0u8 } else { 1u8 },
                right.version.to_ascii_lowercase(),
                right
                    .folder_name
                    .as_deref()
                    .unwrap_or(&right.name)
                    .to_ascii_lowercase(),
                right.name.to_ascii_lowercase(),
            );
            left_rank.cmp(&right_rank)
        })
}

fn inactive_status_for(candidate: &ModInfo) -> MissingDependencyStatus {
    if candidate.install_source.is_workshop() {
        MissingDependencyStatus::WorkshopDisabled
    } else {
        MissingDependencyStatus::StoredLocal
    }
}

fn detail_from_candidate(dep_raw: &str, candidate: &ModInfo, active_profile_editable: bool) -> MissingDependencyDetail {
    MissingDependencyDetail {
        dependency: dep_raw.trim().to_string(),
        status: inactive_status_for(candidate),
        can_auto_enable: can_auto_enable_candidate(candidate, active_profile_editable),
        target_mod_name: Some(candidate.name.clone()),
        target_display_name: candidate.display_name.clone(),
        target_folder_name: candidate.folder_name.clone(),
        target_mod_id: candidate.mod_id.clone(),
        target_mod_version_id: candidate.mod_version_id.clone(),
        install_source: Some(candidate.install_source),
    }
}

fn missing_external_detail(dep_raw: &str) -> MissingDependencyDetail {
    MissingDependencyDetail {
        dependency: dep_raw.trim().to_string(),
        status: MissingDependencyStatus::MissingExternal,
        can_auto_enable: false,
        target_mod_name: None,
        target_display_name: None,
        target_folder_name: None,
        target_mod_id: None,
        target_mod_version_id: None,
        install_source: None,
    }
}

fn push_unique_string(list: &mut Vec<String>, value: String) {
    let normalized = normalize_dependency_token(&value);
    if normalized.is_empty() {
        return;
    }
    if !list
        .iter()
        .any(|existing| normalize_dependency_token(existing) == normalized)
    {
        list.push(value);
    }
}

pub(crate) fn analyze_missing_dependencies(
    seed_mods: &[&ModInfo],
    active_mods: &[&ModInfo],
    all_mods: &[ModInfo],
    active_profile: Option<&Profile>,
    active_profile_editable: bool,
    config_path: Option<&Path>,
) -> MissingDependencyAnalysis {
    let active_owned: Vec<ModInfo> = active_mods.iter().map(|m| (*m).clone()).collect();
    let available_tokens = active_dependency_tokens(&active_owned);
    let active_keys: BTreeSet<String> = active_mods.iter().map(|m| mod_dependency_key(m)).collect();
    let inactive_candidates: Vec<&ModInfo> = all_mods
        .iter()
        .filter(|m| !m.enabled && !active_keys.contains(&mod_dependency_key(m)))
        .collect();

    let mut missing_by_seed_key: BTreeMap<String, Vec<MissingDependencyDetail>> = BTreeMap::new();
    let mut still_missing_external: Vec<String> = Vec::new();
    let mut resolvable_order: Vec<String> = Vec::new();
    let mut resolvable_map: BTreeMap<String, ResolvableDependency> = BTreeMap::new();
    let mut queue: VecDeque<(&ModInfo, bool)> = VecDeque::new();
    let mut queued_keys: BTreeSet<String> = BTreeSet::new();

    for seed in seed_mods {
        let seed_key = mod_dependency_key(seed);
        let seed_label = mod_display_label(seed);
        let mut details = Vec::new();
        let mut seen_deps = BTreeSet::new();

        for dep_raw in &seed.dependencies {
            let dep_norm = normalize_dependency_token(dep_raw);
            if dep_norm.is_empty() || !seen_deps.insert(dep_norm.clone()) {
                continue;
            }
            if available_tokens.contains(&dep_norm) {
                continue;
            }
            if let Some(candidate) = select_best_candidate(
                &dep_norm,
                &inactive_candidates,
                active_profile,
                active_profile_editable,
                config_path,
            ) {
                let cand_key = mod_dependency_key(candidate);
                if cand_key == seed_key {
                    continue;
                }
                details.push(detail_from_candidate(dep_raw, candidate, active_profile_editable));
                let can_enable = can_auto_enable_candidate(candidate, active_profile_editable);
                let entry = resolvable_map
                    .entry(cand_key.clone())
                    .or_insert_with(|| {
                        resolvable_order.push(cand_key.clone());
                        ResolvableDependency {
                            dependency: dep_raw.trim().to_string(),
                            status: inactive_status_for(candidate),
                            can_auto_enable: can_enable,
                            name: candidate.name.clone(),
                            display_name: candidate.display_name.clone(),
                            version: candidate.version.clone(),
                            folder_name: candidate.folder_name.clone(),
                            mod_id: candidate.mod_id.clone(),
                            mod_version_id: candidate.mod_version_id.clone(),
                            install_source: candidate.install_source,
                            required_by: Vec::new(),
                            transitive: false,
                        }
                    });
                push_unique_string(&mut entry.required_by, seed_label.clone());
                if queued_keys.insert(cand_key) && can_enable {
                    queue.push_back((candidate, false));
                }
            } else {
                details.push(missing_external_detail(dep_raw));
                push_unique_string(&mut still_missing_external, dep_raw.trim().to_string());
            }
        }

        if !details.is_empty() {
            missing_by_seed_key.insert(seed_key, details);
        }
    }

    // 循環依存があっても無限ループしないよう queued_keys で再訪問を防ぐ
    while let Some((current, _)) = queue.pop_front() {
        let current_key = mod_dependency_key(current);
        let current_label = mod_display_label(current);
        let mut seen_deps = BTreeSet::new();
        for dep_raw in &current.dependencies {
            let dep_norm = normalize_dependency_token(dep_raw);
            if dep_norm.is_empty() || !seen_deps.insert(dep_norm.clone()) {
                continue;
            }
            if available_tokens.contains(&dep_norm) {
                continue;
            }
            if let Some(candidate) = select_best_candidate(
                &dep_norm,
                &inactive_candidates,
                active_profile,
                active_profile_editable,
                config_path,
            ) {
                let cand_key = mod_dependency_key(candidate);
                if cand_key == current_key {
                    continue;
                }
                let can_enable = can_auto_enable_candidate(candidate, active_profile_editable);
                let entry = resolvable_map
                    .entry(cand_key.clone())
                    .or_insert_with(|| {
                        resolvable_order.push(cand_key.clone());
                        ResolvableDependency {
                            dependency: dep_raw.trim().to_string(),
                            status: inactive_status_for(candidate),
                            can_auto_enable: can_enable,
                            name: candidate.name.clone(),
                            display_name: candidate.display_name.clone(),
                            version: candidate.version.clone(),
                            folder_name: candidate.folder_name.clone(),
                            mod_id: candidate.mod_id.clone(),
                            mod_version_id: candidate.mod_version_id.clone(),
                            install_source: candidate.install_source,
                            required_by: Vec::new(),
                            transitive: true,
                        }
                    });
                push_unique_string(&mut entry.required_by, current_label.clone());
                if queued_keys.insert(cand_key) && can_enable {
                    queue.push_back((candidate, true));
                }
            } else {
                push_unique_string(&mut still_missing_external, dep_raw.trim().to_string());
            }
        }
    }

    let resolvable = resolvable_order
        .into_iter()
        .filter_map(|key| resolvable_map.remove(&key))
        .collect();

    MissingDependencyAnalysis {
        missing_by_seed_key,
        resolvable,
        still_missing_external,
    }
}

fn assign_unique_node_keys(all_mods: &[ModInfo]) -> Vec<String> {
    let mut used = BTreeSet::new();
    let mut keys = Vec::with_capacity(all_mods.len());
    for info in all_mods {
        let base = mod_dependency_key(info);
        let mut candidate = if base.is_empty() {
            "mod".to_string()
        } else {
            base
        };
        if used.contains(&candidate) {
            let source_suffix = if info.install_source.is_workshop() {
                "workshop"
            } else {
                "local"
            };
            let with_source = format!("{candidate}::{source_suffix}");
            if !used.contains(&with_source) {
                candidate = with_source;
            } else {
                let mut index = 2usize;
                loop {
                    let numbered = format!("{candidate}::{index}");
                    if !used.contains(&numbered) {
                        candidate = numbered;
                        break;
                    }
                    index += 1;
                }
            }
        }
        used.insert(candidate.clone());
        keys.push(candidate);
    }
    keys
}

pub(crate) fn detect_dependency_cycles(
    node_keys: &[String],
    adjacency: &BTreeMap<String, Vec<String>>,
) -> Vec<Vec<String>> {
    #[derive(Clone, Copy, PartialEq, Eq)]
    enum Color {
        Unvisited,
        Visiting,
        Visited,
    }

    fn dfs(
        node: &str,
        adjacency: &BTreeMap<String, Vec<String>>,
        colors: &mut BTreeMap<String, Color>,
        stack: &mut Vec<String>,
        seen_signatures: &mut BTreeSet<String>,
        cycles: &mut Vec<Vec<String>>,
    ) {
        colors.insert(node.to_string(), Color::Visiting);
        stack.push(node.to_string());

        if let Some(neighbors) = adjacency.get(node) {
            for next in neighbors {
                match colors.get(next).copied().unwrap_or(Color::Unvisited) {
                    Color::Unvisited => dfs(next, adjacency, colors, stack, seen_signatures, cycles),
                    Color::Visiting => {
                        if let Some(start_idx) = stack.iter().position(|item| item == next) {
                            let raw_cycle = &stack[start_idx..];
                            if let Some((min_pos, _)) = raw_cycle
                                .iter()
                                .enumerate()
                                .min_by(|(_, left), (_, right)| left.cmp(right))
                            {
                                let mut rotated = Vec::with_capacity(raw_cycle.len() + 1);
                                rotated.extend_from_slice(&raw_cycle[min_pos..]);
                                rotated.extend_from_slice(&raw_cycle[..min_pos]);
                                rotated.push(rotated[0].clone());
                                let sig = rotated.join(" -> ");
                                if seen_signatures.insert(sig) {
                                    cycles.push(rotated);
                                }
                            }
                        }
                    }
                    Color::Visited => {}
                }
            }
        }

        stack.pop();
        colors.insert(node.to_string(), Color::Visited);
    }

    let mut colors: BTreeMap<String, Color> = node_keys
        .iter()
        .map(|k| (k.clone(), Color::Unvisited))
        .collect();
    let mut stack = Vec::new();
    let mut seen_signatures = BTreeSet::new();
    let mut cycles = Vec::new();

    for key in node_keys {
        if colors.get(key).copied() == Some(Color::Unvisited) {
            dfs(
                key,
                adjacency,
                &mut colors,
                &mut stack,
                &mut seen_signatures,
                &mut cycles,
            );
        }
    }

    cycles
}

pub(crate) fn build_dependency_graph_from_mods(
    all_mods: &[ModInfo],
    active_profile: Option<&Profile>,
    active_profile_editable: bool,
    config_path: Option<&Path>,
) -> ModDependencyGraph {
    let node_keys = assign_unique_node_keys(all_mods);
    let inactive_mods: Vec<&ModInfo> = all_mods.iter().filter(|m| !m.enabled).collect();

    let mut edges = Vec::new();
    let mut adjacency: BTreeMap<String, Vec<String>> = BTreeMap::new();
    let mut direct_dependents_map: BTreeMap<String, BTreeSet<String>> = BTreeMap::new();
    let mut active_reverse_adj: BTreeMap<String, BTreeSet<String>> = BTreeMap::new();
    let mut missing_by_node: BTreeMap<String, Vec<MissingDependencyDetail>> = BTreeMap::new();

    for (idx, info) in all_mods.iter().enumerate() {
        let from_key = node_keys[idx].clone();
        let mut seen_deps = BTreeSet::new();
        let mut missing_details = Vec::new();

        for dep_raw in &info.dependencies {
            let dep_norm = normalize_dependency_token(dep_raw);
            if dep_norm.is_empty() || !seen_deps.insert(dep_norm.clone()) {
                continue;
            }

            let active_target = all_mods
                .iter()
                .enumerate()
                .find(|(other_idx, candidate)| {
                    *other_idx != idx
                        && candidate.enabled
                        && mod_matches_dependency_token(candidate, &dep_norm)
                });

            if let Some((target_idx, _)) = active_target {
                let to_key = node_keys[target_idx].clone();
                adjacency
                    .entry(from_key.clone())
                    .or_default()
                    .push(to_key.clone());
                direct_dependents_map
                    .entry(to_key.clone())
                    .or_default()
                    .insert(from_key.clone());
                if info.enabled {
                    active_reverse_adj
                        .entry(to_key.clone())
                        .or_default()
                        .insert(from_key.clone());
                }
                edges.push(DependencyGraphEdge {
                    from_key: from_key.clone(),
                    to_token: dep_raw.trim().to_string(),
                    to_key: Some(to_key),
                    status: DependencyEdgeStatus::Active,
                    can_auto_enable: false,
                });
            } else if let Some(candidate) = select_best_candidate(
                &dep_norm,
                &inactive_mods,
                active_profile,
                active_profile_editable,
                config_path,
            ) {
                let target_idx = all_mods
                    .iter()
                    .position(|m| std::ptr::eq(m, candidate))
                    .expect("candidate came from all_mods");
                let to_key = node_keys[target_idx].clone();
                let status = if candidate.install_source.is_workshop() {
                    DependencyEdgeStatus::WorkshopDisabled
                } else {
                    DependencyEdgeStatus::StoredLocal
                };
                let can_auto_enable = can_auto_enable_candidate(candidate, active_profile_editable);
                adjacency
                    .entry(from_key.clone())
                    .or_default()
                    .push(to_key.clone());
                direct_dependents_map
                    .entry(to_key.clone())
                    .or_default()
                    .insert(from_key.clone());
                if info.enabled {
                    active_reverse_adj
                        .entry(to_key.clone())
                        .or_default()
                        .insert(from_key.clone());
                }
                edges.push(DependencyGraphEdge {
                    from_key: from_key.clone(),
                    to_token: dep_raw.trim().to_string(),
                    to_key: Some(to_key),
                    status,
                    can_auto_enable,
                });
                missing_details.push(detail_from_candidate(
                    dep_raw,
                    candidate,
                    active_profile_editable,
                ));
            } else {
                edges.push(DependencyGraphEdge {
                    from_key: from_key.clone(),
                    to_token: dep_raw.trim().to_string(),
                    to_key: None,
                    status: DependencyEdgeStatus::MissingExternal,
                    can_auto_enable: false,
                });
                missing_details.push(missing_external_detail(dep_raw));
            }
        }
        missing_by_node.insert(from_key, missing_details);
    }

    let cycles = detect_dependency_cycles(&node_keys, &adjacency);

    let nodes = all_mods
        .iter()
        .enumerate()
        .map(|(idx, info)| {
            let key = node_keys[idx].clone();
            let direct_dependents: Vec<String> = direct_dependents_map
                .get(&key)
                .map(|set| set.iter().cloned().collect())
                .unwrap_or_default();

            let mut transitive_active = BTreeSet::new();
            let mut bfs = VecDeque::new();
            if let Some(direct_active) = active_reverse_adj.get(&key) {
                for dep in direct_active {
                    if dep != &key && transitive_active.insert(dep.clone()) {
                        bfs.push_back(dep.clone());
                    }
                }
            }
            while let Some(curr) = bfs.pop_front() {
                if let Some(next_active) = active_reverse_adj.get(&curr) {
                    for dep in next_active {
                        if dep != &key && transitive_active.insert(dep.clone()) {
                            bfs.push_back(dep.clone());
                        }
                    }
                }
            }

            DependencyGraphNode {
                key: key.clone(),
                name: info.name.clone(),
                display_name: info.display_name.clone(),
                version: info.version.clone(),
                folder_name: info.folder_name.clone(),
                mod_id: info.mod_id.clone(),
                mod_version_id: info.mod_version_id.clone(),
                enabled: info.enabled,
                install_source: info.install_source,
                dependencies: info.dependencies.clone(),
                missing_details: missing_by_node.remove(&key).unwrap_or_default(),
                direct_dependents,
                transitive_active_dependents: transitive_active.into_iter().collect(),
            }
        })
        .collect();

    ModDependencyGraph {
        nodes,
        edges,
        cycles,
        active_profile_editable,
    }
}

pub(crate) fn resolve_dependencies_from_paths(
    targets: &[DependencyTargetRef],
    paths: &DependencyResolutionPaths<'_>,
    active_profile_id: Option<String>,
) -> Result<ResolveDependenciesResult> {
    validate_mod_root_pair(paths.mods_path, paths.disabled_path, "resolve dependencies")?;

    let mut all_mods = scan_installed_mods_with_workshop(paths.mods_path, paths.disabled_path);
    crate::mod_sources::enrich_mods_with_sources(&mut all_mods, paths.config_path);
    crate::mod_versions::enrich_mods_with_versions(&mut all_mods, paths.config_path);

    let active_profile = active_profile_id
        .as_deref()
        .and_then(|id| crate::profiles::load_profile(id, paths.profiles_path).ok());
    let editable_profile_id = active_profile_id
        .as_deref()
        .filter(|id| {
            active_profile.is_some()
                && !crate::profiles::profile_is_edit_locked(id, paths.profiles_path, paths.config_path)
        })
        .map(str::to_string);
    let active_profile_editable = editable_profile_id.is_some();

    let active_mods: Vec<&ModInfo> = all_mods.iter().filter(|m| m.enabled).collect();
    let seed_mods: Vec<&ModInfo> = if targets.is_empty() {
        active_mods.clone()
    } else {
        all_mods
            .iter()
            .filter(|m| targets.iter().any(|target| mod_matches_target_ref(m, target)))
            .collect()
    };

    let analysis = analyze_missing_dependencies(
        &seed_mods,
        &active_mods,
        &all_mods,
        active_profile.as_ref(),
        active_profile_editable,
        Some(paths.config_path),
    );

    // 深い依存から先に有効化するため逆順で積み、対象モッド自身はその後ろに置く
    let mut to_enable: Vec<ResolvableDependency> = Vec::new();
    let mut seen_keys = BTreeSet::new();
    for dep in analysis.resolvable.into_iter().rev() {
        if !dep.can_auto_enable {
            continue;
        }
        let key = [
            dep.mod_version_id.as_deref(),
            dep.folder_name.as_deref(),
            dep.mod_id.as_deref(),
        ]
        .into_iter()
        .flatten()
        .map(str::trim)
        .find(|v| !v.is_empty())
        .unwrap_or(dep.name.as_str())
        .to_ascii_lowercase();
        if seen_keys.insert(key) {
            to_enable.push(dep);
        }
    }
    if !targets.is_empty() {
        for seed in &seed_mods {
            if !seed.enabled && can_auto_enable_candidate(seed, active_profile_editable) {
                let key = mod_dependency_key(seed);
                if seen_keys.insert(key) {
                    to_enable.push(ResolvableDependency {
                        dependency: seed.mod_id.clone().unwrap_or_else(|| seed.name.clone()),
                        status: inactive_status_for(seed),
                        can_auto_enable: true,
                        name: seed.name.clone(),
                        display_name: seed.display_name.clone(),
                        version: seed.version.clone(),
                        folder_name: seed.folder_name.clone(),
                        mod_id: seed.mod_id.clone(),
                        mod_version_id: seed.mod_version_id.clone(),
                        install_source: seed.install_source,
                        required_by: Vec::new(),
                        transitive: false,
                    });
                }
            }
        }
    }

    let mut enabled = Vec::new();
    let mut enabled_profile_entries = Vec::new();
    let mut failed = Vec::new();
    let mut profile_changed = false;

    for dep in to_enable {
        let Some(dep_mod) = all_mods.iter().find(|info| {
            mod_matches_target_ref(
                info,
                &DependencyTargetRef {
                    name: dep.name.clone(),
                    folder_name: dep.folder_name.clone(),
                    mod_id: dep.mod_id.clone(),
                    mod_version_id: dep.mod_version_id.clone(),
                },
            ) && !info.enabled
        }) else {
            continue;
        };

        if !dep_mod.install_source.is_workshop() {
            if let Err(err) =
                crate::mods::move_mod_by_info(dep_mod, paths.disabled_path, paths.mods_path)
            {
                failed.push(ResolveDependencyFailure {
                    name: dep_mod.name.clone(),
                    folder_name: dep_mod.folder_name.clone(),
                    error: err.to_string(),
                });
                continue;
            }
            enabled.push(ResolvedDependencyItem {
                name: dep_mod.name.clone(),
                display_name: dep_mod.display_name.clone(),
                folder_name: dep_mod.folder_name.clone(),
                mod_id: dep_mod.mod_id.clone(),
                mod_version_id: dep_mod.mod_version_id.clone(),
                install_source: dep_mod.install_source,
            });
        }

        if let Some(profile_id) = editable_profile_id.as_deref() {
            let source_hint = dep_mod
                .workshop_url
                .as_deref()
                .or(dep_mod.source.as_deref())
                .or(dep_mod.github_url.as_deref())
                .or(dep_mod.nexus_url.as_deref());
            let member_res = crate::profiles::set_profile_mod_membership_from_paths(
                profile_id,
                &dep_mod.name,
                dep_mod.mod_version_id.as_deref(),
                dep_mod.folder_name.as_deref(),
                dep_mod.mod_id.as_deref(),
                true,
                source_hint,
                paths.mods_path,
                paths.disabled_path,
                paths.profiles_path,
                paths.config_path,
            );
            let enable_res = member_res.and_then(|_| {
                crate::profiles::set_profile_mod_enabled_from_paths(
                    profile_id,
                    &dep_mod.name,
                    dep_mod.mod_version_id.as_deref(),
                    dep_mod.folder_name.as_deref(),
                    dep_mod.mod_id.as_deref(),
                    true,
                    paths.profiles_path,
                    paths.config_path,
                )
            });
            match enable_res {
                Ok(_) => {
                    profile_changed = true;
                    enabled_profile_entries.push(ResolvedDependencyItem {
                        name: dep_mod.name.clone(),
                        display_name: dep_mod.display_name.clone(),
                        folder_name: dep_mod.folder_name.clone(),
                        mod_id: dep_mod.mod_id.clone(),
                        mod_version_id: dep_mod.mod_version_id.clone(),
                        install_source: dep_mod.install_source,
                    });
                }
                Err(err) => {
                    failed.push(ResolveDependencyFailure {
                        name: dep_mod.name.clone(),
                        folder_name: dep_mod.folder_name.clone(),
                        error: err.to_string(),
                    });
                }
            }
        }
    }

    if profile_changed {
        if let Some(profile_id) = editable_profile_id.as_deref() {
            if let Ok(profile) = crate::profiles::load_profile(profile_id, paths.profiles_path) {
                let _ = crate::profiles::sync_profile_load_order_to_settings(
                    &profile,
                    paths.mods_path,
                    paths.disabled_path,
                    paths.config_path,
                );
            }
        }
    }

    Ok(ResolveDependenciesResult {
        active_profile_id: active_profile_id.filter(|_| active_profile.is_some()),
        enabled,
        enabled_profile_entries,
        still_missing_external: analysis.still_missing_external,
        failed,
    })
}

pub(crate) fn check_dependencies(mod_name: &str, mods_path: &Path) -> Vec<String> {
    let mut active = scan_mods(mods_path);
    active.extend(
        scan_workshop_mods_for_mods_path(mods_path)
            .into_iter()
            .filter(|m| m.enabled),
    );
    let available = active_dependency_tokens(&active);
    let mut seen = BTreeSet::new();
    let mut missing = Vec::new();
    for info in active
        .iter()
        .filter(|m| mod_matches_dependency_token(m, mod_name))
    {
        for dep in missing_dependencies_for_mod(info, &available) {
            if seen.insert(normalize_dependency_token(&dep)) {
                missing.push(dep);
            }
        }
    }
    missing
}

pub(crate) fn get_dependents(mod_name: &str, mods_path: &Path) -> Vec<String> {
    let mut active = scan_mods(mods_path);
    active.extend(
        scan_workshop_mods_for_mods_path(mods_path)
            .into_iter()
            .filter(|m| m.enabled),
    );
    let mut target_tokens: BTreeSet<String> = BTreeSet::new();
    let mut target_keys: BTreeSet<String> = BTreeSet::new();
    let needle = normalize_dependency_token(mod_name);
    if !needle.is_empty() {
        target_tokens.insert(needle);
    }
    for info in active
        .iter()
        .filter(|m| mod_matches_dependency_token(m, mod_name))
    {
        target_keys.insert(mod_dependency_key(info));
        for token in mod_identity_tokens(info) {
            let normalized = normalize_dependency_token(&token);
            if !normalized.is_empty() {
                target_tokens.insert(normalized);
            }
        }
    }

    let mut seen_names = BTreeSet::new();
    let mut dependents = Vec::new();
    for info in &active {
        if target_keys.contains(&mod_dependency_key(info)) {
            continue;
        }
        let depends = info
            .dependencies
            .iter()
            .any(|dep| target_tokens.contains(&normalize_dependency_token(dep)));
        if depends && seen_names.insert(info.name.to_ascii_lowercase()) {
            dependents.push(info.name.clone());
        }
    }
    dependents
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::profiles::{Profile, ProfileMod};
    use chrono::Utc;
    use std::fs;
    use tempfile::tempdir;

    fn make_mod(
        name: &str,
        folder: &str,
        mod_id: &str,
        enabled: bool,
        deps: &[&str],
    ) -> ModInfo {
        ModInfo {
            name: name.into(),
            version: "1.0.0".into(),
            enabled,
            folder_name: Some(folder.into()),
            mod_id: Some(mod_id.into()),
            dependencies: deps.iter().map(|s| (*s).to_string()).collect(),
            files: vec![
                format!("{folder}/{folder}.dll"),
                format!("{folder}/mod_manifest.json"),
            ],
            ..Default::default()
        }
    }

    fn write_mod_fixture(dir: &Path, folder: &str, manifest: &str) {
        fs::create_dir_all(dir.join(folder)).unwrap();
        fs::write(dir.join(folder).join(format!("{folder}.dll")), b"dll").unwrap();
        fs::write(dir.join(folder).join("mod_manifest.json"), manifest).unwrap();
    }

    #[test]
    fn classifies_missing_details_and_resolves_transitively() {
        let mut child = make_mod("Child", "ChildDir", "child.id", true, &["lib.b"]);
        child.dependencies = vec!["lib.b".into(), "external.x".into()];
        let lib_b = make_mod("LibB", "LibBDir", "lib.b", false, &["lib.c"]);
        let lib_c = make_mod("LibC", "LibCDir", "lib.c", false, &[]);
        let mut ws = make_mod("WorkshopDep", "ws-123", "ws.dep", false, &[]);
        ws.install_source = ModInstallSource::SteamWorkshop;
        let all_mods = vec![child.clone(), lib_b, lib_c, ws];

        let analysis = analyze_missing_dependencies(
            &[&all_mods[0]],
            &[&all_mods[0]],
            &all_mods,
            None,
            false,
            None,
        );

        let details = analysis
            .missing_by_seed_key
            .get(&mod_dependency_key(&child))
            .unwrap();
        assert_eq!(details.len(), 2);
        assert_eq!(details[0].status, MissingDependencyStatus::StoredLocal);
        assert!(details[0].can_auto_enable);
        assert_eq!(details[1].status, MissingDependencyStatus::MissingExternal);
        assert!(!details[1].can_auto_enable);

        assert_eq!(analysis.resolvable.len(), 2);
        assert_eq!(analysis.resolvable[0].mod_id.as_deref(), Some("lib.b"));
        assert!(!analysis.resolvable[0].transitive);
        assert_eq!(analysis.resolvable[1].mod_id.as_deref(), Some("lib.c"));
        assert!(analysis.resolvable[1].transitive);
        assert_eq!(analysis.still_missing_external, vec!["external.x"]);
    }

    #[test]
    fn detects_cycles_without_looping() {
        let mod_a = make_mod("ModA", "ModA", "mod.a", true, &["mod.b"]);
        let mod_b = make_mod("ModB", "ModB", "mod.b", false, &["mod.a"]);
        let all_mods = vec![mod_a, mod_b];

        let graph = build_dependency_graph_from_mods(&all_mods, None, false, None);
        assert_eq!(graph.cycles.len(), 1);
        assert_eq!(graph.cycles[0], vec!["moda", "modb", "moda"]);

        let analysis = analyze_missing_dependencies(
            &[&all_mods[0]],
            &[&all_mods[0]],
            &all_mods,
            None,
            true,
            None,
        );
        assert_eq!(analysis.resolvable.len(), 1);
        assert_eq!(analysis.resolvable[0].mod_id.as_deref(), Some("mod.b"));
    }

    #[test]
    fn workshop_auto_enable_requires_editable_profile() {
        let user = make_mod("User", "User", "user.id", true, &["ws.lib"]);
        let mut ws_lib = make_mod("WsLib", "3747602295", "ws.lib", false, &[]);
        ws_lib.install_source = ModInstallSource::SteamWorkshop;
        let all_mods = vec![user, ws_lib];

        let locked_analysis = analyze_missing_dependencies(
            &[&all_mods[0]],
            &[&all_mods[0]],
            &all_mods,
            None,
            false,
            None,
        );
        assert_eq!(
            locked_analysis.resolvable[0].status,
            MissingDependencyStatus::WorkshopDisabled
        );
        assert!(!locked_analysis.resolvable[0].can_auto_enable);

        let editable_analysis = analyze_missing_dependencies(
            &[&all_mods[0]],
            &[&all_mods[0]],
            &all_mods,
            None,
            true,
            None,
        );
        assert!(editable_analysis.resolvable[0].can_auto_enable);
    }

    #[test]
    fn resolve_moves_stored_dependencies_to_active_and_updates_profile() {
        let root = tempdir().unwrap();
        let mods = root.path().join("mods");
        let disabled = root.path().join("mods_disabled");
        let profiles = root.path().join("profiles");
        let config = root.path().join("config");
        fs::create_dir_all(&mods).unwrap();
        fs::create_dir_all(&disabled).unwrap();
        fs::create_dir_all(&profiles).unwrap();
        fs::create_dir_all(&config).unwrap();

        write_mod_fixture(
            &mods,
            "Child",
            r#"{"id":"child.mod","name":"Child","version":"1.0.0","dependencies":["lib.b"]}"#,
        );
        write_mod_fixture(
            &disabled,
            "LibB",
            r#"{"id":"lib.b","name":"LibB","version":"1.0.0","dependencies":["lib.c"]}"#,
        );
        write_mod_fixture(
            &disabled,
            "LibC",
            r#"{"id":"lib.c","name":"LibC","version":"1.0.0","dependencies":[]}"#,
        );

        let profile = Profile {
            id: "pack-1".into(),
            name: "Pack 1".into(),
            game_version: None,
            created_by: None,
            mods: vec![ProfileMod {
                mod_version_id: None,
                name: "Child".into(),
                version: "1.0.0".into(),
                source: None,
                hash: None,
                files: vec![],
                enabled: true,
                bundle_url: None,
                bundle_sha256: None,
                folder_name: Some("Child".into()),
                mod_id: Some("child.mod".into()),
                bundle_members: vec![],
                bundle_member_ids: vec![],
            }],
            created_at: Utc::now(),
            updated_at: Utc::now(),
            public: None,
            mod_extras: Default::default(),
        };
        crate::profiles::save_profile(&profile, &profiles).unwrap();

        let paths = DependencyResolutionPaths {
            mods_path: &mods,
            disabled_path: &disabled,
            profiles_path: &profiles,
            config_path: &config,
        };
        let result = resolve_dependencies_from_paths(&[], &paths, Some("pack-1".into())).unwrap();

        assert_eq!(result.enabled.len(), 2);
        assert_eq!(result.enabled_profile_entries.len(), 2);
        assert!(result.failed.is_empty());
        assert!(mods.join("LibB").exists());
        assert!(mods.join("LibC").exists());
        assert!(!disabled.join("LibB").exists());
        assert!(!disabled.join("LibC").exists());

        let updated_profile = crate::profiles::load_profile("pack-1", &profiles).unwrap();
        assert_eq!(updated_profile.mods.len(), 3);
        assert!(updated_profile.mods.iter().all(|pm| pm.enabled));

        assert!(check_dependencies("child.mod", &mods).is_empty());
        let dependents = get_dependents("lib.b", &mods);
        assert_eq!(dependents, vec!["Child"]);
    }

    #[test]
    fn check_dependencies_and_get_dependents_support_subfolder_mod_id() {
        let root = tempdir().unwrap();
        let mods = root.path().join("mods");
        fs::create_dir_all(&mods).unwrap();
        write_mod_fixture(
            &mods,
            "MyDependentFolder",
            r#"{"id":"com.example.dep","name":"My Dependent","version":"1.0.0","dependencies":["COM.EXAMPLE.LIB","MissingOne"]}"#,
        );
        write_mod_fixture(
            &mods,
            "MyLibFolder",
            r#"{"id":"com.example.lib","name":"My Library","version":"1.0.0","dependencies":[]}"#,
        );

        let missing = check_dependencies("com.example.dep", &mods);
        assert_eq!(missing, vec!["MissingOne"]);

        let dependents = get_dependents("com.example.lib", &mods);
        assert_eq!(dependents, vec!["My Dependent"]);
    }

    #[test]
    fn resolve_targets_distinguishes_same_mod_id_by_folder_name() {
        let root = tempdir().unwrap();
        let mods = root.path().join("mods");
        let disabled = root.path().join("mods_disabled");
        let profiles = root.path().join("profiles");
        let config = root.path().join("config");
        fs::create_dir_all(&mods).unwrap();
        fs::create_dir_all(&disabled).unwrap();
        fs::create_dir_all(&profiles).unwrap();
        fs::create_dir_all(&config).unwrap();

        write_mod_fixture(
            &disabled,
            "SameIdV1",
            r#"{"id":"shared.mod","name":"SharedMod","version":"1.0.0","dependencies":[]}"#,
        );
        write_mod_fixture(
            &disabled,
            "SameIdV2",
            r#"{"id":"shared.mod","name":"SharedMod","version":"2.0.0","dependencies":[]}"#,
        );

        let paths = DependencyResolutionPaths {
            mods_path: &mods,
            disabled_path: &disabled,
            profiles_path: &profiles,
            config_path: &config,
        };
        let target = DependencyTargetRef {
            name: "SharedMod".into(),
            folder_name: Some("SameIdV2".into()),
            mod_id: Some("shared.mod".into()),
            mod_version_id: None,
        };
        let result = resolve_dependencies_from_paths(&[target], &paths, None).unwrap();

        assert_eq!(result.enabled.len(), 1);
        assert_eq!(result.enabled[0].folder_name.as_deref(), Some("SameIdV2"));
        assert!(mods.join("SameIdV2").exists());
        assert!(disabled.join("SameIdV1").exists());
    }
}
