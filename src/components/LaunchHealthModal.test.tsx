import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { ComponentProps } from 'react';
import { describe, expect, it, vi } from 'vitest';

import { AllProviders } from '../__test__/providers';
import type { LaunchHealthReport } from '../types';
import { LaunchHealthModal } from './LaunchHealthModal';

const baseReport = (overrides: Partial<LaunchHealthReport> = {}): LaunchHealthReport => ({
  active_profile_id: null,
  active_profile_name: null,
  current_game_version: null,
  last_launch_game_version: null,
  profile_game_version: null,
  game_version_changed_since_last_launch: false,
  profile_game_version_changed: false,
  known_incompatible_mods: [],
  dependency_blocked_mods: [],
  previous_failed_mods: [],
  ...overrides,
});

function renderModal(
  report: LaunchHealthReport,
  props: Partial<ComponentProps<typeof LaunchHealthModal>> = {},
) {
  const callbacks = {
    onStoreAndLaunch: vi.fn(),
    onLaunchAnyway: vi.fn(),
    onReview: vi.fn(),
    onCancel: vi.fn(),
  };
  const utils = render(
    <AllProviders>
      <LaunchHealthModal
        report={report}
        storing={false}
        {...callbacks}
        {...props}
      />
    </AllProviders>,
  );
  return { ...utils, callbacks };
}

