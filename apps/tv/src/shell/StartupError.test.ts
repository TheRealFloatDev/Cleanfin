import { afterEach, describe, expect, it, vi } from 'vitest';
import { showStartupError, startupLanguage } from './StartupError';

afterEach(() => {
  document.body.innerHTML = '';
});

describe('startup error', () => {
  it('picks German for German browsers, English otherwise', () => {
    expect(startupLanguage(['de-DE', 'en'])).toBe('de');
    expect(startupLanguage(['de'])).toBe('de');
    expect(startupLanguage(['en-US', 'de'])).toBe('en');
    expect(startupLanguage(['fr-FR'])).toBe('en');
    expect(startupLanguage([])).toBe('en');
    expect(startupLanguage(undefined)).toBe('en');
  });

  it('explains the failure and offers a focused retry', () => {
    const root = document.createElement('div');
    root.textContent = 'old';
    document.body.appendChild(root);
    const onRetry = vi.fn();
    showStartupError(root, { language: 'de', onRetry });
    expect(root.textContent).toContain('Cleanfin konnte nicht starten');
    expect(root.textContent).not.toContain('old');
    const button = root.querySelector('button');
    expect(button?.textContent).toBe('Erneut versuchen');
    expect(document.activeElement).toBe(button);
    button?.click();
    expect(onRetry).toHaveBeenCalledTimes(1);
    // OK on the remote.
    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', cancelable: true }));
    expect(onRetry).toHaveBeenCalledTimes(2);
  });

  it('speaks English by default', () => {
    const root = document.createElement('div');
    document.body.appendChild(root);
    showStartupError(root, { language: 'en', onRetry: () => undefined });
    expect(root.querySelector('[role="alert"]')?.textContent).toContain('Cleanfin could not start');
    expect(root.querySelector('button')?.textContent).toBe('Try Again');
  });
});
