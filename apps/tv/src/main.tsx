import '@cleanfin/ui/styles.css';
import './global.css';
import { render } from 'solid-js/web';
import { App } from './App';
import { bootstrap } from './bootstrap';
import { applyDevProfile } from './dev/dev-profile';
import { showStartupError, startupLanguage } from './shell/StartupError';

const root = document.getElementById('root');
if (!root) throw new Error('#root missing');

bootstrap().then(
  (services) => {
    render(() => <App services={services} />, root);
    // DEV only (folded away in production): a profile injected by the browser
    // check is activated after the start screen, like picking it on "Who's watching?".
    if (import.meta.env.DEV) applyDevProfile(services.profileStore);
  },
  (error: unknown) => {
    console.error('[cleanfin] startup failed', error);
    showStartupError(root, { language: startupLanguage(navigator.languages) });
  },
);
