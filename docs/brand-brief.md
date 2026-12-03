# Brand and asset brief

For the designer (you). Everything the product needs, where each piece is used in the code, and the constraints. Read [VISION.md](VISION.md) first for the positioning and the Omni persona.

## Brand in one breath

- **Name:** omnibots, always lower case and without a trailing dot in the wordmark. The persona is **Omni**.
- **Promise:** one calm switchboard for all your AI agents, on machines you own.
- **Personality:** calm, precise, trustworthy, quietly capable. A good stage manager, not a cartoon robot.
- **Avoid:** glowing AI brains, sparkles ✨, chrome robots, anything that looks like OpenAI, Anthropic or Meta marks, and anything that implies omnibots *is* a model.

## Current state (to be replaced)

| Item | File | Notes |
|---|---|---|
| App icon | `web/assets/icon.svg` | **Placeholder:** black rounded square with a ring and a grey dot, the "o." of the wordmark. Drawn as shapes by `scripts/make-icons.ts`; replace with the real logomark |
| PNG icons | `web/assets/icon-180.png`, `icon-512.png`, `icon-maskable-512.png`, `favicon-32.png` | Generated with the SVG by `npm run icons` |
| Wordmark | `web/index.html`, `web/login.html` | Live text "omnibots." with a trailing dot |
| Colours | `web/assets/app.css` (`:root` and `[data-theme="dark"]`) | Near-black and off-white base, green and orange status colours, and blue selection controls |
| Theme colour | `web/assets/theme.js`, `web/assets/manifest.webmanifest`, `<meta name="theme-color">` | `#f6f6f4` light, `#0b0b0c` dark |
| Agent marks | `web/assets/logos.js` | Vendor logos (Simple Icons, CC0 path data), used only to label agents. **Not part of our brand** |
| Mockup | `design/omnibots-mockup.html` | Early UI mockup |

**Brand palette, Dec 2026.** Keep the brand and UI chrome monochrome. The accent follows the theme's ink colour. Use colour for status (ok, warn, danger, attention) and for user-assigned machine labels as described in section 4.

## Asset list

### 1. Core identity
| Asset | Formats | Notes |
|---|---|---|
| **Logomark** (the Omni symbol) | Single-colour SVG, with light and dark ink variants | Must read at 16 px. Use a simple shape that can express states such as idle, working, needs you and done |
| **Wordmark** "omnibots" | SVG, outlined | Lower case, without a trailing dot. Use the same spelling in lockups and live text |
| **Lockups** | SVG | Horizontal (mark + wordmark) and stacked |
| **Clear space and minimum size** | Short spec | |

### 2. App icons (PWA / iOS / desktop)
| Asset | Size | Used by |
|---|---|---|
| `icon.svg` | vector, square, 512 viewBox | favicon, manifest `any` |
| `icon-180.png` | 180×180 | iOS Home Screen (`apple-touch-icon`) — no transparency, iOS rounds the corners |
| `icon-512.png` | 512×512 | manifest |
| `icon-192.png` | 192×192 | manifest (Android) — new |
| `icon-maskable-512.png` | 512×512, safe zone = centre 80% | manifest `"purpose": "maskable"` |
| `favicon-32.png` | 32×32 | Existing PNG favicon |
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
- **Machine colour palette:** eight optional, user-assigned colours for machine labels. Apply colour to the machine glyph or its chip swatch. Choose hues that remain distinguishable under common forms of colour vision deficiency in both themes, and always show the machine name and glyph. The assigned colour identifies the machine and stays the same when its status changes.
- **Agent chips:** a frame or treatment that puts a vendor mark (Codex, Claude, Ollama…) next to a machine glyph without mixing up the brands.

### 5. UI tokens
| Token | Light | Dark | Use |
|---|---|---|---|
| `--bg` | `#f6f6f4` | `#0b0b0c` | App background |
| `--surface` | `#ffffff` | `#141416` | Panels and cards |
| `--surface-2` | `#f1f1ef` | `#1b1b1e` | Secondary surfaces |
| `--surface-3` | `#e7e7e4` | `#26262a` | Higher-contrast surfaces |
| `--border` | `rgba(0, 0, 0, 0.07)` | `rgba(255, 255, 255, 0.07)` | Default borders |
| `--border-strong` | `rgba(0, 0, 0, 0.13)` | `rgba(255, 255, 255, 0.14)` | Emphasised borders |
| `--text` | `#111111` | `#f2f2f0` | Primary text |
| `--muted` | `#6b6b68` | `#9b9b98` | Secondary text |
| `--faint` | `#9d9d99` | `#66666a` | Low-emphasis details |
| `--accent` | `#111111` | `#f2f2f0` | Primary actions and selection controls |
| `--accent-ink` | `#ffffff` | `#0b0b0c` | Foreground on accent fills |
| `--ok` | `#1f9d55` | `#3ccf7e` | Healthy or complete status |
| `--warn` | `#c2410c` | `#fb923c` | Warnings |
| `--danger` | `#b91c1c` | `#f87171` | Stop all and critical errors |
| `--attention` | `#1d4ed8` | `#9cc3ff` | Pending approvals |

`--danger` and `--attention` are new tokens for the brand rollout. Use monochrome styling for selection controls as part of that rollout. Pair status colours with a label or glyph.

Keep the existing system font stacks in both themes. Inter is a local fallback when available.

| Token | Font stack |
|---|---|
| `--font` | `-apple-system, BlinkMacSystemFont, "SF Pro Text", "Inter", system-ui, sans-serif` |
| `--mono` | `"SF Mono", ui-monospace, Menlo, Consolas, monospace` |

### 6. Open-source and marketing
| Asset | Size | Notes |
|---|---|---|
| README hero / banner | 1280×640 | Also the GitHub social preview |
| Social card (OG image) | 1200×630 | |
| Architecture diagram | SVG | Show how the hub routes work to machines you own. Follow the diagram notes below |
| Screenshots | phone 1179×2556, desktop 2560×1600 | Chat, approval card, Live workspace, Machines page |
| Short demo video / GIF | ≤ 30 s | Approve from the phone, then the agent finishes on the Mac |
| Docs favicon + header | | If you set up a docs site later |

Show the user connecting from a phone or laptop to the omnibots hub. Show Codex and Claude Code running on the hub Mac, with additional worker machines and adapters such as Ollama and Hermes labelled as planned. OpenAI Dots and Anthropic Claude Duet are cloud-based personal agent platforms. Place them outside the machines and connect them to the hub with a line labelled “Planned handoffs.” See [multi-machine.md](multi-machine.md) and [VISION.md](VISION.md).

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

Put exported files in `web/assets/` with the filenames above and source files in `design/brand/`. Use section 5 as the reference for `web/assets/app.css`. Wire the icon exports into the manifest and page headers, and apply the wordmark to the app and sign-in page during the brand rollout.
