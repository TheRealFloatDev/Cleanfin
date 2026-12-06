import { UiLabelsProvider, type UiLabels } from '@cleanfin/ui';
import { createMemo, type JSX } from 'solid-js';
import { useI18n } from '../i18n';

/** Feeds the app's translations into the ui package's built-in labels (keyboard, rails, cards). */
export function UiTexts(props: { children?: JSX.Element }): JSX.Element {
  const { t } = useI18n();
  const labels = createMemo<UiLabels>(() => ({
    watched: t('uiText.watched'),
    loading: t('uiText.loading'),
    railPrevious: t('uiText.previous'),
    railNext: t('uiText.next'),
    keyboard: {
      space: t('uiText.keyboard.space'),
      delete: t('uiText.keyboard.delete'),
      shift: t('uiText.keyboard.shift'),
      toSymbols: t('uiText.keyboard.toSymbols'),
      toLetters: t('uiText.keyboard.toLetters'),
      done: t('uiText.keyboard.done'),
    },
  }));
  return <UiLabelsProvider labels={labels}>{props.children}</UiLabelsProvider>;
}
