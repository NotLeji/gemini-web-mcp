# DESIGN.md: Gemini Web MCP Gateway (`gwmcp`)

## Identity & Purpose
- **Product:** `gwmcp`, a local-first MCP gateway control desk for Google Gemini Web.
- **Personality:** Warm, tactile, calm control room inspired by Material You Expressive (M3 Expressive). Grounded tonal surfaces instead of dark-neon tech tropes.
- **Dials:** ENERGY 3 / RHYTHM 3 / MOTION 3.

## Tonal Surface Ramp (Light & Dark)
All text pairs meet WCAG AA contrast (>= 4.5:1 normal text, >= 3.0:1 large display text).

### Light Mode (Default)
- `surface`: `#FAF6F0`
- `surface-container-lowest`: `#FFFFFF`
- `surface-container-low`: `#F4EFE7`
- `surface-container`: `#EDE6DC`
- `surface-container-high`: `#E6DDD1`
- `surface-container-highest`: `#DDD3C5`
- `on-surface`: `#1E1B16`
- `on-surface-variant`: `#524B42`
- `outline`: `#847B70`
- `outline-variant`: `#D3C9BC`
- `primary` (Expressive Terracotta): `#8C3D24` (`on-primary`: `#FFFFFF`)
- `primary-container`: `#FFDCC9` (`on-primary-container`: `#361005`)
- `secondary` (Warm Sage): `#3E624F` (`on-secondary`: `#FFFFFF`)
- `secondary-container`: `#C5E7D2` (`on-secondary-container`: `#0E291C`)
- `tertiary` (Ochre Amber): `#7A5615` (`on-tertiary`: `#FFFFFF`)
- `tertiary-container`: `#FCE0AE` (`on-tertiary-container`: `#291A00`)
- `error`: `#B3261E` (`error-container`: `#F9DEDC`, `on-error-container`: `#410E0B`)

### Dark Mode
- `surface`: `#161310`
- `surface-container-lowest`: `#100E0B`
- `surface-container-low`: `#1E1A16`
- `surface-container`: `#24201B`
- `surface-container-high`: `#2E2923`
- `surface-container-highest`: `#39332C`
- `on-surface`: `#EFE7DD`
- `on-surface-variant`: `#C7BDB0`
- `outline`: `#958B7E`
- `outline-variant`: `#4A433B`
- `primary`: `#FFB595` (`on-primary`: `#4F1D0C`)
- `primary-container`: `#6F2E18` (`on-primary-container`: `#FFDCC9`)
- `secondary`: `#A6D4B8` (`on-secondary`: `#143625`)
- `secondary-container`: `#294A39` (`on-secondary-container`: `#C5E7D2`)
- `tertiary`: `#EBC17B` (`on-tertiary`: `#422C00`)
- `tertiary-container`: `#5F4106` (`on-tertiary-container`: `#FCE0AE`)
- `error`: `#F2B8B5` (`error-container`: `#8C1D18`, `on-error-container`: `#F9DEDC`)

## Typography
- **Display / Page Headers:** `"Plus Jakarta Sans", "Inter", system-ui, sans-serif` (weights 600-700, tight tracking `-0.02em`).
- **UI Body & Controls:** `"Inter", system-ui, sans-serif` (weights 400-600, readable line height `1.5`).
- **Monospace (strictly for URLs, commands, PIDs, JSON, logs):** `"JetBrains Mono", ui-monospace, SFMono-Regular, monospace`.

## Shape, Layout & Motion
- **Container Hierarchy:** `24px` to `28px` radius on primary cards and modals; `16px` radius on inset surfaces and inputs; `999px` pill radius on active navigation indicators and primary CTA buttons; `12px` squircle on icon buttons.
- **Navigation:** Persistent left M3 Navigation Rail on desktop (`>= 768px`), bottom navigation bar on mobile (`< 768px`), all interactive targets `>= 44px`.
- **Motion:** Expressive spring curve `cubic-bezier(0.2, 0.9, 0.25, 1.0)` at `180ms-240ms` for pill selection, modal entry, and status transitions. Respects `prefers-reduced-motion: reduce`.
- **Discipline:** Zero decorative background glows, zero generic blue-purple gradients, zero em dashes in UI copy. Every view provides real Loading, Empty, and Error states.
