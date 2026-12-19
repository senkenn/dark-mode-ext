import './style.css';

const ATTR = 'data-dark-mode-ext';
// Separate attributes so that switching them invalidates only html's or body's own style, not the rules for their descendants.
const UNDER = 'data-dark-mode-ext-under';
const BODY_UNDER = 'data-dark-mode-ext-body';
const MEASURE = 'data-dark-mode-ext-measure';
const OWN_ATTRIBUTES = [ATTR, UNDER, BODY_UNDER, MEASURE];
const LOAD_WATCH_MS = 3000;
const STYLE_SOURCES: MutationObserverInit = {
  childList: true,
  subtree: true,
  characterData: true,
  characterDataOldValue: true,
  attributes: true,
  attributeOldValue: true,
  attributeFilter: ['media', 'disabled', 'href', 'rel', 'content', 'type'],
};
const MEASURES_PER_FRAME = 3;

// Computed colors keep their color space (e.g. oklch), so let a canvas convert them to sRGB.
const ctx = new OffscreenCanvas(1, 1).getContext('2d', { willReadFrequently: true })!;

type Color = { rgb: [number, number, number]; alpha: number; lum: number };

function parseColor(color: string): Color {
  ctx.clearRect(0, 0, 1, 1);
  ctx.fillStyle = color;
  ctx.fillRect(0, 0, 1, 1);
  const [r = 0, g = 0, b = 0, a = 0] = ctx.getImageData(0, 0, 1, 1).data;
  const lin = (c: number) => {
    const s = c / 255;
    return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
  };
  return { rgb: [r, g, b], alpha: a, lum: 0.2126 * lin(r) + 0.7152 * lin(g) + 0.0722 * lin(b) };
}

const overWhite = ({ rgb, alpha }: Color) =>
  `rgb(${rgb.map((c) => Math.round((c * alpha + 255 * (255 - alpha)) / 255)).join(', ')})`;

type Background = { bg: Color; image: boolean };
type Measured = { root: Background; body: Background | null; propagates: boolean; text: Color };

let switching = false;

function withoutTransitions(html: HTMLElement, change: () => void) {
  if (!switching) {
    switching = true;
    setTimeout(() => (switching = false));
  }
  const flush = () => {
    void getComputedStyle(html).backgroundColor;
    if (document.body) void getComputedStyle(document.body).backgroundColor;
  };
  flush();
  html.setAttribute(MEASURE, '');
  change();
  flush();
  html.removeAttribute(MEASURE);
}

const uncontained = (style: CSSStyleDeclaration) =>
  style.contain === 'none' && style.getPropertyValue('content-visibility') === 'visible';

// The underlays override the page's background colors, so lift them to read the page's own.
function measure(html: HTMLElement): Measured {
  const body = document.body;
  const read = (): Measured => {
    const root = getComputedStyle(html);
    const own = body && getComputedStyle(body);
    const background = (s: CSSStyleDeclaration) => ({
      bg: parseColor(s.backgroundColor),
      image: s.backgroundImage !== 'none',
    });
    return {
      root: background(root),
      body: own && background(own),
      propagates: own !== null && !['none', 'contents'].includes(own.display) && uncontained(own) && uncontained(root),
      text: parseColor((own ?? root).color),
    };
  };
  const under = html.hasAttribute(UNDER);
  const bodyUnder = body?.getAttribute(BODY_UNDER) ?? null;
  if (!under && bodyUnder === null) return read();
  let measured!: Measured;
  withoutTransitions(html, () => {
    html.removeAttribute(UNDER);
    body?.removeAttribute(BODY_UNDER);
    measured = read();
    if (under) html.setAttribute(UNDER, '');
    if (bodyUnder !== null) body!.setAttribute(BODY_UNDER, bodyUnder);
  });
  return measured;
}

type Decision = { mode: 'off' | 'invert'; under: boolean; bodyUnder: string | null };

