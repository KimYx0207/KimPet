<div align="center">

<img src="assets/k-icon.png" alt="KimPet Logo" width="84" />

# KimPet · 老金桌宠

**A minimalist full-duplex voice & vision AI fluff-ball desktop pet living right on your screen**

[简体中文](README.md) · [English](README.en.md)

<p>
  <a href="LICENSE"><img alt="License" src="https://img.shields.io/badge/License-MIT-48c78e?style=flat-square" /></a>
  <img alt="Platform" src="https://img.shields.io/badge/Platform-Windows%20%7C%20macOS-1f2937?style=flat-square" />
  <img alt="Tech Stack" src="https://img.shields.io/badge/Stack-Electron%2043%20%7C%20React%2019%20%7C%20TypeScript-3178c6?style=flat-square" />
  <img alt="Realtime APIs" src="https://img.shields.io/badge/Realtime-MOSS--Live%20%7C%20OpenAI%20Realtime%20%7C%20Custom%20WS-8b5cf6?style=flat-square" />
</p>

</div>

---

## Overview

**KimPet (老金桌宠)** is a lightweight, open-source desktop AI companion built for **Windows and macOS**.

Living cleanly in your system tray / menu bar as an animated cartoon fluff-ball, KimPet supports **multiple customizable realtime APIs (with custom Base URLs & relay endpoints)**, natural full-duplex voice conversation with instant barge-in, live camera and screen-sharing vision, 30 expressive luminous anime faces, smooth dragging, and unified scaling.

