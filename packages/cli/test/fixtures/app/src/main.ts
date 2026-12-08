import { protectedValue } from './features/licensing/secret.ts';
import { plainValue } from './features/plain/visible.ts';
import { untouchedValue } from './features/untouched/note.ts';

const app = document.querySelector('#app');

if (app !== null) {
  app.textContent = `${protectedValue()} ${plainValue()} ${untouchedValue()}`;
}
