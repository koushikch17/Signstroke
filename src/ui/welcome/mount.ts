import type { WelcomeProps } from '../../../contracts/types.ts';
import { WORDS } from '../../../contracts/words.ts';

/** Starter only: the consent words and two buttons. S4 builds the real screen. Returns unmount. */
export function mountWelcome(root: HTMLElement, props: WelcomeProps): () => void {
  const heading = document.createElement('h1'), text = document.createElement('p'), agree = document.createElement('button'), notNow = document.createElement('button');
  heading.textContent = WORDS.welcome.heading; heading.tabIndex = -1;
  text.textContent = WORDS.welcome.consent;
  agree.textContent = WORDS.welcome.agree; agree.addEventListener('click', () => props.onAgree());
  notNow.textContent = WORDS.welcome.notNow; notNow.addEventListener('click', () => props.onNotNow());
  root.replaceChildren(heading, text, agree, notNow);
  heading.focus();
  return () => root.replaceChildren();
}
