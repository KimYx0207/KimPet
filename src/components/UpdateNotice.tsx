import React from 'react';
import { Download, RefreshCw, X } from 'lucide-react';
import type { AppUpdateStatus } from '../../shared/contracts';
import type { UpdateAction } from '../application/useAppUpdates';

interface UpdateNoticeProps {
  status: AppUpdateStatus | null;
  busy: UpdateAction | null;
  run: (action: UpdateAction) => Promise<void>;
  retryAction?: UpdateAction | null;
  compact?: boolean;
  onDismiss?: () => void;
}

const versionLabel = (version: string) => version.startsWith('v') ? version : `v${version}`;

export const UpdateNotice: React.FC<UpdateNoticeProps> = ({ status, busy, run, retryAction, compact = false, onDismiss }) => {
  const phase = status?.phase ?? 'idle';
  const version = status?.latestVersion ? ` ${versionLabel(status.latestVersion)}` : '';
  const title = {
    idle: '应用更新', checking: '正在检查更新', 'up-to-date': '已是最新版本',
    available: `发现新版本${version}`, downloading: `正在下载${version}`, downloaded: `更新已就绪${version}`,
    installing: '正在准备安装', error: '更新未完成', unsupported: '应用更新',
  }[phase];
  const active = Boolean(busy) || ['checking', 'downloading', 'installing'].includes(phase);
  const hasUpdate = Boolean(status?.latestVersion) && ['available', 'downloaded', 'error'].includes(phase);
  const manual = hasUpdate && !status?.canInstall && ['windows-portable', 'macos'].includes(status?.mode ?? '');
  const retryDownload = phase === 'error' && retryAction === 'download';
  const offerInstall = !retryDownload && hasUpdate && (Boolean(status?.canInstall) || manual);
  const action: UpdateAction = retryDownload ? 'download' : offerInstall ? 'install' : 'check';
  const actionLabel = active ? (phase === 'downloading' ? '正在下载…' : phase === 'installing' ? '正在安装…' : '请稍候…')
    : retryDownload ? '重试下载'
      : manual ? '下载新版（手动安装）'
      : offerInstall ? (phase === 'error' ? '重试更新并重启' : '更新并重启')
        : phase === 'error' ? '重试检查' : '检查更新';
  const progress = typeof status?.progress === 'number' && Number.isFinite(status.progress)
    ? Math.round(Math.min(100, Math.max(0, status.progress))) : undefined;

  return (
    <section className={`update-notice${compact ? ' update-notice-compact' : ''}`} aria-label="应用更新" data-interactive="true" aria-busy={active}>
      <div className="update-heading">
        <strong aria-live="polite">{title}</strong>
        {onDismiss && phase !== 'installing' && <button className="update-dismiss" title="暂时关闭更新提示" aria-label="暂时关闭更新提示" onClick={onDismiss}><X size={13} /></button>}
      </div>
      <p className="update-message" role={phase === 'error' ? 'alert' : 'status'} title={status?.message}>
        {status?.message || (status ? '可以随时检查是否有新版本。' : '正在读取版本信息…')}
      </p>
      {phase === 'downloading' && <div className="update-progress-row">
        <progress aria-label="更新下载进度" max={100} value={progress} />
        <span>{progress === undefined ? '下载中' : `${progress}%`}</span>
      </div>}
      {offerInstall && !manual && <p className="update-install-note">安装会退出应用并结束当前通话，随后重新启动。</p>}
      {manual && <p className="update-install-note">将打开官方安装包下载，下载后需手动安装。</p>}
      <div className="update-actions">
        <button className="update-primary" disabled={active || !status} onClick={() => void run(action)}>
          {active ? <RefreshCw size={12} className="spin" /> : offerInstall ? <Download size={12} /> : <RefreshCw size={12} />}
          <span>{actionLabel}</span>
        </button>
        {phase === 'available' && status?.canInstall && <button className="update-secondary" disabled={active} onClick={() => void run('download')}>仅下载</button>}
        {!compact && status?.currentVersion && <span className="update-current-version">当前 {versionLabel(status.currentVersion)}</span>}
      </div>
    </section>
  );
};
