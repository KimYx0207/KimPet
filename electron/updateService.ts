import type { CancellationToken, NsisUpdater } from 'electron-updater';
import type { AppUpdateStatus } from '../shared/contracts';

const RELEASES_URL = 'https://github.com/KimYx0207/KimPet/releases';
const LATEST_RELEASE_API = 'https://api.github.com/repos/KimYx0207/KimPet/releases/latest';
const FIRST_CHECK_DELAY = 10_000;
const CHECK_INTERVAL = 6 * 60 * 60 * 1000;

export interface UpdateRelease {
  version: string;
  releaseUrl: string;
  downloadUrl?: string;
}

export interface UpdateAdapter {
  check(): Promise<UpdateRelease | null>;
  /** Resolves only after the updater's download and integrity verification finish. */
  download(onProgress: (percent: number) => void): Promise<void>;
  install(): void;
  onError?(listener: (error: Error) => void): () => void;
  dispose?(): void;
}

interface UpdateEnvironment {
  platform: string;
  arch: string;
  isPackaged: boolean;
  isPortable?: boolean;
}

interface UpdateScheduler {
  setTimeout(callback: () => void, delay: number): unknown;
  clearTimeout(handle: unknown): void;
}

export interface UpdateServiceOptions extends UpdateEnvironment {
  currentVersion: string;
  adapter?: UpdateAdapter;
  fetchRelease?: (signal: AbortSignal) => Promise<unknown>;
  openExternal: (url: string) => Promise<void>;
  beforeInstall?: () => void | Promise<void>;
  onStatus?: (status: AppUpdateStatus) => void;
  scheduler?: UpdateScheduler;
}

const defaultScheduler: UpdateScheduler = {
  setTimeout: (callback, delay) => {
    const timer = setTimeout(callback, delay);
    timer.unref();
    return timer;
  },
  clearTimeout: handle => clearTimeout(handle as ReturnType<typeof setTimeout>),
};

export function resolveUpdateMode(environment: UpdateEnvironment): AppUpdateStatus['mode'] {
  if (!environment.isPackaged) return 'development';
  if (environment.platform === 'win32' && environment.arch === 'x64') {
    return environment.isPortable ? 'windows-portable' : 'windows-installer';
  }
  if (environment.platform === 'darwin' && ['arm64', 'x64'].includes(environment.arch)) return 'macos';
  return 'unsupported';
}

function stableVersion(value: unknown): { version: string; parts: number[] } | null {
  if (typeof value !== 'string') return null;
  const match = /^v?(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)$/.exec(value);
  if (!match) return null;
  const parts = match.slice(1).map(Number);
  if (parts.some(part => !Number.isSafeInteger(part))) return null;
  return { version: parts.join('.'), parts };
}

export function isNewerStableVersion(candidate: string, current: string): boolean {
  const next = stableVersion(candidate);
  const installed = stableVersion(current);
  if (!next || !installed) return false;
  for (let index = 0; index < 3; index += 1) {
    if (next.parts[index] !== installed.parts[index]) return next.parts[index] > installed.parts[index];
  }
  return false;
}

function record(value: unknown): Record<string, unknown> | null {
  return typeof value === 'object' && value !== null && !Array.isArray(value) ? value as Record<string, unknown> : null;
}

