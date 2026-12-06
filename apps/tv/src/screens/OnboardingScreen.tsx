import { FocusGroup } from '@cleanfin/focus';
import { Stack } from '@cleanfin/ui';
import type { JSX } from 'solid-js';
import { useI18n } from '../i18n';
import { useRouter } from '../router';
import { FocusButton } from '../shell/FocusButton';
import './placeholder.css';

/** Placeholder: welcome page. The real onboarding (server, login) replaces it. */
export function OnboardingScreen(): JSX.Element {
  const { t } = useI18n();
  const router = useRouter();
  return (
    <div class="ph-screen" data-testid="screen-onboarding">
      <Stack gap={7} align="center">
        <p class="ph-eyebrow cf-type-caption cf-text-tertiary">{t('app.name')}</p>
        <Stack gap={4} align="center">
          <h1 class="cf-type-display">{t('onboarding.welcomeTitle')}</h1>
          <p class="ph-body cf-type-body cf-text-secondary">{t('onboarding.welcomeBody')}</p>
        </Stack>
        <FocusGroup orientation="horizontal" class="cf-row">
          <FocusButton
            label={t('onboarding.getStarted')}
            testId="onboarding-next"
            onSelect={() => router.push('profiles')}
          />
        </FocusGroup>
      </Stack>
    </div>
  );
}