> **Author & Source**: Kim (老金) · WeChat Official Account: **老金带你玩AI** · GitHub [KimYx0207](https://github.com/KimYx0207) · Website [aiking.dev](https://aiking.dev/)

---

## Preview

<div align="center">
  <table>
    <tr>
      <td align="center">
        <img src="docs/images/preview-devil.png" alt="Devil Fluff Pet Preview" width="260" />
        <br />
        <strong>Little Devil (Jet-black fluff · Red horns & wings · Wagging tail)</strong>
      </td>
      <td align="center">
        <img src="docs/images/preview-angel.png" alt="Angel Fluff Pet Preview" width="260" />
        <br />
        <strong>Little Angel (Snow-white fluff · Floating halo · Sky-blue wings)</strong>
      </td>
    </tr>
  </table>
</div>

---

## Key Features

- **Multi-Provider & Custom Base URL Support**: Not locked to a single vendor. Add, switch, and remove multiple API profiles with selectable realtime protocols (`MOSS-Live`, `OpenAI Realtime`, `Custom WebSocket`), custom `Base URL` (`wss://` or `https://` auto-normalized), `API Key` (with one-click console shortcut), and `Model ID`. Configuration is stored in the local application data directory. Connecting or fetching voices sends the API key in an authentication request to your selected provider or relay endpoint.
- **Full-Duplex Realtime Voice & Vision**: Talk naturally, interrupt mid-sentence anytime, auto-standby on silence, and wake by voice or vision. On video-capable endpoints (such as MOSS-Live 1.1), toggle **Webcam** or **Screen Sharing** with one click so the pet sees what you see.
- **30 Original Luminous Expressions**: Five expression categories covering voice states, warmth, reactions, vision, and tool states. Expressions switch automatically during conversation, standby, and pokes—or preview any of them manually via right-click or the dock sparkle button.
- **Built-in Modes, Custom Avatars & Smart Scaling**: Switch between **Devil**, **Angel**, **Classic (5 fur palettes)**, and **Custom Image / Animated GIF** (PNG / WebP / GIF / JPG with transparent cutout or circular badge crop). Defaults to a compact `78%` scale and resizes smoothly (`50%–140%`) via **mouse wheel over the pet** or Settings, while keeping speech bubbles crisp at `1:1` scale.
- **Unobtrusive Native Desktop UX**:
  - Runs purely in the Windows system tray / macOS menu bar (hidden from taskbar & Dock), with Launch at Login enabled by default (toggleable in Settings or tray menu);
  - Single-instance lock (re-launching wakes the existing pet instead of spawning duplicates);
  - Startup splash animation and pre-warmed side settings window for instant opening;
  - Speech subtitle bubble auto-hides after 5 seconds of quiet (pauses on hover).

---

## Quick Start

### Option 1: Download Prebuilt Installer (Recommended, No Node.js Required)

Grab the latest build from [**GitHub Releases**](https://github.com/KimYx0207/KimPet/releases/latest):

- **Windows**:
  - `KimPet-x.x.x-Win-Setup.exe` — Standard installer with desktop shortcut and launch-at-login support
  - `KimPet-x.x.x-Win-Portable.exe` — Single-file portable executable, zero installation
- **macOS**:
  - `KimPet-x.x.x-Mac-arm64.dmg` — Apple Silicon (M1 / M2 / M3 / M4)
  - `KimPet-x.x.x-Mac-x64.dmg` — Intel Macs
  - *Note: Releases are unsigned open-source builds. On first launch on macOS, right-click the app and choose **Open** (or allow it in **System Settings → Privacy & Security**).*

### Check for Updates and Install a New Version

Packaged releases check for updates about 10 seconds after startup, then every 6 hours. Available updates show a notification; background checks do not download files or interrupt calls. You can also select **Check for Updates** in the pet's context menu, the tray menu, or Settings. Both native menus include **Quit**.

| Current distribution | Update behavior |
| --- | --- |
| Windows `Win-Setup.exe` installation | Select **Update and Restart**. After download and verification, KimPet ends the call, installs the update, and restarts. Failed downloads can be retried. |
| Windows `Win-Portable.exe` | Opens the matching official portable download. Quit the old version and replace it manually after downloading. |
| macOS `.dmg` | Opens the DMG matching the running architecture for manual installation. The current unsigned DMG distribution does not use automatic application replacement. |
| Source development run | No in-app installation. Update the source and dependencies, then rebuild. |

Windows installations use `electron-updater` to verify the installer's SHA-512. Releases include `latest.yml` and differential update files. The current unsigned releases may still display operating system permission or security prompts; the updater does not bypass them. Older versions without an update entry need one manual installation of a version that includes this feature.

### Option 2: Run from Source / Build Locally (Developers)

**Requirements**: Node.js 22.12 or later (CI uses Node.js 22), Windows 10/11 or macOS 12+.

```bash
git clone https://github.com/KimYx0207/KimPet.git
cd KimPet
npm ci
npm start
```

> Note: Electron 43 downloads the runtime for your platform on its first launch. To prepare it in advance after `npm ci`, run `npm exec --no -- install-electron`. Access to Electron's download host is required.

Additional scripts:

```bash
npm run dev       # Renderer hot reload; restart after Electron main-process changes
npm run dist:win  # Build Windows NSIS Setup + Portable .exe into release/
npm run dist:mac  # Build macOS arm64 + x64 .dmg into release/
```

After `npm ci`, you can also use the launchers: double-click `启动毛球.bat` on Windows, or run `chmod +x start-mac.command` once and double-click `start-mac.command` on macOS. Each launch runs `npm start`, building the current source before opening the entry declared in `package.json`. Existing compiled files do not skip the build. Missing dependencies, Electron installation errors, and build failures are shown and stop startup instead of launching older output.

### Configure Your API Provider

1. Click the **Settings (gear)** icon on the right side of the pet's bottom dock (or right-click the tray icon and choose **Open Settings**).
2. Under **API & Connection**, pick a default profile or click **+ Add Provider**:
   - **MOSS-Live 1.1**: Protocol `MOSS-Live`, Base URL `wss://api.mosi.cn/v1/realtime`, Model `moss-live-1.1`;
   - **OpenAI Realtime / Compatible Proxy**: Protocol `OpenAI Realtime`, Base URL `wss://api.openai.com/v1/realtime` (or your relay URL), plus your realtime model ID;
   - **Custom WebSocket**: Protocol `Custom WebSocket`, a URL compatible with MOSS-Live messages, and your key. This option does not automatically adapt arbitrary WebSocket services.
3. Click the shortcut next to `API Key` to jump straight to the provider console, paste your key, and click **Save & Connect Now**.

### MOSS long-term memory

In **Settings → API & Connection**, select MOSS-Live, check **MOSS 长期记忆**, save and reconnect. **长期记忆已启用** means the server confirmed user-scoped memory. **接口未确认长期记忆** means voice is available but the service or relay did not confirm [user-scoped memory](https://platform.moss.cn/docs/reference/moss-live).

- Memory is off by default. Each opted-in profile saves a random ID locally and sends it to the selected service or relay. Use a trusted `wss://` or `https://` address without a `user` query parameter.
- Sessions with the same ID and MOSS tenant can share memories. The service decides what to recall. KimPet keeps no local transcript archive and cannot recover earlier chats.
- Turning memory off stops sending the ID on the next connection. Turning it back on reuses the ID. **重置记忆身份** switches to a new ID after saving and reconnecting. Neither action deletes cloud data. Add a separate profile to keep the original identity when changing endpoints or protocols.

---

## Desktop Interactions

| Action | Result |
| --- | --- |
| **Left-drag the pet** | Move anywhere on screen (position persisted, high-DPI safe) |
| **Mouse wheel over the pet** | Scale the pet and dock proportionally (`50%–140%`) |
| **Single click** | Pet/pat interaction (`beam` smiling reaction) |
| **Rapid 4× clicks** | Triggers the dizzy spiral easter-egg expression |
| **Right-click the pet** | Toggle the quick expression bar |
| **Right-click tray icon** | Show/hide pet, connect/disconnect, switch Devil/Angel/Custom, toggle launch at login, reset position, quit |

---

## Project Layout

The pet window owns the realtime session and media resources. The settings window sends commands and receives configuration and status over IPC; it does not open a second session.

| Layer | Responsibility |
| --- | --- |
| UI: `src/App.tsx`, `src/components/` | Display the pet, settings, and session state; forward user actions |
| Session and media: `src/services/` | Handle protocol events, negotiation, capture, encoding, playback, interruptions, and cleanup |
| Desktop host: `electron/` | Manage windows, tray, permissions, local configuration, and authenticated WebSocket connections |
| Shared contracts: `shared/` | Share configuration types, defaults, and provider capabilities between main and renderer processes |
| Regression and release: `tests/`, `.github/` | Verify behavior, build artifacts, and publish after version checks |

```text
├── assets/                   # Tray icon and K brand icon
├── docs/images/              # README previews and sponsorship QR codes
├── electron/
│   ├── main.ts               # Electron main process (tray, single-instance, drag, scale, hit-test, settings window)
│   ├── preload.ts            # ContextBridge IPC bridge
│   ├── config.ts             # Local multi-provider config persistence & migration
│   └── mossProxy.ts          # Generic authenticated realtime WebSocket proxy
├── shared/                  # Contracts shared by main and renderer processes
├── src/
│   ├── App.tsx               # Main pet overlay (bubble, status sync, bottom dock)
│   ├── components/
│   │   ├── FluffPetCanvas.tsx    # Original cartoon fluff-ball & 30-expression Canvas renderer
│   │   └── SettingsDrawer.tsx    # Side settings window (providers, persona/standby, appearance/scale)
│   ├── config/
│   │   ├── expressions.ts    # 30 expression parameter recipes
│   │   └── presets.ts        # Fur themes and built-in voice presets
│   └── services/
│       ├── mossLiveClient.ts # Multi-protocol full-duplex audio & vision client
│       ├── audioPlayer.ts    # Low-latency streaming PCM player with barge-in flush
│       └── videoStreamer.ts  # Webcam / screen-sharing WebCodecs encoder
├── tests/                   # Media, release planning, and launcher regressions
├── 启动毛球.bat              # Windows one-click launcher
└── start-mac.command         # macOS one-click launcher
```

---

## Development Scripts

```bash
npm run typecheck   # Type-check both renderer and Electron main process
npm test            # Node test runner: media, release planning, and launchers
npm run build       # Production build (renderer + Electron TypeScript)
node scripts/check-build.cjs # After building: verify emitted entry, dependencies, and resources
npm run dev         # Renderer hot reload; restart after main-process changes
npm start           # Build and launch desktop app
```

### Validation and Release

The `Validate Source` workflow uses Node.js 22 to run `npm ci`, type checks, regression tests, a production build, and build-reference checks on every push to `main` and every Pull Request. The final step reads the emitted entry, preload, and shared modules, checking dependency resolution and that referenced application and renderer resources exist and are covered by the packaging list. It runs independently of release planning, so source and test changes are still checked after the current version has already been published.

`Build & Release Installers` retains type checks, regression tests, and installer builds on Windows and macOS. Version or release-configuration changes on `main`, matching `v*` tags, and manual runs first check release eligibility. Only `main` or a tag matching the `package.json` version may publish; manual runs on other branches only build. Published versions are skipped, and an existing tag pointing at another commit cannot be overwritten.

Automated regressions exercise real application modules with controlled substitutes for media devices, clocks, transports, or launcher commands. They cover negotiated limits, dual video streams, retries, interruptions, cleanup, release planning, and startup failures. They do not establish real microphone, camera, screen-capture, remote-service, or installed-application behavior. Target-system checks for permissions, shared video, voice interaction, and resource release on exit remain part of release validation.

---

## Author & Community

<div align="center">
  <p><strong>More AI tools, open-source workflows, and tutorials</strong></p>
  <p>
    👤 <strong>Author: Kim (老金)</strong> | 🔗 <a href="https://github.com/KimYx0207">GitHub</a> | 🌐 <a href="https://aiking.dev/">aiking.dev</a> | 𝕏 <a href="https://x.com/KimYx0207">@KimYx0207</a> | 📱 WeChat Official Account: <strong>老金带你玩AI</strong>
  </p>
  <p>Feishu Knowledge Base & Community Group: <a href="https://my.feishu.cn/wiki/OhQ8wqntFihcI1kWVDlcNdpznFf">Long-term Updates</a></p>
</div>

### ☕ Buy Me a Coffee

<div align="center">
  <p><strong>If KimPet brings joy or helps your workflow, feel free to support ongoing development!</strong></p>
  <table align="center">
    <tr>
      <td align="center">
        <img src="docs/images/wechat-pay.jpg" alt="WeChat Pay QR Code" width="260" />
        <br />
        <strong>WeChat Pay</strong>
      </td>
      <td align="center">
        <img src="docs/images/alipay.jpg" alt="Alipay QR Code" width="260" />
        <br />
        <strong>Alipay</strong>
      </td>
    </tr>
  </table>
</div>

---

## Acknowledgments & Inspiration

- **[GrinZero/super-looi](https://github.com/GrinZero/super-looi)** (GPL-3.0): Inspired the minimalist luminous geometric face concept. All Electron/React/Canvas 2D rendering code, cartoon fluff-ball artwork, and the 30 expression definitions in KimPet are independently written from scratch, with no source code or image assets copied from `super-looi`.
- **[MOSS-Live 1.1](https://platform.moss.cn/docs/models/moss-live-1.1)**: Public full-duplex realtime audio & vision API documentation.
- Thanks to the open-source communities behind **Electron**, **React**, **TypeScript**, **Vite**, and **Lucide**.

---

## Contributing & License

- Issues and Pull Requests are welcome—whether for new pet skins, expressions, or additional realtime API protocols.
- Released under the [MIT License](LICENSE). All source code and graphics are original and open to reuse with attribution.

<div align="center">
  <p>⭐ If you like this little desktop fluff-ball, consider giving it a Star!</p>
</div>

For a new release, update the package and lockfile versions together and add user-facing notes at `docs/releases/vVERSION.md`. The release gate rejects missing notes and never overwrites an already published version.
