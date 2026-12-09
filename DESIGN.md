# DESIGN.md: Gemini Web MCP Gateway (`gwmcp`)

## Design Read
Reading this as: local-first MCP gateway control desk for technical operators and Gemini Web users, in a Tactile Broadcast Patch Bay and Precision Hardware Console style, dial `ENERGY 2 / RHYTHM 3 / MOTION 2`.

## Concept Card
- **Idea:** `gwmcp` operates as a studio patch bay where five local `agy` jacks and one `mcp` multiplexer sit behind a single OAuth gate, letting operators route, monitor, and hot-swap upstream servers without touching Gemini Web approvals.
- **Metaphor:** Anodized broadcast patch bay and hardware dispatch console (etched aluminum/charcoal faceplates, recessed patch sockets, mechanical latch buttons, and tally signal lamps).
- **Signature:** Interactive `SignalPatchBay` schematic on the Overview console driven strictly by live `DaemonStatus` and `/api/servers` records: shows the `/mcp` Bearer gate, the 6 exposed tool jacks (`read_file`, `write_file`, `edit_file`, `run_command`, `manage_task`, `mcp`), and live SVG patch cords to every configured upstream server with a single-clock resting signal pulse along connected lines.
- **Emotion:** Calm, grounded mechanical authority within 3 seconds.
- **Motion verb:** Latch and route (fast mechanical detent via `expo.out`, continuous live trace along active patch paths).
- **Screenshot:** Asymmetric Overview split pairing monumental live gateway uptime and tabular telemetry on the left against the live interactive Signal Patch Bay on the right.

## Genericness Test
If a generic model received this prompt, it would produce a dark-neon dashboard with four identical metric cards in a row, purple-blue glows, Inter + JetBrains Mono, and pill buttons everywhere.
Changes made to break that pattern:
1. Replaced the 4-equal-card metric row with an asymmetric 5:7 hardware split (live console readout paired with the bespoke interactive `SignalPatchBay` schematic) and distinct layouts per band (`RHYTHM 3`).
2. Anchored the visual palette in anodized warm stone (`#F2F0EC`) for Daylight Console and matte charcoal (`#111110`) for Night Control Room, keyed by a single broadcast Signal Vermilion tally accent (`#C23B18` light / `#FF7852` dark).
3. Bundled variable-width `Archivo` (`wdth 62..125`, `wght 400..800`) paired with `IBM Plex Mono` (`400, 500, 600`) locally in `web/src/fonts/` so typography runs 100% offline with zero external requests.
4. Reserved pill (`999px`) silhouettes exclusively for primary latch CTAs and live status tally pills; faceplates use `18px` corners, recessed sockets use `12px`, and inline confirmations use `8px` detents.

## Art Direction & Tonal Palette
Every foreground/background pair meets WCAG AA (`>= 4.5:1` normal text, `>= 3.0:1` large text) in both themes.

### Light Mode ("Daylight Console", Default)
- `surface` (ground): `#F2F0EC`
- `surface-lowest` (faceplate): `#FCFBF9` (ink contrast 17.8:1)
- `surface-low` (rail / recessed bay): `#EAE6DF`
- `surface-container` (patch socket): `#E2DDD4`
- `surface-high` (hover detent): `#D7D1C6`
- `ink` (`on-surface`): `#151412` (16.18:1 on ground)
- `muted` (`on-surface-variant`): `#514D46` (7.38:1 on ground, 8.12:1 on faceplate)
- `line` (`outline-variant`): `#CBC4B8`; `outline`: `#716B62`
- `accent` (`primary`, Signal Vermilion): `#C23B18` (`on-primary`: `#FFFFFF`, 5.34:1; 5.16:1 on faceplate)
- `primary-container`: `#FDE0D6` (`on-primary-container`: `#4A1204`, 12.19:1)
- `secondary` (Signal Emerald, live/connected only): `#186344` (`on-secondary`: `#FFFFFF`; `secondary-container`: `#CBEAD8`, `on-secondary-container`: `#0A3623`, 10.42:1)
- `tertiary` (Amber Tally, idle/standby only): `#7D4B00` (`tertiary-container`: `#F8DFB2`, `on-tertiary-container`: `#3A2200`, 11.49:1)
- `error` (Fault Red, error/destructive only): `#B42318` (`error-container`: `#FCE4E2`, `on-error-container`: `#550F0A`, 11.88:1)

