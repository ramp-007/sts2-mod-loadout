import { useEffect, useMemo, useRef, useState, type RefObject } from 'react';
import {
  AlertTriangle,
  ArrowLeft,
  Copy,
  GitBranch,
  Play,
  Search,
  X,
} from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { useModalA11y } from '../hooks/useModalA11y';
import { useClipboard } from '../hooks/useClipboard';
import { useToast } from '../contexts/ToastContext';
import { resolveModDependencies } from '../hooks/useTauri';
import {
  buildModDependencyGraph,
  modDisplayLabel,
  toDependencyTargetRef,
  type DependencyLink,
  type DependencyNodeAnalysis,
} from '../lib/dependencyGraph';
import type { DependencyEdgeStatus, ModInfo } from '../types';
import { Button } from './Button';

interface DependencyGraphModalProps {
  open: boolean;
  mods: ModInfo[];
  activeProfileEditable: boolean;
  gameRunning: boolean;
  initialFocusKey?: string | null;
  onClose: () => void;
  onResolved: () => Promise<void> | void;
}

type OverviewFilter = 'all' | 'missing' | 'hubs' | 'cycles';

const OVERVIEW_PAGE_SIZE = 30;
const SVG_MAX_PER_COLUMN = 12;

function truncateLabel(label: string, maxLen = 20): string {
  return label.length > maxLen ? `${label.slice(0, maxLen - 1)}…` : label;
}

function statusClassName(status: DependencyEdgeStatus): string {
  if (status === 'active') return 'is-active';
  if (status === 'stored_local' || status === 'workshop_disabled') return 'is-stored';
  return 'is-missing';
}

function statusTranslationKey(
  status: DependencyEdgeStatus,
):
  | 'deps.status.active'
  | 'deps.status.stored_local'
  | 'deps.status.workshop_disabled'
  | 'deps.status.missing_external' {
  switch (status) {
    case 'active':
      return 'deps.status.active';
    case 'stored_local':
      return 'deps.status.stored_local';
    case 'workshop_disabled':
      return 'deps.status.workshop_disabled';
    case 'missing_external':
      return 'deps.status.missing_external';
  }
}

function svgEdgeStroke(status: DependencyEdgeStatus): string {
  if (status === 'active') return 'var(--ok)';
  if (status === 'missing_external') return 'var(--danger)';
  return 'var(--warn-ink)';
}

