import '@cleanfin/ui/styles.css';
import './global.css';
import { render } from 'solid-js/web';
import { App } from './App';
import { bootstrap } from './bootstrap';

const root = document.getElementById('root');
if (!root) throw new Error('#root missing');

bootstrap().then(
  (services) => {
    render(() => <App services={services} />, root);
  },
  (error: unknown) => {
    console.error('[cleanfin] startup failed', error);
    root.textContent = 'Cleanfin could not start.';
  },
);
