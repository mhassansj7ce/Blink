# blink

A live, pixel-themed neighbourhood power outage map for quickly answering: **"Is it just my house, or is the whole street out?"**

Built with zero external API keys required — uses browser GPS, keyless OpenStreetMap Nominatim geocoding, an embedded Google Maps preview with pixel outage shadow overlays, WebSockets for live updates, and local median-based analytics.

---

## Features

- **Location-First Workflow**: Detects your real GPS location with optional continuous tracking and manual place search.
- **One-Tap Power Toggle (with Confirmation)**: Report **Light's gone** or **Light's back** with no signup or login required, protected by a confirmation modal.
- **Live Pixel Outage Map**: Embedded Google Maps satellite/street preview overlaid with translucent green/red pixel blocks reflecting real-time neighbourhood reports. Includes toggles for `Blocks On/Off` and `Pan Map / Inspect Blocks`, plus a pixel compass.
- **Automatic Local Reasoner & Gauge**: Compares your status against surrounding live reports to distinguish isolated fuse/breaker trips from wider area outages, displayed with a pixel radial gauge.
- **Outage Analytics Engine**: Interactive charts (`24H`, `7D`, `30D`) showing outage **Duration** and **Probability** for the selected area based on transition history and medians.
- **Animated Logo**: Custom blinking eye SVG integrated directly into the **i** of the **blink** wordmark.
- **Direct Android APK Download & PWA**: Includes a pre-built, signed Android WebView app (`public/downloads/blink.apk`) downloadable directly from the **Install APK** button in the header.

---

## Tech Stack

- **Frontend**: React 19, TypeScript, Vite, Tailwind CSS v4, Motion, Lucide React, Vite PWA
- **Backend**: Express, WebSocket (`ws`), Node.js (`tsx` in development)
- **Geocoding**: Keyless OpenStreetMap Nominatim proxy via Express routes
- **Mobile**: Signed native Android WebView APK (`app.blink.powermap`, minSdk 26 / Android 8.0, compileSdk & targetSdk 35 / Android 15)

---

## Getting Started

### Prerequisites

- Node.js 20+
- npm

### Installation & Development

```bash
npm install
npm run dev
```

The app runs on `http://localhost:3000`.

### Available Scripts

| Script | Description |
| --- | --- |
| `npm run dev` | Start Express + Vite dev server on port 3000 |
| `npm run build` | Build the production frontend into `dist/` |
| `npm run start` | Run the production server (`node server.ts`) |
| `npm run lint` | Type-check the codebase with `tsc --noEmit` |
| `npm run preview` | Preview the built static bundle |
| `npm run clean` | Remove `dist/` and compiled server output |

---

## Environment Variables

No API keys are required to run **blink**. Optional variables can be configured in `.env` (see `.env.example`):

- `APP_URL` — Public URL where the app is hosted.
- `APK_DOWNLOAD_URL` — Optional external redirect URL for the APK download. When unset, the server serves `public/downloads/blink.apk` directly.

---

## API & WebSocket Endpoints

| Endpoint | Method | Description |
| --- | --- | --- |
| `/ws` | WS | Real-time broadcast of neighbourhood power status updates |
| `/api/reports` | GET | Fetch active live power reports |
| `/api/report` | POST | Submit a `Light's gone` / `Light's back` report for coordinates |
| `/api/analytics?lat=&lng=` | GET | Fetch historical outage duration and probability data for an area |
| `/api/reverse-geocode?lat=&lng=` | GET | Resolve coordinates to a readable neighbourhood name |
| `/api/search-place?q=` | GET | Search for a place or address |
| `/api/download/apk-status` | GET | Check whether a local or external APK download is available |
| `/api/download/apk` | GET | Download the signed `blink.apk` Android installer |

---

## Android App (`blink.apk`)

A compiled, 16KB-page zipaligned, and RSA-signed (v2/v3) Android 15 (API 35) APK is bundled at:

```text
public/downloads/blink.apk
```

- **Package ID**: `app.blink.powermap`
- **Version**: `1.1.0` (`versionCode: 2`)
- **Compatibility**: Android 8.0 (API 26) through Android 15+ (API 35)
- **Permissions**: Internet, Network State, Fine & Coarse Location (for live GPS detection)

To install on Android, tap **Install APK** in the header and enable **Install unknown apps** for your browser if prompted.

---

## Project Structure

```text
├── public/
│   └── downloads/
│       └── blink.apk         # Signed Android WebView APK
├── src/
│   ├── components/           # UI components (map overlay, charts, gauge, logo, modals, install button)
│   ├── hooks/                # Custom React hooks
│   ├── types/                # Shared TypeScript interfaces
│   ├── utils/                # Geolocation & local outage analytics/reasoning helpers
│   ├── App.tsx               # Main application view
│   ├── index.css             # Tailwind CSS styles & logo animations
│   └── main.tsx              # React entry point
├── server.ts                 # Express server, WebSocket hub, & API routes
├── index.html                # HTML entry point
├── vite.config.ts            # Vite & PWA configuration
└── package.json
```
