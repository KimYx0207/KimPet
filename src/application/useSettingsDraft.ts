import { useEffect, useState, useSyncExternalStore } from 'react';
import { SettingsDraft } from './settingsDraft';

export function useSettingsDraft() {
  const [draft] = useState(() => new SettingsDraft(async (patch) => {
    if (!window.mosspuff) throw new Error('桌面配置服务暂不可用');
    return window.mosspuff.saveConfig(patch);
  }));
  const snapshot = useSyncExternalStore(draft.subscribe, draft.getSnapshot, draft.getSnapshot);
  const reload = () => draft.load(() => {
    if (!window.mosspuff) return Promise.reject(new Error('桌面配置服务暂不可用'));
    return window.mosspuff.loadConfig();
  });

  useEffect(() => {
    const unsubscribe = window.mosspuff?.onConfigChanged(draft.receive);
    void reload();
    return unsubscribe;
  }, [draft]);

  return { ...snapshot, update: draft.update, savePatch: draft.savePatch, save: draft.save, reload };
}
