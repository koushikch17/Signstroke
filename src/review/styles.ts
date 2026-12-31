import { COLORS as c } from './colors.ts';

/** For a constructable style sheet: the page policy allows no inline styles. The layouts follow the size of the root, not the window. */
export const CSS = `
:host { display: block; }
* { box-sizing: border-box; margin: 0; }
[hidden] { display: none !important; }
.frame { container: review / size; height: 100%; background: ${c.window}; color: ${c.text}; font: 15px/22px "Segoe UI Variable Text", "Segoe UI", system-ui, sans-serif; overflow-wrap: anywhere; }
.page { display: grid; grid-template-rows: minmax(0, 1fr) 68px; height: 100%; }
.main { display: grid; grid-template-columns: 352px minmax(0, 1fr); gap: 20px; padding: 16px 16px 12px; min-height: 0; }

.words { grid-area: 1 / 2; display: flex; flex-direction: column; min-height: 0; margin: -6px; padding: 6px; overflow-y: auto; }
.words > * { flex: none; }
h1 { font-size: 20px; line-height: 26px; font-weight: 600; }
.line { margin-top: 4px; }
.small { color: ${c.label}; font-size: 13px; line-height: 18px; }
.recorded { margin-top: 4px; }
.label { display: block; margin-top: 12px; font-weight: 600; }
.words > .english { flex: 0 1 auto; margin-top: 4px; min-height: 62px; padding: 8px 12px; overflow-y: auto; border: 1px solid ${c.border}; border-radius: 6px; background: ${c.white}; color: ${c.text}; font: inherit; font-size: 18px; line-height: 28px; white-space: pre-wrap; }
textarea.english { display: block; width: 100%; resize: none; field-sizing: content; }
.target { margin-top: 8px; }
.target b { font-weight: 600; }
.result { display: flex; align-items: center; gap: 12px; margin-top: 8px; }
.result p { flex: 1; font-weight: 600; }
.face { margin-top: auto; padding-top: 8px; }

/* The current phrase. No padding: the words must not move when it does. One line high, so it never covers an underline in the line above. */
.now { background: linear-gradient(${c.now} 0 0) 0 100% / 100% 1lh no-repeat; -webkit-box-decoration-break: clone; box-decoration-break: clone; }
.caption .now { background-image: linear-gradient(${c.captionNow} 0 0); }
mark { background: ${c.mark}; color: inherit; font-weight: 700; text-decoration: underline 3px ${c.markLine}; text-underline-offset: 4px; text-decoration-skip-ink: none; }
.caption mark { background: none; color: ${c.captionMark}; text-decoration-color: ${c.captionMark}; }

.show { grid-area: 1 / 1; width: 352px; }
.picture { border-radius: 8px; overflow: hidden; background: ${c.stage}; color: ${c.white}; }
.stage { position: relative; aspect-ratio: 4 / 3; display: grid; place-items: center; }
.message { padding: 16px; max-width: 288px; text-align: center; }
.caption { display: flex; height: 80px; padding: 0 12px; overflow-y: auto; }
.caption p { margin: auto; text-align: center; font-weight: 600; font-size: 28px; line-height: 34px; }
.caption.s24 p { font-size: 24px; line-height: 30px; }
.caption.s20 p { font-size: 20px; line-height: 26px; }
.player { display: flex; gap: 8px; margin-top: 8px; }
.player button { flex: 1 1 auto; padding: 0 8px; }
.player .play { flex: 0 0 75px; }

.bar { display: flex; align-items: center; gap: 8px; padding: 0 16px; background: ${c.window}; }
.bar .edge { margin-left: auto; }
button { height: 44px; padding: 0 16px; border: 1px solid ${c.border}; border-radius: 6px; background: ${c.white}; color: ${c.text}; font: 600 14px/20px "Segoe UI Variable Text", "Segoe UI", system-ui, sans-serif; white-space: nowrap; }
button:hover { border-color: ${c.text}; }
button[aria-pressed="true"] { background: ${c.now}; border-color: ${c.action}; box-shadow: inset 0 0 0 1px ${c.action}; }
button.main-action { background: ${c.action}; border-color: ${c.action}; color: ${c.white}; }
button.main-action:hover { background: ${c.actionHover}; border-color: ${c.actionHover}; }
button.wide { min-width: 112px; }
button:disabled { background: ${c.window}; border-color: ${c.border}; color: ${c.label}; }
h1:focus-visible { outline: none; }
:focus-visible { outline: 3px solid ${c.action}; outline-offset: 2px; }
.caption:focus-visible { outline-color: ${c.white}; outline-offset: -4px; }

/* Short. Used up to 479, the first height where the full layout fits. */
@container review (height < 480px) {
  .page { grid-template-rows: minmax(0, 1fr) 60px; }
  .main { grid-template-columns: 288px minmax(0, 1fr); padding: 12px 16px 4px; }
  .show { width: 288px; }
  .player button { padding: 0 6px; font-size: 13px; }
  .player .play { flex-basis: 60px; }
}
/* Stacked: words first, then hands. The page scrolls and the bar stays. */
@container review (width < 640px) or (height < 424px) {
  .page { display: block; overflow-y: auto; scroll-padding: 16px 0 76px; }
  .main { display: block; padding: 16px; }
  .words { display: block; margin: 0; padding: 0; overflow: visible; }
  .words > .english { overflow-y: visible; }
  .face { margin-top: 4px; padding: 0; }
  .show { width: 100%; max-width: 480px; margin-top: 24px; }
  .player button { padding: 0 8px; font-size: 14px; }
  .player .play { flex-basis: 75px; }
  .bar { position: sticky; bottom: 0; min-height: 60px; padding: 8px 16px; }
}
@container review (height < 424px) { .show { max-width: 288px; } .player button { padding: 0 6px; font-size: 13px; } .player .play { flex-basis: 60px; } }
@container review (width < 460px) {
  .page { scroll-padding-bottom: 128px; }
  .bar { display: grid; grid-template-columns: 1fr 1fr; }
  .bar .edge { margin-left: 0; }
  .bar button { padding: 0 8px; }
  .player { flex-wrap: wrap; }
}
@media (forced-colors: active) {
  .picture { border: 1px solid CanvasText; }
  .now, .caption .now { background: none; outline: 1px solid CanvasText; }
  mark { background: Mark; color: MarkText; text-decoration-color: MarkText; }
  .caption mark { background: none; color: CanvasText; text-decoration-color: CanvasText; } /* a background would hide the underline above it */
  button.main-action { border-width: 3px; }
  button[aria-pressed="true"] { background: Highlight; color: HighlightText; forced-color-adjust: none; }
  button:disabled { border-color: GrayText; color: GrayText; }
  :focus-visible, .caption:focus-visible { outline-color: Highlight; }
}
`;
