import path from 'node:path';
import { fileURLToPath } from 'node:url';

export function isAppPage(value: string, appRoot: string, development: boolean, devServerUrl = 'http://localhost:5173'): boolean {
  try {
    const url = new URL(value);
    if (development) {
      const dev = new URL(devServerUrl);
      if (url.origin === dev.origin && url.pathname === dev.pathname) return true;
    }
    return url.protocol === 'file:' && fileURLToPath(url) === path.join(appRoot, 'dist/index.html');
  } catch { return false; }
}

interface SenderEvent {
  sender: { id: number; mainFrame: unknown };
  senderFrame: { url: string } | null;
}

export function isTrustedSender(event: SenderEvent, windowIds: readonly number[], appRoot: string, development: boolean, devServerUrl?: string): boolean {
  return windowIds.includes(event.sender.id) && event.senderFrame !== null
    && event.senderFrame === event.sender.mainFrame && isAppPage(event.senderFrame.url, appRoot, development, devServerUrl);
}
