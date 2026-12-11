import { app } from 'electron';
import fs from 'node:fs';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { normalizeConfig, type StoredConfig } from '../shared/config';
export { DEFAULT_CONFIG, createDefaultConfig, createDefaultProviders, getActiveProvider } from '../shared/config';
export type { StoredConfig, ApiProviderProfile, ProviderProtocol } from '../shared/config';

function getConfigPath(): string {
  return path.join(app.getPath('userData'), 'mosspuff-config.json');
}

function readEnvMossKey(): string {
  let envKey = process.env.MOSS_API_KEY ?? '';
  if (!envKey) {
    const envPath = path.join(process.cwd(), '.env');
    if (fs.existsSync(envPath)) {
      try {
        const lines = fs.readFileSync(envPath, 'utf-8').split(/\r?\n/);
        for (const line of lines) {
          const m = line.match(/^\s*MOSS_API_KEY\s*=\s*(.+?)\s*$/);
          if (m) {
            envKey = m[1].replace(/^['"]|['"]$/g, '').trim();
            break;
          }
        }
      } catch {
        // ignore unreadable .env
      }
    }
  }
  return envKey;
}


export function loadConfig(): StoredConfig {
  const file = getConfigPath();
  let data: unknown = {};
  try { data = JSON.parse(fs.readFileSync(file, 'utf8')); }
  catch (error) {
    if (!(error instanceof SyntaxError) && (error as NodeJS.ErrnoException).code !== 'ENOENT') throw error;
  }
  return normalizeConfig(data, readEnvMossKey());
}

export function saveConfig(patch: Partial<StoredConfig>): StoredConfig {
  const current = loadConfig();
  const next = normalizeConfig({ ...current, ...patch });
  const file = getConfigPath();
  const temporary = `${file}.${randomUUID()}.tmp`;
  fs.mkdirSync(path.dirname(file), { recursive: true });
  try {
    fs.writeFileSync(temporary, JSON.stringify(next, null, 2), { encoding: 'utf8', mode: 0o600 });
    fs.renameSync(temporary, file);
  } finally {
    if (fs.existsSync(temporary)) fs.unlinkSync(temporary);
  }
  return next;
}
