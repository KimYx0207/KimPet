import { createDefaultConfig, type StoredConfig } from '../../shared/config';

type ConfigKey = keyof StoredConfig;

export interface SettingsSnapshot {
  config: StoredConfig;
  ready: boolean;
  loading: boolean;
  saving: boolean;
  dirty: boolean;
  error: string;
}

/** Keeps an editable draft separate from the last acknowledged configuration. */
export class SettingsDraft {
  private persisted = createDefaultConfig();
  private edits = new Map<ConfigKey, { revision: number; value: unknown }>();
  private revision = 0;
  private remoteRevision = 0;
  private queued = new Set<ConfigKey>();
  private inFlight: Promise<boolean> | null = null;
  private listeners = new Set<() => void>();
  private snapshot: SettingsSnapshot = {
    config: this.persisted, ready: false, loading: true, saving: false, dirty: false, error: '',
  };

  constructor(private readonly persist: (patch: Partial<StoredConfig>) => Promise<StoredConfig>) {}

  getSnapshot = (): SettingsSnapshot => this.snapshot;
  subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener);
    return () => { this.listeners.delete(listener); };
  };

  private publish(patch: Partial<SettingsSnapshot> = {}): void {
    const draft: Record<string, unknown> = { ...this.persisted };
    for (const [key, edit] of this.edits) draft[key] = edit.value;
    this.snapshot = { ...this.snapshot, ...patch, config: draft as unknown as StoredConfig, dirty: this.edits.size > 0 };
    for (const listener of this.listeners) listener();
  }

  receive = (config: StoredConfig): void => {
    this.remoteRevision += 1;
    this.persisted = config;
    this.publish({ ready: true, loading: false });
  };

  async load(read: () => Promise<StoredConfig>): Promise<void> {
    const revision = this.remoteRevision;
    this.publish({ loading: true, error: '' });
    try {
      const config = await read();
      // A more recent cross-window event wins over a delayed initial read.
      if (revision === this.remoteRevision) this.receive(config);
      else this.publish({ loading: false });
    } catch (error) {
      this.publish({ loading: false, error: `读取配置失败：${errorMessage(error)}` });
    }
  }

  update = (patch: Partial<StoredConfig>): void => {
    if (!this.snapshot.ready) return;
    for (const key of Object.keys(patch) as ConfigKey[]) {
      const value = patch[key];
      if (JSON.stringify(this.snapshot.config[key]) === JSON.stringify(value)) continue;
      this.edits.set(key, { revision: ++this.revision, value });
    }
    this.publish({ error: '' });
  };

  savePatch = (patch: Partial<StoredConfig>): Promise<boolean> => {
    this.update(patch);
    return this.enqueue(Object.keys(patch) as ConfigKey[]);
  };

  save = (): Promise<boolean> => this.enqueue([...this.edits.keys()]);

  private enqueue(keys: ConfigKey[]): Promise<boolean> {
    if (!this.snapshot.ready) return Promise.resolve(false);
    for (const key of keys) if (this.edits.has(key)) this.queued.add(key);
    if (this.inFlight) return this.inFlight;
    if (this.queued.size === 0) return Promise.resolve(true);
    this.publish({ saving: true, error: '' });
    this.inFlight = this.drain().finally(() => {
      this.inFlight = null;
      this.publish({ saving: false });
    });
    return this.inFlight;
  }

  private async drain(): Promise<boolean> {
    while (this.queued.size > 0) {
      const captured = new Map<ConfigKey, { revision: number; value: unknown }>();
      for (const key of this.queued) {
        const edit = this.edits.get(key);
        if (edit) captured.set(key, edit);
      }
      this.queued.clear();
      if (captured.size === 0) continue;
      const patch = Object.fromEntries([...captured].map(([key, edit]) => [key, edit.value])) as Partial<StoredConfig>;
      const remoteRevision = this.remoteRevision;
      try {
        const saved = await this.persist(patch);
        // The main process broadcasts before replying. A later broadcast may
        // already include another window's edit; an older reply must not undo it.
        if (remoteRevision === this.remoteRevision) this.persisted = saved;
        this.remoteRevision += 1;
        for (const [key, edit] of captured) {
          if (this.edits.get(key)?.revision === edit.revision) this.edits.delete(key);
        }
        this.publish({ error: '' });
      } catch (error) {
        // Preserve the draft for retry; never acknowledge a failed disk write.
        this.queued.clear();
        this.publish({ error: `保存失败，修改尚未保存：${errorMessage(error)}` });
        return false;
      }
    }
    return true;
  }
}

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}
