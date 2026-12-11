import type { MenuItemConstructorOptions } from 'electron';
import type { AppUpdateStatus, StoredConfig } from '../shared/contracts';

interface DesktopMenuActions {
  show(): void;
  hide(): void;
  connect(): void;
  disconnect(): void;
  setCharacter(mode: StoredConfig['characterMode']): void | Promise<void>;
  setAutoLaunch(enabled: boolean): void;
  settings(): void;
  resetPosition(): void;
  checkUpdates(): unknown | Promise<unknown>;
  installUpdate(): unknown | Promise<unknown>;
  quit(): void;
  onError(error: unknown): void;
}

/** The pet and the system tray expose the same native actions and update state. */
export function createDesktopMenuTemplate(
  config: StoredConfig,
  update: AppUpdateStatus | undefined,
  actions: DesktopMenuActions,
): MenuItemConstructorOptions[] {
  const run = (action: () => unknown) => () => {
    try { void Promise.resolve(action()).catch(actions.onError); }
    catch (error) { actions.onError(error); }
  };
  const busy = Boolean(update && ['checking', 'downloading', 'installing'].includes(update.phase));
  const canUpdate = Boolean(update?.latestVersion && ['available', 'downloaded', 'error'].includes(update.phase));
  return [
    { label: '打开设置', click: run(actions.settings) },
    { label: update?.phase === 'checking' ? '正在检查更新…' : '检查更新', enabled: !busy, click: run(actions.checkUpdates) },
    ...(canUpdate ? [{
      label: update!.canInstall ? `更新到 ${update!.latestVersion} 并重启（结束当前通话）` : `下载 ${update!.latestVersion}（手动安装）`,
      click: run(actions.installUpdate),
    }] : []),
    { type: 'separator' },
    { label: '显示 / 置前桌宠', click: run(actions.show) },
    { label: '隐藏桌宠', click: run(actions.hide) },
    { label: '连接语音通话', click: run(actions.connect) },
    { label: '断开语音通话', click: run(actions.disconnect) },
    { type: 'separator' },
    {
      label: '切换形象',
      submenu: [
        { label: '小恶魔毛球', type: 'radio', checked: config.characterMode === 'devil', click: run(() => actions.setCharacter('devil')) },
        { label: '小天使毛球', type: 'radio', checked: config.characterMode === 'angel', click: run(() => actions.setCharacter('angel')) },
        { label: '自定义形象', type: 'radio', checked: config.characterMode === 'custom', click: run(() => actions.setCharacter('custom')) },
      ],
    },
    { label: '开机自动启动', type: 'checkbox', checked: config.autoLaunch, click: item => run(() => actions.setAutoLaunch(item.checked))() },
    { label: '重置到右下角', click: run(actions.resetPosition) },
    { type: 'separator' },
    { label: '退出老金桌宠', click: run(actions.quit) },
  ];
}
