import { useCallback, useEffect, useRef, useState } from 'react';
import type { AppUpdateStatus } from '../../shared/contracts';

export type UpdateAction = 'check' | 'download' | 'install';
const METHODS = { check: 'checkForUpdates', download: 'downloadUpdate', install: 'installUpdate' } as const;

export function shouldShowUpdateNotice(status: AppUpdateStatus | null): boolean {
  if (!status || status.phase === 'idle') return false;
  if (status.background && ['checking', 'up-to-date', 'error', 'unsupported'].includes(status.phase)) return false;
  return true;
}

export function updateNoticeKey(status: AppUpdateStatus | null): string {
  return status ? `${status.phase}:${status.latestVersion ?? ''}:${Boolean(status.background)}` : '';
}

/** Tracks native updater state. Receiving a status never starts a download or install. */
export function useAppUpdates() {
  const [status, setStatus] = useState<AppUpdateStatus | null>(null);
  const [busy, setBusy] = useState<UpdateAction | null>(null);
  const [actionError, setActionError] = useState('');
  const [lastAction, setLastAction] = useState<UpdateAction | null>(null);
  const revision = useRef(0);
  const mounted = useRef(false);
  const pending = useRef<Promise<void> | null>(null);

  const receive = useCallback((next: AppUpdateStatus) => {
    revision.current += 1;
    setStatus(next);
    setActionError('');
  }, []);

  useEffect(() => {
    if (!window.mosspuff) return;
    mounted.current = true;
    let current = true;
    const initialRevision = revision.current;
    const unsubscribe = window.mosspuff.onUpdateStatusChanged(receive);
    void window.mosspuff.getUpdateStatus().then((next) => {
      if (current && initialRevision === revision.current) receive(next);
    }).catch((error) => {
      if (current && initialRevision === revision.current) receive({
        phase: 'error', currentVersion: '', mode: 'unsupported', canInstall: false, background: true,
        message: `读取更新状态失败：${error instanceof Error ? error.message : String(error)}`,
      });
    });
    return () => { current = false; mounted.current = false; unsubscribe(); };
  }, [receive]);

  const run = useCallback((action: UpdateAction): Promise<void> => {
    if (pending.current) return pending.current;
    setBusy(action);
    setLastAction(action);
    setActionError('');
    const startedAt = revision.current;
    const operation = Promise.resolve().then(() => {
      if (!window.mosspuff) throw new Error('更新服务暂不可用');
      return window.mosspuff[METHODS[action]]();
    }).then((next) => {
      // Status broadcasts may already describe a newer stage than this reply.
      if (mounted.current && startedAt === revision.current) receive(next);
    }).catch((error) => {
      if (mounted.current) setActionError(`操作失败：${error instanceof Error ? error.message : String(error)}`);
    }).finally(() => {
      pending.current = null;
      if (mounted.current) setBusy(null);
    });
    pending.current = operation;
    return operation;
  }, [receive]);

  const effectiveStatus: AppUpdateStatus | null = actionError ? {
    ...(status ?? { currentVersion: '', mode: 'unsupported', canInstall: false }),
    phase: 'error', message: actionError, background: false,
  } : status;
  return { status: effectiveStatus, busy, run, retryAction: effectiveStatus?.phase === 'error' ? lastAction : null };
}
