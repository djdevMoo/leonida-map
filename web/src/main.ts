import './style.css';
import { startApp } from './app.ts';

const root = document.getElementById('app')!;
// Let the HTML shell (search bar, credit) paint before the heavy work starts: pins decode and MapLibre's start-up
// would otherwise hold the first frame back.
const afterPaint = () => new Promise<void>((done) => requestAnimationFrame(() => setTimeout(done, 0)));
afterPaint()
  .then(() => startApp(root))
  .catch((err: unknown) => {
    console.error(err);
    const msg = document.createElement('p');
    msg.className = 'fatal';
    msg.textContent = `The map couldn't start: ${err instanceof Error ? err.message : String(err)}`;
    root.append(msg);
  });
