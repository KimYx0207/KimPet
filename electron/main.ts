import {
  app,
  BrowserWindow,
  desktopCapturer,
  dialog,
  ipcMain,
  Menu,
  nativeImage,
  screen,
  session,
  shell,
  Tray,
} from 'electron';
import fs from 'node:fs';
import path from 'node:path';
import { loadConfig, saveConfig, type ProviderProtocol, type StoredConfig } from './config';
import { MossLiveProxy } from './mossProxy';

const TOP_TEXT_WIDTH = 360;
const TOP_TEXT_HEIGHT = 176;
const PET_BODY_WIDTH = 360;
const PET_BODY_HEIGHT = 340;
const SETTINGS_WIDTH = 476;
const SETTINGS_HEIGHT = 620;
const SPLASH_SIZE = 210;

const isCapturePreview = process.argv.includes('--capture-preview');

// Single-instance lock: prevent duplicate pets and wake existing instance instead
if (!isCapturePreview) {
  const gotLock = app.requestSingleInstanceLock();
  if (!gotLock) {
    app.quit();
  }
}

let mainWindow: BrowserWindow | null = null;
let settingsWindow: BrowserWindow | null = null;
let splashWindow: BrowserWindow | null = null;
let tray: Tray | null = null;
let mossProxy: MossLiveProxy | null = null;
let preferredScreenSourceId: string | null = null;
let isQuitting = false;
let petShownOnce = false;
let currentPetScale = 0.78;
let petTopInteractive = false;
let petQuickExprOpen = false;
let mainIgnoreMouseState = true;
let hitTestTimer: NodeJS.Timeout | null = null;
let latestConnectionStatus: { state: string; detail?: string } = {
  state: 'disconnected',
  detail: '未连接',
};

// Track DPI-safe drag offsets, locked dimensions, and 60fps main-process drag timer per window
const dragSessions = new Map<
  number,
  {
    offsetX: number;
    offsetY: number;
    width: number;
    height: number;
    timer: NodeJS.Timeout;
  }
>();

function clampScale(val: number): number {
  if (!Number.isFinite(val)) return 0.78;
  return Math.round(Math.max(0.5, Math.min(1.4, val)) * 100) / 100;
}

function getScaledPetSize(scale = currentPetScale): { width: number; height: number } {
  return {
    width: Math.max(TOP_TEXT_WIDTH, Math.round(PET_BODY_WIDTH * scale)),
    height: TOP_TEXT_HEIGHT + Math.round(PET_BODY_HEIGHT * scale),
  };
}

function safeSend(win: BrowserWindow | null, channel: string, ...args: unknown[]): void {
  if (!win || win.isDestroyed()) return;
  const wc = win.webContents;
  if (!wc || wc.isDestroyed()) return;
  try {
    wc.send(channel, ...args);
  } catch {
    // ignore late messages during window teardown
  }
}

function getLockedSize(win: BrowserWindow): { width: number; height: number } {
  if (win === settingsWindow) {
    return { width: SETTINGS_WIDTH, height: SETTINGS_HEIGHT };
  }
  return getScaledPetSize(currentPetScale);
}

function setMainIgnoreMouse(ignore: boolean): void {
  if (!mainWindow || mainWindow.isDestroyed()) return;
  if (ignore && dragSessions.size > 0) return;
  if (mainIgnoreMouseState === ignore) return;
  mainIgnoreMouseState = ignore;
  // Never pass { forward: true } on Windows: its WH_MOUSE_LL hook breaks after
  // global screenshot overlays like Ctrl+Alt+A. Our 30ms GetCursorPos loop below
  // handles hit-testing deterministically without any low-level mouse hook.
  mainWindow.setIgnoreMouseEvents(ignore);
}

function startPetHitTestLoop(): void {
  if (hitTestTimer || isCapturePreview) return;
  hitTestTimer = setInterval(() => {
    if (!mainWindow || mainWindow.isDestroyed() || !mainWindow.isVisible()) return;
    if (dragSessions.size > 0) {
      setMainIgnoreMouse(false);
      return;
    }

    const pt = screen.getCursorScreenPoint();
    const b = mainWindow.getBounds();
    const lx = pt.x - b.x;
    const ly = pt.y - b.y;

    if (lx < 0 || lx > b.width || ly < 0 || ly > b.height) {
      setMainIgnoreMouse(true);
      return;
    }

    // Top text area stays at fixed 1:1 scale so speech bubbles remain legible at any petScale
    const scale = currentPetScale || 0.78;
    const topLeft = (b.width - TOP_TEXT_WIDTH) / 2;
    const inTopBubble =
      petTopInteractive &&
      ly >= 0 &&
      ly <= TOP_TEXT_HEIGHT + 8 &&
      lx >= topLeft &&
      lx <= topLeft + TOP_TEXT_WIDTH;

    // Convert window-local DIP coordinates back to unscaled 360x340 pet+dock stage
    // anchored at bottom-center (matching CSS transform-origin: center bottom)
    const ux = (lx - b.width / 2) / scale + PET_BODY_WIDTH / 2;
    const uy = PET_BODY_HEIGHT - (b.height - ly) / scale;

    const inPet = uy >= 0 && uy <= 262 && ux >= 20 && ux <= 340;
    const inDock = uy >= 248 && uy <= PET_BODY_HEIGHT && ux >= 0 && ux <= PET_BODY_WIDTH;

    const quickBottom = Math.round(86 * scale);
    const quickLeft = (b.width - 324) / 2;
    const inQuickExpr =
      petQuickExprOpen &&
      ly >= b.height - quickBottom - 104 &&
      ly <= b.height - quickBottom + 8 &&
      lx >= quickLeft &&
      lx <= quickLeft + 324;

    setMainIgnoreMouse(!(inDock || inPet || inTopBubble || inQuickExpr));
  }, 30);
}

