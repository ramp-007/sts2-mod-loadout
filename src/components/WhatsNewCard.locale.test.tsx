/**
 * The locale notice only shows for entries with no bundled translation, so
 * this suite stubs the changelog lookup with a version that has none.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';

import { setMockAppVersion } from '../__test__/setup';
import i18n from '../i18n';

vi.mock('../lib/changelog', async () => {
  const actual: typeof import('../lib/changelog') = await vi.importActual('../lib/changelog');
  const entry = { version: '1.99.0', date: '2026-06-01', body: '### Added\n\n- bullet one\n' };
  return {
    ...actual,
    getEntryForVersion: () => entry,
    getLatestReleasedEntry: () => entry,
  };
});

import { WhatsNewCard } from './WhatsNewCard';

beforeEach(() => {
  localStorage.clear();
});

describe('<WhatsNewCard> non-English locale notice', () => {
  afterEach(async () => {
    // Each non-English test bumps i18n.language; reset to en so later
    // suites that assume the default locale don't start in zh-Hans.
    await i18n.changeLanguage('en');
  });

  it('shows the locale notice when the active language is not English', async () => {
    setMockAppVersion('1.99.0');
    await i18n.changeLanguage('zh-Hans');
    render(<WhatsNewCard />);
    await waitFor(() => {
      // The locale notice copy is keyed off whatsNew.localeNotice — in
      // zh-Hans it mentions the maintainer's English-only release notes.
      // We assert the report-button text, which is the unique trigger
      // for the openExternalUrl branch.
      const reportBtn = screen.getByRole('button', { name: /反馈翻译错误|Report a translation mistake/i });
      expect(reportBtn).toBeInTheDocument();
    });
  });

  it('locale-notice "Report a translation issue" button opens the GitHub issue URL', async () => {
    setMockAppVersion('1.99.0');
    await i18n.changeLanguage('zh-Hans');
    const opener = await import('@tauri-apps/plugin-opener');
    vi.mocked(opener.openUrl).mockClear();
    const user = userEvent.setup();
    render(<WhatsNewCard />);
    const reportBtn = await waitFor(() => {
      const btn = screen.getByRole('button', { name: /反馈翻译错误|Report a translation mistake/i });
      return btn;
    });
    await user.click(reportBtn);
    await waitFor(() => {
      expect(opener.openUrl).toHaveBeenCalledWith(
        'https://github.com/ramp-007/sts2-mod-loadout/issues/new?labels=translation',
      );
    });
  });
});
