import './style.css';

const ATTR = 'data-dark-mode-ext';
// Separate attributes so that switching them invalidates only html's own style, not the rules for its descendants.
const UNDER = 'data-dark-mode-ext-under';
const MEASURE = 'data-dark-mode-ext-measure';
const OWN_ATTRIBUTES = [ATTR, UNDER, MEASURE];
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

function luminance(color: string): { lum: number; alpha: number } {
  ctx.clearRect(0, 0, 1, 1);
  ctx.fillStyle = color;
  ctx.fillRect(0, 0, 1, 1);
  const [r = 0, g = 0, b = 0, a = 0] = ctx.getImageData(0, 0, 1, 1).data;
  const lin = (c: number) => {
    const s = c / 255;
    return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
  };
  return { lum: 0.2126 * lin(r) + 0.7152 * lin(g) + 0.0722 * lin(b), alpha: a };
}

type Root = { bg: { lum: number; alpha: number }; image: boolean };

let switching = false;

function withoutTransitions(html: HTMLElement, change: () => void) {
  if (!switching) {
    switching = true;
    setTimeout(() => (switching = false));
  }
  void getComputedStyle(html).backgroundColor;
  html.setAttribute(MEASURE, '');
  change();
  void getComputedStyle(html).backgroundColor;
  html.removeAttribute(MEASURE);
}

// The underlay overrides html's background color, so lift it to read the page's own.
function readRoot(html: HTMLElement): Root {
  const read = (): Root => {
    const style = getComputedStyle(html);
    return { bg: luminance(style.backgroundColor), image: style.backgroundImage !== 'none' };
  };
  if (!html.hasAttribute(UNDER)) return read();
  let root!: Root;
  withoutTransitions(html, () => {
    html.removeAttribute(UNDER);
    root = read();
    html.setAttribute(UNDER, '');
  });
  return root;
}

const uncontained = (style: CSSStyleDeclaration) =>
  style.contain === 'none' && style.getPropertyValue('content-visibility') === 'visible';

function decide(html: HTMLElement, root: Root): { dark: boolean; under: boolean } {
  const body = document.body && getComputedStyle(document.body);
  const bodyBg = body && luminance(body.backgroundColor);
  const bodyImage = body !== null && body.backgroundImage !== 'none';

  // The root filter reaches html's own background and body's propagated one, but not the default canvas.
  const propagates =
    body !== null &&
    !['none', 'contents'].includes(body.display) &&
    uncontained(body) &&
    uncontained(getComputedStyle(html));
  const bodyCovers = propagates && (bodyBg?.alpha === 255 || bodyImage);
  const under = !(root.bg.alpha === 255 || (root.bg.alpha === 0 && !root.image && bodyCovers));

  let dark: boolean;
  if (bodyBg && bodyBg.alpha >= 230) dark = bodyBg.lum < 0.2;
  else if (root.bg.alpha >= 230) dark = root.bg.lum < 0.2;
  else dark = luminance((body ?? getComputedStyle(html)).color).lum > 0.5;
  return { dark, under };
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
        return r.target === document.documentElement || isStyleNode(r.target) || !!document.head?.contains(r.target);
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
    const onMutations = (records: MutationRecord[]) => {
      let measure = false;
      let ownChanged = false;
      for (const r of records) {
        if (!changed(r)) continue;
        if (r.type === 'attributes' && OWN_ATTRIBUTES.includes(r.attributeName!)) ownChanged = true;
        else if (relevant(r)) measure = true;
      }
      if (measure) update(!switching);
      else if (ownChanged && !applied(document.documentElement) && !restoredInFrame) {
        restoredInFrame = true;
        requestAnimationFrame(() => (restoredInFrame = false));
        update(false);
      }
    };
    const observer = new MutationObserver(onMutations);
    const htmlObserver = new MutationObserver(onMutations);
    // body's attributes cannot change html's own background, so they skip the measurement.
    const bodyObserver = new MutationObserver(() => update(false));

    const onRootChange = (e: Event) => {
      if (e.target === document.documentElement) update(true);
      else if (e.target === document.body) update(false);
    };
    const onLoad = (e: Event) => {
      const t = e.target;
      const imports =
        t instanceof HTMLStyleElement && [...(t.sheet?.cssRules ?? [])].some((r) => r instanceof CSSImportRule);
      if (t instanceof HTMLLinkElement || imports) update(true);
    };
    const listen = () => {
      for (const type of ['transitionend', 'transitioncancel', 'animationend']) {
        document.addEventListener(type, onRootChange, true);
      }
      document.addEventListener('load', onLoad, true);
      document.addEventListener('change', () => update(true), true);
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
        if (body) bodyObserver.observe(body, { attributes: true });
      }
    };

    let root: Root | null = null;
    let decided: { mode: string; under: boolean } | null = null;
    const applied = (html: HTMLElement) =>
      decided === null || (html.getAttribute(ATTR) === decided.mode && html.hasAttribute(UNDER) === decided.under);
    let measuresInFrame = 0;
    let deferred = false;
    const update = (measure: boolean) => {
      const html = document.documentElement;
      if (!html) return;
      attach();
      if (measure || !root) {
        if (measuresInFrame++ === 0) requestAnimationFrame(() => (measuresInFrame = 0));
        if (measuresInFrame <= MEASURES_PER_FRAME || !root) root = readRoot(html);
        else if (!deferred) {
          deferred = true;
          requestAnimationFrame(() => {
            deferred = false;
            update(true);
          });
        }
      }
      const { dark, under } = decide(html, root!);
      const mode = dark ? 'off' : 'invert';
      decided = { mode, under };
      if (html.hasAttribute(UNDER) !== under) withoutTransitions(html, () => html.toggleAttribute(UNDER, under));
      if (html.getAttribute(ATTR) === mode) return;
      html.setAttribute(ATTR, mode);
      for (const a of html.getAnimations({ subtree: true })) {
        if (a instanceof CSSTransition && ['filter', 'background-color'].includes(a.transitionProperty)) a.finish();
      }
    };

    document.documentElement.setAttribute(ATTR, 'invert');
    document.documentElement.setAttribute(UNDER, '');
    attach();
    matchMedia('(prefers-color-scheme: dark)').addEventListener('change', () => update(true));
  },
});
