export function root(): HTMLElement {
  const el = document.getElementById('root');
  if (!el) throw new Error('page has no root');
  return el;
}
