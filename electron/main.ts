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
import { normalizePetScale, PET_SCALE } from '../shared/config';
import { PROVIDER_DEFINITIONS } from '../shared/providers';
import { importCustomAvatar, readCustomAvatarDataUrl, removeCustomAvatar, selectCaptureSource } from './mediaAssets';
import { isAppPage, isTrustedSender } from './windowSecurity';
import { validateAvatarImage } from './imageValidation';
import { WindowPositionPersistence } from './windowPosition';
import { UpdateService, createElectronUpdaterAdapter, type UpdateAdapter } from './updateService';
import { createDesktopMenuTemplate } from './desktopMenu';

const TOP_TEXT_WIDTH = 360;
const TOP_TEXT_HEIGHT = 176;
const PET_BODY_WIDTH = 360;
const PET_BODY_HEIGHT = 340;
const SETTINGS_WIDTH = 476;
const SETTINGS_HEIGHT = 620;
const SPLASH_SIZE = 210;

const isCapturePreview = process.argv.includes('--capture-preview');
const isDev = process.argv.includes('--dev') && !app.isPackaged;
const devUrl = process.env.VITE_DEV_SERVER_URL || 'http://localhost:5173';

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
let updateService: UpdateService | null = null;
let preparingUpdateInstall = false;
let updateMenuKey = '';
let preferredScreenSourceId: string | null = null;
let isQuitting = false;
let petShownOnce = false;
let currentPetScale: number = PET_SCALE.default;
let petTopInteractive = false;
let petQuickExprOpen = false;
let mainIgnoreMouseState = true;
let hitTestTimer: NodeJS.Timeout | null = null;
let latestConnectionStatus: { state: string; detail?: string } = {
  state: 'disconnected',
  detail: '未连接',
};
const positionPersistence = new WindowPositionPersistence(
  position => { saveConfig(position); },
  error => dialog.showErrorBox('位置未保存', `桌宠仍可使用，请检查磁盘空间或目录权限。\n${error instanceof Error ? error.message : String(error)}`),
);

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

function isWindowVisible(win: BrowserWindow | null): boolean {
  return Boolean(win && !win.isDestroyed() && win.isVisible() && !win.isMinimized());
}

function trackWindowVisibility(win: BrowserWindow): void {
  const publish = () => safeSend(win, 'window:visibility-changed', isWindowVisible(win));
  win.on('show', publish);
  win.on('hide', publish);
  win.on('minimize', publish);
  win.on('restore', publish);
  win.webContents.on('did-finish-load', publish);
}