### Dark Mode ("Night Control Room")
- `surface` (ground): `#111110`
- `surface-lowest` (faceplate): `#181715` (ink contrast 15.2:1)
- `surface-low` (rail / recessed bay): `#1D1C19`
- `surface-container` (patch socket): `#262420`
- `surface-high` (hover detent): `#312E29`
- `ink` (`on-surface`): `#F0ECE4` (16.04:1 on ground)
- `muted` (`on-surface-variant`): `#D7D0C5` (12.34:1 on ground, 11.7:1 on faceplate)
- `line` (`outline-variant`): `#38342E`; `outline`: `#A29B90`
- `accent` (`primary`, Signal Vermilion): `#F26841` (`on-primary`: `#180601`, 6.41:1; 5.83:1 on faceplate)
- `primary-container`: `#5A1F0E` (`on-primary-container`: `#FFDAD0`, 9.89:1)
- `secondary` (Signal Emerald): `#6EE0A8` (`on-secondary`: `#062919`; `secondary-container`: `#143D2B`, `on-secondary-container`: `#C7F4DA`, 10.03:1)
- `tertiary` (Amber Tally): `#F3B74B` (`tertiary-container`: `#473106`, `on-tertiary-container`: `#FDE5B4`, 9.97:1)
- `error` (Fault Red): `#FF8E87` (`error-container`: `#5C1410`, `on-error-container`: `#FFE0DD`, 10.85:1)

## Typography
- **Display Headers:** `"Archivo"` variable (`font-variation-settings: "wdth" 110, "wght" 740`), fluid scale `clamp(1.75rem, 1.3rem + 1.8vw, 2.75rem)`, tracking `-0.03em`, leading `0.98`. Expresses machined console engraving without relying on overused AI defaults.
- **UI Body & Labels:** `"Archivo"` (`"wdth" 100`, weights 400 to 600), `0.9375rem` to `1rem`, leading `1.5`. Condensed small caps labels (`"wdth" 86`, `0.75rem`, `+0.04em` tracking) strictly mark console bus headers and metric keys.
- **Monospace Telemetry:** `"IBM Plex Mono"` (`400, 500, 600`, `font-variant-numeric: tabular-nums`), strictly for URLs, PIDs, command lines, tool IDs, timestamps, durations, and JSON config/payload drawers.

## Grid, Layout Rhythm & Shape
- **Grid:** Desktop uses a `256px` persistent hardware console rail + fluid `12`-column main canvas (`max-w-7xl`, `20px` gutter). Mobile (`< 768px`) uses a sticky top console bar (housing Theme toggle + remote Sign Out) and a `4`-slot bottom dock with `>= 44px` tap targets and safe-area padding.
- **Section Rhythm (`RHYTHM 3`):**
  - **Overview:** Band 1 = `5:7` asymmetric split (monumental uptime/telemetry stack + interactive `SignalPatchBay`); Band 2 = `5:7` endpoint strip (local loopback + highlighted public Gemini Web endpoint); Band 3 = full-width Running Tasks rack.
  - **MCP Servers:** Band 1 = header + compact status summary bar; Band 2 = full-width structured server rows with inline status lamps, transport tags, two-step Delete confirmation, and modals for Guided Form / JSON Paste and Tool Inspection.
  - **Activity:** Band 1 = live SSE status header with Pause/Resume stream control; Band 2 = search filter console with inline Clear shortcut and match count; Band 3 = expandable call-trace ledger.
  - **Settings:** Band 1 = `7:5` asymmetric split (Gateway Configuration form on left + Owner Password vault panel on right with Reveal/Copy and two-step Rotate confirmation); Band 2 = full-width Connected OAuth Clients ledger with two-step Revoke confirmation.
- **Shape:** `18px` radius on primary faceplates; `12px` on recessed wells/inputs; `8px` on inline confirm clusters; `999px` reserved for primary CTA latches and live status lamps.

## Motion Language & Purpose-Gate Log
- **Clock & Easing:** Single GSAP clock (`gsap.ticker`) handles the idle signal-pulse drift on connected SVG patch lines (`SignalPatchBay`) and route-change staggers (`expo.out`, `220ms`, `28ms` stagger). Every interactive button/row answers on hover with a crisp mechanical tint/border latch inside `@media (hover: hover)` and clear `2px` accent `:focus-visible` outlines.
- **Reduced Motion:** Under `prefers-reduced-motion: reduce`, GSAP animations, CSS transitions, and idle SVG signal pulses stop completely while all content remains 100% visible.
- **Purpose-Gate Decisions (R-31):**
  - Color (`#C23B18` / `#FF7852`): Single tally accent directs attention to active route, primary actions, and focused inputs; Emerald/Amber/Red appear strictly for live daemon/upstream/SSE/error states.
  - Icons: Custom geometric inline SVG glyphs (patch jack mark, theme sun/moon ring, status tally dots, copy check, pause/play indicator) sized to console controls rather than generic rounded AI illustration packs.
  - Badges: Used solely for real live telemetry (`connected`, `idle`, `offline`, `error`, `disabled`, `stdio`/`http`, `ok`/`error`, `SSE Live`/`Paused`).
  - Zero decorative glows, zero background grids, zero fake statistics, and zero em dashes anywhere in copy or code.
