import WebSocket from 'ws';
import type { ProviderProtocol } from './config';

export interface RealtimeConnectOptions {
  apiKey: string;
  baseUrl?: string;
  model?: string;
  protocol?: ProviderProtocol;
  user?: string;
}

export interface MossProxyCallbacks {
  onOpen: () => void;
  onJson: (msg: Record<string, unknown>) => void;
  onBinary: (data: Uint8Array) => void;
  onClose: (code: number, reason: string) => void;
  onError: (message: string) => void;
}

const DEFAULT_MOSS_WS_BASE = 'wss://api.mosi.cn/v1/realtime';

function normalizeWsUrl(rawBase: string, model: string, user?: string): string {
  let clean = (rawBase || DEFAULT_MOSS_WS_BASE).trim();
  if (clean.startsWith('https://')) {
    clean = 'wss://' + clean.slice('https://'.length);
  } else if (clean.startsWith('http://')) {
    clean = 'ws://' + clean.slice('http://'.length);
  } else if (!clean.startsWith('ws://') && !clean.startsWith('wss://')) {
    clean = 'wss://' + clean;
  }

  const url = new URL(clean);
  if (model && !url.searchParams.has('model')) {
    url.searchParams.set('model', model);
  }
  if (user?.trim() && !url.searchParams.has('user')) {
    url.searchParams.set('user', user.trim());
  }
  return url.toString();
}

export class MossLiveProxy {
  private ws: WebSocket | null = null;
  private closeTimer: NodeJS.Timeout | null = null;
  private closingGracefully = false;
  private protocol: ProviderProtocol = 'moss-live';
  private readonly callbacks: MossProxyCallbacks;

  constructor(callbacks: MossProxyCallbacks) {
    this.callbacks = callbacks;
  }

  public isConnected(): boolean {
    return this.ws !== null && this.ws.readyState === WebSocket.OPEN;
  }

  public connect(options: RealtimeConnectOptions): void {
    this.forceClose();

    const apiKey = (options.apiKey || '').trim();
    if (!apiKey) {
      this.callbacks.onError('请先填写当前接口的 API Key');
      return;
    }

    this.protocol = options.protocol || 'moss-live';
    const model = (options.model || 'moss-live-1.1').trim();
    let wsUrl: string;
    try {
      wsUrl = normalizeWsUrl(options.baseUrl || DEFAULT_MOSS_WS_BASE, model, options.user);
    } catch (err) {
      this.callbacks.onError(
        `Base URL 格式无效: ${err instanceof Error ? err.message : String(err)}`
      );
      return;
    }

    const headers: Record<string, string> = {
      Authorization: `Bearer ${apiKey}`,
    };
    if (this.protocol === 'openai-realtime') {
      headers['OpenAI-Beta'] = 'realtime=v1';
    }

    this.closingGracefully = false;
    const socket = new WebSocket(wsUrl, {
      headers,
      handshakeTimeout: 15000,
    });
    socket.binaryType = 'nodebuffer';
    this.ws = socket;

    socket.on('open', () => {
      if (this.ws !== socket) return;
      this.callbacks.onOpen();
    });

    socket.on('message', (data: WebSocket.RawData, isBinary: boolean) => {
      if (this.ws !== socket) return;
      if (isBinary) {
        const buf = Buffer.isBuffer(data)
          ? data
          : Array.isArray(data)
            ? Buffer.concat(data)
            : Buffer.from(data);
        this.callbacks.onBinary(new Uint8Array(buf.buffer, buf.byteOffset, buf.byteLength));
        return;
      }

      try {
        const text = typeof data === 'string' ? data : data.toString('utf-8');
        const parsed = JSON.parse(text) as Record<string, unknown>;
        this.callbacks.onJson(parsed);

        if (parsed.action === 'session.closed' && this.closeTimer) {
          clearTimeout(this.closeTimer);
          this.closeTimer = null;
        }
      } catch (err) {
        this.callbacks.onError(
          `服务端 JSON 解析失败: ${err instanceof Error ? err.message : String(err)}`
        );
      }
    });

    socket.on('unexpected-response', (_req, res) => {
      if (this.ws !== socket) return;
      let body = '';
      res.on('data', (chunk: Buffer) => {
        body += chunk.toString('utf-8');
      });
      res.on('end', () => {
        this.callbacks.onError(
          `连接被拒绝 (HTTP ${res.statusCode ?? 'unknown'}): ${body.slice(0, 240) || res.statusMessage || '请检查 Base URL、模型 ID 或 API Key'}`
        );
      });
    });

    socket.on('error', (err) => {
      if (this.ws !== socket) return;
      this.callbacks.onError(`WebSocket 错误: ${err.message}`);
    });

    socket.on('close', (code, reasonBuf) => {
      if (this.ws !== socket) return;
      this.clearCloseTimer();
      this.ws = null;
      this.closingGracefully = false;
      this.callbacks.onClose(code, reasonBuf.toString('utf-8'));
    });
  }

  public sendJson(payload: Record<string, unknown>): boolean {
    if (!this.ws || this.ws.readyState !== WebSocket.OPEN) {
      return false;
    }
    this.ws.send(JSON.stringify(payload));
    return true;
  }

  public sendBinary(bytes: Uint8Array): boolean {
    if (!this.ws || this.ws.readyState !== WebSocket.OPEN) {
      return false;
    }
    if (this.ws.bufferedAmount > 512 * 1024) {
      return false;
    }
    const buf = Buffer.isBuffer(bytes)
      ? bytes
      : Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    this.ws.send(buf, { binary: true });
    return true;
  }

  public gracefulClose(): void {
    if (!this.ws) return;
    if (this.ws.readyState !== WebSocket.OPEN) {
      this.forceClose();
      return;
    }
    if (this.closingGracefully) return;
    this.closingGracefully = true;

    if (this.protocol === 'moss-live' || this.protocol === 'custom-ws') {
      try {
        this.ws.send(JSON.stringify({ action: 'session.close' }));
      } catch {
        this.forceClose();
        return;
      }
      this.clearCloseTimer();
      this.closeTimer = setTimeout(() => {
        this.forceClose();
      }, 5000);
    } else {
      this.forceClose();
    }
  }

  public forceClose(): void {
    this.clearCloseTimer();
    if (this.ws) {
      const sock = this.ws;
      this.ws = null;
      try {
        sock.removeAllListeners();
        if (sock.readyState === WebSocket.OPEN || sock.readyState === WebSocket.CONNECTING) {
          sock.close();
        }
      } catch {
        // ignore close errors
      }
    }
    this.closingGracefully = false;
  }

  private clearCloseTimer(): void {
    if (this.closeTimer) {
      clearTimeout(this.closeTimer);
      this.closeTimer = null;
    }
  }
}
