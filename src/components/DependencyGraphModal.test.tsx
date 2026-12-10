import { beforeEach, describe, expect, it, vi } from 'vitest';
import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';

import { AllProviders } from '../__test__/providers';
import { getInvokeCalls, registerInvokeHandler } from '../__test__/setup';
import type { ModInfo } from '../types';
import { DependencyGraphModal } from './DependencyGraphModal';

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

let clipboardWrite: ReturnType<typeof vi.fn>;
beforeEach(() => {
  clipboardWrite = vi.fn(async () => {});
  const clipboard = window.navigator.clipboard ?? navigator.clipboard ?? {};
  Object.defineProperty(clipboard, 'writeText', {
    value: clipboardWrite,
    configurable: true,
    writable: true,
  });
});

describe('<DependencyGraphModal>', () => {
  it('filters Overview, runs bulk auto-enable, and inspects Focus SVG graph with cycle & copy actions', async () => {
    const user = userEvent.setup();
    const writeSpy = vi.spyOn(navigator.clipboard, 'writeText').mockResolvedValue(undefined);
    const onResolved = vi.fn(async () => {});
    const onClose = vi.fn();

    registerInvokeHandler('resolve_mod_dependencies', () => ({
      active_profile_id: 'pack-1',
      enabled: [{ name: 'StoredLib', folder_name: 'StoredLib', mod_id: 'stored.lib', install_source: 'local' }],
      enabled_profile_entries: [],
      still_missing_external: ['ExternalMod'],
      failed: [],
    }));

    const mods: ModInfo[] = [
      makeMod({
        name: 'Consumer',
        mod_id: 'consumer.mod',
        enabled: true,
        dependencies: ['stored.lib', 'ExternalMod'],
      }),
      makeMod({
        name: 'StoredLib',
        mod_id: 'stored.lib',
        enabled: false,
        dependencies: ['consumer.mod'],
      }),
    ];

    render(
      <AllProviders>
        <DependencyGraphModal
          open
          mods={mods}
          activeProfileEditable
          gameRunning={false}
          onClose={onClose}
          onResolved={onResolved}
        />
      </AllProviders>,
    );

    const dialog = screen.getByRole('dialog', { name: /Mod dependency graph/i });
    expect(within(dialog).getByText('2 installed mods')).toBeInTheDocument();
    expect(within(dialog).getByText('1 active missing deps')).toBeInTheDocument();
    expect(within(dialog).getByText('1 auto-enableable')).toBeInTheDocument();
    expect(within(dialog).getByText('1 cycle')).toBeInTheDocument();

    const search = within(dialog).getByRole('textbox', { name: /Search dependency graph/i });
    expect(search).toHaveAttribute('autocorrect', 'off');
    expect(search).toHaveAttribute('autocapitalize', 'off');
    expect(search).toHaveAttribute('spellcheck', 'false');

    // Bulk enable missing dependencies
    await user.click(within(dialog).getByRole('button', { name: /Enable 1 missing dependency/i }));
    await waitFor(() => {
      expect(getInvokeCalls()).toContainEqual({
        cmd: 'resolve_mod_dependencies',
        args: { targets: [] },
      });
    });
    expect(onResolved).toHaveBeenCalledTimes(1);

    // Filter to cycles and jump to Consumer focus view
    await user.click(within(dialog).getByRole('button', { name: /^Cycles$/i }));
    await user.click(within(dialog).getByRole('button', { name: /Consumer/i }));

    expect(await within(dialog).findByRole('img', { name: /Dependency diagram for Consumer/i })).toBeInTheDocument();
    expect(within(dialog).getByText(/Circular dependency detected: Consumer → StoredLib → Consumer/i)).toBeInTheDocument();

    // Enable single upstream dependency from Focus view
    await user.click(within(dialog).getByRole('button', { name: /^Enable$/i }));
    await waitFor(() => {
      expect(getInvokeCalls()).toContainEqual({
        cmd: 'resolve_mod_dependencies',
        args: {
          targets: [{
            name: 'StoredLib',
            folder_name: 'StoredLib',
            mod_id: 'stored.lib',
            mod_version_id: null,
          }],
        },
      });
    });

    // Copy missing external dependency ID
    await user.click(within(dialog).getByRole('button', { name: /Copy ID/i }));
    await waitFor(() => {
      expect(writeSpy).toHaveBeenCalledWith('ExternalMod');
    });
    expect(await screen.findByText(/Copied "ExternalMod"/i)).toBeInTheDocument();
    writeSpy.mockRestore();

    // Click SVG upstream node to focus StoredLib
    const diagram = within(dialog).getByRole('img', { name: /Dependency diagram for Consumer/i });
    const storedSvgNodes = within(diagram).getAllByRole('button', { name: 'StoredLib' });
    await user.click(storedSvgNodes[0]);
    expect(within(dialog).getByRole('img', { name: /Dependency diagram for StoredLib/i })).toBeInTheDocument();
  });

  it('bounds Overview rendering to 30 rows at a time across 120 mods and supports Show more + search', async () => {
    const user = userEvent.setup();
    const mods: ModInfo[] = [makeMod({ name: 'RootLib', mod_id: 'root.lib', folder_name: 'RootLib' })];
    for (let i = 1; i < 120; i++) {
      mods.push(
        makeMod({
          name: `ScaleMod${String(i).padStart(3, '0')}`,
          folder_name: `ScaleMod${String(i).padStart(3, '0')}`,
          mod_id: `scale.${i}`,
          dependencies: ['root.lib'],
        }),
      );
    }

    render(
      <AllProviders>
        <DependencyGraphModal
          open
          mods={mods}
          activeProfileEditable
          gameRunning={false}
          onClose={vi.fn()}
          onResolved={vi.fn()}
        />
      </AllProviders>,
    );

    const dialog = screen.getByRole('dialog', { name: /Mod dependency graph/i });
    expect(within(dialog).getByText('Showing 30 of 120')).toBeInTheDocument();
    expect(within(dialog).getByRole('button', { name: /Show 30 more/i })).toBeInTheDocument();

    await user.click(within(dialog).getByRole('button', { name: /Show 30 more/i }));
    expect(within(dialog).getByText('Showing 60 of 120')).toBeInTheDocument();

    const search = within(dialog).getByRole('textbox', { name: /Search dependency graph/i });
    await user.type(search, 'ScaleMod119');
    expect(within(dialog).getByText(/ScaleMod119/)).toBeInTheDocument();
    expect(within(dialog).queryByText('ScaleMod001')).toBeNull();
  });

  it('supports Overview category filters, Focus keyboard/list navigation, SVG truncation, locked Workshop hint, and resolve error handling', async () => {
    const user = userEvent.setup();
    let callCount = 0;
    registerInvokeHandler('resolve_mod_dependencies', () => {
      callCount += 1;
      if (callCount === 1) {
        return {
          active_profile_id: 'pack-1',
          enabled: [],
          enabled_profile_entries: [],
          still_missing_external: [],
          failed: [{ name: 'LockedWs', folder_name: 'LockedWs', error: 'disk locked' }],
        };
      }
      if (callCount === 2) {
        throw new Error('resolve exploded');
      }
      throw 'raw error';
    });

    const veryLongModName = 'VeryLongDependencyModNameBeyondTwentyChars';
    const upstreamMods: ModInfo[] = [
      makeMod({
        name: 'LockedWs',
        mod_id: 'locked.ws',
        folder_name: 'LockedWs',
        enabled: false,
        install_source: 'steam_workshop',
      }),
      makeMod({
        name: 'AutoStoredLib',
        mod_id: 'auto.stored',
        folder_name: 'AutoStoredLib',
        enabled: false,
      }),
      makeMod({
        name: veryLongModName,
        mod_id: 'long.up',
        folder_name: veryLongModName,
        enabled: true,
      }),
    ];
    for (let i = 0; i < 12; i++) {
      upstreamMods.push(
        makeMod({ name: `UpLib${i}`, mod_id: `up.${i}`, folder_name: `UpLib${i}`, enabled: true }),
      );
    }

    const hub = makeMod({
      name: 'CenterHubModWithALongDisplayTitle',
      mod_id: 'center.hub',
      folder_name: 'center_hub',
      enabled: true,
      dependencies: [
        'locked.ws',
        'auto.stored',
        'long.up',
        ...Array.from({ length: 12 }, (_, i) => `up.${i}`),
      ],
    });

    const downstreamMods: ModInfo[] = [];
    for (let i = 0; i < 14; i++) {
      downstreamMods.push(
        makeMod({
          name: `DownConsumer${String(i).padStart(2, '0')}`,
          mod_id: `down.${i}`,
          folder_name: `DownConsumer${String(i).padStart(2, '0')}`,
          enabled: i % 2 === 0,
          dependencies: ['center.hub'],
        }),
      );
    }

    const mods = [...upstreamMods, hub, ...downstreamMods];
    const onClose = vi.fn();

    render(
      <AllProviders>
        <DependencyGraphModal
          open
          mods={mods}
          activeProfileEditable={false}
          gameRunning={false}
          initialFocusKey="center.hub"
          onClose={onClose}
          onResolved={vi.fn()}
        />
      </AllProviders>,
    );

    const dialog = screen.getByRole('dialog', { name: /Mod dependency graph/i });
    const diagram = await within(dialog).findByRole('img', {
      name: /Dependency diagram for CenterHubModWithALongDisplayTitle/i,
    });

    // Overflow labels (> 12 items) + locked Steam Workshop status hint
    expect(within(diagram).getByText('+3 more dependencies')).toBeInTheDocument();
    expect(within(diagram).getByText('+2 more dependents')).toBeInTheDocument();
    expect(within(dialog).getByText('Workshop off')).toBeInTheDocument();
    expect(within(dialog).getByText(/Switch to an editable pack to enable Workshop dependencies/i)).toBeInTheDocument();

    // First failed resolve shows error toast from result.failed
    await user.click(within(dialog).getByRole('button', { name: /Enable 1 missing dependency/i }));
    expect(await screen.findByText(/Couldn't enable dependency: disk locked/i)).toBeInTheDocument();

    // Second resolve throwing Error, third throwing non-Error value
    await user.click(within(dialog).getByRole('button', { name: /Enable 1 missing dependency/i }));
    expect(await screen.findByText(/Couldn't enable dependency: resolve exploded/i)).toBeInTheDocument();
    await user.click(within(dialog).getByRole('button', { name: /Enable 1 missing dependency/i }));
    expect(await screen.findByText(/Couldn't enable dependency: raw error/i)).toBeInTheDocument();

    // Keyboard navigation on SVG upstream node -> LockedWs focus -> click downstream list button back to CenterHub
    const upSvgBtn = within(diagram).getByRole('button', { name: 'LockedWs' });
    upSvgBtn.focus();
    await user.keyboard('{Enter}');
    expect(await within(dialog).findByRole('img', { name: /Dependency diagram for LockedWs/i })).toBeInTheDocument();

    const toHubFromDownList = within(dialog).getAllByRole('button', { name: /CenterHubModWithALongDisplayTitle/i });
    await user.click(toHubFromDownList[toHubFromDownList.length - 1]);
    const hubDiagram = await within(dialog).findByRole('img', {
      name: /Dependency diagram for CenterHubModWithALongDisplayTitle/i,
    });

    // Downstream SVG node click & keyboard
    const downSvgBtn = within(hubDiagram).getByRole('button', { name: 'DownConsumer00' });
    await user.click(downSvgBtn);
    expect(await within(dialog).findByRole('img', { name: /Dependency diagram for DownConsumer00/i })).toBeInTheDocument();

    const backButtons = within(dialog).getAllByRole('button', { name: /CenterHubModWithALongDisplayTitle/i });
    await user.click(backButtons[backButtons.length - 1]);
    const hubDiagramAgain = await within(dialog).findByRole('img', {
      name: /Dependency diagram for CenterHubModWithALongDisplayTitle/i,
    });
    const downSvgKeyBtn = within(hubDiagramAgain).getByRole('button', { name: 'DownConsumer01' });
    downSvgKeyBtn.focus();
    await user.keyboard(' ');
    expect(await within(dialog).findByRole('img', { name: /Dependency diagram for DownConsumer01/i })).toBeInTheDocument();

    // Switch back to Overview, test Missing / Hubs / Overview / Focused mod tabs and empty filter
    await user.click(within(dialog).getByRole('button', { name: /All mods overview/i }));
    await user.click(within(dialog).getByRole('button', { name: /^Missing deps$/i }));
    expect(within(dialog).getByRole('button', { name: /CenterHubModWithALongDisplayTitle/i })).toBeInTheDocument();

    await user.click(within(dialog).getByRole('button', { name: /^Depended on$/i }));
    expect(within(dialog).getAllByRole('button', { name: /CenterHubModWithALongDisplayTitle/i }).length).toBeGreaterThan(0);

    await user.click(within(dialog).getByRole('button', { name: /^Overview$/i }));
    await user.click(within(dialog).getByRole('button', { name: /^Focused mod$/i }));
    expect(within(dialog).getByRole('img', {
      name: /Dependency diagram for DownConsumer01/i,
    })).toBeInTheDocument();

    await user.click(within(dialog).getByRole('button', { name: /^Overview$/i }));
    const search = within(dialog).getByRole('textbox', { name: /Search dependency graph/i });
    await user.type(search, 'NoMatchingModNameXYZ');
    expect(within(dialog).getByText(/No mods match the current filter\./i)).toBeInTheDocument();
  });

  it('renders empty state when mods list is empty and closed state returns null', async () => {
    const user = userEvent.setup();
    const { rerender } = render(
      <AllProviders>
        <DependencyGraphModal
          open
          mods={[]}
          activeProfileEditable
          gameRunning={false}
          initialFocusKey="missing.focus"
          onClose={vi.fn()}
          onResolved={vi.fn()}
        />
      </AllProviders>,
    );

    const dialog = screen.getByRole('dialog', { name: /Mod dependency graph/i });
    expect(within(dialog).getByText(/Select a mod from Overview to inspect/i)).toBeInTheDocument();

    await user.click(within(dialog).getByRole('button', { name: /^Overview$/i }));
    expect(within(dialog).getByText('0 installed mods')).toBeInTheDocument();

    rerender(
      <AllProviders>
        <DependencyGraphModal
          open={false}
          mods={[]}
          activeProfileEditable
          gameRunning={false}
          onClose={vi.fn()}
          onResolved={vi.fn()}
        />
      </AllProviders>,
    );
    expect(screen.queryByRole('dialog', { name: /Mod dependency graph/i })).toBeNull();
  });
});
