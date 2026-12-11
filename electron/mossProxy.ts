import WebSocket from 'ws';
import type { ProviderProtocol } from './config';
import { PROVIDER_DEFINITIONS } from '../shared/providers';

export interface RealtimeConnectOptions {
  apiKey: string;
  baseUrl?: string;
  model?: string;
  protocol?: ProviderProtocol;
  user?: string;
  connectionId?: string;
}

export interface MossProxyCallbacks {
  onOpen: (connectionId: string) => void;
  onJson: (msg: Record<string, unknown>, connectionId: string) => void;
  onBinary: (data: Uint8Array, connectionId: string) => void;
  onClose: (code: number, reason: string, connectionId: string) => void;
  onError: (message: string, connectionId: string) => void;
}

export const TRANSPORT_BUFFER_LIMITS = Object.freeze({
  videoSoftLimitBytes: 512 * 1024,
  connectionHardLimitBytes: 2 * 1024 * 1024,
});

function normalizeWsUrl(rawBase: string, model: string, user?: string): string {
  let clean = rawBase.trim();
  if (clean.startsWith('https://')) {
    clean = 'wss://' + clean.slice('https://'.length);
  } else if (clean.startsWith('http://')) {
    clean = 'ws://' + clean.slice('http://'.length);
  } else if (!clean.startsWith('ws://') && !clean.startsWith('wss://')) {
    clean = 'wss://' + clean;
  }

  const url = new URL(clean);
  if (model) {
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
  private connectionId = '';
  private taggedMode = false;
  private readonly callbacks: MossProxyCallbacks;

  constructor(callbacks: MossProxyCallbacks) {
    this.callbacks = callbacks;
  }

  public isConnected(): boolean {
    return this.ws !== null && this.ws.readyState === WebSocket.OPEN;
  }

  public connect(options: RealtimeConnectOptions): void {
    this.forceClose();
    const connectionId = options.connectionId ?? '';
    this.connectionId = connectionId;
    this.taggedMode = false;

    const apiKey = (options.apiKey || '').trim();
    if (!apiKey) {
      this.callbacks.onError('请先填写当前接口的 API Key', connectionId);
      return;
    }

    this.protocol = options.protocol || 'moss-live';
    const defaults = PROVIDER_DEFINITIONS[this.protocol];
    if (!defaults) { this.callbacks.onError('不支持的实时协议', connectionId); return; }
    const model = (options.model || defaults.defaultModel).trim();
    let wsUrl: string;
    try {
      wsUrl = normalizeWsUrl(options.baseUrl || defaults.defaultBaseUrl, model, options.user);
    } catch (err) {
      this.callbacks.onError(
        `Base URL 格式无效: ${err instanceof Error ? err.message : String(err)}`, connectionId
      );
      return;
    }

    const headers: Record<string, string> = {
      Authorization: `Bearer ${apiKey}`,
    };

    this.closingGracefully = false;
    let socket: WebSocket;
    try {
      socket = new WebSocket(wsUrl, { headers, handshakeTimeout: 15000 });
    } catch (error) {
      this.callbacks.onError(`无法建立 WebSocket: ${error instanceof Error ? error.message : String(error)}`, connectionId);
      return;
    }
    socket.binaryType = 'nodebuffer';
    this.ws = socket;

    socket.on('open', () => {
      if (this.ws !== socket) return;
      this.callbacks.onOpen(connectionId);
    });

    socket.on('message', (data: WebSocket.RawData, isBinary: boolean) => {
      if (this.ws !== socket) return;
      if (isBinary) {
        const buf = Buffer.isBuffer(data)
          ? data
          : Array.isArray(data)
            ? Buffer.concat(data)
            : Buffer.from(data);
        this.callbacks.onBinary(new Uint8Array(buf.buffer, buf.byteOffset, buf.byteLength), connectionId);
        return;
      }

      try {
        const text = typeof data === 'string' ? data : data.toString('utf-8');
        const parsed = JSON.parse(text) as Record<string, unknown>;
        this.callbacks.onJson(parsed, connectionId);

        if (this.ws === socket && parsed.action === 'session.closed' && this.closingGracefully) this.forceClose();
      } catch (err) {
        this.callbacks.onError(
          `服务端 JSON 解析失败: ${err instanceof Error ? err.message : String(err)}`, connectionId
        );
      }
    });

    socket.on('unexpected-response', (_req, res) => {
      if (this.ws !== socket) return;
      let body = '';
      res.on('data', (chunk: Buffer) => {
        body = (body + chunk.toString('utf-8')).slice(0, 240);
      });
      res.on('end', () => {
        if (this.ws !== socket) return;
        this.callbacks.onError(
          `连接被拒绝 (HTTP ${res.statusCode ?? 'unknown'}): ${body || res.statusMessage || '请检查 Base URL、模型 ID 或 API Key'}`, connectionId
        );
        if (this.ws === socket) this.forceClose();
      });
    });

    socket.on('error', (err) => {
      if (this.ws !== socket) return;
      this.callbacks.onError(`WebSocket 错误: ${err.message}`, connectionId);
    });

    socket.on('close', (code, reasonBuf) => {
      if (this.ws !== socket) return;
      this.clearCloseTimer();
      this.ws = null;
      this.closingGracefully = false;
      this.callbacks.onClose(code, reasonBuf.toString('utf-8'), connectionId);
    });
  }

  public sendJson(payload: Record<string, unknown>): boolean {
    if (!this.ws || this.ws.readyState !== WebSocket.OPEN) {
      return false;
    }
    const text = JSON.stringify(payload);
    if (!this.allowBufferedSend(Buffer.byteLength(text))) return false;
    this.ws.send(text);
    if (payload.action === 'media.mode') this.taggedMode = payload.binary_protocol === 'tagged-v1';
    return true;
  }

  public sendBinary(bytes: Uint8Array): boolean {
    if (!this.ws || this.ws.readyState !== WebSocket.OPEN) {
      return false;
    }
    if (!this.allowBufferedSend(bytes.byteLength)) return false;
    const isVideo = this.taggedMode && (bytes[0] === 0x05 || bytes[0] === 0x06);
    if (isVideo && this.ws.bufferedAmount + bytes.byteLength > TRANSPORT_BUFFER_LIMITS.videoSoftLimitBytes) {
      return false;
    }
    const buf = Buffer.isBuffer(bytes)
      ? bytes
      : Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    this.ws.send(buf, { binary: true });
    return true;
  }

  private allowBufferedSend(nextBytes: number): boolean {
    if (!this.ws) return false;
    if (this.ws.bufferedAmount + nextBytes <= TRANSPORT_BUFFER_LIMITS.connectionHardLimitBytes) return true;
    const connectionId = this.connectionId;
    const message = '网络发送持续拥塞，已停止会话以避免语音丢失，请检查网络后重连';
    this.forceClose();
    this.callbacks.onError(message, connectionId);
    this.callbacks.onClose(1013, message, connectionId);
    return false;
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
        // ws reports an aborted CONNECTING handshake asynchronously. Keep an
        // error listener after detaching user callbacks, including during quit.
        sock.on('error', () => {});
        if (sock.readyState !== WebSocket.CLOSED) sock.terminate();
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
