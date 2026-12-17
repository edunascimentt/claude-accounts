# site

Landing and download page for claude-accounts. Plain static files, no build step, no
framework. Hosted on GitHub Pages at `https://edunascimentt.github.io/claude-accounts/`,
which is a subpath, so every asset link is relative.

Preview locally: `python3 -m http.server -d site 8000` and open `http://localhost:8000/`.

## Structure

```
site/
  index.html          all content, in English (works without JavaScript)
  assets/             favicon.svg, og.svg (source) and og.png (1200x630 social card)
  css/
    main.css          imports everything below, in order
    base/             tokens (colours, type, spacing), reset, typography, layout
    components/       one file per reusable block (button, picker, tabs, orbit ...)
    sections/         one file per page section (hero, features, memory, install ...)
  js/
    main.js           starts the modules below
    i18n.js           EN/PT toggle; remembers the choice; defaults to navigator.language
    strings-pt.js     Brazilian Portuguese strings, keyed like data-i18n in the HTML
    version.js        release number, date and .tgz link
    picker.js         the interactive replica of the terminal picker
    tabs.js menu.js copy.js reveal.js sky.js hero-command.js
```

## Naming

CSS uses BEM: `block__element--modifier`. A block lives in one file, named after it
(`components/picker.css` holds `.picker`, `.picker__row`, `.picker__row--selected`).
Sections are named after the page area. Hooks for JS use `data-*` attributes, never classes.

## Text and languages

English is written in the HTML. Elements with `data-i18n="key"` (plain text) or
`data-i18n-html="key"` (may contain `<code>` or `<strong>`) are replaced from
`js/strings-pt.js` when Portuguese is active. Strings used from JS live in `i18n.js`
(English) and `strings-pt.js`. A missing Portuguese key falls back to English.

## Version

`index.html` has one `<meta name="ca-version" content="__VERSION__">`. CI replaces the
placeholder with the release number on deploy (for example
`sed -i "s/__VERSION__/$VERSION/" site/index.html`). `version.js` shows that value, then
refreshes it from the GitHub releases API with the date and a direct `.tgz` link. If the
placeholder is still there or the API fails, it shows "Latest release" and the
`releases/latest/download/claude-accounts.tgz` link, which always works.

## Design notes

Idea: your accounts are planets, memory is the sun. A fixed star field sits behind the
page, a small constellation draws itself in the hero, and the memory section shows three
accounts (alpha, beta, gamma) orbiting one memory. The footer border is a Greek key.
Flat colours only, no gradients. Fonts are a system stack (Palatino for headings), so
nothing is downloaded. Motion respects `prefers-reduced-motion`.

Regenerate `assets/og.png` by rendering `assets/og.svg` at 1200x630 (any browser screenshot works).
