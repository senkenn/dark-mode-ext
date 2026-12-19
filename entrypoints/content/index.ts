import './style.css';

const ATTR = 'data-dark-mode-ext';
// Separate attributes so that switching them invalidates only html's own style, not the rules for its descendants.
const UNDER = 'data-dark-mode-ext-under';
const MEASURE = 'data-dark-mode-ext-measure';
const OWN_ATTRIBUTES = [ATTR, UNDER, MEASURE];
const LOAD_WATCH_MS = 3000;
const HEAD_ATTRIBUTES = ['media', 'disabled', 'href', 'rel', 'content', 'type'];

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

// The underlay overrides html's background color, so lift it to read the page's own, with transitions off.
function readRoot(html: HTMLElement): Root {
  const under = html.hasAttribute(UNDER);
  if (under) {
    html.setAttribute(MEASURE, '');
    html.removeAttribute(UNDER);
  }
  const style = getComputedStyle(html);
  const root = { bg: luminance(style.backgroundColor), image: style.backgroundImage !== 'none' };
  if (under) {
    html.setAttribute(UNDER, '');
    void style.backgroundColor;
    html.removeAttribute(MEASURE);
  }
  return root;
}

function decide(html: HTMLElement, root: Root): { dark: boolean; under: boolean } {
  const body = document.body && getComputedStyle(document.body);
  const bodyBg = body && luminance(body.backgroundColor);
  const bodyImage = body !== null && body.backgroundImage !== 'none';

  // The root filter reaches html's own background and body's propagated one, but not the default canvas.
  const bodyCovers = bodyBg?.alpha === 255 || bodyImage;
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

    const observer = new MutationObserver((records) => {
      const relevant = records.some((r) => {
        if (r.type === 'attributes') return !OWN_ATTRIBUTES.includes(r.attributeName!);
        if (r.type === 'characterData') return r.target.parentNode instanceof HTMLStyleElement;
        if (r.target === document || r.target === document.documentElement || isStyleNode(r.target)) return true;
        if (document.head?.contains(r.target)) return true;
        return [...r.addedNodes, ...r.removedNodes].some(containsStyle);
      });
      if (relevant) update(true);
    });
    // body's attributes cannot change html's own background, so they skip the measurement.
    const bodyObserver = new MutationObserver(() => update(false));

    const onRootChange = (e: Event) => {
      if (e.target === document.documentElement) update(true);
      else if (e.target === document.body) update(false);
    };
    const onLoad = (e: Event) => e.target instanceof Node && isStyleNode(e.target) && update(true);
    const listen = () => {
      for (const type of ['transitionend', 'transitioncancel', 'animationend']) {
        document.addEventListener(type, onRootChange, true);
      }
      document.addEventListener('load', onLoad, true);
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

    let observed: (HTMLElement | null)[] = [];
    const attach = () => {
      const { documentElement, head, body } = document;
      if (observed[0] === documentElement && observed[1] === head && observed[2] === body) return;
      if (observed[0] !== documentElement) {
        listen();
        watchLoad();
      }
      observed = [documentElement, head, body];
      observer.disconnect();
      bodyObserver.disconnect();
      observer.observe(document, { childList: true });
      observer.observe(documentElement, { attributes: true, childList: true });
      if (head) {
        observer.observe(head, {
          childList: true,
          subtree: true,
          characterData: true,
          attributes: true,
          attributeFilter: HEAD_ATTRIBUTES,
        });
      }
      if (body) {
        observer.observe(body, { childList: true, subtree: true, characterData: true });
        bodyObserver.observe(body, { attributes: true });
      }
    };

    let root: Root | null = null;
    const update = (measure: boolean) => {
      const html = document.documentElement;
      if (!html) return;
      attach();
      if (measure || !root) root = readRoot(html);
      const { dark, under } = decide(html, root);
      const mode = dark ? 'off' : 'invert';
      if (html.hasAttribute(UNDER) !== under) html.toggleAttribute(UNDER, under);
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