function createUpdateService(): void {
  const isPortable = Boolean(process.env.PORTABLE_EXECUTABLE_FILE || process.env.PORTABLE_EXECUTABLE_DIR);
  let adapter: UpdateAdapter | undefined;
  if (app.isPackaged && process.platform === 'win32' && !isPortable) {
    // Load the native installer only on its supported packaged target.
    const { NsisUpdater } = require('electron-updater') as typeof import('electron-updater');
    adapter = createElectronUpdaterAdapter(new NsisUpdater());
  }
  updateService = new UpdateService({
    currentVersion: app.getVersion(), platform: process.platform, arch: process.arch,
    isPackaged: app.isPackaged, isPortable, adapter,
    openExternal: url => shell.openExternal(url),
    beforeInstall: () => {
      preparingUpdateInstall = true;
      isQuitting = true;
      positionPersistence.flush();
      safeSend(mainWindow, 'pet:connect-command', 'disconnect');
      mossProxy?.gracefulClose();
    },
    onStatus: status => {
      if (status.phase === 'error' && preparingUpdateInstall) {
        preparingUpdateInstall = false;
        isQuitting = false;
      }
      safeSend(mainWindow, 'update:status-changed', status);
      safeSend(settingsWindow, 'update:status-changed', status);
      const menuKey = `${status.phase}:${status.latestVersion ?? ''}:${status.canInstall}`;
      if (menuKey !== updateMenuKey) {
        updateMenuKey = menuKey;
        refreshTrayMenu();
      }
    },
  });
  if (!isCapturePreview) updateService.start();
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
    const scale = currentPetScale;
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
  const nextScale = normalizePetScale(nextScaleRaw);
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

function validateAvatar(bytes: Buffer): Promise<boolean> {
  const owner = [settingsWindow, mainWindow].find(win => win && !win.isDestroyed() && !win.webContents.isDestroyed());
  if (!owner) return Promise.resolve(false);
  return validateAvatarImage(bytes, script => owner.webContents.executeJavaScript(script));
}

function loadAvatar(fileName?: string): Promise<string | null> {
  return readCustomAvatarDataUrl(app.getPath('userData'), fileName, validateAvatar);
}

function secureWindow(win: BrowserWindow): void {
  win.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  win.webContents.on('will-navigate', (event, url) => {
    if (!isAppPage(url, app.getAppPath(), isDev, devUrl)) event.preventDefault();
  });
  win.webContents.on('will-attach-webview', event => event.preventDefault());
}

function createTrayIcon(): Electron.NativeImage {
  const iconPath = process.platform === 'darwin'
    ? path.join(app.getAppPath(), 'assets/tray-iconTemplate.png')
    : path.join(app.getAppPath(), 'assets/tray-icon.png');
  if (fs.existsSync(iconPath)) {
    const img = nativeImage.createFromPath(iconPath);
    if (process.platform === 'darwin') {
      img.setTemplateImage(true);
    }
    return img;
  }
  return nativeImage.createEmpty();
}

function getAppIconPath(): string | undefined {
  const p = path.join(app.getAppPath(), 'assets/k-icon.png');
  return fs.existsSync(p) ? p : undefined;
}

function getSafeStartPosition(cfg: StoredConfig): { x: number; y: number } {
  const primary = screen.getPrimaryDisplay().workArea;
  const sz = getScaledPetSize(normalizePetScale(cfg.petScale));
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
  if (isDev) {
    const url = new URL(devUrl);
    if (query) {
      for (const [k, v] of Object.entries(query)) {
        url.searchParams.set(k, v);
      }
    }
    win.loadURL(url.toString());
  } else {
    win.loadFile(path.join(app.getAppPath(), 'dist/index.html'), {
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
  const allowedMediaPermissions = ['media', 'display-capture'];
  const isMediaOwner = (wc: Electron.WebContents | null, frameUrl?: string): boolean => {
    return Boolean(mainWindow && !mainWindow.isDestroyed() && wc === mainWindow.webContents
      && !wc.isDestroyed() && isAppPage(wc.getURL(), app.getAppPath(), isDev, devUrl)
      && (!frameUrl || isAppPage(frameUrl, app.getAppPath(), isDev, devUrl)));
  };
  session.defaultSession.setPermissionCheckHandler((wc, permission, _origin, details) => {
    return allowedMediaPermissions.includes(permission) && details.isMainFrame && isMediaOwner(wc, details.requestingUrl);
  });
  session.defaultSession.setPermissionRequestHandler((wc, permission, callback, details) => {
    callback(allowedMediaPermissions.includes(permission) && details.isMainFrame && isMediaOwner(wc, details.requestingUrl));
  });

  session.defaultSession.setDisplayMediaRequestHandler(async (request, callback) => {
    const owner = mainWindow;
    const frame = request.frame;
    if (!owner || owner.isDestroyed() || !frame || frame !== owner.webContents.mainFrame
      || !isMediaOwner(owner.webContents, frame.url)) {
      callback({});
      return;
    }
    try {
      const selectedId = preferredScreenSourceId;
      const sources = await desktopCapturer.getSources({ types: ['screen', 'window'] });
      // Navigation, cancellation or a new explicit selection invalidates this request.
      if (owner.isDestroyed() || request.frame !== frame || frame !== owner.webContents.mainFrame
        || !isMediaOwner(owner.webContents, frame.url) || selectedId !== preferredScreenSourceId) {
        callback({});
        return;
      }
      const chosen = selectCaptureSource(sources, selectedId);
      callback(chosen ? { video: chosen } : {});
    } catch {
      callback({});
    }
  });
}

function createWindow(): void {
  const cfg = loadConfig();
  currentPetScale = normalizePetScale(cfg.petScale);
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

  secureWindow(mainWindow);
  trackWindowVisibility(mainWindow);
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
    positionPersistence.queue(x, y);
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

  secureWindow(win);
  trackWindowVisibility(win);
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

function showPet(): void {
  if (!mainWindow || mainWindow.isDestroyed()) return;
  mainWindow.showInactive();
  mainWindow.moveTop();
}

function hidePet(): void {
  mainWindow?.hide();
  if (settingsWindow && !settingsWindow.isDestroyed()) settingsWindow.hide();
}

function openSettings(): void {
  showPet();
  if (settingsWindow && !settingsWindow.isDestroyed() && settingsWindow.isVisible()) {
    settingsWindow.moveTop();
    settingsWindow.focus();
  } else {
    openOrToggleSettingsWindow();
  }
}

function quitPet(): void {
  isQuitting = true;
  positionPersistence.flush();
  mossProxy?.gracefulClose();
  app.quit();
}

function publishConfig(config: StoredConfig): void {
  safeSend(mainWindow, 'config:changed', config);
  safeSend(settingsWindow, 'config:changed', config);
  refreshTrayMenu();
}

function createTrayMenu(): Menu {
  return Menu.buildFromTemplate(createDesktopMenuTemplate(loadConfig(), updateService?.getStatus(), {
    show: showPet,
    hide: hidePet,
    connect: () => { showPet(); safeSend(mainWindow, 'pet:connect-command', 'connect'); },
    disconnect: () => safeSend(mainWindow, 'pet:connect-command', 'disconnect'),
    setCharacter: async characterMode => {
      const hasAvatar = characterMode !== 'custom' || Boolean(await loadAvatar(loadConfig().customAvatarFile));
      publishConfig(saveConfig({ characterMode }));
      if (!hasAvatar) openSettings();
    },
    setAutoLaunch: autoLaunch => {
      const next = saveConfig({ autoLaunch });
      applyAutoLaunch(next.autoLaunch);
      publishConfig(next);
    },
    settings: openSettings,
    resetPosition: () => {
      if (!mainWindow || mainWindow.isDestroyed()) return;
      const primary = screen.getPrimaryDisplay().workArea;
      const size = getScaledPetSize(currentPetScale);
      const x = Math.round(primary.x + primary.width - size.width - 20);
      const y = Math.round(primary.y + primary.height - size.height - 12);
      mainWindow.setBounds({ x, y, ...size });
      positionPersistence.queue(x, y);
      positionPersistence.flush();
      showPet();
    },
    checkUpdates: () => { showPet(); return updateService?.checkForUpdates(); },
    installUpdate: () => { showPet(); return updateService?.installUpdate(); },
    quit: quitPet,
    onError: error => dialog.showErrorBox('操作未完成', error instanceof Error ? error.message : String(error)),
  }));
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
  // Both renderers load the same local entry. Only the pet owns the transport and
  // reports microphone/session state; settings issue commands to that owner.
  const mainOnly = new Set([
    'app:renderer-ready', 'window:set-ignore-mouse', 'window:set-top-interactive',
    'window:set-quick-expr-open', 'pet:report-connection-status', 'pet:report-mic-level',
    'moss:connect', 'moss:send-json', 'moss:send-binary', 'moss:disconnect',
    'pet:context-menu',
  ]);
  const allowed = (event: Electron.IpcMainEvent | Electron.IpcMainInvokeEvent, channel: string): boolean => {
    const windows = mainOnly.has(channel) ? [mainWindow] : [mainWindow, settingsWindow];
    const ids = windows.filter((win): win is BrowserWindow => Boolean(win && !win.isDestroyed()))
      .map(win => win.webContents.id);
    return !event.sender.isDestroyed() && isTrustedSender(event, ids, app.getAppPath(), isDev, devUrl);
  };
  const on = <T extends unknown[]>(channel: string, listener: (event: Electron.IpcMainEvent, ...args: T) => void): void => {
    ipcMain.on(channel, (event, ...args: T) => {
      if (!allowed(event, channel)) return;
      try { listener(event, ...args); }
      catch (error) { dialog.showErrorBox('操作未完成', error instanceof Error ? error.message : String(error)); }
    });
  };
  const handle = <T extends unknown[], R>(channel: string, listener: (event: Electron.IpcMainInvokeEvent, ...args: T) => R): void => {
    ipcMain.handle(channel, (event, ...args: T) => {
      if (!allowed(event, channel)) throw new Error('拒绝来自非应用页面的请求');
      return listener(event, ...args);
    });
  };
  mossProxy = new MossLiveProxy({
    onOpen: (connectionId) => safeSend(mainWindow, 'moss:open', { connectionId, data: undefined }),
    onJson: (data, connectionId) => safeSend(mainWindow, 'moss:json', { connectionId, data }),
    onBinary: (data, connectionId) => safeSend(mainWindow, 'moss:binary', { connectionId, data }),
    onClose: (code, reason, connectionId) => safeSend(mainWindow, 'moss:close', { connectionId, data: { code, reason } }),
    onError: (data, connectionId) => safeSend(mainWindow, 'moss:error', { connectionId, data }),
  });

  on('app:renderer-ready', () => {
    revealPetAndCloseSplash();
  });

  on('window:set-ignore-mouse', (e, ignore: boolean) => {
    const win = BrowserWindow.fromWebContents(e.sender);
    if (!win || win.isDestroyed() || win !== mainWindow) return;
    // Renderer can eagerly request non-ignoring; ignoring is governed safely by main hit-test loop
    if (!ignore) {
      setMainIgnoreMouse(false);
    }
  });

  on('window:set-top-interactive', (_e, active: boolean) => {
    petTopInteractive = Boolean(active);
  });

  on('window:set-quick-expr-open', (_e, open: boolean) => {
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

  on('window:drag-start', (e) => {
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

  on('window:drag-move', (e) => {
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

  on('window:drag-end', (e) => {
    stopDrag(e.sender.id);
    if (BrowserWindow.fromWebContents(e.sender) === mainWindow) positionPersistence.flush();
  });

  handle('window:get-visibility', e => isWindowVisible(BrowserWindow.fromWebContents(e.sender)));
  handle('update:get-status', () => updateService!.getStatus());
  handle('update:check', () => updateService!.checkForUpdates());
  handle('update:download', () => updateService!.downloadUpdate());
  handle('update:install', () => updateService!.installUpdate());
  on('pet:context-menu', () => {
    if (!mainWindow || mainWindow.isDestroyed()) return;
    setMainIgnoreMouse(false);
    createTrayMenu().popup({ window: mainWindow });
  });

  handle('pet:step-scale', (_e, delta: number) => {
    const nextScale = normalizePetScale(currentPetScale + Number(delta || 0));
    const next = saveConfig({ petScale: nextScale });
    applyPetScale(next.petScale);
    safeSend(mainWindow, 'config:changed', next);
    safeSend(settingsWindow, 'config:changed', next);
    return nextScale;
  });

  handle('window:get-cursor', () => screen.getCursorScreenPoint());

  handle('window:get-bounds', () => {
    if (!mainWindow || mainWindow.isDestroyed()) {
      const sz = getScaledPetSize(currentPetScale);
      return { x: 0, y: 0, width: sz.width, height: sz.height };
    }
    return mainWindow.getBounds();
  });

  on('window:hide', hidePet);

  on('settings:toggle', () => {
    openOrToggleSettingsWindow();
  });

  on('settings:close', () => {
    if (settingsWindow && !settingsWindow.isDestroyed()) {
      settingsWindow.hide();
      safeSend(mainWindow, 'settings:open-changed', false);
    }
  });

  on('pet:set-preview-expr', (_e, expr: string | null) => {
    safeSend(mainWindow, 'pet:preview-expr-changed', expr);
    safeSend(settingsWindow, 'pet:preview-expr-changed', expr);
  });

  on('pet:connect-command', (_e, action: 'connect' | 'disconnect') => {
    safeSend(mainWindow, 'pet:connect-command', action);
  });

  on(
    'pet:report-connection-status',
    (_e, status: { state: string; detail?: string }) => {
      latestConnectionStatus = status;
      safeSend(settingsWindow, 'pet:connection-status-changed', status);
    }
  );

  handle('pet:get-connection-status', () => latestConnectionStatus);

  on('pet:report-mic-level', (_e, level: number) => {
    if (isWindowVisible(settingsWindow)) safeSend(settingsWindow, 'pet:mic-level-changed', level);
  });

  on('app:quit', quitPet);

  on('app:open-external', (_e, url: string) => {
    if (typeof url === 'string' && (url.startsWith('https://') || url.startsWith('http://'))) {
      shell.openExternal(url);
    }
  });

  handle('config:load', () => loadConfig());
  handle('config:save', (_e, patch: Partial<StoredConfig>) => {
    const next = saveConfig(patch);
    if (patch && typeof patch.petScale === 'number') applyPetScale(next.petScale);
    if (patch && typeof patch.alwaysOnTop === 'boolean') {
      for (const win of [mainWindow, settingsWindow]) {
        if (win && !win.isDestroyed()) win.setAlwaysOnTop(next.alwaysOnTop, 'screen-saver');
      }
    }
    if (patch && typeof patch.autoLaunch === 'boolean') {
      applyAutoLaunch(next.autoLaunch);
    }
    publishConfig(next);
    return next;
  });

  handle('avatar:load', async () => {
    const cfg = loadConfig();
    const fileName = cfg.customAvatarFile || '';
    return {
      fileName,
      dataUrl: await loadAvatar(fileName),
    };
  });

  handle('avatar:pick', async () => {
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

    const userData = app.getPath('userData');
    let candidate: { fileName: string; dataUrl: string } | undefined;
    try {
      candidate = await importCustomAvatar(userData, result.filePaths[0], validateAvatar);
      const current = loadConfig();
      // Commit the new reference before removing the previous owned file.
      const next = saveConfig({ characterMode: 'custom', customAvatarFile: candidate.fileName });
      removeCustomAvatar(userData, current.customAvatarFile);
      safeSend(mainWindow, 'config:changed', next);
      safeSend(settingsWindow, 'config:changed', next);
      safeSend(mainWindow, 'avatar:changed', candidate.dataUrl);
      safeSend(settingsWindow, 'avatar:changed', candidate.dataUrl);
      return { ok: true, ...candidate };
    } catch (error) {
      if (candidate) removeCustomAvatar(userData, candidate.fileName);
      return { ok: false, error: error instanceof Error ? error.message : String(error) };
    }
  });

  handle('avatar:clear', () => {
    const current = loadConfig();
    const patch: Partial<StoredConfig> = { customAvatarFile: '' };
    if (current.characterMode === 'custom') patch.characterMode = 'devil';
    const next = saveConfig(patch);
    removeCustomAvatar(app.getPath('userData'), current.customAvatarFile);
    safeSend(mainWindow, 'config:changed', next);
    safeSend(settingsWindow, 'config:changed', next);
    safeSend(mainWindow, 'avatar:changed', null);
    safeSend(settingsWindow, 'avatar:changed', null);
    return { ok: true };
  });

  handle('media:get-screen-sources', async () => {
    const sources = await desktopCapturer.getSources({ types: ['screen', 'window'] });
    return sources.map((s) => ({ id: s.id, name: s.name }));
  });

  handle('media:set-screen-source', (_e, sourceId: string) => {
    if (typeof sourceId !== 'string') throw new Error('共享来源无效，请重新选择');
    preferredScreenSourceId = sourceId;
  });

  handle('moss:fetch-voices', async (_e, apiKey: string, baseUrl?: string) => {
    const key = (apiKey || '').trim();
    if (!key) {
      return { ok: false, voices: [], error: '请先填写 API Key' };
    }
    try {
      const endpoint = baseUrl?.trim() || PROVIDER_DEFINITIONS['moss-live'].defaultBaseUrl;
      const origin = new URL(endpoint.replace(/^wss:\/\//, 'https://').replace(/^ws:\/\//, 'http://')).origin;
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

  on(
    'moss:connect',
    (
      _e,
      options: {
        apiKey: string;
        baseUrl?: string;
        model?: string;
        protocol?: ProviderProtocol;
        user?: string;
        connectionId?: string;
      }
    ) => {
      mossProxy?.connect(options);
    }
  );
  on('moss:send-json', (_e, payload: Record<string, unknown>) => {
    mossProxy?.sendJson(payload);
  });
  on('moss:send-binary', (_e, bytes: Uint8Array) => {
    mossProxy?.sendBinary(bytes);
  });
  on('moss:disconnect', () => {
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
  createUpdateService();
  createTray();
  // Pre-warm settings after the pet is visible to reduce its first-open delay.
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
  positionPersistence.flush();
  updateService?.dispose();
  for (const drag of dragSessions.values()) clearInterval(drag.timer);
  dragSessions.clear();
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
