import { FocusGroup } from '@cleanfin/focus';
import type { JSX } from 'solid-js';
import { useI18n } from '../../i18n';
import type { ScreenProps } from '../../router';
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
