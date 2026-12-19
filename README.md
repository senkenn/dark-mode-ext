# Dark Mode Ext

A browser extension that darkens the pages your browser's dark mode leaves light.

- **Sites with their own dark mode are left alone.** Set your browser (or OS) appearance to dark; sites that support `prefers-color-scheme` turn dark by themselves, and the extension only inverts pages that stay light.
- **No white flash.** The page is inverted from `document_start`, and while it loads the extension re-checks the page's own colors before every frame, so neither a white page nor an inverted dark page is ever painted.
- **Excluded domains.** Excluding `example.com` also excludes every subdomain. Excluded sites never get the content script at all.

## How a page is judged

1. The opaque background color of `body`, then of `html`: dark if its relative luminance is below 0.2.
2. Without either, the text color: light default text means the page opted into a dark color scheme.

Light pages are inverted with `filter: invert(1) hue-rotate(180deg)` on `html`; images, videos, canvases and iframes are inverted back.

Known limitations:

- CSS background images on light pages are inverted.
- A page whose dark background is set only on a wrapper element inside `body` is judged light and inverted.
- Iframes keep their original look, so a light iframe stays light on an inverted page.
- Inside an inverted modal dialog, popover or fullscreen element, `position: fixed` is relative to that element instead of the viewport, because a filter makes the element the containing block.
- Theme switches made only through the CSS object model after the page has loaded (`insertRule`, `adoptedStyleSheets`, a `<style>` element's `disabled` property) are not followed until the next change the extension can see. The same goes for a checkbox checked by a script, since no event fires, and for html or body styles that depend through `:has()` on a descendant's class or attribute.
- While `html` itself has an opacity below 1 (for example a page that fades in from `html { opacity: 0 }`), the browser's white default canvas shows through. Only `color-scheme` changes that canvas, and it also changes the page's default text and form colors.

## Development

```sh
pnpm install
pnpm dev          # Chrome with the extension and hot reload
pnpm build        # .output/chrome-mv3
pnpm test:e2e     # builds, then runs Playwright against the built extension
```

Install a build by loading `.output/chrome-mv3` from `chrome://extensions` with Developer mode on. It needs Chrome 133 or later, which reads colors from attributes in CSS (`attr()` with `type(<color>)`).

### Comparing white flashes on Google search

`scripts/compare-flash.mjs` records every frame while it opens Google results from a dark page, searches again from the box and goes back, and counts frames that are at least 40% white. It opens a visible Chromium, because Google sends automated browsers to a check you answer by hand; the answer is kept in `.compare-flash-profile` for later runs.

```sh
pnpm build
curl -L -o /tmp/darkreader.zip https://github.com/darkreader/darkreader/releases/download/v4.9.137/darkreader-chrome-mv3.zip
unzip -o /tmp/darkreader.zip -d /tmp/darkreader
export SCHEME=light   # the browser appearance to emulate
node scripts/compare-flash.mjs none
node scripts/compare-flash.mjs darkreader /tmp/darkreader
node scripts/compare-flash.mjs ours "$PWD/.output/chrome-mv3"
```

Built with [WXT](https://wxt.dev).