function DependencyFocusSvg({
  focusedNode,
  upstreamLinks,
  downstreamNodes,
  onSelectKey,
}: {
  focusedNode: DependencyNodeAnalysis;
  upstreamLinks: DependencyLink[];
  downstreamNodes: DependencyNodeAnalysis[];
  onSelectKey: (key: string) => void;
}) {
  const { t } = useTranslation();
  const visibleUpstream = upstreamLinks.slice(0, SVG_MAX_PER_COLUMN);
  const hiddenUpstream = Math.max(0, upstreamLinks.length - visibleUpstream.length);
  const visibleDownstream = downstreamNodes.slice(0, SVG_MAX_PER_COLUMN);
  const hiddenDownstream = Math.max(0, downstreamNodes.length - visibleDownstream.length);

  const rowCount = Math.max(
    1,
    visibleUpstream.length + (hiddenUpstream > 0 ? 1 : 0),
    visibleDownstream.length + (hiddenDownstream > 0 ? 1 : 0),
  );
  const rowStep = 40;
  const paddingY = 24;
  const height = Math.max(168, rowCount * rowStep + paddingY * 2);
  const centerY = height / 2;

  function columnY(index: number, count: number): number {
    const span = count * rowStep;
    const start = (height - span) / 2 + rowStep / 2;
    return start + index * rowStep;
  }

  const upstreamTotalRows = visibleUpstream.length + (hiddenUpstream > 0 ? 1 : 0);
  const downstreamTotalRows = visibleDownstream.length + (hiddenDownstream > 0 ? 1 : 0);

  return (
    <div className="gf-dep-svg-wrap">
      <svg
        className="gf-dep-svg"
        viewBox={`0 0 700 ${height}`}
        role="img"
        aria-label={t('deps.graph.svgLabel', { mod: focusedNode.label })}
      >
        {visibleUpstream.map((link, idx) => {
          const y = columnY(idx, upstreamTotalRows);
          const stroke = svgEdgeStroke(link.status);
          const d = `M 204 ${y} C 230 ${y}, 230 ${centerY}, 252 ${centerY}`;
          const targetLabel = link.targetMod ? modDisplayLabel(link.targetMod) : link.token;
          const clickable = Boolean(link.targetKey);
          return (
            <g key={`up:${link.token}:${idx}`}>
              <path
                d={d}
                fill="none"
                stroke={stroke}
                strokeWidth="1.6"
                strokeDasharray={link.status === 'active' ? undefined : '4 3'}
              />
              <g
                className={clickable ? 'gf-dep-svg-node' : undefined}
                role={clickable ? 'button' : undefined}
                tabIndex={clickable ? 0 : undefined}
                aria-label={clickable ? targetLabel : undefined}
                onClick={() => {
                  if (link.targetKey) onSelectKey(link.targetKey);
                }}
                onKeyDown={(event) => {
                  if (clickable && link.targetKey && (event.key === 'Enter' || event.key === ' ')) {
                    event.preventDefault();
                    onSelectKey(link.targetKey);
                  }
                }}
              >
                <rect
                  x="16"
                  y={y - 15}
                  width="188"
                  height="30"
                  rx="6"
                  fill="var(--well-base)"
                  stroke={stroke}
                  strokeWidth="1.3"
                />
                <text
                  x="26"
                  y={y + 4}
                  fontSize="12"
                  fill="var(--ink)"
                >
                  {truncateLabel(targetLabel)}
                </text>
              </g>
            </g>
          );
        })}

        {hiddenUpstream > 0 && (
          <text
            x="24"
            y={columnY(visibleUpstream.length, upstreamTotalRows) + 4}
            fontSize="11.5"
            fill="var(--ink-mute)"
          >
            {t('deps.graph.svgUpstreamMore', { count: hiddenUpstream })}
          </text>
        )}

        <g>
          <rect
            x="252"
            y={centerY - 22}
            width="196"
            height="44"
            rx="8"
            fill="var(--indigo-panel)"
            stroke="var(--gf)"
            strokeWidth="2"
          />
          <text
            x="350"
            y={centerY + 4}
            textAnchor="middle"
            fontSize="13"
            fontWeight="700"
            fill="var(--ink)"
          >
            {truncateLabel(focusedNode.label, 22)}
          </text>
        </g>

        {visibleDownstream.map((depNode, idx) => {
          const y = columnY(idx, downstreamTotalRows);
          const stroke = depNode.mod.enabled ? 'var(--indigo-line)' : 'var(--ink-mute)';
          const d = `M 448 ${centerY} C 470 ${centerY}, 470 ${y}, 496 ${y}`;
          return (
            <g key={`down:${depNode.key}`}>
              <path
                d={d}
                fill="none"
                stroke={stroke}
                strokeWidth="1.5"
                strokeDasharray={depNode.mod.enabled ? undefined : '4 3'}
              />
              <g
                className="gf-dep-svg-node"
                role="button"
                tabIndex={0}
                aria-label={depNode.label}
                onClick={() => onSelectKey(depNode.key)}
                onKeyDown={(event) => {
                  if (event.key === 'Enter' || event.key === ' ') {
                    event.preventDefault();
                    onSelectKey(depNode.key);
                  }
                }}
              >
                <rect
                  x="496"
                  y={y - 15}
                  width="188"
                  height="30"
                  rx="6"
                  fill="var(--well-base)"
                  stroke={stroke}
                  strokeWidth="1.3"
                />
                <text
                  x="506"
                  y={y + 4}
                  fontSize="12"
                  fill="var(--ink)"
                >
                  {truncateLabel(depNode.label)}
                </text>
              </g>
            </g>
          );
        })}

        {hiddenDownstream > 0 && (
          <text
            x="504"
            y={columnY(visibleDownstream.length, downstreamTotalRows) + 4}
            fontSize="11.5"
            fill="var(--ink-mute)"
          >
            {t('deps.graph.svgDownstreamMore', { count: hiddenDownstream })}
          </text>
        )}
      </svg>
    </div>
  );
}

