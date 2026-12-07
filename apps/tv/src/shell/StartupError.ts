/**
 * Shown when bootstrap fails, before any provider (i18n, focus, ui) exists:
 * plain DOM, inline styles, language from the browser (de/en), and a focused
 * "Try again" button that reloads the app (OK on the remote clicks it).
 */
const TEXTS = {
  en: {
    title: 'Cleanfin could not start',
    body: 'Something went wrong while starting the app. Please try again.',
    retry: 'Try Again',
  },
  de: {
    title: 'Cleanfin konnte nicht starten',
    body: 'Beim Starten der App ist ein Fehler aufgetreten. Bitte versuche es erneut.',
    retry: 'Erneut versuchen',
  },
} as const;

export type StartupLanguage = keyof typeof TEXTS;

/** `de` for any German browser language, otherwise `en`. */
export function startupLanguage(languages: readonly string[] | undefined): StartupLanguage {
  const first = languages?.[0] ?? '';
  return first.toLowerCase().startsWith('de') ? 'de' : 'en';
}

export interface StartupErrorOptions {
  readonly language: StartupLanguage;
  /** Default: reload the page. */
  readonly onRetry?: () => void;
}

export function showStartupError(root: HTMLElement, options: StartupErrorOptions): void {
  const texts = TEXTS[options.language];
  const doc = root.ownerDocument;
  doc.documentElement.lang = options.language;
  root.textContent = '';

  const box = doc.createElement('div');
  box.setAttribute('role', 'alert');
  box.setAttribute('data-testid', 'startup-error');
  box.style.cssText =
    'position:absolute;top:0;left:0;width:100%;height:100%;display:flex;flex-direction:column;' +
    'align-items:center;justify-content:center;text-align:center;background:#0b0b0f;color:#f2f2f5;' +
    'font-family:sans-serif;';

  const title = doc.createElement('h1');
  title.textContent = texts.title;
  title.style.cssText = 'margin:0 0 24px;font-size:48px;font-weight:600;';

  const body = doc.createElement('p');
  body.textContent = texts.body;
  body.style.cssText = 'margin:0 0 48px;max-width:1100px;font-size:30px;color:#a8a8b3;';

  const button = doc.createElement('button');
  button.type = 'button';
  button.textContent = texts.retry;
  button.style.cssText =
    'padding:18px 48px;border:0;border-radius:40px;background:#f2f2f5;color:#0b0b0f;' +
    'font-size:30px;font-weight:600;';
  const retry =
    options.onRetry ??
    ((): void => {
      doc.defaultView?.location.reload();
    });
  button.addEventListener('click', () => {
    retry();
  });
  // The remote's OK arrives as Enter: a focused button turns it into a click.
  // Keep focus on the only action, whatever else the remote sends.
  doc.addEventListener('keydown', (event) => {
    if (doc.activeElement !== button) button.focus();
    if (event.key === 'Enter') {
      event.preventDefault();
      retry();
    }
  });

  box.append(title, body, button);
  root.appendChild(box);
  button.focus();
}
