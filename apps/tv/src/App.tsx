import type { JSX } from 'solid-js';
import { Stage } from './Stage';

export function App(): JSX.Element {
  return (
    <Stage>
      <div class="splash">
        <h1 class="splash__title">Cleanfin</h1>
      </div>
    </Stage>
  );
}
