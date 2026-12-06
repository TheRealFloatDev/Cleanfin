import { render } from 'solid-js/web';
import { App } from './App';
import './global.css';

const root = document.getElementById('root');
if (!root) throw new Error('#root missing');
render(() => <App />, root);
