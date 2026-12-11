<div align="center">

<img src="assets/k-icon.png" alt="KimPet Logo" width="84" />

# KimPet · 老金桌宠

**A minimalist full-duplex voice & vision AI fluff-ball desktop pet living right on your screen**

[简体中文](README.md) · [English](README.en.md)

<p>
  <a href="LICENSE"><img alt="License" src="https://img.shields.io/badge/License-MIT-48c78e?style=flat-square" /></a>
  <img alt="Platform" src="https://img.shields.io/badge/Platform-Windows%20%7C%20macOS-1f2937?style=flat-square" />
  <img alt="Tech Stack" src="https://img.shields.io/badge/Stack-Electron%2037%20%7C%20React%2019%20%7C%20TypeScript-3178c6?style=flat-square" />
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

- **Multi-Provider & Custom Base URL Support**: Not locked to a single vendor. Add, switch, and remove multiple API profiles with selectable realtime protocols (`MOSS-Live`, `OpenAI Realtime`, `Custom WebSocket`), custom `Base URL` (`wss://` or `https://` auto-normalized), `API Key` (with one-click console shortcut), and `Model ID`. All keys are stored locally on your machine only.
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

### Option 2: Run from Source / Build Locally (Developers)

**Requirements**: Node.js 20+ (22 / 24 recommended), Windows 10/11 or macOS 12+.

```bash
git clone https://github.com/KimYx0207/KimPet.git
cd KimPet
npm install
npm start
```

> Note: If postinstall scripts are disabled in your npm setup, run `node node_modules/electron/install.js` once.

Additional scripts:

```bash
npm run dev       # Vite + Electron hot-reload dev mode
npm run dist:win  # Build Windows NSIS Setup + Portable .exe into release/
npm run dist:mac  # Build macOS arm64 + x64 .dmg into release/
```

You can also use the one-click launchers: double-click `启动毛球.bat` on Windows, or run `chmod +x start-mac.command` once and double-click `start-mac.command` on macOS.

### Configure Your API Provider

1. Click the **Settings (gear)** icon on the right side of the pet's bottom dock (or right-click the tray icon and choose **Open Settings**).
2. Under **API & Connection**, pick a default profile or click **+ Add Provider**:
   - **MOSS-Live 1.1**: Protocol `MOSS-Live`, Base URL `wss://api.mosi.cn/v1/realtime`, Model `moss-live-1.1`;
   - **OpenAI Realtime / Compatible Proxy**: Protocol `OpenAI Realtime`, Base URL `wss://api.openai.com/v1/realtime` (or your relay URL), plus your realtime model ID;
   - **Custom WebSocket**: Protocol `Custom WebSocket`, custom URL & key.
3. Click the shortcut next to `API Key` to jump straight to the provider console, paste your key, and click **Save & Connect Now**.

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

```text
├── assets/                   # Tray icon and K brand icon
├── docs/images/              # README previews and sponsorship QR codes
├── electron/
│   ├── main.ts               # Electron main process (tray, single-instance, drag, scale, hit-test, settings window)
│   ├── preload.ts            # ContextBridge IPC bridge
│   ├── config.ts             # Local multi-provider config persistence & migration
│   └── mossProxy.ts          # Generic authenticated realtime WebSocket proxy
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
├── 启动毛球.bat              # Windows one-click launcher
└── start-mac.command         # macOS one-click launcher
```

---

## Development Scripts

```bash
npm run typecheck   # Type-check both renderer and Electron main process
npm run build       # Production build (renderer + Electron TypeScript)
npm run dev         # Start Vite + Electron dev mode
npm start           # Build and launch desktop app
```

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
