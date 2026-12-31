import type { ReviewProps } from '../../contracts/types.ts';
import { WORDS } from '../../contracts/words.ts';
import { cleanText } from '../gate/index.ts';

/** Starter only: the full English and three buttons. S3 builds the real review. Returns unmount. */
export function mountReview(root: HTMLElement, props: ReviewProps): () => void {
  const text = cleanText(props.translation.text);
  const heading = document.createElement('h1'), line = document.createElement('p'), english = document.createElement('p'), result = document.createElement('p');
  heading.textContent = WORDS.review.heading; heading.tabIndex = -1;
  line.textContent = props.decision.line; english.textContent = text;
  const button = (label: string, run: () => void): HTMLButtonElement => { const b = document.createElement('button'); b.textContent = label; b.addEventListener('click', run); return b; };
  const type = button(WORDS.review.type, () => {
    type.disabled = true;
    void props.onType(text).then(r => { if (r !== 'ok') { type.disabled = false; result.textContent = r === 'partial' ? WORDS.notice.partial : WORDS.notice.notTyped; } });
  });
  root.replaceChildren(heading, line, english, result, button(WORDS.review.discard, () => props.onDiscard()), button(WORDS.review.again, () => props.onAgain()), type);
  heading.focus();
  return () => root.replaceChildren();
}