/** The public GitHub API is used only for platforms that cannot install in place. */
export function selectGitHubRelease(data: unknown, mode: AppUpdateStatus['mode'], arch: string): UpdateRelease | null {
  const release = record(data);
  if (!release) throw new Error('更新服务返回了无效的发布记录');
  if (release.draft === true || release.prerelease === true) return null;
  const parsed = stableVersion(release.tag_name);
  if (!parsed) throw new Error('更新服务返回了无效的稳定版本号');
  const tag = release.tag_name as string;
  const releaseUrl = `${RELEASES_URL}/tag/${encodeURIComponent(tag)}`;
  const expectedName = mode === 'windows-portable'
    ? `KimPet-${parsed.version}-Win-Portable.exe`
    : mode === 'macos' && ['x64', 'arm64'].includes(arch)
      ? `KimPet-${parsed.version}-Mac-${arch}.dmg`
      : undefined;
  const assets = Array.isArray(release.assets) ? release.assets.map(record).filter(asset => asset?.name === expectedName) : [];
  if (assets.length > 1) throw new Error('发布记录包含重复的安装包，请到发布页核对');
  let downloadUrl: string | undefined;
  if (expectedName && assets.length === 1) {
    const expectedUrl = `${RELEASES_URL}/download/${encodeURIComponent(tag)}/${encodeURIComponent(expectedName)}`;
    if (assets[0]?.browser_download_url !== expectedUrl) throw new Error('安装包地址不属于此项目的官方发布');
    downloadUrl = expectedUrl;
  }
  return { version: parsed.version, releaseUrl, downloadUrl };
}

export async function fetchLatestGitHubRelease(signal: AbortSignal, fetcher: typeof fetch = fetch): Promise<unknown> {
  const response = await fetcher(LATEST_RELEASE_API, {
    signal,
    headers: { Accept: 'application/vnd.github+json', 'User-Agent': 'KimPet-Updater' },
  });
  if (!response.ok) throw new Error(`更新检查失败（HTTP ${response.status}），请稍后重试`);
  const text = await response.text();
  if (text.length > 1024 * 1024) throw new Error('更新服务返回的数据过大');
  return JSON.parse(text) as unknown;
}

type NativeUpdater = Pick<NsisUpdater,
  'autoDownload' | 'autoInstallOnAppQuit' | 'allowPrerelease' | 'allowDowngrade' | 'disableWebInstaller'
  | 'on' | 'removeListener' | 'checkForUpdates' | 'downloadUpdate' | 'quitAndInstall'>;

/** Keep native download, SHA-512 validation, caching and installation in electron-updater. */
export function createElectronUpdaterAdapter(updater: NativeUpdater): UpdateAdapter {
  updater.autoDownload = false;
  updater.autoInstallOnAppQuit = false;
  updater.allowPrerelease = false;
  updater.allowDowngrade = false;
  updater.disableWebInstaller = true;
  let cancellationToken: CancellationToken | undefined;
  let disposed = false;
  const errors = new Set<(error: Error) => void>();
  const onError = (error: Error) => {
    if (!disposed) for (const listener of errors) listener(error);
  };
  updater.on('error', onError);
  return {
    async check() {
      const result = await updater.checkForUpdates();
      if (!result) throw new Error('当前安装包未启用自动更新，请到官方发布页下载新版');
      cancellationToken = result.cancellationToken;
      if (!result.isUpdateAvailable) return null;
      const parsed = stableVersion(result.updateInfo.version);
      if (!parsed) throw new Error('更新服务返回了无效的稳定版本号');
      return { version: parsed.version, releaseUrl: `${RELEASES_URL}/tag/v${parsed.version}` };
    },
    async download(onProgress) {
      const progress = (info: { percent: number }) => { if (!disposed) onProgress(info.percent); };
      updater.on('download-progress', progress);
      try {
        const files = await updater.downloadUpdate(cancellationToken);
        if (!files.length) throw new Error('更新下载未返回可安装文件');
      } finally {
        updater.removeListener('download-progress', progress);
      }
    },
    install() { updater.quitAndInstall(true, true); },
    onError(listener) { errors.add(listener); return () => errors.delete(listener); },
    dispose() {
      if (disposed) return;
      disposed = true;
      cancellationToken?.cancel();
      errors.clear();
      updater.removeListener('error', onError);
    },
  };
}

export class UpdateService {
  private readonly scheduler: UpdateScheduler;
  private status: AppUpdateStatus;
  private release: UpdateRelease | null = null;
  private downloadedVersion: string | null = null;
  private checkTask?: Promise<AppUpdateStatus>;
  private downloadTask?: Promise<AppUpdateStatus>;
  private installTask?: Promise<AppUpdateStatus>;
  private checkBackground = false;
  private disposed = false;
  private started = false;
  private timer?: unknown;
  private releaseRequest?: AbortController;
  private removeErrorListener?: () => void;