function decide({ root, body, propagates, text }: Measured): Decision {
  let dark: boolean;
  if (body && body.bg.alpha >= 230) dark = body.bg.lum < 0.2;
  else if (root.bg.alpha >= 230) dark = root.bg.lum < 0.2;
  else dark = text.lum > 0.5;
  if (dark) return { mode: 'off', under: false, bodyUnder: null };

  // The root filter reaches html's own background and body's propagated one, but not the default canvas.
  if (root.bg.alpha === 255) return { mode: 'invert', under: false, bodyUnder: null };
  const propagated = root.bg.alpha === 0 && !root.image && propagates && body !== null;
  if (propagated && body.bg.alpha === 255) return { mode: 'invert', under: false, bodyUnder: null };
  if (propagated && (body.bg.alpha > 0 || body.image)) {
    return { mode: 'invert', under: false, bodyUnder: overWhite(body.bg) };
  }
  return { mode: 'invert', under: true, bodyUnder: null };
}

const isStyleNode = (n: Node) => n instanceof HTMLStyleElement || n instanceof HTMLLinkElement;
const containsStyle = (n: Node) =>
  isStyleNode(n) || (n instanceof Element && n.querySelector('style, link') !== null);

export default defineContentScript({
  matches: ['<all_urls>'],
  registration: 'runtime',
  main() {
    if (!(document.documentElement instanceof HTMLHtmlElement)) return;

    const styleTexts = new WeakMap<Node, string | null>();
    const relevant = (r: MutationRecord) => {
      if (r.type === 'attributes') {
        return (
          r.target === document.documentElement ||
          r.target === document.body ||
          isStyleNode(r.target) ||
          !!document.head?.contains(r.target)
        );
      }
      if (r.type === 'characterData') return r.target.parentNode instanceof HTMLStyleElement;
      if (r.target === document || r.target === document.documentElement || isStyleNode(r.target)) return true;
      if (document.head?.contains(r.target)) return true;
      return [...r.addedNodes, ...r.removedNodes].some(containsStyle);
    };
    const changed = (r: MutationRecord) => {
      if (r.type === 'attributes') return r.oldValue !== (r.target as Element).getAttribute(r.attributeName!);
      if (r.type === 'characterData') {
        const style = r.target.parentNode;
        if (style instanceof HTMLStyleElement) styleTexts.set(style, style.textContent);
        return r.oldValue !== r.target.textContent;
      }
      if (!(r.target instanceof HTMLStyleElement)) return true;
      const text = r.target.textContent;
      if (styleTexts.get(r.target) === text) return false;
      styleTexts.set(r.target, text);
      return true;
    };

    let restoredInFrame = false;
    let restoreDeferred = false;
    const restore = () => {
      if (applied()) return;
      if (!restoredInFrame) {
        restoredInFrame = true;
        requestAnimationFrame(() => (restoredInFrame = false));
        update(false);
      } else if (!restoreDeferred) {
        restoreDeferred = true;
        requestAnimationFrame(() => {
          restoreDeferred = false;
          restore();
        });
      }
    };
    const onMutations = (records: MutationRecord[]) => {
      let remeasure = false;
      let ownChanged = false;
      for (const r of records) {
        if (!changed(r)) continue;
        if (r.type === 'attributes' && OWN_ATTRIBUTES.includes(r.attributeName!)) ownChanged = true;
        else if (relevant(r)) remeasure = true;
      }
      if (remeasure) update(!switching);
      else if (ownChanged) restore();
    };
    const observer = new MutationObserver(onMutations);
    const htmlObserver = new MutationObserver(onMutations);
    const bodyObserver = new MutationObserver(onMutations);

    let measureScheduled = false;
    const measureBeforePaint = () => {
      if (measureScheduled) return;
      measureScheduled = true;
      requestAnimationFrame(() => {
        measureScheduled = false;
        update(true);
      });
    };
    const onRootChange = (e: Event) =>
      (e.target === document.documentElement || e.target === document.body) && measureBeforePaint();
    const onLoad = (e: Event) => {
      const t = e.target;
      const imports =
        t instanceof HTMLStyleElement && [...(t.sheet?.cssRules ?? [])].some((r) => r instanceof CSSImportRule);
      if (t instanceof HTMLLinkElement || imports) measureBeforePaint();
    };
    const listen = () => {
      for (const type of ['transitionend', 'transitioncancel', 'animationend']) {
        document.addEventListener(type, onRootChange, true);
      }
      document.addEventListener('load', onLoad, true);
      document.addEventListener('change', measureBeforePaint, true);
      window.addEventListener('resize', measureBeforePaint);
    };

    let watchUntil = Infinity;
    let watching = false;
    const tick = () => {
      update(true);
      if (watchUntil === Infinity && document.readyState !== 'loading') {
        watchUntil = performance.now() + LOAD_WATCH_MS;
      }
      if (performance.now() < watchUntil) requestAnimationFrame(tick);
      else watching = false;
    };
    const watchLoad = () => {
      watchUntil = Infinity;
      if (watching) return;
      watching = true;
      requestAnimationFrame(tick);
    };

    let observedHtml: HTMLElement | null = null;
    let observedBody: HTMLElement | null = null;
    const attach = () => {
      const { documentElement, body } = document;
      const replaced = observedHtml !== documentElement || observedBody !== body;
      if (observedHtml !== documentElement) {
        observedHtml = documentElement;
        listen();
        watchLoad();
        observer.disconnect();
        htmlObserver.disconnect();
        observer.observe(document, { childList: true });
        observer.observe(documentElement, STYLE_SOURCES);
        htmlObserver.observe(documentElement, { attributes: true, attributeOldValue: true });
      }
      if (observedBody !== body) {
        observedBody = body;
        bodyObserver.disconnect();
        if (body) bodyObserver.observe(body, { attributes: true, attributeOldValue: true });
      }
      return replaced;
    };

    let measured: Measured | null = null;
    let decided: Decision | null = null;
    const applied = () => {
      const { documentElement: html, body } = document;
      return (
        decided === null ||
        (html.getAttribute(ATTR) === decided.mode &&
          html.hasAttribute(UNDER) === decided.under &&
          (body?.getAttribute(BODY_UNDER) ?? null) === (body ? decided.bodyUnder : null))
      );
    };
    let measuresInFrame = 0;
    let deferred = false;
    const update = (remeasure: boolean) => {
      const html = document.documentElement;
      if (!html) return;
      const replaced = attach();
      if (replaced || remeasure || !measured) {
        if (measuresInFrame++ === 0) requestAnimationFrame(() => (measuresInFrame = 0));
        if (measuresInFrame <= MEASURES_PER_FRAME || !measured) measured = measure(html);
        else if (!deferred) {
          deferred = true;
          requestAnimationFrame(() => {
            deferred = false;
            update(true);
          });
        }
      }
      const decision = decide(measured!);
      decided = decision;
      const body = document.body;
      if (
        html.hasAttribute(UNDER) !== decision.under ||
        (body && body.getAttribute(BODY_UNDER) !== decision.bodyUnder)
      ) {
        withoutTransitions(html, () => {
          html.toggleAttribute(UNDER, decision.under);
          if (decision.bodyUnder === null) body?.removeAttribute(BODY_UNDER);
          else body?.setAttribute(BODY_UNDER, decision.bodyUnder);
        });
      }
      if (html.getAttribute(ATTR) === decision.mode) return;
      html.setAttribute(ATTR, decision.mode);
      for (const a of html.getAnimations({ subtree: true })) {
        if (a instanceof CSSTransition && ['filter', 'background-color'].includes(a.transitionProperty)) a.finish();
      }
    };

    document.documentElement.setAttribute(ATTR, 'invert');
    document.documentElement.setAttribute(UNDER, '');
    attach();
    matchMedia('(prefers-color-scheme: dark)').addEventListener('change', measureBeforePaint);
    window.navigation.addEventListener('currententrychange', measureBeforePaint);
  },
});
