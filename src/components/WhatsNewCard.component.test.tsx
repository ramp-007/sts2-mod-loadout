import { beforeEach, describe, expect, it, vi } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';

import { WhatsNewCard } from './WhatsNewCard';
import { setMockAppVersion } from '../__test__/setup';

/**
 * Tests the component side of WhatsNewCard (the parser is tested
 * separately in WhatsNewCard.test.ts). Focuses on:
 *   - showing the right entry when the app version matches a CHANGELOG
 *     entry (1.0.0 in CHANGELOG.md as of writing).
 *   - dismissing per-version via localStorage.
 *   - falling back to the latest released entry when the running
 *     version has no entry (dev build).
 *
 * The bundled CHANGELOG.md is real, not a fixture, because Vite's `?raw`
 * import inlines it at build time. We rely on the v1.0.0 entry being
 * present — if it's ever removed, this suite needs to track a new
 * release-or-fallback target.
 */

beforeEach(() => {
  localStorage.clear();
});

describe('<WhatsNewCard>', () => {
  it('renders the matching entry for the running app version', async () => {
    setMockAppVersion('1.0.0');
    render(<WhatsNewCard />);
    await waitFor(() => {
      expect(screen.getByText(/What's new in v1\.0\.0/)).toBeInTheDocument();
    });
  });

  it('falls back to the latest released entry when the running version is not in CHANGELOG', async () => {
    setMockAppVersion('99.99.99-dev');
    render(<WhatsNewCard />);
    // The "Showing the latest released notes" footer should appear
    // because the running version is not in CHANGELOG.md.
    await waitFor(() => {
      expect(screen.getByText(/Showing the latest released notes/)).toBeInTheDocument();
    });
  });

  it('dismisses on close click and persists per-version in localStorage', async () => {
    setMockAppVersion('1.0.0');
    const user = userEvent.setup();
    const { unmount } = render(<WhatsNewCard />);
    await waitFor(() => {
      expect(screen.getByText(/What's new in v1\.0\.0/)).toBeInTheDocument();
    });

    await user.click(screen.getByLabelText("Dismiss what's new"));

    await waitFor(() => {
      expect(screen.queryByText(/What's new in v1\.0\.0/)).toBeNull();
    });
    expect(localStorage.getItem('sts2mm-whatsnew-seen:1.0.0')).toBe('true');

    // Remount with same version — should stay dismissed
    unmount();
    render(<WhatsNewCard />);
    // Give the effect a chance to run; the entry should NOT come back.
    await new Promise((r) => setTimeout(r, 20));
    expect(screen.queryByText(/What's new in v1\.0\.0/)).toBeNull();
  });

  it('full-changelog button opens an external URL', async () => {
    setMockAppVersion('1.0.0');
    const user = userEvent.setup();
    const opener = await import('@tauri-apps/plugin-opener');
    render(<WhatsNewCard />);
    await waitFor(() => {
      expect(screen.getByText(/What's new in v1\.0\.0/)).toBeInTheDocument();
    });
    await user.click(screen.getByText('Full changelog'));
    expect(opener.openUrl).toHaveBeenCalledWith(
      'https://github.com/ramp-007/sts2-mod-loadout/blob/main/CHANGELOG.md',
    );
  });

  it('survives localStorage.getItem throwing (covers the catch around the dismissed-seen lookup)', async () => {
    // Some browsers / OS profiles disable localStorage entirely. The
    // useEffect lookup is wrapped in try/catch and falls back to
    // `setDismissed(false)` so the card still renders. We force the
    // throw by stubbing getItem just for this test.
    setMockAppVersion('1.0.0');
    const origGet = window.localStorage.getItem;
    window.localStorage.getItem = vi.fn(() => {
      throw new Error('SecurityError: localStorage disabled');
    });
    try {
      render(<WhatsNewCard />);
      // Card still renders the current entry — the catch swallowed the
      // throw and reset dismissed→false so the card stays visible.
      await waitFor(() => {
        expect(screen.getByText(/What's new in v1\.0\.0/)).toBeInTheDocument();
      });
    } finally {
      window.localStorage.getItem = origGet;
    }
  });
});
