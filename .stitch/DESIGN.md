---
name: Rondotanques One Clay (Frost & Graphite)
colors:
  surface: '#f4f5f7'
  surface-dim: '#e3e5e8'
  surface-bright: '#ffffff'
  surface-container-lowest: '#ffffff'
  surface-container-low: '#f1f2f4'
  surface-container: '#eceef0'
  surface-container-high: '#e6e8eb'
  surface-container-highest: '#dde0e5'
  on-surface: '#0e0e10'
  on-surface-variant: '#52565e'
  inverse-surface: '#16191e'
  inverse-on-surface: '#f3f4f6'
  outline: '#8f939a'
  outline-variant: '#d5d8de'
  surface-tint: '#f26419'
  primary: '#f26419'
  on-primary: '#ffffff'
  primary-container: '#fde8dc'
  on-primary-container: '#c2410c'
  inverse-primary: '#a8e818'
  secondary: '#181a1e'
  on-secondary: '#f4f5f7'
  secondary-container: '#e6e8eb'
  on-secondary-container: '#0e0e10'
  tertiary: '#a8e818'
  on-tertiary: '#090b0e'
  tertiary-container: '#222c14'
  on-tertiary-container: '#bef264'
  error: '#dc2626'
  on-error: '#ffffff'
  error-container: '#fee2e2'
  on-error-container: '#991b1b'
  background: '#ecedef'
  on-background: '#0e0e10'
  surface-variant: '#e6e8eb'
typography:
  display-lg:
    fontFamily: ui-sans-serif, -apple-system, BlinkMacSystemFont, Segoe UI Variable, Poppins, system-ui
    fontSize: 34px
    fontWeight: '600'
    lineHeight: 38px
    letterSpacing: -0.03em
  headline-md:
    fontFamily: ui-sans-serif, -apple-system, BlinkMacSystemFont, Segoe UI Variable, Poppins, system-ui
    fontSize: 22px
    fontWeight: '600'
    lineHeight: 28px
    letterSpacing: -0.02em
  body-base:
    fontFamily: ui-sans-serif, -apple-system, BlinkMacSystemFont, Segoe UI Variable, Poppins, system-ui
    fontSize: 14px
    fontWeight: '400'
    lineHeight: 20px
    letterSpacing: '0'
  body-bold:
    fontFamily: ui-sans-serif, -apple-system, BlinkMacSystemFont, Segoe UI Variable, Poppins, system-ui
    fontSize: 12px
    fontWeight: '600'
    lineHeight: 16px
    letterSpacing: -0.01em
  label-caps:
    fontFamily: ui-sans-serif, -apple-system, BlinkMacSystemFont, Segoe UI Variable, Poppins, system-ui
    fontSize: 11px
    fontWeight: '600'
    lineHeight: 14px
    letterSpacing: 0.12em
  stat-mono:
    fontFamily: JetBrains Mono, Cascadia Mono, Consolas, ui-monospace
    fontSize: 12px
    fontWeight: '600'
    lineHeight: 16px
    letterSpacing: '0'
rounded:
  sm: 0.75rem
  DEFAULT: 1rem
  md: 1.25rem
  lg: 1.375rem
  xl: 1.75rem
  full: 9999px
spacing:
  unit: 4px
  xs: 4px
  sm: 8px
  md: 12px
  lg: 20px
  xl: 28px
  gutter: 16px
  rail-width: 68px
  margin-mobile: 12px
  margin-desktop: 16px
---

# Design System: Rondotanques One Clay (Frost & Graphite)
**Source:** Extracted directly from `apps/web/src/index.css`, `apps/web/src/styles/tactile.css`, `apps/web/src/styles/cadillac-lunar.css`, and `apps/web/src/components/layout/SidebarNav.tsx`.

## 1. Visual Theme & Atmosphere
Rondotanques uses a calm, neo-industrial **One Clay, One Signal** tactile aesthetic built around molded matte surfaces rather than flat wireframes or decorative textures. In **Frost** (light mode), cool pearl-gray canvases frame slightly elevated soft-matte panels with crisp white top-edge specular highlights and delicate ambient shadows. In **Graphite** (dark mode), deep charcoal matte slabs recede beneath raised slate-carbon tiles with low-glare inner rim lights.

Strict signal restraint keeps operational data legible at a glance: **Matte Signal Orange** drives focus, active rings, highlights, and primary accents exclusively in Frost, while **Matte Signal Lime** assumes the exact same single-accent role in Graphite. Secondary surfaces, borders, and typography stay disciplinedly neutral so financial metrics, alerts, and the currently selected sector command immediate visual priority.