describe('<LaunchHealthModal>', () => {
  it.each([1280, 800, 600, 360])('uses the responsive launch-only footer at %ipx with stable focus order', (width) => {
    Object.defineProperty(window, 'innerWidth', { configurable: true, value: width });
    const { container } = renderModal(baseReport({ previous_failed_mods: [{ name: 'BrokenMod', version: '1', reasons: ['load_failed'] }] }));
    const footer = container.querySelector('.gf-launch-health-foot');
    expect(footer).toBeInTheDocument();
    expect(footer).toHaveClass('gf-modal-foot');
    const buttons = within(footer as HTMLElement).getAllByRole('button');
    expect(buttons.map((button) => button.textContent?.trim())).toEqual(['Cancel', 'Review in Library', 'Launch anyway', 'Store blocked & launch']);
    expect(buttons[3]).toHaveClass('gf-launch-health-primary');
  });
  it('shows a version-only warning without offering blocker storage', async () => {
    const user = userEvent.setup();
    const { callbacks, container } = renderModal(baseReport({
      game_version_changed_since_last_launch: true,
    }));

    expect(screen.getByRole('dialog', { name: /STS2 changed since this pack last launched/i })).toBeInTheDocument();
    expect(screen.getByText(/no active modpack was last used with a different STS2 build/i)).toBeInTheDocument();
    expect(screen.getByText(/Previous: vUnknown/i)).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /Store blocked & launch/i })).toBeNull();

    await user.click(container.querySelector('.gf-modal-back') as HTMLElement);
    expect(callbacks.onCancel).toHaveBeenCalledTimes(1);
  });

  it('prioritizes previous launch failures and previews hidden blocker counts', () => {
    const manyFailed = Array.from({ length: 9 }, (_, index) => ({
      name: `Failed${index}`,
      display_name: index === 0 ? 'Readable Failed Mod' : null,
      version: `1.${index}`,
      folder_name: `Failed${index}`,
      mod_id: `Failed${index}`,
      reasons: ['load_failed' as const],
    }));
    const manyDependencyBlocked = Array.from({ length: 9 }, (_, index) => ({
      name: `Dependency${index}`,
      display_name: null,
      version: `2.${index}`,
      folder_name: `Dependency${index}`,
      mod_id: `Dependency${index}`,
      missing_dependencies: [`Missing${index}`],
    }));
    const manyIncompatible = Array.from({ length: 9 }, (_, index) => ({
      name: `Incompatible${index}`,
      display_name: null,
      version: `3.${index}`,
      folder_name: `Incompatible${index}`,
      mod_id: `Incompatible${index}`,
      min_game_version: `0.10${index}.0`,
    }));

    renderModal(baseReport({
      previous_failed_mods: manyFailed,
      dependency_blocked_mods: manyDependencyBlocked,
      known_incompatible_mods: manyIncompatible,
    }));

    expect(screen.getByRole('dialog', { name: /Review 9 mods that failed last launch/i })).toBeInTheDocument();
    expect(screen.getByText('Readable Failed Mod')).toBeInTheDocument();
    expect(screen.getByText(/missing Missing0/i)).toBeInTheDocument();
    expect(screen.getByText(/needs STS2 v0.100.0/i)).toBeInTheDocument();
    expect(screen.getAllByText('+1 more')).toHaveLength(3);
    expect(screen.getByRole('button', { name: /Store blocked & launch/i })).toHaveClass('gf-launch-health-primary');
  });

  it('uses dependency and incompatible titles when those are the leading blockers', () => {
    const { rerender } = render(
      <AllProviders>
        <LaunchHealthModal
          report={baseReport({
            dependency_blocked_mods: [{
              name: 'DependentMod',
              version: '1.0.0',
              missing_dependencies: ['BaseLib'],
            }],
          })}
          storing={false}
          onStoreAndLaunch={vi.fn()}
          onLaunchAnyway={vi.fn()}
          onReview={vi.fn()}
          onCancel={vi.fn()}
        />
      </AllProviders>,
    );

    expect(screen.getByRole('dialog', { name: /Review 1 mod with missing dependencies/i })).toBeInTheDocument();
    expect(screen.getByText(/Save changes only updates this modpack's saved list/i)).toBeInTheDocument();

    rerender(
      <AllProviders>
        <LaunchHealthModal
          report={baseReport({
            known_incompatible_mods: [{
              name: 'FutureMod',
              version: '2.0.0',
              min_game_version: '0.110.0',
            }],
          })}
          storing={false}
          onStoreAndLaunch={vi.fn()}
          onLaunchAnyway={vi.fn()}
          onReview={vi.fn()}
          onCancel={vi.fn()}
        />
      </AllProviders>,
    );

    expect(screen.getByRole('dialog', { name: /Review 1 mod that needs a newer STS2 build/i })).toBeInTheDocument();
  });

  it('treats omitted blocker lists as empty for older health reports', () => {
    renderModal({
      ...baseReport({
        profile_game_version_changed: true,
        active_profile_name: 'Daily Pack',
        profile_game_version: '0.104.0',
        current_game_version: '0.105.0',
      }),
      previous_failed_mods: undefined,
      dependency_blocked_mods: undefined,
      known_incompatible_mods: undefined,
    } as unknown as LaunchHealthReport);

    expect(screen.getByRole('dialog', { name: /STS2 changed since this pack last launched/i })).toBeInTheDocument();
    expect(screen.getByText(/Daily Pack was last used with a different STS2 build/i)).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /Store blocked & launch/i })).toBeNull();
  });

  it('disables modal exits and launch actions while storing blockers', async () => {
    const user = userEvent.setup();
    const { callbacks, container } = renderModal(
      baseReport({
        previous_failed_mods: [{
          name: 'BrokenMod',
          version: '1.0.0',
          reasons: ['load_failed'],
        }],
      }),
      { storing: true },
    );

    const dialog = screen.getByRole('dialog', { name: /Review 1 mod that failed last launch/i });
    for (const cancelButton of within(dialog).getAllByRole('button', { name: /^Cancel$/i })) {
      expect(cancelButton).toBeDisabled();
    }
    expect(within(dialog).getByRole('button', { name: /Review in Library/i })).toBeDisabled();
    expect(within(dialog).getByRole('button', { name: /Launch anyway/i })).toBeDisabled();
    expect(within(dialog).getByRole('button', { name: /Storing/i })).toBeDisabled();

    await user.click(container.querySelector('.gf-modal-back') as HTMLElement);
    expect(callbacks.onCancel).not.toHaveBeenCalled();
  });

  it('promotes Enable dependencies & launch to primary when all missing blockers can be auto-enabled', async () => {
    const user = userEvent.setup();
    const onEnableDependenciesAndLaunch = vi.fn();
    const { container } = renderModal(
      baseReport({
        dependency_blocked_mods: [{
          name: 'DependentMod',
          version: '1.0.0',
          missing_dependencies: ['RitsuLib'],
          missing_details: [{
            dependency: 'RitsuLib',
            status: 'stored_local',
            can_auto_enable: true,
            target_mod_name: 'RitsuLib',
          }],
        }],
        resolvable_dependencies: [{
          dependency: 'RitsuLib',
          status: 'stored_local',
          can_auto_enable: true,
          name: 'RitsuLib',
          version: '0.4.0',
          install_source: 'local',
          required_by: ['DependentMod'],
          transitive: false,
        }],
      }),
      { onEnableDependenciesAndLaunch },
    );

    expect(screen.getByText('1 dependency ready to enable')).toBeInTheDocument();
    expect(screen.getByText(/missing RitsuLib \(stored\)/i)).toBeInTheDocument();

    const enableBtn = screen.getByRole('button', { name: /Enable dependencies & launch/i });
    const storeBtn = screen.getByRole('button', { name: /Store blocked & launch/i });
    expect(enableBtn).toHaveClass('gf-launch-health-primary');
    expect(storeBtn).not.toHaveClass('gf-launch-health-primary');
    expect(container.querySelectorAll('.gf-launch-health-foot button')).toHaveLength(5);

    await user.click(enableBtn);
    expect(onEnableDependenciesAndLaunch).toHaveBeenCalledTimes(1);
  });

  it('keeps Store blocked & launch primary when unresolvable external or failed blockers remain', () => {
    renderModal(
      baseReport({
        dependency_blocked_mods: [{
          name: 'DependentMod',
          version: '1.0.0',
          missing_dependencies: ['RitsuLib', 'MissingExternal'],
          missing_details: [
            {
              dependency: 'RitsuLib',
              status: 'stored_local',
              can_auto_enable: true,
              target_mod_name: 'RitsuLib',
            },
            {
              dependency: 'MissingExternal',
              status: 'missing_external',
              can_auto_enable: false,
            },
          ],
        }],
        resolvable_dependencies: [{
          dependency: 'RitsuLib',
          status: 'stored_local',
          can_auto_enable: true,
          name: 'RitsuLib',
          version: '0.4.0',
          install_source: 'local',
          required_by: ['DependentMod'],
          transitive: false,
        }],
        unresolvable_dependencies: ['MissingExternal'],
      }),
      { onEnableDependenciesAndLaunch: vi.fn() },
    );

    const auxEnableBtn = screen.getByRole('button', { name: /Enable stored dependencies/i });
    const storeBtn = screen.getByRole('button', { name: /Store blocked & launch/i });
    expect(auxEnableBtn).not.toHaveClass('gf-launch-health-primary');
    expect(storeBtn).toHaveClass('gf-launch-health-primary');
  });

  it('shows workshop_disabled label and truncates resolvable dependency pills beyond 8 entries', () => {
    const resolvables = Array.from({ length: 10 }, (_, idx) => ({
      dependency: `Dep${idx}`,
      status: (idx === 0 ? 'workshop_disabled' : 'stored_local') as 'workshop_disabled' | 'stored_local',
      can_auto_enable: true,
      name: `Dep${idx}`,
      version: '1.0.0',
      install_source: (idx === 0 ? 'steam_workshop' : 'local') as 'steam_workshop' | 'local',
      required_by: ['HeavyMod'],
      transitive: false,
    }));

    renderModal(
      baseReport({
        dependency_blocked_mods: [{
          name: 'HeavyMod',
          version: '1.0.0',
          missing_dependencies: ['Dep0'],
          missing_details: [{
            dependency: 'Dep0',
            status: 'workshop_disabled',
            can_auto_enable: true,
            target_mod_name: 'Dep0',
          }],
        }],
        resolvable_dependencies: resolvables,
      }),
      { onEnableDependenciesAndLaunch: vi.fn() },
    );

    expect(screen.getByText(/missing Dep0 \(Workshop off\)/i)).toBeInTheDocument();
    expect(screen.getByText(/\+2 more/i)).toBeInTheDocument();
  });
});
