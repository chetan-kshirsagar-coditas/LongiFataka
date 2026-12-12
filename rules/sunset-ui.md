# Screens use Sunset UI
Applies when: ui, screen, page, component, button, layout, style, styles, css, tsx, jsx, react, render, renders, dialog, form, sidebar, theme, sunset, frontend, app.tsx, main.tsx
All UI is built with `@coditas-ai/sunset-ui`, Coditas's sealed React component library. Do not add another UI kit, icon set or copied component source.
Source: Sunset UI Setup Guide (compiled 11 Dec 2026 from sunset-ui.therixai.com, release 0.18.0).

## Prerequisites
- `react` and `react-dom` 19.2 or later, and `recharts` 3.8 or later (a peer dependency, needed even without charts).
- Private registry. The project `.npmrc` contains `@coditas-ai:registry=https://npm.therixai.com/` and is committed. The auth token (`//npm.therixai.com/:_authToken=...`) lives only in the home `~/.npmrc` and is never committed or written into the repo. Tokens last 30 days, and a `401` on install means the token expired.
- CI uses the read-only `ci-reader` account through the secret `NPM_THERIXAI_PASSWORD`, never a personal token.

## Setup (once, at the app entry point)
- `npm install @coditas-ai/sunset-ui recharts`
- Import both stylesheets once: `@coditas-ai/sunset-ui/styles.css` and `@coditas-ai/sunset-ui/base.css`. Never import the `lime`, `outfit` or `violet` themes.
- Wrap the app in `<SunsetProvider theme="light">` (props: `theme` light|dark|system, `contrast` default|aa, `navigate`, `resolveHref`). Pass the router's navigate function as `navigate`, or links reload the page. Vite example: `main.tsx` renders `<SunsetProvider><App/></SunsetProvider>`.
- Per-component imports (`@coditas-ai/sunset-ui/button`) are allowed where tree-shaking is needed.

## Before writing UI code
Read these in `node_modules/@coditas-ai/sunset-ui/`: `agents/global.md`, then `agents/rules.md` (follow every rule), then `agents/components/<component>.md` for each component used. The docs site needs a login, so use the installed package.

## Rules for building screens
Styling
- Never pass `className`, `style`, `asChild` or `render` to a Sunset component. They are rejected by TypeScript and dropped at runtime. Exceptions: `HoverCardTrigger`, `ContextMenuTrigger` and `InputGroupButton`.
- Do not target Sunset's internal classes, `data-slot` attributes or DOM structure. Read `--sunset-*` tokens with `var()` and never set them. Never copy Sunset source into the app.
- No hard-coded colours and no Tailwind arbitrary values (`w-[13px]`).

Layout
- Use `Page`, `PageHeader`, `Section`, `Grid`/`GridItem` (12 columns) and `Stack`. For anything else, wrap the component in your own element, for example `<div className="mt-4"><Button>Save</Button></div>`.

Design
- Spacing comes only from `--sunset-space-*`.
- No icons on primary or secondary buttons. Buttons inside cards are size small. Badges are filled only.
- Create and edit forms go in a `Dialog`, not a `Sheet` or `Drawer`. Multi-step forms get their own page.
- The left `Sidebar` is always present, expanded or collapsed.
- No dialog inside a dialog, no drawer inside a drawer (a dialog on a drawer is fine).
- Picture icons use `weight="duotone"`. Glyphs (check, minus, plus, x, carets, arrows, chevrons, dots, spinner) use the default weight.
- Never set your own `gap`. Grid, Stack of cards, Page, Section and SidebarInset already use the 12px content gap. Do not set card heights or widths.
- Controlled controls need their handler: `checked` with `onCheckedChange`, `value` with `onValueChange`, `open` with `onOpenChange`, or use `default...`.
- Do not put your own `<button>`, `<a>`, `<input>` or `<select>` inside a Sunset trigger. Use a Sunset control.

## Automated checks (ESLint, enable in the app)
```js
// eslint.config.mjs
import sunset from "@coditas-ai/sunset-ui/eslint"
import tseslint from "typescript-eslint"
export default [
  { files: ["**/*.{jsx,tsx}"], languageOptions: { parser: tseslint.parser }, ...sunset.configs.recommended },
]
```
Rules: no-seal-bypass, no-raw-color, no-arbitrary-values, no-token-override, no-foreign-ui-imports, require-provider, controlled-pair, trigger-child, overlay-stacking, plus warnings icon-weight, no-own-gap, card-size. `npm run lint` must pass.

## Testing
Sunset renders in jsdom with Vitest and needs no configuration. Wrap a test in `SunsetProvider` only when it opens a dialog, menu or select.

## Troubleshooting
- Blank page in development: an overlay component has no `SunsetProvider` above it.
- `className` has no effect: components are sealed, wrap them.
- A control is frozen: a value prop has no handler.
- Components lose their look inside your own modal: render it into `useSunsetPortalContainer("MyModal")`.
- Minor releases (0.x) can break, so read the changelog before upgrading. Pin the version.

## Known conflicts and open questions
- The tetris app uses React 18, and Sunset needs 19.2+, so adopting it there means a React upgrade first.
- Verified 11 Dec 2026: with the token in ~/.npmrc, 0.18.0 installs, its peer dependencies are react ^19.2, react-dom ^19.2 and recharts ^3.8.0, all 12 ESLint rules named above exist, and agents/rules.md, global.md and 108 component docs are in the package.
- The registry token is a secret that must be available to the machine running the factory (`~/.npmrc`). Without it, `npm install` fails with 401 and the builder is stuck. It cannot go in a repo.
- Keep Potato login screens consistent with these rules (the "Login with Coditas" button and the user/logout area should be Sunset components).

Checked by: reviewer agent (+ ESLint sunset rules, + screenshot check).