## 2. Color Palette & Roles
### Primary Foundation
- **Pearl Canvas (`#ecedef`)** — Light mode outer background and viewport shell (`--bg-outer` / `--bg-canvas`).
- **Soft Matte Surface (`#f4f5f7`)** — Light mode elevated cards, modals, and contextual popovers (`--surface`).
- **Recessed Mold Well (`#e3e5e8`)** — Sunken tracks, chart wells, and inactive switches (`--surface-recessed`).
- **Obsidian Matte Canvas (`#0d0f12`)** — Dark mode outer background (`--bg-outer` in Graphite).
- **Carbon Slate Surface (`#16191e`)** — Dark mode cards, rail popovers, and panels (`--surface` in Graphite).
- **Deep Pit Track (`#101216`)** — Dark mode sunken chart tracks and switch wells (`--surface-recessed` in Graphite).

### Accent & Interactive
- **Matte Signal Orange (`#f26419` / hover `#d9510c` / glow end `#ff9a52` / text `#c2410c`)** — Sole interactive signal in Frost: active rail ring, pipeline highlight bar, focus ring, radial hub glow, and primary action indicators.
- **Matte Signal Lime (`#a8e818` / strong `#84c900` / end `#cdf565` / text `#bef264`)** — Sole interactive signal in Graphite, mirroring Frost polarity one-for-one.
- **Dynamic Accent Tint (`rgba(242,100,25,0.12)` Frost / `rgba(168,232,24,0.14)` Graphite)** — Soft selected-row washes, active badges, and subtle status pills (`--accent-soft`).

### Typography & Text Hierarchy
- **Primary Ink (`#0e0e10` Frost / `#f3f4f6` Graphite)** — Titles, active values, tabular amounts, and selected labels.
- **Secondary Ink (`#52565e` Frost / `#c2c8d2` Graphite)** — Body copy, form labels, and metadata subtitles.
- **Tertiary Ink (`#646971` Frost / `#969fae` Graphite)** — Helper captions, timestamps, and column headers (WCAG AA compliant).
- **Vertical Watermark Ink (`#8f939a` Frost / `#676f7d` Graphite)** — Discreet rotated company wordmark along the bottom of the slim rail.

### Functional States
- **Critical Red (`#dc2626` / ink `#991b1b` Frost; `#f87171` / ink `#fca5a5` Graphite)** — Overdue balances, destructive actions, blocked fiscal evidence, and badge counts.
- **Neutral Semantic Ink** — Operational confirmations stay calm in monochrome charcoal/slate in Frost (`#1f2329`) and mirror lime highlight (`#b8f514`) only where dark polarity demands contrast.

## 3. Typography Rules
### Hierarchy & Weights
- **UI Sans Stack** (`ui-sans-serif, -apple-system, BlinkMacSystemFont, "Segoe UI Variable", "Segoe UI", Roboto, "Poppins", system-ui`) delivers crisp native legibility across Windows, iOS, and Android while shipping bundled offline `Poppins` weights (400/500/600/700) for print/A4 documents.
- **Monospace Stack** (`"JetBrains Mono", "Cascadia Mono", Consolas, ui-monospace`) renders codes (`OV`, `ORC`, `FIN`), CNPJ/CPF, plates, and hashes with slashed zeros (`font-feature-settings: "zero"`).
- **Tabular Numerals** (`.num`) keep all currency columns and live micro-metrics vertically aligned during updates.
- **Scale:** Display stats `34px` semibold tight (`-0.03em`), Page headings `22px` semibold (`-0.02em`), Body `14px` regular (`1.45` line-height), Controls/Tables `12px` medium/semibold, Eyebrow labels `11px` uppercase tracked (`0.12em`).

### Spacing Principles
- Tight 4px base rhythm across controls (`gap-1.5` to `gap-3`), generous internal panel breathing room (`16px`–`20px`), and crisp pill-rounded horizontal padding.

## 4. Component Stylings
### Buttons
- Fully rounded pills (`9999px`) for primary actions, segmented tabs, and filters; tactile circular buttons (`.tactile-circle-btn`) for icon-only utilities (theme toggle, pin, close, expand-sector trigger).
- Press feedback uses `scale(0.94–0.97)` over `140–180ms` with the custom clay ease `cubic-bezier(0.22, 1, 0.36, 1)`. Primary CTA circles (`.clay-cta-circle`) carry `--accent-grad` and soft outer glow.

### Cards & Containers
- Panels sit inside rounded shells (`20px` mobile, `26px–28px` desktop) with subtle `1px` specular inner bevels and shallow ambient shadows instead of heavy drop shadows. Recessed wells use paired inset shadows for physical depth.