export function DependencyGraphModal({
  open,
  mods,
  activeProfileEditable,
  gameRunning,
  initialFocusKey = null,
  onClose,
  onResolved,
}: DependencyGraphModalProps) {
  const { t } = useTranslation();
  const toast = useToast();
  const { copy } = useClipboard();
  const modalRef = useRef<HTMLElement>(null);

  const [tab, setTab] = useState<'overview' | 'focus'>(initialFocusKey ? 'focus' : 'overview');
  const [focusedKey, setFocusedKey] = useState<string | null>(initialFocusKey);
  const [filter, setFilter] = useState('');
  const [category, setCategory] = useState<OverviewFilter>('all');
  const [visibleLimit, setVisibleLimit] = useState(OVERVIEW_PAGE_SIZE);
  const [resolving, setResolving] = useState(false);

  useModalA11y(modalRef, onClose, open && !resolving);

  const graph = useMemo(
    () => buildModDependencyGraph(mods, activeProfileEditable),
    [mods, activeProfileEditable],
  );

  useEffect(() => {
    if (!open) return;
    setFilter('');
    setCategory('all');
    setVisibleLimit(OVERVIEW_PAGE_SIZE);
    if (initialFocusKey) {
      const matched = graph.nodeByKey.get(initialFocusKey)
        ?? graph.findNode({ name: initialFocusKey, folder_name: initialFocusKey, mod_id: initialFocusKey });
      setFocusedKey(matched?.key ?? initialFocusKey);
      setTab('focus');
    } else {
      setFocusedKey(null);
      setTab('overview');
    }
    // open と initialFocusKey の変化時だけ初期化し、再取得時の閲覧位置を保つ
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, initialFocusKey]);

  useEffect(() => {
    setVisibleLimit(OVERVIEW_PAGE_SIZE);
  }, [filter, category]);

  const cycleNodeSet = useMemo(() => {
    const set = new Set<string>();
    for (const cycle of graph.cycles) {
      for (const key of cycle) set.add(key);
    }
    return set;
  }, [graph.cycles]);

  const filteredNodes = useMemo(() => {
    let base = graph.nodes;
    if (category === 'missing') {
      base = base.filter((node) => node.mod.enabled && node.missingDetails.length > 0);
    } else if (category === 'hubs') {
      base = base
        .filter((node) => node.directDependents.length > 0)
        .sort((a, b) => b.directDependents.length - a.directDependents.length || a.label.localeCompare(b.label));
    } else if (category === 'cycles') {
      base = base.filter((node) => cycleNodeSet.has(node.key));
    } else {
      base = [...base].sort(
        (a, b) =>
          Number(b.mod.enabled && b.missingDetails.length > 0)
            - Number(a.mod.enabled && a.missingDetails.length > 0)
          || b.directDependents.length - a.directDependents.length
          || a.label.localeCompare(b.label),
      );
    }

    const needle = filter.trim().toLocaleLowerCase();
    if (!needle) return base;
    return base.filter((node) =>
      node.label.toLocaleLowerCase().includes(needle)
      || node.mod.name.toLocaleLowerCase().includes(needle)
      || (node.mod.mod_id ?? '').toLocaleLowerCase().includes(needle)
      || node.mod.dependencies.some((dep) => dep.toLocaleLowerCase().includes(needle)),
    );
  }, [category, cycleNodeSet, filter, graph.nodes]);

  const visibleNodes = filteredNodes.slice(0, visibleLimit);

  const focusedNode = useMemo(() => {
    if (focusedKey && graph.nodeByKey.has(focusedKey)) {
      return graph.nodeByKey.get(focusedKey) ?? null;
    }
    const fallbackKey = graph.blockedActiveKeys[0] ?? graph.hubKeys[0] ?? graph.nodes[0]?.key ?? null;
    return fallbackKey ? graph.nodeByKey.get(fallbackKey) ?? null : null;
  }, [focusedKey, graph]);

  const focusedDownstreamNodes = useMemo(() => {
    if (!focusedNode) return [];
    return focusedNode.directDependents
      .map((key) => graph.nodeByKey.get(key))
      .filter((node): node is DependencyNodeAnalysis => Boolean(node));
  }, [focusedNode, graph.nodeByKey]);

  if (!open) return null;

  async function runResolve(targets: ReturnType<typeof toDependencyTargetRef>[]) {
    if (resolving || gameRunning) return;
    setResolving(true);
    try {
      const result = await resolveModDependencies(targets);
      const countSet = new Set(
        [...result.enabled, ...result.enabled_profile_entries].map((item) =>
          (item.mod_version_id || item.folder_name || item.mod_id || item.name).toLowerCase(),
        ),
      );
      if (countSet.size > 0) {
        toast.success(t('deps.graph.resolvedToast', { count: countSet.size }));
      }
      if (result.failed.length > 0) {
        toast.error(t('deps.graph.resolveFailed', { error: result.failed[0].error }));
      }
      await onResolved();
    } catch (error) {
      toast.error(
        t('deps.graph.resolveFailed', {
          error: error instanceof Error ? error.message : String(error),
        }),
      );
    } finally {
      setResolving(false);
    }
  }

  function focusKey(key: string) {
    setFocusedKey(key);
    setTab('focus');
  }

  function formatCycleChain(cycle: string[]): string {
    return cycle
      .map((key) => graph.nodeByKey.get(key)?.label ?? key)
      .join(' → ');
  }

  return (
    <div className="gf-modal-back" onClick={resolving ? undefined : onClose}>
      <section
        ref={modalRef as RefObject<HTMLElement>}
        className="gf-modal gf-dep-modal"
        role="dialog"
        aria-modal="true"
        aria-labelledby="gf-dep-modal-title"
        tabIndex={-1}
        onClick={(event) => event.stopPropagation()}
      >
        <div className="gf-modal-head">
          <div>
            <div id="gf-dep-modal-title" className="gf-modal-title">
              <GitBranch size={17} aria-hidden /> {t('deps.graph.title')}
            </div>
            <div className="gf-modal-sub">{t('deps.graph.subtitle')}</div>
          </div>
          <button
            type="button"
            className="gf-btn-3 gf-btn-icon"
            onClick={onClose}
            disabled={resolving}
            aria-label={t('common.close')}
            title={t('common.close')}
          >
            <X size={14} />
          </button>
        </div>

        <div className="gf-modal-body gf-dep-modal-body">
          <div className="gf-tabs">
            <button
              type="button"
              className={`gf-tab ${tab === 'overview' ? 'active' : ''}`}
              onClick={() => setTab('overview')}
            >
              {t('deps.graph.overviewTab')}
            </button>
            <button
              type="button"
              className={`gf-tab ${tab === 'focus' ? 'active' : ''}`}
              onClick={() => setTab('focus')}
            >
              {t('deps.graph.focusTab')}
            </button>
          </div>

          <div className="gf-dep-summary">
            <div className="gf-dep-summary-stats">
              <span>{t('deps.graph.summaryTotal', { count: graph.nodes.length })}</span>
              <span>·</span>
              <span>{t('deps.graph.summaryBlocked', { count: graph.blockedActiveKeys.length })}</span>
              <span>·</span>
              <span>{t('deps.graph.summaryResolvable', { count: graph.autoResolvableCount })}</span>
              {graph.cycles.length > 0 && (
                <>
                  <span>·</span>
                  <span>{t('deps.graph.summaryCycles', { count: graph.cycles.length })}</span>
                </>
              )}
            </div>
            {graph.autoResolvableCount > 0 && (
              <Button
                variant="primary"
                size="sm"
                onClick={() => runResolve([])}
                disabled={gameRunning || resolving}
              >
                <Play size={12} />
                {resolving
                  ? t('deps.graph.resolving')
                  : t('deps.graph.enableAllMissing', { count: graph.autoResolvableCount })}
              </Button>
            )}
          </div>

          {tab === 'overview' && (
            <>
              <div className="gf-dep-toolbar">
                <div className="gf-dep-filter-tabs">
                  {(['all', 'missing', 'hubs', 'cycles'] as const).map((nextCategory) => (
                    <button
                      key={nextCategory}
                      type="button"
                      className={`gf-btn-3 ${category === nextCategory ? 'gf-btn-accent' : ''}`}
                      onClick={() => setCategory(nextCategory)}
                    >
                      {t(
                        nextCategory === 'all'
                          ? 'deps.graph.filterAll'
                          : nextCategory === 'missing'
                            ? 'deps.graph.filterMissing'
                            : nextCategory === 'hubs'
                              ? 'deps.graph.filterHubs'
                              : 'deps.graph.filterCycles',
                      )}
                    </button>
                  ))}
                </div>
                <label className="gf-dep-search">
                  <Search size={13} aria-hidden />
                  <input
                    value={filter}
                    onChange={(event) => setFilter(event.target.value)}
                    placeholder={t('deps.graph.searchPlaceholder')}
                    aria-label={t('deps.graph.searchLabel')}
                    autoCorrect="off"
                    autoCapitalize="off"
                    spellCheck={false}
                  />
                </label>
              </div>

              {visibleNodes.length === 0 ? (
                <div className="gf-empty">
                  <div className="gf-empty-sub">{t('deps.graph.emptyFiltered')}</div>
                </div>
              ) : (
                <ul className="gf-dep-list">
                  {visibleNodes.map((node) => {
                    const missingActive = node.mod.enabled && node.missingDetails.length > 0;
                    return (
                      <li key={node.key}>
                        <button
                          type="button"
                          className="gf-dep-row gf-dep-row-btn"
                          onClick={() => focusKey(node.key)}
                        >
                          <div className="gf-dep-row-main">
                            <span className="gf-dep-row-title">{node.label}</span>
                            <span className="gf-dep-row-meta">
                              {t('deps.graph.requiredCounts', {
                                deps: node.dependencies.length,
                                dependents: node.directDependents.length,
                              })}
                            </span>
                          </div>
                          <div className="gf-dep-row-actions">
                            {missingActive && (
                              <span className="gf-dep-status is-missing">
                                {t('deps.row.missingBadge', { count: node.missingDetails.length })}
                              </span>
                            )}
                            <span
                              className={`gf-dep-status ${node.mod.enabled ? 'is-active' : 'is-stored'}`}
                            >
                              {node.mod.enabled
                                ? t('deps.status.active')
                                : t('deps.status.stored_local')}
                            </span>
                          </div>
                        </button>
                      </li>
                    );
                  })}
                </ul>
              )}

              {filteredNodes.length > visibleNodes.length && (
                <div className="gf-dep-foot">
                  <span>
                    {t('deps.graph.showingCount', {
                      shown: visibleNodes.length,
                      total: filteredNodes.length,
                    })}
                  </span>
                  <Button
                    variant="secondary"
                    size="sm"
                    onClick={() => setVisibleLimit((limit) => limit + OVERVIEW_PAGE_SIZE)}
                  >
                    {t('deps.graph.showMore', {
                      count: Math.min(OVERVIEW_PAGE_SIZE, filteredNodes.length - visibleNodes.length),
                    })}
                  </Button>
                </div>
              )}
            </>
          )}

          {tab === 'focus' && (
            <>
              <div className="gf-dep-toolbar">
                <Button
                  variant="ghost"
                  size="sm"
                  onClick={() => setTab('overview')}
                >
                  <ArrowLeft size={13} /> {t('deps.graph.backToOverview')}
                </Button>
              </div>

              {!focusedNode ? (
                <div className="gf-empty">
                  <div className="gf-empty-sub">{t('deps.graph.noSelection')}</div>
                </div>
              ) : (
                <>
                  {focusedNode.cycles.map((cycle) => (
                    <div key={cycle.join('>')} className="gf-dep-cycle-band">
                      <AlertTriangle size={14} aria-hidden />
                      <span>
                        {t('deps.graph.cycleWarning', { chain: formatCycleChain(cycle) })}
                      </span>
                    </div>
                  ))}

                  <DependencyFocusSvg
                    focusedNode={focusedNode}
                    upstreamLinks={focusedNode.dependencies}
                    downstreamNodes={focusedDownstreamNodes}
                    onSelectKey={focusKey}
                  />

                  <div className="gf-dep-section">
                    <div className="gf-dep-section-title">
                      {t('deps.graph.upstreamTitle', { count: focusedNode.dependencies.length })}
                    </div>
                    {focusedNode.dependencies.length === 0 ? (
                      <div className="gf-launch-health-meta">{t('deps.graph.upstreamEmpty')}</div>
                    ) : (
                      <ul className="gf-dep-list">
                        {focusedNode.dependencies.map((link) => {
                          const targetLabel = link.targetMod
                            ? modDisplayLabel(link.targetMod)
                            : link.token;
                          const workshopLocked =
                            link.status === 'workshop_disabled' && !link.canAutoEnable;
                          return (
                            <li key={`${focusedNode.key}->${link.token}`} className="gf-dep-row">
                              <div className="gf-dep-row-main">
                                {link.targetKey ? (
                                  <button
                                    type="button"
                                    className="gf-link-button gf-dep-row-title"
                                    onClick={() => focusKey(link.targetKey!)}
                                  >
                                    {targetLabel}
                                  </button>
                                ) : (
                                  <span className="gf-dep-row-title">{targetLabel}</span>
                                )}
                                <span className="gf-dep-row-meta">
                                  <span>{link.token}</span>
                                  {workshopLocked && (
                                    <span>· {t('deps.graph.workshopLockedHint')}</span>
                                  )}
                                </span>
                              </div>
                              <div className="gf-dep-row-actions">
                                <span className={`gf-dep-status ${statusClassName(link.status)}`}>
                                  {t(statusTranslationKey(link.status))}
                                </span>
                                {link.canAutoEnable && link.targetMod && (
                                  <Button
                                    variant="secondary"
                                    size="sm"
                                    onClick={() => runResolve([toDependencyTargetRef(link.targetMod!)])}
                                    disabled={gameRunning || resolving}
                                  >
                                    {t('deps.graph.enableOne')}
                                  </Button>
                                )}
                                {link.status === 'missing_external' && (
                                  <Button
                                    variant="ghost"
                                    size="sm"
                                    onClick={async () => {
                                      await copy(link.token, `dep:${link.token}`, {
                                        successMessage: t('deps.graph.copiedId', { id: link.token }),
                                      });
                                    }}
                                  >
                                    <Copy size={12} /> {t('deps.graph.copyId')}
                                  </Button>
                                )}
                              </div>
                            </li>
                          );
                        })}
                      </ul>
                    )}
                  </div>

                  <div className="gf-dep-section">
                    <div className="gf-dep-section-title">
                      {t('deps.graph.downstreamTitle', { count: focusedDownstreamNodes.length })}
                    </div>
                    {focusedDownstreamNodes.length === 0 ? (
                      <div className="gf-launch-health-meta">{t('deps.graph.downstreamEmpty')}</div>
                    ) : (
                      <ul className="gf-dep-list">
                        {focusedDownstreamNodes.map((depNode) => (
                          <li key={`down-item:${depNode.key}`}>
                            <button
                              type="button"
                              className="gf-dep-row gf-dep-row-btn"
                              onClick={() => focusKey(depNode.key)}
                            >
                              <div className="gf-dep-row-main">
                                <span className="gf-dep-row-title">{depNode.label}</span>
                                <span className="gf-dep-row-meta">
                                  {t('deps.graph.requiredCounts', {
                                    deps: depNode.dependencies.length,
                                    dependents: depNode.directDependents.length,
                                  })}
                                </span>
                              </div>
                              <div className="gf-dep-row-actions">
                                <span
                                  className={`gf-dep-status ${depNode.mod.enabled ? 'is-active' : 'is-stored'}`}
                                >
                                  {depNode.mod.enabled
                                    ? t('deps.status.active')
                                    : t('deps.status.stored_local')}
                                </span>
                              </div>
                            </button>
                          </li>
                        ))}
                      </ul>
                    )}
                  </div>
                </>
              )}
            </>
          )}
        </div>
      </section>
    </div>
  );
}
