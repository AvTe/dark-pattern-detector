# Design system

Shared visual language for the extension popup, admin dashboard (`/admin/`) and demo store (`/demo/`).
Served at `/design-system/` by the backend.

| File | Purpose |
|---|---|
| `tokens.css` | Canonical tokens + `@font-face` (Manrope variable). Mirrored to `extension/styles/tokens.css` (only the font `url()` differs). |
| `base.css` | Reset + primitives (buttons, inputs, segmented control, card, tag, table, toast, skeleton, empty state, modal, drawer, callout). |
| `theme.js` | Classic `<head>` script: applies the stored theme before paint, exposes `window.dpdTheme`. |
| `icons.js` | ES module, 24px/1.5-stroke icon set: `icon(name, size)`, `hydrateIcons(root)` for `<i data-icon>`. |
| `fonts/Manrope-Variable.woff2` | Latin subset, weights 200–800. Never loaded remotely. |

## Principles
Near-black (dark) / warm off-white (light) canvas, 1px hairline borders, one violet accent, category colors only for data, pill-shaped controls, 16px card radius, large calm numbers with muted secondary text, no decorative gradients. Both themes use the same token names; never hard-code colors in components.

## Tokens
**Contract (fixed names):** `--font-sans --bg --surface --surface-2 --border --text --text-muted --accent --accent-contrast --success --warning --danger --cat-{fake_urgency,scarcity,confirmshaming,hidden_costs,forced_action} --radius-{sm,md,lg,pill} --space-1..8 --shadow-{sm,md} --focus-ring`.

| Group | Values |
|---|---|
| Radius | sm 8 · md 12 · lg 16 (cards) · pill 999 (buttons, segmented, tags) |
| Spacing | 4 · 8 · 12 · 16 · 20 · 24 · 32 · 48 |
| Type scale | `--text-xs` 12 · `sm` 13 · `base` 14 · `md` 16 · `lg` 18 · `xl` 22 · `2xl` 28 · `3xl` 40 (KPI numbers only) |
| Leading | tight 1.15 (headings, numbers) · snug 1.35 · normal 1.55 (body) |
| Weight | regular 450 · medium 550 · semibold 650 · bold 750 |
| Motion | `--duration-fast` 120ms · `--duration` 200ms · `--duration-slow` 320ms · `--ease` |
| Extra colors | `--border-strong --surface-hover --text-subtle --accent-soft --accent-text --{success,warning,danger}-soft --overlay --inverse-bg --inverse-text` |

Category colors (dark / light): urgency `#ef5a5a/#cf2f3a`, scarcity `#cc9214/#c08a00`, confirmshaming `#df5aa8/#d6409f`, hidden costs `#3aa6ea/#1a9fd8`, forced action `#8460ea/#6236c9`. Validated in contract order for lightness band, chroma, CVD separation and ≥3:1 contrast against `--surface` in each theme (dark urgency↔scarcity sits in the 6–8 ΔE deutan floor, so category marks always carry a text label). Use `.cat-<id>` to set `--c`, then `.dot` / bars read `var(--c)`.

## Theming
`<html>` without `data-theme` follows `prefers-color-scheme`; `data-theme="light|dark"` forces a theme. `theme.js` persists the preference (`system|light|dark`) in `localStorage` (`dpd-theme`, override with `data-theme-key`; fallback with `data-default-theme`). Extension popups set `data-theme` themselves from `chrome.storage`.

## Components (base.css)
- **Buttons** `.btn` + `.btn-primary | -secondary | -ghost | -danger | -success | -inverse`, sizes `.btn-sm | -lg`, `.btn-icon`, `.btn-block`. Pill radius, 36px height.
- **Inputs** `.input .select .textarea` (+ `-sm`), wrapped in `.field` with `label` and `.hint`.
- **Segmented** `.segmented > button[aria-pressed=true]` — active segment uses the inverse (white-on-black / black-on-white) pill.
- **Card** `.card`, `.card-head`, `.card-title`, `.card-sub`, `.card-flush`.
- **Tag** `.tag` (+ `-accent -success -warning -danger -outline`), `.dot` with `.cat-*`.
- **Table** `.table-wrap > table.table`, `.col-num`, `.clamp`, `tr.is-clickable`.
- **Feedback** `.toast-region > .toast.toast-success|error`, `.skeleton`, `.spinner`, `.empty-state(.is-error)`, `.callout`.
- **Overlays** `.scrim`, `.modal` + `.modal-actions`, `.drawer` (`-head -body -foot`), `.dl` for detail lists.

## Accessibility
Visible `--focus-ring` on every control, `prefers-reduced-motion` respected, text contrast ≥ 4.5:1 for body text on both themes, icons are `aria-hidden` and paired with text or `aria-label`.