function stopPetHitTestLoop(): void {
  if (hitTestTimer) {
    clearInterval(hitTestTimer);
    hitTestTimer = null;
  }
}

function applyPetScale(nextScaleRaw: number): number {
  const nextScale = clampScale(nextScaleRaw);
  currentPetScale = nextScale;
  if (mainWindow && !mainWindow.isDestroyed()) {
    const oldBounds = mainWindow.getBounds();
    const nextSize = getScaledPetSize(nextScale);
    const wa = screen.getDisplayMatching(oldBounds).workArea;
    // Anchor around bottom-center so pet stays planted in place while resizing
    const anchorX = oldBounds.x + oldBounds.width / 2;
    const anchorY = oldBounds.y + oldBounds.height;
    const rawX = Math.round(anchorX - nextSize.width / 2);
    const rawY = Math.round(anchorY - nextSize.height);
    const nextX = Math.max(wa.x - 40, Math.min(rawX, wa.x + wa.width - nextSize.width + 40));
    const nextY = Math.max(wa.y - 40, Math.min(rawY, wa.y + wa.height - nextSize.height + 40));

    mainWindow.setBounds({
      x: nextX,
      y: nextY,
      width: nextSize.width,
      height: nextSize.height,
    });
  }
  return nextScale;
}

const MAX_CUSTOM_AVATAR_BYTES = 8 * 1024 * 1024;
const AVATAR_MIME_MAP: Record<string, string> = {
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.gif': 'image/gif',
};

function getCustomAvatarPath(fileName: string): string | null {
  if (!fileName || path.basename(fileName) !== fileName) return null;
  const ext = path.extname(fileName).toLowerCase();
  if (!AVATAR_MIME_MAP[ext]) return null;
  return path.join(app.getPath('userData'), fileName);
}

function readCustomAvatarDataUrl(fileName?: string): string | null {
  if (!fileName) return null;
  const fullPath = getCustomAvatarPath(fileName);
  if (!fullPath || !fs.existsSync(fullPath)) return null;
  try {
    const stat = fs.statSync(fullPath);
    if (!stat.isFile() || stat.size === 0 || stat.size > MAX_CUSTOM_AVATAR_BYTES) return null;
    const ext = path.extname(fullPath).toLowerCase();
    const mime = AVATAR_MIME_MAP[ext];
    if (!mime) return null;
    const base64 = fs.readFileSync(fullPath).toString('base64');
    return `data:${mime};base64,${base64}`;
  } catch {
    return null;
  }
}

function removeSavedCustomAvatarFiles(): void {
  const userDataDir = app.getPath('userData');
  for (const ext of Object.keys(AVATAR_MIME_MAP)) {
    const candidate = path.join(userDataDir, `custom-avatar${ext}`);
    if (fs.existsSync(candidate)) {
      try {
        fs.unlinkSync(candidate);
      } catch {
        // ignore locked or already deleted file
      }
    }
  }
}

function createTrayIcon(): Electron.NativeImage {
  const iconPath = path.join(__dirname, '../assets/tray-icon.png');
  if (fs.existsSync(iconPath)) {
    const img = nativeImage.createFromPath(iconPath);
    if (process.platform === 'darwin') {
      return img.resize({ width: 18, height: 18 });
    }
    return img;
  }
  return nativeImage.createEmpty();
}

function getAppIconPath(): string | undefined {
  const p = path.join(__dirname, '../assets/k-icon.png');
  return fs.existsSync(p) ? p : undefined;
}

function getSafeStartPosition(cfg: StoredConfig): { x: number; y: number } {
  const primary = screen.getPrimaryDisplay().workArea;
  const sz = getScaledPetSize(clampScale(cfg.petScale ?? 0.78));
  const defaultX = primary.x + primary.width - sz.width - 20;
  const defaultY = primary.y + primary.height - sz.height - 12;

  if (typeof cfg.windowX === 'number' && typeof cfg.windowY === 'number') {
    const displays = screen.getAllDisplays();
    const visible = displays.some((d) => {
      const b = d.workArea;
      return (
        cfg.windowX! + 80 >= b.x &&
        cfg.windowX! <= b.x + b.width - 80 &&
        cfg.windowY! + 80 >= b.y &&
        cfg.windowY! <= b.y + b.height - 80
      );
    });
    if (visible) {
      return { x: Math.round(cfg.windowX), y: Math.round(cfg.windowY) };
    }
  }
  return { x: Math.round(defaultX), y: Math.round(defaultY) };
}