  constructor(private readonly options: UpdateServiceOptions) {
    const mode = resolveUpdateMode(options);
    this.scheduler = options.scheduler ?? defaultScheduler;
    const supported = mode !== 'development' && mode !== 'unsupported';
    this.status = {
      phase: supported ? 'idle' : 'unsupported',
      currentVersion: options.currentVersion,
      mode,
      canInstall: mode === 'windows-installer' && Boolean(options.adapter),
      message: mode === 'development' ? '源码运行时不安装更新，请使用发布的安装包'
        : mode === 'unsupported' ? '此平台暂不支持应用内更新，请查看官方发布页'
          : '尚未检查更新',
      releaseUrl: RELEASES_URL,
      background: false,
    };
    this.removeErrorListener = options.adapter?.onError?.(error => {
      // Check and download failures are handled by their own promises. The native
      // installer can report a spawn/permission error after quitAndInstall returns.
      if (this.status.phase === 'installing') this.fail(error, '安装更新失败');
    });
  }

  getStatus(): AppUpdateStatus { return { ...this.status }; }

  private publish(patch: Partial<AppUpdateStatus>): AppUpdateStatus {
    if (this.disposed) return this.getStatus();
    this.status = { ...this.status, ...patch };
    try { this.options.onStatus?.(this.getStatus()); } catch { /* A closed UI must not break update work. */ }
    return this.getStatus();
  }

  private fail(error: unknown, prefix: string): AppUpdateStatus {
    const detail = error instanceof Error ? error.message : String(error);
    return this.publish({ phase: 'error', progress: undefined, message: `${prefix}：${detail.slice(0, 400)}` });
  }

  checkForUpdates(background = false): Promise<AppUpdateStatus> {
    return this.beginCheck(background, false);
  }

  private beginCheck(background: boolean, beforeDownload: boolean): Promise<AppUpdateStatus> {
    if (this.disposed || this.status.phase === 'unsupported') return Promise.resolve(this.getStatus());
    if (!background && this.status.background) this.publish({ background: false });
    if ((!beforeDownload && (this.downloadTask || this.installTask)) || this.downloadedVersion || this.status.phase === 'installing') return Promise.resolve(this.getStatus());
    if (this.checkTask) {
      if (!background) this.checkBackground = false;
      return this.checkTask;
    }
    this.checkBackground = background;
    this.checkTask = Promise.resolve().then(async () => {
      if (this.disposed) return this.getStatus();
      this.publish({ phase: 'checking', progress: undefined, message: '正在检查更新…', background: this.checkBackground });
      try {
        let release: UpdateRelease | null;
        if (this.status.mode === 'windows-installer') {
          if (!this.options.adapter) throw new Error('当前安装包没有更新组件，请到官方发布页下载新版');
          release = await this.options.adapter.check();
        } else {
          const controller = new AbortController();
          this.releaseRequest = controller;
          const timeout = setTimeout(() => controller.abort(), 15_000);
          timeout.unref();
          try {
            const data = await (this.options.fetchRelease ?? fetchLatestGitHubRelease)(controller.signal);
            release = selectGitHubRelease(data, this.status.mode, this.options.arch);
          } finally {
            clearTimeout(timeout);
            if (this.releaseRequest === controller) this.releaseRequest = undefined;
          }
        }
        if (this.disposed) return this.getStatus();
        if (!release || !isNewerStableVersion(release.version, this.options.currentVersion)) {
          this.release = null;
          return this.publish({ phase: 'up-to-date', latestVersion: undefined, downloadUrl: undefined, releaseUrl: RELEASES_URL, message: '当前已是最新稳定版本', background: this.checkBackground });
        }
        this.release = release;
        return this.publish({
          phase: 'available', latestVersion: release.version, releaseUrl: release.releaseUrl,
          downloadUrl: release.downloadUrl, background: this.checkBackground,
          message: this.status.canInstall ? `发现新版本 ${release.version}，可更新并重启`
            : `发现新版本 ${release.version}，此版本需下载后手动安装`,
        });
      } catch (error) {
        return this.fail(error, '检查更新失败');
      }
    }).finally(() => { this.checkTask = undefined; });
    return this.checkTask;
  }

