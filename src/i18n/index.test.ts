import { afterEach, describe, expect, it, vi } from 'vitest';
import i18n, { applyDocumentLanguage, resolveLanguagePreference } from '.';
import { LANGUAGE_STORAGE_KEY } from './language';

describe('document lang attribute', () => {
  afterEach(async () => {
    await i18n.changeLanguage('en');
  });

  it('mirrors the given locale onto <html lang>', () => {
    applyDocumentLanguage('zh-Hans');
    expect(document.documentElement.getAttribute('lang')).toBe('zh-Hans');

    applyDocumentLanguage('en');
    expect(document.documentElement.getAttribute('lang')).toBe('en');
  });

  it('follows the active language when it changes', async () => {
    await i18n.changeLanguage('zh-Hans');
    expect(document.documentElement.getAttribute('lang')).toBe('zh-Hans');

    await i18n.changeLanguage('en');
    expect(document.documentElement.getAttribute('lang')).toBe('en');
  });
});

describe('resolveLanguagePreference', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('returns a manual preference verbatim without consulting the browser', () => {
    vi.stubGlobal('navigator', { languages: ['zh-CN'], language: 'zh-CN' });
    expect(resolveLanguagePreference('en')).toBe('en');
    expect(resolveLanguagePreference('zh-Hans')).toBe('zh-Hans');
  });

  it('detects from the browser locales when the preference is "auto"', () => {
    vi.stubGlobal('navigator', { languages: ['zh-CN'], language: 'zh-CN' });
    expect(resolveLanguagePreference('auto')).toBe('zh-Hans');

    vi.stubGlobal('navigator', { languages: ['ru-RU'], language: 'ru-RU' });
    expect(resolveLanguagePreference('auto')).toBe('en');
  });
});

describe('startup with a preference saved for a removed language', () => {
  afterEach(() => {
    localStorage.removeItem(LANGUAGE_STORAGE_KEY);
    vi.unstubAllGlobals();
    vi.resetModules();
  });

  it.each([
    ['ru', ['ru-RU'], 'en'],
    ['ar', ['ar-EG'], 'en'],
    ['ar', ['zh-CN'], 'zh-Hans'],
  ])('boots a saved %s preference with browser %j into %s', async (saved, languages, expected) => {
    localStorage.setItem(LANGUAGE_STORAGE_KEY, saved);
    vi.stubGlobal('navigator', { languages, language: languages[0] });
    vi.resetModules();

    const { default: freshI18n } = await import('.');

    expect(freshI18n.language).toBe(expected);
    expect(freshI18n.t('settings.language.label')).not.toBe('settings.language.label');
    expect(document.documentElement.getAttribute('lang')).toBe(expected);
  });
});

describe('applyDocumentLanguage without a DOM', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('is a no-op when document is undefined (node/SSR string-only import)', () => {
    vi.stubGlobal('document', undefined);
    expect(typeof document).toBe('undefined');
    expect(() => applyDocumentLanguage('en')).not.toThrow();
  });
});