function loadAppPage(win: BrowserWindow, query?: Record<string, string>): void {
  const isDev = process.argv.includes('--dev') && !app.isPackaged;
  const devUrl = process.env.VITE_DEV_SERVER_URL || 'http://localhost:5173';
  if (isDev) {
    const url = new URL(devUrl);
    if (query) {
      for (const [k, v] of Object.entries(query)) {
        url.searchParams.set(k, v);
      }
    }
    win.loadURL(url.toString());
  } else {
    win.loadFile(path.join(__dirname, '../dist/index.html'), {
      query: query && Object.keys(query).length > 0 ? query : undefined,
    });
  }
}

function createSplashWindow(): void {
  if (isCapturePreview) return;

  const primary = screen.getPrimaryDisplay().workArea;
  const x = Math.round(primary.x + (primary.width - SPLASH_SIZE) / 2);
  const y = Math.round(primary.y + (primary.height - SPLASH_SIZE) / 2);

  splashWindow = new BrowserWindow({
    width: SPLASH_SIZE,
    height: SPLASH_SIZE,
    x,
    y,
    title: '',
    transparent: true,
    frame: false,
    thickFrame: false,
    roundedCorners: false,
    hasShadow: false,
    resizable: false,
    maximizable: false,
    minimizable: false,
    fullscreenable: false,
    alwaysOnTop: true,
    skipTaskbar: true,
    focusable: false,
    backgroundColor: '#00000000',
  });

  splashWindow.setMenu(null);
  splashWindow.setAlwaysOnTop(true, 'screen-saver');

  const html = `<!doctype html>
<html>
<head><meta charset="utf-8"><style>
  html,body{margin:0;width:100%;height:100%;background:transparent;display:flex;align-items:center;justify-content:center;font-family:'PingFang SC','Microsoft YaHei UI',sans-serif;overflow:hidden;user-select:none}
  .card{width:172px;height:172px;border-radius:28px;background:rgba(16,16,22,0.92);border:1.5px solid rgba(239,230,213,0.18);display:flex;flex-direction:column;align-items:center;justify-content:center;gap:12px;box-shadow:0 12px 28px rgba(0,0,0,0.42);animation:pop .24s ease-out}
  .ring-wrap{position:relative;width:64px;height:64px;display:flex;align-items:center;justify-content:center}
  .ring{position:absolute;inset:0;border-radius:50%;border:2.5px solid rgba(239,230,213,0.12);border-top-color:#48c78e;animation:spin .95s linear infinite}
  .logo{width:48px;height:48px;border-radius:50%;background:#0d0d11;border:1.5px solid rgba(243,237,224,0.45);display:flex;align-items:center;justify-content:center}
  .title{color:#f3ede0;font-size:13px;font-weight:700;letter-spacing:.3px}
  .sub{color:#a6a095;font-size:11px;margin-top:-6px}
  @keyframes spin{to{transform:rotate(360deg)}}
  @keyframes pop{from{opacity:0;transform:scale(.9)}to{opacity:1;transform:scale(1)}}
</style></head>
<body>
  <div class="card">
    <div class="ring-wrap">
      <div class="ring"></div>
      <div class="logo">
        <svg width="26" height="26" viewBox="0 0 32 32" fill="none">
          <path d="M11 8.5H14.3V15L20 8.5H23.8L17.5 15.5L24.2 23.5H20.1L15.2 17.8L14.3 18.8V23.5H11V8.5Z" fill="#fff"/>
        </svg>
      </div>
    </div>
    <div class="title">老金桌宠</div>
    <div class="sub">毛球唤醒中…</div>
  </div>
</body>
</html>`;

  splashWindow.loadURL(`data:text/html;charset=utf-8,${encodeURIComponent(html)}`);
  splashWindow.on('closed', () => {
    splashWindow = null;
  });
}

function revealPetAndCloseSplash(): void {
  if (petShownOnce) return;
  petShownOnce = true;

  if (mainWindow && !mainWindow.isDestroyed()) {
    mainWindow.showInactive();
    mainWindow.moveTop();
  }
  if (splashWindow && !splashWindow.isDestroyed()) {
    splashWindow.close();
    splashWindow = null;
  }
}

function setupPermissions(): void {
  session.defaultSession.setPermissionRequestHandler((_wc, permission, callback) => {
    const allowed = ['media', 'display-capture', 'audioCapture', 'mediaKeySystem'];
    callback(allowed.includes(permission));
  });

  session.defaultSession.setDisplayMediaRequestHandler(async (_request, callback) => {
    try {
      const sources = await desktopCapturer.getSources({ types: ['screen', 'window'] });
      if (sources.length === 0) {
        callback({});
        return;
      }
      const chosen =
        sources.find((s) => s.id === preferredScreenSourceId) ??
        sources.find((s) => s.id.startsWith('screen:')) ??
        sources[0];
      callback({ video: chosen });
    } catch {
      callback({});
    }
  });
}