  downloadUpdate(): Promise<AppUpdateStatus> {
    if (this.disposed || this.status.phase === 'unsupported' || this.status.phase === 'installing') return Promise.resolve(this.getStatus());
    if (this.downloadTask) return this.downloadTask;
    this.downloadTask = Promise.resolve().then(async () => {
      // A background check may already be changing the native provider's target.
      // Finish it before choosing the version whose download we will install.
      if (this.checkTask) await this.checkTask;
      if (!this.release) {
        // Initial eligibility checks must not release either operation lock:
        // clicks received while awaiting the network still join this operation.
        await this.beginCheck(false, true);
      }
      if (this.disposed || !this.release) return this.getStatus();
      const release = this.release;
      this.publish({ background: false });
      if (!this.status.canInstall) {
        try {
          await this.options.openExternal(release.downloadUrl ?? release.releaseUrl);
          return this.publish({ phase: 'available', message: release.downloadUrl
            ? '已在浏览器打开官方安装包下载，请下载后手动安装'
            : '已打开官方发布页，请选择对应安装包并手动安装' });
        } catch (error) { return this.fail(error, '打开更新下载失败'); }
      }
      if (this.downloadedVersion === release.version) return this.publish({ phase: 'downloaded', progress: 100, message: '更新已下载并通过校验，可重启安装' });
      this.publish({ phase: 'downloading', progress: 0, message: '正在下载更新…' });
      try {
        await this.options.adapter!.download(percent => {
          if (!Number.isFinite(percent) || this.status.phase !== 'downloading') return;
          this.publish({ progress: Math.max(0, Math.min(100, percent)) });
        });
        if (this.disposed) return this.getStatus();
        this.downloadedVersion = release.version;
        return this.publish({ phase: 'downloaded', progress: 100, message: '更新已下载并通过校验，可重启安装' });
      } catch (error) {
        this.downloadedVersion = null;
        return this.fail(error, '下载更新失败');
      }
    }).finally(() => { this.downloadTask = undefined; });
    return this.downloadTask;
  }

  installUpdate(): Promise<AppUpdateStatus> {
    if (this.disposed || this.status.phase === 'unsupported' || this.status.phase === 'installing') return Promise.resolve(this.getStatus());
    if (this.installTask) return this.installTask;
    this.installTask = Promise.resolve().then(async () => {
      // The user explicitly chose this action; automatic checks never call it.
      const downloaded = await this.downloadUpdate();
      if (this.disposed || downloaded.phase !== 'downloaded' || !this.status.canInstall) return this.getStatus();
      this.publish({ phase: 'installing', message: '正在安装更新并重启；如出现系统授权提示，请按提示操作', background: false });
      try {
        await this.options.beforeInstall?.();
        if (!this.disposed) this.options.adapter!.install();
        return this.getStatus();
      } catch (error) { return this.fail(error, '安装更新失败'); }
    }).finally(() => { this.installTask = undefined; });
    return this.installTask;
  }

  start(): void {
    if (this.started || this.disposed || this.status.phase === 'unsupported') return;
    this.started = true;
    this.schedule(FIRST_CHECK_DELAY);
  }

  private schedule(delay: number): void {
    this.timer = this.scheduler.setTimeout(() => {
      this.timer = undefined;
      void this.checkForUpdates(true).finally(() => {
        if (!this.disposed) this.schedule(CHECK_INTERVAL);
      });
    }, delay);
  }

  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    if (this.timer !== undefined) this.scheduler.clearTimeout(this.timer);
    this.timer = undefined;
    this.releaseRequest?.abort();
    this.removeErrorListener?.();
    this.options.adapter?.dispose?.();
  }
}
