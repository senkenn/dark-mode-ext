import './style.css';

const ATTR = 'data-dark-mode-ext';
type Mode = 'off' | 'invert' | 'invert-canvas' | 'invert-under';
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

function decide(html: HTMLElement): Mode {
  const current = html.getAttribute(ATTR);
  const root = getComputedStyle(html);
  const body = document.body && getComputedStyle(document.body);
  const bodyBg = body && luminance(body.backgroundColor);
  // Each invert mode overrides one of html's background properties, so that one is not the page's own.
  const rootBg = current === 'invert-under' ? null : luminance(root.backgroundColor);
  const ownImage = current !== 'invert-canvas' && root.backgroundImage !== 'none';
  const invert: Mode = rootBg?.alpha === 255 ? 'invert' : ownImage ? 'invert-under' : 'invert-canvas';

  let dark: boolean;
  if (bodyBg && bodyBg.alpha >= 230) dark = bodyBg.lum < 0.2;
  else if (rootBg && rootBg.alpha >= 230) dark = rootBg.lum < 0.2;
  else dark = luminance((body ?? root).color).lum > 0.5;
  return dark ? 'off' : invert;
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
        if (r.type === 'attributes') return r.attributeName !== ATTR;
        if (r.type === 'characterData') return r.target.parentNode instanceof HTMLStyleElement;
        if (r.target === document || r.target === document.documentElement || isStyleNode(r.target)) return true;
        if (document.head?.contains(r.target)) return true;
        return [...r.addedNodes, ...r.removedNodes].some(containsStyle);
      });
      if (relevant) schedule();
    });

    const onRootChange = (e: Event) =>
      (e.target === document.documentElement || e.target === document.body) && schedule();
    const onLoad = (e: Event) => e.target instanceof Node && isStyleNode(e.target) && schedule();
    const listen = () => {
      for (const type of ['transitionend', 'transitioncancel', 'animationend']) {
        document.addEventListener(type, onRootChange, true);
      }
      document.addEventListener('load', onLoad, true);
    };

    let watchUntil = Infinity;
    let watching = false;
    const tick = () => {
      update();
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
      if (body) observer.observe(body, { attributes: true, childList: true, subtree: true, characterData: true });
    };

    const update = () => {
      const html = document.documentElement;
      if (!html) return;
      attach();
      const mode = decide(html);
      if (html.getAttribute(ATTR) === mode) return;
      html.setAttribute(ATTR, mode);
      for (const a of html.getAnimations({ subtree: true })) {
        if (a instanceof CSSTransition && ['filter', 'background-image'].includes(a.transitionProperty)) a.finish();
      }
    };

    let pending = false;
    const schedule = () => {
      if (pending) return;
      pending = true;
      requestAnimationFrame(() => {
        pending = false;
        update();
      });
    };

    document.documentElement.setAttribute(ATTR, 'invert-canvas');
    attach();
    matchMedia('(prefers-color-scheme: dark)').addEventListener('change', schedule);
  },
});
