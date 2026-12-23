// Small moves. Each paint() replaces the page, which would cut a CSS transition short, so this
// remembers what the last paint showed and starts, or carries on, the move into the new one.
// Every move is decoration: with reduced motion on, nothing here runs and nothing is lost.
export const HOP_MS = 420;
export const GUIDE_MS = 380;
export const TRACE_MS = 5200;

const calm = () => matchMedia('(prefers-reduced-motion:reduce)').matches;
const EASE = 'cubic-bezier(.77,0,.175,1)';

/**
 * How far into its move a thing is. `memo` keeps { key, at } per name; a new key restarts the clock.
 * Returns ms since the key changed, or null when it has settled. The first sight of a name is settled
 * unless `greet` is set, so opening a page doesn't set everything moving.
 */
export function elapsed(memo, name, key, now, ms, { greet = false } = {}) {
  const was = memo[name];
  if (!was || was.key !== key) memo[name] = { key, at: was || greet ? now : -Infinity, from: was?.key };
  const t = now - memo[name].at;
  return t < ms ? t : null;
}

const memo = {};
let pill = null; // where the white tab sits: { left, width }

/** Call just before the page is replaced. */
export function beforePaint(root) {
  const nav = root.querySelector('.tabs');
  return { scroll: nav?.scrollLeft ?? 0, guideFocus: document.activeElement?.dataset?.act === 'guide' };
}

/** Call right after. */
export function afterPaint(root, was) {
  const now = performance.now();
  if (was.guideFocus) root.querySelector('[data-act="guide"]')?.focus({ preventScroll: true });
  tabHop(root, was, now);
  if (calm()) return;
  guideTurn(root, now);
  trace(root, now);
  buttonSwap(root, now);
}

/** Selection hop: the white tab slides to the role you picked. */
function tabHop(root, was, now) {
  const nav = root.querySelector('.tabs');
  const on = nav?.querySelector('.tab.on');
  if (!on) return;
  // On a phone the tabs scroll sideways: keep the chosen one in view.
  nav.scrollLeft = was.scroll;
  const hidden = on.offsetLeft < nav.scrollLeft || on.offsetLeft + on.offsetWidth > nav.scrollLeft + nav.clientWidth;
  if (hidden) nav.scrollLeft = on.offsetLeft - (nav.clientWidth - on.offsetWidth) / 2;
  const to = { left: on.offsetLeft, width: on.offsetWidth };
  const t = elapsed(memo, 'tab', on.getAttribute('href'), now, HOP_MS);
  if (t === null || calm()) {
    pill = to;
    return;
  }
  memo.tab.start ??= pill ?? to;
  const from = memo.tab.start;
  const hop = document.createElement('i');
  hop.className = 'tab-hop';
  Object.assign(hop.style, { top: `${on.offsetTop}px`, height: `${on.offsetHeight}px`, width: `${to.width}px` });
  nav.append(hop);
  nav.classList.add('hopping');
  const place = (p, lift) => ({ transform: `translate(${p.left}px,${lift}px) scaleX(${p.width / to.width})` });
  const mid = { left: (from.left + to.left) / 2, width: (from.width + to.width) / 2 };
  const opts = { duration: HOP_MS, easing: EASE, fill: 'both' };
  const move = hop.animate([place(from, 0), place(mid, -5), place(to, 0)], opts);
  const ink = on.animate([{ color: '#DCE3FF' }, { color: '#DCE3FF', offset: 0.55 }, { color: '#16289A' }], opts);
  move.currentTime = ink.currentTime = t;
  move.onfinish = () => {
    hop.remove();
    nav.classList.remove('hopping');
    ink.cancel();
    pill = to;
  };
}

/** Plus to cross: the guide slides open and shut instead of jumping. */
function guideTurn(root, now) {
  const g = root.querySelector('.guide');
  if (!g) return;
  const open = g.classList.contains('open');
  const t = elapsed(memo, 'guide', open, now, GUIDE_MS);
  if (t === null) return;
  const body = g.querySelector('.g-b');
  const full = body.firstElementChild.offsetHeight;
  const opts = { duration: GUIDE_MS, easing: EASE };
  const shut = { height: '0px', visibility: 'visible' };
  const wide = { height: `${full}px`, visibility: 'visible' };
  const plus = { transform: 'rotate(0deg) scale(1)', background: 'rgba(255,255,255,.12)', color: '#fff' };
  const cross = { transform: 'rotate(135deg) scale(.86)', background: '#F3CF6E', color: '#10264A' };
  body.animate(open ? [shut, wide] : [wide, shut], opts).currentTime = t;
  g.querySelector('.g-plus').animate(open ? [plus, cross] : [cross, plus], opts).currentTime = t;
}

/** Tracing line: two laps round an order that is waiting on someone, when it's opened or it changes. */
function trace(root, now) {
  root.querySelectorAll('[data-trace]').forEach((el) => {
    const t = elapsed(memo, 'trace', el.dataset.trace, now, TRACE_MS, { greet: true });
    if (t === null) return;
    el.insertAdjacentHTML('beforeend', '<svg class="trace" aria-hidden="true"><rect x="0" y="0" width="100%" height="100%" rx="16" pathLength="1"/></svg>');
    el.lastElementChild.firstElementChild.style.animationDelay = `${-Math.round(t)}ms`;
  });
}

/** Tap to sealed: a signing button's words roll from the ask, to waiting, to done. */
function buttonSwap(root, now) {
  root.querySelectorAll('[data-stage]').forEach((el) => {
    const [name, stage] = el.dataset.stage.split(':');
    const t = elapsed(memo, `btn-${name}`, stage, now, 380);
    if (t === null) return;
    el.classList.add('swap');
    el.firstElementChild.style.animationDelay = `${-Math.round(t)}ms`;
  });
}
