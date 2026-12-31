import './style.css';
import { WORDS } from '../../../contracts/words.ts';
import { root } from '../root.ts';

// Starter only. S2 builds the pill here: capture, live hands, notices.
root().textContent = WORDS.pill.preparing;
document.documentElement.dataset.ready = 'yes';