### Navigation (Slim Rail + Optional Single-Sector Expansion)
- Desktop uses a permanent slim `68px` vertical capsule rail (`.studio-rail`) with circular icon buttons and a single-row mobile bottom dock below `md`.
- The active sector icon receives a raised tactile circular tile (`.clay-rail-active-tile`) encircled by a delicate `2px` SVG signal ring tinted in `--accent`.
- **Per-sector floating micro-toggle (ref. `SaveInta...AQN556Y6`):** Only next to the currently selected sector sits a small optional circular side button (`.rail-sector-peek-btn`, matching the sector's circular clay surface and subtle accent edge). Clicking it expands **only that single sector** into a sleek floating contextual card (`.rail-sector-popover`) anchored outside the scrolling `<nav>`, displaying the sector title, a pin toggle (`Pin`), 2 live tabular metrics, and a close control — never widening the full rail or expanding sibling sectors.
- Hover tooltips (`rail-hover-tooltip`) render outside `overflow-y-auto` and drop their delay once the rail is warm.

### Inputs & Forms
- Search inputs use full-pill rounded geometry (`rounded-full`); form inputs use `rounded-xl` or `rounded-full` with clear labels above, `16px` minimum font-size on coarse touch pointers (preventing Safari iOS auto-zoom), and `44px` expanded invisible hit targets (`.hit-target-44`) on compact circular icons.

### Domain-Specific Components
- **Radial Command Hub (`Shift+Tab`):** Annular dynamic wedge dial with inverted active polarity in both themes (dark pill + orange glow in Frost; white pill + lime glow in Graphite) and matching outer sub-action pills.
- **Pipeline Capsule Bars:** Vertical recessed tracks with bottom-origin GPU `scaleY` fills; focused peak/last-selected bar displays a centered floating pill with caret pointing at bar center.

## 5. Layout Principles
### Grid & Structure
- Full-height desktop shell (`md:h-[calc(100dvh-1rem)]`) with a fixed `68px` rail beside a flexible scrollable main canvas (`min-w-0 flex-1`).
- Container-query breakpoints (`@[560px]/main`, `@[860px]/main`, `@[960px]/main`) adapt KPIs, charts, and tables cleanly from `360px` phones through `810–1180px` iPads to widescreen Windows monitors.

### Whitespace Strategy
- `4px` base grid; `8px`–`12px` outer canvas padding on desktop; internal scrollable regions keep the viewport compact without excessive page elongation.

### Alignment & Visual Balance
- Top bar anchors brand context + live cloud sync pill on the left and theme switcher + global `Ctrl+K` search pill + primary `+ Orçamento` button on the right. The vertical rail stays balanced between the square-rounded orbital brand mark on top, scrollable icon stack in the middle, and circular user avatar pinned safely inside the lower radius.

### Responsive Behavior & Touch
- Mobile-first safe-area insets (`env(safe-area-inset-*)`), `touch-action: manipulation`, `-webkit-overflow-scrolling: touch`, bottom navigation capped cleanly with overflow drawer, and `prefers-reduced-motion: reduce` disabling non-essential motion while keeping comprehension states clear.

## 6. Design System Notes for Stitch Generation
### Language to Use
Describe interfaces as *matte tactile ceramic-clay surfaces on a soft pearl or obsidian canvas*, using *a single restrained signal accent (matte orange in light mode, matte lime in dark mode)*, *hairline inner bevel highlights*, *recessed capsule tracks*, *full-pill controls*, and *a compact floating vertical icon rail with optional single-sector contextual glass-clay popovers*.

### Color References
- **Light Frost:** Pearl Canvas `#ecedef`, Soft Matte Surface `#f4f5f7`, Recessed Well `#e3e5e8`, Primary Ink `#0e0e10`, Matte Signal Orange `#f26419`.
- **Dark Graphite:** Obsidian Canvas `#0d0f12`, Carbon Surface `#16191e`, Deep Pit Track `#101216`, Primary Ink `#f3f4f6`, Matte Signal Lime `#a8e818`.

### Component Prompts
- **Slim Rail with Single-Sector Expansion:** *"A narrow vertical 68px matte pearl pill sidebar holding minimalist monochrome outline icons. Only the selected Finance icon sits inside an elevated circular clay tile encircled by a thin matte orange ring, with a delicate miniature circular expand button resting just outside its right edge. When toggled, a compact translucent matte card slides out beside only that icon, showing the sector title, a pin icon button, two large tabular KPI figures, and a close button without expanding the rest of the rail."*
- **Pipeline Capsule Chart:** *"Four to seven vertical recessed matte tracks with rounded pill caps, filled from the bottom with muted slate except the selected capsule glowing in matte orange gradient (light) or matte lime gradient (dark). A small centered pill tooltip with a downward pointer floats above the active bar and persists when the cursor moves away."*

### Incremental Iteration
- Never introduce a second chromatic accent alongside orange (Frost) or lime (Graphite), reserving red solely for risk, errors, and overdue alerts.
- Keep all animations strictly on `transform` and `opacity` between `120ms` and `240ms` using `cubic-bezier(0.22, 1, 0.36, 1)`, never widening the `68px` rail on hover or sector inspection.
