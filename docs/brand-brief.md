# Brand and asset brief

For the designer (you). Everything the product needs, where each piece is used in the code, and the constraints. Read [VISION.md](VISION.md) first for the positioning and the Omni persona.

## Brand in one breath

- **Name:** omnibots, always lower case in the wordmark. The persona is **Omni**.
- **Promise:** one calm switchboard for all your AI agents, on machines you own.
- **Personality:** calm, precise, trustworthy, quietly capable. A good stage manager, not a cartoon robot.
- **Avoid:** glowing AI brains, sparkles ✨, chrome robots, anything that looks like OpenAI, Anthropic or Meta marks, and anything that implies omnibots *is* a model.

## Current state (to be replaced)

| Item | File | Notes |
|---|---|---|
| App icon | `web/assets/icon.svg` | **Placeholder:** black rounded square with a ring and a grey dot, the "o." of the wordmark. Drawn as shapes by `scripts/make-icons.ts`; replace with the real logomark |
| PNG icons | `web/assets/icon-180.png`, `icon-512.png`, `icon-maskable-512.png`, `favicon-32.png` | Generated with the SVG by `npm run icons` |
| Wordmark | `web/index.html`, `login.html` | Live text "omnibots." with a trailing dot |
| Colours | `web/assets/app.css` (`:root` and `[data-theme=dark]`) | Monochrome: light `#f6f6f4` bg / `#111111` ink; dark `#0b0b0c` bg / `#f2f2f0` ink; ok green, warn orange |
| Theme colour | `web/assets/theme.js`, `manifest.webmanifest`, `<meta name="theme-color">` | `#f6f6f4` light, `#0b0b0c` dark |
| Agent marks | `web/assets/logos.js` | Vendor logos (Simple Icons, CC0 path data), used only to label agents. **Not part of our brand** |
| Mockup | `design/omnibots-mockup.html` | Early UI mockup |

The current look is monochrome and quiet, and it suits the persona. **Decided (Dec 2026): it stays that way.** There is no signature accent colour; the accent is the ink colour. Keep new assets minimal and clean, in the same black-and-white palette. Colour appears only for status (ok, warn, danger, attention).

## Asset list

### 1. Core identity
| Asset | Formats | Notes |
|---|---|---|
| **Logomark** (the Omni symbol) | SVG (one colour + full colour) | Must read at 16 px. Should work as a mascot-lite: a simple shape that can carry a little expression (idle, working, needs you, done) |
| **Wordmark** "omnibots" | SVG, outlined | Lower case. Decide whether to keep the trailing dot "omnibots." |
| **Lockups** | SVG | Horizontal (mark + wordmark) and stacked |
| **Clear space and minimum size** | Short spec | |

### 2. App icons (PWA / iOS / desktop)
| Asset | Size | Used by |
|---|---|---|
| `icon.svg` | vector, square, 512 viewBox | favicon, manifest `any` |
| `icon-180.png` | 180×180 | iOS Home Screen (`apple-touch-icon`) — no transparency, iOS rounds the corners |
| `icon-512.png` | 512×512 | manifest |
| `icon-192.png` | 192×192 | manifest (Android) — new |
| `icon-maskable-512.png` | 512×512, safe zone = centre 80% | manifest `"purpose": "maskable"` — new |
| `favicon.ico` | 16/32/48 | older browsers — new |
| Monochrome / tinted variant | SVG | iOS 18+ tinted icons, notification badge |
| Dark variant | SVG/PNG | optional |

### 3. Omni persona states
Small, consistent glyphs or animations (SVG or Lottie, under 30 KB each) for:
- **Idle / ready**: the empty state, "What should your machines do?"
- **Working**: an agent is running (subtle loop)
- **Needs you**: an approval is waiting (draws the eye, not alarming)
- **Done**: a run finished
- **Problem**: a run failed or a machine is offline
- **Listening**: voice input (later)
- **Stopped**: the kill switch was used

### 4. Crew and machine identity
- **Machine glyph set:** 12–16 simple glyphs (laptop, desktop, server, cloud, house, bolt…) users can assign to machines. One colour, 24 px grid.
- **Machine colour palette:** 8 colours that work in light and dark, and that are distinguishable for colour-blind users.
- **Agent chips:** a frame or treatment that puts a vendor mark (Codex, Claude, Ollama…) next to a machine glyph without mixing up the brands.

### 5. UI tokens
Final values for these, light and dark:
- `--bg`, `--surface`, `--surface-2`, `--surface-3`, `--border`, `--border-strong`
- `--text`, `--muted`, `--faint`
- `--accent`, `--accent-ink` (stay monochrome: ink on background)
- `--ok`, `--warn`, plus `--danger` (Stop all) and `--attention` (approvals): new
- Type: currently the system font stack (SF Pro, Inter fallback) and SF Mono. Keep it, or pick an open-licence font that's free to redistribute.

### 6. Open-source and marketing
| Asset | Size | Notes |
|---|---|---|
| README hero / banner | 1280×640 | Also the GitHub social preview |
| Social card (OG image) | 1200×630 | |
| Architecture diagram | SVG | "You → omnibots hub → machines → Codex / Claude / local / Dots / Duet". Based on [multi-machine.md](multi-machine.md) |
| Screenshots | phone 1179×2556, desktop 2560×1600 | Chat, approval card, Live workspace, Machines page |
| Short demo video / GIF | ≤ 30 s | Approve from the phone, then the agent finishes on the Mac |
| Docs favicon + header | | If you set up a docs site later |

### 7. Voice (later)
- Mic button states: idle, recording, transcribing, error.
- An earcon set: approval needed, done, error (short, soft, under 300 ms).
- If Omni speaks: a voice choice and a speaking rate (local text-to-speech by default).

## Copy tone (for UI strings)

| Do | Don't |
|---|---|
| "Claude Code on MacBook Pro needs your OK" | "🚨 ACTION REQUIRED!!" |
| "Stopped 3 agents on 2 machines." | "Done! 🎉" |
| "The Pro is offline. This chat will continue when it's back." | "Oops! Something went wrong." |
| "Omni" for the switchboard, the vendor's name for the agent | Calling Omni "the AI" or implying it wrote the code |

## Hand-off

Put exported files in `web/assets/` with the names above (keep `icon.svg`, `icon-180.png` and `icon-512.png` so nothing breaks), put source files in `design/brand/`, and list the final token values in this file. Wiring them into the manifest, the CSS and the new icon sizes is a small code change once they exist.
