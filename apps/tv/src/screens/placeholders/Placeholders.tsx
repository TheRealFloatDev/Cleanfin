import { FocusGroup } from '@cleanfin/focus';
import { Button, ButtonRow, IconBack, IconPlay } from '@cleanfin/ui';
import { Show, type JSX } from 'solid-js';
import { useI18n } from '../../i18n';
import { useRouter, type ScreenProps } from '../../router';
import { TopNav, type NavKey } from '../../shell/TopNav';
import type { ScreenParams } from '../params';
import './placeholders.css';

/*
 * Simple stand-ins for screens other packages build later (player, library
 * grid, search, settings). They keep navigation complete: the main sections
 * have the top bar, the player returns with Back.
 */

function SectionPlaceholder(props: { active: NavKey; title: string; testId: string }): JSX.Element {
  const { t } = useI18n();
  return (
    <div class="ph-section" data-testid={props.testId}>
      <FocusGroup orientation="vertical" class="ph-section__focus">
        <TopNav active={props.active} />
      </FocusGroup>
      <div class="ph-section__body">
        <h1 class="ph-section__title">{props.title}</h1>
        <p class="ph-section__hint">{t('nav.comingSoon')}</p>
      </div>
    </div>
  );
}

export function LibraryScreen(props: ScreenProps<ScreenParams['library']>): JSX.Element {
  const { t } = useI18n();
  return (
    <SectionPlaceholder
      active={props.params.kind}
      title={props.params.kind === 'movies' ? t('nav.movies') : t('nav.shows')}
      testId={`screen-library-${props.params.kind}`}
    />
  );
}

export function SearchScreen(): JSX.Element {
  const { t } = useI18n();
  return <SectionPlaceholder active="search" title={t('nav.search')} testId="screen-search" />;
}

export function SettingsScreen(): JSX.Element {
  const { t } = useI18n();
  return (
    <SectionPlaceholder active="settings" title={t('nav.settings')} testId="screen-settings" />
  );
}

/** Player stand-in: title, "player coming soon", Back returns. */
export function PlayerScreen(props: ScreenProps<ScreenParams['player']>): JSX.Element {
  const { t, formatClock } = useI18n();
  const router = useRouter();
  return (
    <div class="ph-player" data-testid="screen-player">
      <div class="ph-player__body">
        <IconPlay size={72} class="ph-player__icon" />
        <h1 class="ph-player__title">{props.params.title ?? props.params.itemId}</h1>
        <p class="ph-player__hint">
          {t('media.playerComingSoon')}
          <Show when={props.params.startSeconds}>{(start) => <> · {formatClock(start())}</>}</Show>
          <Show when={props.params.trailer}> · {t('details.trailer')}</Show>
        </p>
        <ButtonRow class="ph-player__actions" align="center">
          <Button
            id="player-back"
            label={t('common.back')}
            icon={IconBack}
            onSelect={() => {
              router.back();
            }}
          />
        </ButtonRow>
      </div>
    </div>
  );
}
