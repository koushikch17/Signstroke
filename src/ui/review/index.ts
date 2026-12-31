import './style.css';
import { mountReview } from '../../review/index.ts';
import { root } from '../root.ts';

// The review window's host page. S2 owns this file, S3 owns mountReview.
const api = window.signstroke;
let unmount: (() => void) | undefined;
api.on('review:open', ({ id, ...m }) => {
  unmount?.();
  unmount = mountReview(root(), {
    ...m,
    onType: text => api.call('review:type', { id, text }),
    onCopy: text => { void api.call('review:copy', { id, text }); },
    onAgain: () => { void api.call('review:again', { id }); },
    onDiscard: () => { void api.call('review:discard', { id }); },
  });
});
document.documentElement.dataset.ready = 'yes';
