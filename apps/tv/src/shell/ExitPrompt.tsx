import { FocusGroup } from '@cleanfin/focus';
import { Stack } from '@cleanfin/ui';
import type { JSX } from 'solid-js';
import { useI18n } from '../i18n';
import { FocusButton } from './FocusButton';
import './shell.css';

/**
 * Minimal "Exit Cleanfin?" prompt, opened as a modal layer by Back on the
 * root screen. "Stay" is focused first; Back closes it (layer default).
 * Replace with the ui Dialog once it exists.
 */
export function ExitPrompt(props: { onExit: () => void; onStay: () => void }): JSX.Element {
  const { t } = useI18n();
  return (
    <div class="cf-exit cf-fill" data-testid="exit-prompt">
      <div class="cf-exit__panel">
        <Stack gap={7} align="center">
          <h2 class="cf-type-title3">{t('exit.title')}</h2>
          <FocusGroup orientation="horizontal" class="cf-row">
            <FocusButton
              label={t('exit.cancel')}
              testId="exit-stay"
              onSelect={() => {
                props.onStay();
              }}
            />
            <FocusButton
              label={t('exit.confirm')}
              variant="secondary"
              testId="exit-confirm"
              onSelect={() => {
                props.onExit();
              }}
            />
          </FocusGroup>
        </Stack>
      </div>
    </div>
  );
}