function createWindow(): void {
  const cfg = loadConfig();
  currentPetScale = clampScale(cfg.petScale ?? 0.78);
  const sz = getScaledPetSize(currentPetScale);
  const pos = getSafeStartPosition(cfg);

  mainWindow = new BrowserWindow({
    width: sz.width,
    height: sz.height,
    x: pos.x,
    y: pos.y,
    title: '',
    show: isCapturePreview,
    transparent: true,
    frame: false,
    thickFrame: false,
    roundedCorners: false,
    hasShadow: false,
    resizable: false,
    maximizable: false,
    minimizable: false,
    fullscreenable: false,
    autoHideMenuBar: true,
    alwaysOnTop: cfg.alwaysOnTop,
    skipTaskbar: true,
    icon: getAppIconPath(),
    backgroundColor: '#00000000',
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
      backgroundThrottling: false,
    },
  });

  mainWindow.setMenu(null);
  mainWindow.setAlwaysOnTop(cfg.alwaysOnTop, 'screen-saver');
  if (process.platform === 'darwin') {
    mainWindow.setVisibleOnAllWorkspaces(true, { visibleOnFullScreen: true });
  }
  mainIgnoreMouseState = true;
  mainWindow.setIgnoreMouseEvents(true);
  startPetHitTestLoop();

  mainWindow.webContents.on('did-finish-load', () => {
    if (mainWindow && !mainWindow.isDestroyed() && !mainWindow.webContents.isDestroyed()) {
      mainWindow.webContents.setZoomFactor(1);
    }
  });

  mainWindow.once('ready-to-show', () => {
    if (!isCapturePreview) {
      revealPetAndCloseSplash();
    }
  });
  setTimeout(() => revealPetAndCloseSplash(), 3500);

  const previewIdx = process.argv.indexOf('--capture-preview');
  if (previewIdx !== -1 && process.argv[previewIdx + 1]) {
    const outPath = process.argv[previewIdx + 1];
    mainWindow.webContents.once('did-finish-load', () => {
      setTimeout(async () => {
        if (!mainWindow || mainWindow.isDestroyed()) return;
        try {
          const img = await mainWindow.webContents.capturePage();
          fs.writeFileSync(outPath, img.toPNG());
        } finally {
          isQuitting = true;
          app.quit();
        }
      }, 1400);
    });
  }

  const exprIdx = process.argv.indexOf('--expr');
  const exprQuery = exprIdx !== -1 && process.argv[exprIdx + 1] ? process.argv[exprIdx + 1] : '';
  const modeIdx = process.argv.indexOf('--mode');
  const modeQuery = modeIdx !== -1 && process.argv[modeIdx + 1] ? process.argv[modeIdx + 1] : '';
  const query: Record<string, string> = {};
  if (exprQuery) query.expr = exprQuery;
  if (modeQuery) query.mode = modeQuery;
  loadAppPage(mainWindow, Object.keys(query).length > 0 ? query : undefined);

  mainWindow.on('moved', () => {
    if (!mainWindow || mainWindow.isDestroyed()) return;
    const [x, y] = mainWindow.getPosition();
    saveConfig({ windowX: x, windowY: y });
  });

  mainWindow.on('close', (e) => {
    if (!isQuitting) {
      e.preventDefault();
      mainWindow?.hide();
      if (settingsWindow && !settingsWindow.isDestroyed()) {
        settingsWindow.hide();
      }
    }
  });

  mainWindow.on('closed', () => {
    stopPetHitTestLoop();
    mainWindow = null;
  });
}

function computeSettingsPosition(): { x: number; y: number } {
  const fallbackSz = getScaledPetSize(currentPetScale);
  const petBounds =
    mainWindow && !mainWindow.isDestroyed()
      ? mainWindow.getBounds()
      : { x: 1200, y: 450, width: fallbackSz.width, height: fallbackSz.height };
  const display = screen.getDisplayMatching(petBounds);
  const wa = display.workArea;

  const petCenterX = petBounds.x + petBounds.width / 2;
  const displayCenterX = wa.x + wa.width / 2;

  let x =
    petCenterX >= displayCenterX
      ? petBounds.x - SETTINGS_WIDTH + 20
      : petBounds.x + petBounds.width - 20;

  x = Math.max(wa.x + 12, Math.min(x, wa.x + wa.width - SETTINGS_WIDTH - 12));

  let y = petBounds.y + petBounds.height - SETTINGS_HEIGHT - 16;
  y = Math.max(wa.y + 12, Math.min(y, wa.y + wa.height - SETTINGS_HEIGHT - 12));

  return { x: Math.round(x), y: Math.round(y) };
}

