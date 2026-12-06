import { FocusGroup } from '@cleanfin/focus';
import { radius, Stack } from '@cleanfin/ui';
import type { JSX } from 'solid-js';
import { useI18n } from '../i18n';
import { useRouter } from '../router';
import { FocusButton } from '../shell/FocusButton';
import './placeholder.css';

/**
 * Placeholder: "Who's watching?". The button opens the home placeholder with a
 * shared-element transition from the poster tile (exercises the router).
 */
export function ProfilesScreen(): JSX.Element {
  const { t } = useI18n();
  const router = useRouter();
  let tile!: HTMLDivElement;
  return (
    <div class="ph-screen" data-testid="screen-profiles">
      <Stack gap={7} align="center">
        <h1 class="cf-type-title1">{t('profiles.title')}</h1>
        <div ref={tile} class="ph-tile" data-testid="profiles-tile" />
        <FocusGroup orientation="horizontal" class="cf-row">
          <FocusButton
            label={t('common.continue')}
            testId="profiles-next"
            onSelect={() =>
              router.push('home', undefined, {
                sharedElement: { name: 'hero', source: tile, radius: radius.m },
              })
            }
          />
        </FocusGroup>
      </Stack>
    </div>
  );
}
