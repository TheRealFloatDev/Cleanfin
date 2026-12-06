import { render } from 'solid-js/web';
import '../styles/index.css';
import './preview.css';
import { App } from './App';

const root = document.getElementById('root');
if (!root) throw new Error('#root missing');
render(() => <App />, root);