function createHiddenSettingsWindow(): BrowserWindow {
  const pos = computeSettingsPosition();
  const cfg = loadConfig();

  const win = new BrowserWindow({
    width: SETTINGS_WIDTH,
    height: SETTINGS_HEIGHT,
    minWidth: SETTINGS_WIDTH,
    maxWidth: SETTINGS_WIDTH,
    minHeight: SETTINGS_HEIGHT,
    maxHeight: SETTINGS_HEIGHT,
    x: pos.x,
    y: pos.y,
    title: '',
    show: false,
    transparent: true,
    frame: false,
    thickFrame: false,
    roundedCorners: false,
    hasShadow: false,
    resizable: false,
    maximizable: false,
    minimizable: false,
    fullscreenable: false,
    autoHideMenuBar: true,
    alwaysOnTop: cfg.alwaysOnTop,
    skipTaskbar: true,
    icon: getAppIconPath(),
    backgroundColor: '#00000000',
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
    },
  });

  win.setMenu(null);
  win.setAlwaysOnTop(cfg.alwaysOnTop, 'screen-saver');
  loadAppPage(win, { view: 'settings' });

  win.on('close', (e) => {
    if (!isQuitting) {
      e.preventDefault();
      win.hide();
      safeSend(mainWindow, 'settings:open-changed', false);
    }
  });

  win.on('closed', () => {
    if (settingsWindow === win) {
      settingsWindow = null;
    }
    safeSend(mainWindow, 'settings:open-changed', false);
  });

  settingsWindow = win;
  return win;
}

function openOrToggleSettingsWindow(): void {
  if (!settingsWindow || settingsWindow.isDestroyed()) {
    const win = createHiddenSettingsWindow();
    const pos = computeSettingsPosition();
    win.setBounds({
      x: pos.x,
      y: pos.y,
      width: SETTINGS_WIDTH,
      height: SETTINGS_HEIGHT,
    });
    win.show();
    win.moveTop();
    win.focus();
    safeSend(mainWindow, 'settings:open-changed', true);
    return;
  }

  if (settingsWindow.isVisible()) {
    settingsWindow.hide();
    safeSend(mainWindow, 'settings:open-changed', false);
    return;
  }

  const pos = computeSettingsPosition();
  settingsWindow.setBounds({
    x: pos.x,
    y: pos.y,
    width: SETTINGS_WIDTH,
    height: SETTINGS_HEIGHT,
  });
  settingsWindow.show();
  settingsWindow.moveTop();
  settingsWindow.focus();
  safeSend(mainWindow, 'settings:open-changed', true);
}

function applyAutoLaunch(enabled: boolean): void {
  if (isCapturePreview) return;
  if (process.platform !== 'win32' && process.platform !== 'darwin') return;
  try {
    if (app.isPackaged) {
      app.setLoginItemSettings({
        openAtLogin: enabled,
        openAsHidden: false,
      });
    } else if (process.platform === 'win32') {
      app.setLoginItemSettings({
        openAtLogin: enabled,
        path: process.execPath,
        args: [path.resolve(app.getAppPath())],
      });
    } else {
      app.setLoginItemSettings({
        openAtLogin: enabled,
      });
    }
  } catch {
    // ignore restricted environments where login item registration fails
  }
}

function createTrayMenu(): Menu {
  const currentCfg = loadConfig();
  return Menu.buildFromTemplate([
    {
      label: '显示 / 置前毛球',
      click: () => {
        if (mainWindow && !mainWindow.isDestroyed()) {
          mainWindow.showInactive();
          mainWindow.moveTop();
        }
      },
    },
    {
      label: '隐藏毛球',
      click: () => {
        mainWindow?.hide();
        if (settingsWindow && !settingsWindow.isDestroyed()) {
          settingsWindow.hide();
        }
      },
    },
    { type: 'separator' },
    {
      label: '连接语音通话',
      click: () => {
        mainWindow?.showInactive();
        safeSend(mainWindow, 'pet:connect-command', 'connect');
      },
    },
    {
      label: '断开语音通话',
      click: () => {
        safeSend(mainWindow, 'pet:connect-command', 'disconnect');
      },
    },
    { type: 'separator' },
    {
      label: '切换：小恶魔毛球',
      click: () => {
        const next = saveConfig({ characterMode: 'devil' });
        safeSend(mainWindow, 'config:changed', next);
        safeSend(settingsWindow, 'config:changed', next);
      },
    },
    {
      label: '切换：小天使毛球',
      click: () => {
        const next = saveConfig({ characterMode: 'angel' });
        safeSend(mainWindow, 'config:changed', next);
        safeSend(settingsWindow, 'config:changed', next);
      },
    },
    {
      label: '切换：自定义形象',
      click: () => {
        const cfg = loadConfig();
        const hasAvatar = Boolean(readCustomAvatarDataUrl(cfg.customAvatarFile));
        const next = saveConfig({ characterMode: 'custom' });
        safeSend(mainWindow, 'config:changed', next);
        safeSend(settingsWindow, 'config:changed', next);
        if (!hasAvatar) {
          mainWindow?.showInactive();
          openOrToggleSettingsWindow();
        }
      },
    },
    { type: 'separator' },
    {
      label: '开机自动启动',
      type: 'checkbox',
      checked: currentCfg.autoLaunch,
      click: (menuItem) => {
        const next = saveConfig({ autoLaunch: menuItem.checked });
        applyAutoLaunch(next.autoLaunch);
        safeSend(mainWindow, 'config:changed', next);
        safeSend(settingsWindow, 'config:changed', next);
      },
    },
    {
      label: '打开设置',
      click: () => {
        mainWindow?.showInactive();
        openOrToggleSettingsWindow();
      },
    },
    {
      label: '重置到右下角',
      click: () => {
        if (!mainWindow || mainWindow.isDestroyed()) return;
        const primary = screen.getPrimaryDisplay().workArea;
        const sz = getScaledPetSize(currentPetScale);
        const x = Math.round(primary.x + primary.width - sz.width - 20);
        const y = Math.round(primary.y + primary.height - sz.height - 12);
        mainWindow.setBounds({ x, y, width: sz.width, height: sz.height });
        mainWindow.showInactive();
        mainWindow.moveTop();
      },
    },
    { type: 'separator' },
    {
      label: '退出老金桌宠',
      click: () => {
        isQuitting = true;
        mossProxy?.gracefulClose();
        app.quit();
      },
    },
  ]);
}

function refreshTrayMenu(): void {
  if (tray && !tray.isDestroyed()) {
    tray.setContextMenu(createTrayMenu());
  }
}

function createTray(): void {
  tray = new Tray(createTrayIcon());
  tray.setToolTip('老金桌宠 · 关注公众号“老金带你玩AI”');
  tray.setContextMenu(createTrayMenu());
  tray.on('click', () => {
    if (!mainWindow || mainWindow.isDestroyed()) return;
    if (mainWindow.isVisible()) {
      mainWindow.moveTop();
    } else {
      mainWindow.showInactive();
      mainWindow.moveTop();
    }
  });
}

function registerIpc(): void {
  mossProxy = new MossLiveProxy({
    onOpen: () => safeSend(mainWindow, 'moss:open'),
    onJson: (msg) => safeSend(mainWindow, 'moss:json', msg),
    onBinary: (bytes) => safeSend(mainWindow, 'moss:binary', bytes),
    onClose: (code, reason) => safeSend(mainWindow, 'moss:close', { code, reason }),
    onError: (message) => safeSend(mainWindow, 'moss:error', message),
  });

  ipcMain.on('app:renderer-ready', () => {
    revealPetAndCloseSplash();
  });

  ipcMain.on('window:set-ignore-mouse', (e, ignore: boolean) => {
    const win = BrowserWindow.fromWebContents(e.sender);
    if (!win || win.isDestroyed() || win !== mainWindow) return;
    // Renderer can eagerly request non-ignoring; ignoring is governed safely by main hit-test loop
    if (!ignore) {
      setMainIgnoreMouse(false);
    }
  });

  ipcMain.on('window:set-top-interactive', (_e, active: boolean) => {
    petTopInteractive = Boolean(active);
  });

  ipcMain.on('window:set-quick-expr-open', (_e, open: boolean) => {
    petQuickExprOpen = Boolean(open);
  });

  // Main-process 60fps cursor-tracking drag: works reliably even when mainWindow has focusable:false
  // and locks exact width/height via setBounds so high-DPI Windows never grows the window.
  const stopDrag = (senderId: number) => {
    const existing = dragSessions.get(senderId);
    if (existing) {
      clearInterval(existing.timer);
      dragSessions.delete(senderId);
    }
  };

  ipcMain.on('window:drag-start', (e) => {
    const win = BrowserWindow.fromWebContents(e.sender);
    if (!win || win.isDestroyed()) return;
    stopDrag(e.sender.id);
    if (win === mainWindow) {
      setMainIgnoreMouse(false);
    }

    const cursor = screen.getCursorScreenPoint();
    const bounds = win.getBounds();
    const locked = getLockedSize(win);
    const offsetX = cursor.x - bounds.x;
    const offsetY = cursor.y - bounds.y;

    const timer = setInterval(() => {
      if (win.isDestroyed()) {
        stopDrag(e.sender.id);
        return;
      }
      const pt = screen.getCursorScreenPoint();
      win.setBounds({
        x: Math.round(pt.x - offsetX),
        y: Math.round(pt.y - offsetY),
        width: locked.width,
        height: locked.height,
      });
    }, 16);

    dragSessions.set(e.sender.id, {
      offsetX,
      offsetY,
      width: locked.width,
      height: locked.height,
      timer,
    });
  });

  ipcMain.on('window:drag-move', (e) => {
    const win = BrowserWindow.fromWebContents(e.sender);
    if (!win || win.isDestroyed()) return;
    const sess = dragSessions.get(e.sender.id);
    if (!sess) return;
    const cursor = screen.getCursorScreenPoint();
    win.setBounds({
      x: Math.round(cursor.x - sess.offsetX),
      y: Math.round(cursor.y - sess.offsetY),
      width: sess.width,
      height: sess.height,
    });
  });

  ipcMain.on('window:drag-end', (e) => {
    stopDrag(e.sender.id);
  });

  ipcMain.handle('pet:step-scale', (_e, delta: number) => {
    const nextScale = applyPetScale(currentPetScale + Number(delta || 0));
    const next = saveConfig({ petScale: nextScale });
    safeSend(mainWindow, 'config:changed', next);
    safeSend(settingsWindow, 'config:changed', next);
    return nextScale;
  });

  ipcMain.on('window:set-always-on-top', (_e, flag: boolean) => {
    const onTop = Boolean(flag);
    if (mainWindow && !mainWindow.isDestroyed()) {
      mainWindow.setAlwaysOnTop(onTop, 'screen-saver');
    }
    if (settingsWindow && !settingsWindow.isDestroyed()) {
      settingsWindow.setAlwaysOnTop(onTop, 'screen-saver');
    }
    saveConfig({ alwaysOnTop: onTop });
  });

  ipcMain.handle('window:get-cursor', () => screen.getCursorScreenPoint());

  ipcMain.handle('window:get-bounds', () => {
    if (!mainWindow || mainWindow.isDestroyed()) {
      const sz = getScaledPetSize(currentPetScale);
      return { x: 0, y: 0, width: sz.width, height: sz.height };
    }
    return mainWindow.getBounds();
  });

  ipcMain.on('window:hide', () => {
    mainWindow?.hide();
    if (settingsWindow && !settingsWindow.isDestroyed()) {
      settingsWindow.hide();
    }
  });

  ipcMain.on('settings:toggle', () => {
    openOrToggleSettingsWindow();
  });

  ipcMain.on('settings:close', () => {
    if (settingsWindow && !settingsWindow.isDestroyed()) {
      settingsWindow.hide();
      safeSend(mainWindow, 'settings:open-changed', false);
    }
  });

  ipcMain.on('pet:set-preview-expr', (_e, expr: string | null) => {
    safeSend(mainWindow, 'pet:preview-expr-changed', expr);
    safeSend(settingsWindow, 'pet:preview-expr-changed', expr);
  });

  ipcMain.on('pet:connect-command', (_e, action: 'connect' | 'disconnect') => {
    safeSend(mainWindow, 'pet:connect-command', action);
  });

  ipcMain.on(
    'pet:report-connection-status',
    (_e, status: { state: string; detail?: string }) => {
      latestConnectionStatus = status;
      safeSend(settingsWindow, 'pet:connection-status-changed', status);
    }
  );

  ipcMain.handle('pet:get-connection-status', () => latestConnectionStatus);

  ipcMain.on('pet:report-mic-level', (_e, level: number) => {
    safeSend(settingsWindow, 'pet:mic-level-changed', level);
  });

  ipcMain.on('app:quit', () => {
    isQuitting = true;
    mossProxy?.gracefulClose();
    app.quit();
  });

  ipcMain.on('app:open-external', (_e, url: string) => {
    if (typeof url === 'string' && (url.startsWith('https://') || url.startsWith('http://'))) {
      shell.openExternal(url);
    }
  });

  ipcMain.handle('config:load', () => loadConfig());
  ipcMain.handle('config:save', (_e, patch: Partial<StoredConfig>) => {
    if (typeof patch.petScale === 'number') {
      patch = { ...patch, petScale: applyPetScale(patch.petScale) };
    }
    const next = saveConfig(patch);
    if (typeof patch.autoLaunch === 'boolean') {
      applyAutoLaunch(next.autoLaunch);
      refreshTrayMenu();
    }
    safeSend(mainWindow, 'config:changed', next);
    safeSend(settingsWindow, 'config:changed', next);
    return next;
  });

  ipcMain.handle('avatar:load', () => {
    const cfg = loadConfig();
    const fileName = cfg.customAvatarFile || '';
    return {
      fileName,
      dataUrl: readCustomAvatarDataUrl(fileName),
    };
  });

  ipcMain.handle('avatar:pick', async () => {
    const owner =
      settingsWindow && !settingsWindow.isDestroyed() && settingsWindow.isVisible()
        ? settingsWindow
        : mainWindow && !mainWindow.isDestroyed()
          ? mainWindow
          : undefined;

    const dialogOptions: Electron.OpenDialogOptions = {
      title: '选择自定义桌宠形象（PNG / WebP / GIF / JPG）',
      properties: ['openFile'],
      filters: [{ name: '图片与动图', extensions: ['png', 'webp', 'gif', 'jpg', 'jpeg'] }],
    };

    const result = owner
      ? await dialog.showOpenDialog(owner, dialogOptions)
      : await dialog.showOpenDialog(dialogOptions);

    if (result.canceled || result.filePaths.length === 0) {
      return { ok: false, canceled: true };
    }

    const srcPath = result.filePaths[0];
    const ext = path.extname(srcPath).toLowerCase();
    if (!AVATAR_MIME_MAP[ext]) {
      return { ok: false, error: '仅支持 PNG / WebP / GIF / JPG 格式图片' };
    }

    const stat = fs.statSync(srcPath);
    if (!stat.isFile() || stat.size === 0) {
      return { ok: false, error: '所选图片文件无效' };
    }
    if (stat.size > MAX_CUSTOM_AVATAR_BYTES) {
      return { ok: false, error: '图片超过 8MB，请压缩后再导入' };
    }

    const destName = `custom-avatar${ext}`;
    const destPath = path.join(app.getPath('userData'), destName);
    fs.mkdirSync(path.dirname(destPath), { recursive: true });
    removeSavedCustomAvatarFiles();
    fs.copyFileSync(srcPath, destPath);

    const dataUrl = readCustomAvatarDataUrl(destName);
    const next = saveConfig({
      characterMode: 'custom',
      customAvatarFile: destName,
    });
    safeSend(mainWindow, 'config:changed', next);
    safeSend(settingsWindow, 'config:changed', next);
    safeSend(mainWindow, 'avatar:changed', dataUrl);
    safeSend(settingsWindow, 'avatar:changed', dataUrl);
    return { ok: true, fileName: destName, dataUrl: dataUrl ?? undefined };
  });

  ipcMain.handle('avatar:clear', () => {
    removeSavedCustomAvatarFiles();
    const current = loadConfig();
    const patch: Partial<StoredConfig> = { customAvatarFile: '' };
    if (current.characterMode === 'custom') {
      patch.characterMode = 'devil';
    }
    const next = saveConfig(patch);
    safeSend(mainWindow, 'config:changed', next);
    safeSend(settingsWindow, 'config:changed', next);
    safeSend(mainWindow, 'avatar:changed', null);
    safeSend(settingsWindow, 'avatar:changed', null);
    return { ok: true };
  });

  ipcMain.handle('media:get-screen-sources', async () => {
    const sources = await desktopCapturer.getSources({ types: ['screen', 'window'] });
    return sources.map((s) => ({ id: s.id, name: s.name }));
  });

  ipcMain.handle('media:set-screen-source', (_e, sourceId: string) => {
    preferredScreenSourceId = sourceId;
  });

  ipcMain.handle('moss:fetch-voices', async (_e, apiKey: string, baseUrl?: string) => {
    const key = (apiKey || '').trim();
    if (!key) {
      return { ok: false, voices: [], error: '请先填写 API Key' };
    }
    try {
      let origin = 'https://api.mosi.cn';
      if (baseUrl?.trim()) {
        const cleaned = baseUrl
          .trim()
          .replace(/^wss:\/\//, 'https://')
          .replace(/^ws:\/\//, 'http://');
        origin = new URL(cleaned).origin;
      }
      const res = await fetch(`${origin}/v1/audio/voices?limit=50`, {
        headers: { Authorization: `Bearer ${key}` },
      });
      if (!res.ok) {
        return { ok: false, voices: [], error: `HTTP ${res.status}` };
      }
      const json = (await res.json()) as { data?: Array<{ id: string; name?: string }> };
      const voices = (json.data ?? []).map((v) => ({
        id: v.id,
        name: v.name || v.id.slice(0, 8),
      }));
      return { ok: true, voices };
    } catch (err) {
      return {
        ok: false,
        voices: [],
        error: err instanceof Error ? err.message : String(err),
      };
    }
  });

  ipcMain.on(
    'moss:connect',
    (
      _e,
      options: {
        apiKey: string;
        baseUrl?: string;
        model?: string;
        protocol?: ProviderProtocol;
        user?: string;
      }
    ) => {
      mossProxy?.connect(options);
    }
  );
  ipcMain.on('moss:send-json', (_e, payload: Record<string, unknown>) => {
    mossProxy?.sendJson(payload);
  });
  ipcMain.on('moss:send-binary', (_e, bytes: Uint8Array) => {
    mossProxy?.sendBinary(bytes);
  });
  ipcMain.on('moss:disconnect', () => {
    mossProxy?.gracefulClose();
  });
}

// Wake existing instance when user tries to launch MossPuff a second time
app.on('second-instance', () => {
  revealPetAndCloseSplash();
  if (mainWindow && !mainWindow.isDestroyed()) {
    if (!mainWindow.isVisible()) mainWindow.showInactive();
    mainWindow.moveTop();
    safeSend(mainWindow, 'app:second-instance-wake');
  }
});

app.whenReady().then(() => {
  if (process.platform === 'darwin') {
    app.dock?.hide();
  }
  Menu.setApplicationMenu(null);
  applyAutoLaunch(loadConfig().autoLaunch);
  setupPermissions();
  registerIpc();
  createSplashWindow();
  createWindow();
  createTray();
  // Pre-warm hidden settings window so clicking the gear icon opens in 0ms
  if (!isCapturePreview) {
    setTimeout(() => {
      if (!settingsWindow && !isQuitting) {
        createHiddenSettingsWindow();
      }
    }, 800);
  }

  app.on('activate', () => {
    if (!mainWindow || mainWindow.isDestroyed()) {
      createWindow();
    } else {
      mainWindow.showInactive();
      mainWindow.moveTop();
    }
  });
});

app.on('before-quit', () => {
  isQuitting = true;
  stopPetHitTestLoop();
  if (splashWindow && !splashWindow.isDestroyed()) {
    splashWindow.destroy();
    splashWindow = null;
  }
  if (settingsWindow && !settingsWindow.isDestroyed()) {
    settingsWindow.destroy();
    settingsWindow = null;
  }
  mossProxy?.forceClose();
});

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') {
    app.quit();
  }
});
