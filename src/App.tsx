import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Camera,
  CameraOff,
  Mic,
  MicOff,
  Monitor,
  MonitorOff,
  Phone,
  PhoneOff,
  RefreshCw,
  Settings,
  Sparkles,
  Zap,
} from 'lucide-react';
import { FluffPetCanvas, type CharacterMode } from './components/FluffPetCanvas';
import { CustomPetAvatar } from './components/CustomPetAvatar';
import { getThemeById } from './config/presets';
import { EXPRESSION_RECIPES, isValidExpression } from './config/expressions';
import { MossLiveClient, type TranscriptState } from './services/mossLiveClient';
import { createDefaultConfig, getActiveProvider, normalizePetScale } from '../shared/config';
import { PROVIDER_DEFINITIONS } from '../shared/providers';
import { useWindowVisibility } from './application/useWindowVisibility';
import { shouldShowUpdateNotice, updateNoticeKey, useAppUpdates } from './application/useAppUpdates';
import { UpdateNotice } from './components/UpdateNotice';
import type {
  ConnectionState,
  PetExpression,
} from './types/electron';

function getInitialModeOverride(): CharacterMode | null {
  try {
    const m = new URLSearchParams(window.location.search).get('mode');
    if (m === 'devil' || m === 'angel' || m === 'classic') return m;
  } catch {
    // ignore
  }
  return null;
}

const QUICK_EXPRESSIONS: PetExpression[] = [
  'idle',
  'beam',
  'listen',
  'wonder',
  'blink_wink',
  'adore',
  'sparkle',
  'blush',
  'grumpy',
  'peek_side',
  'startled',
  'nap',
];

function getInitialPreviewExpression(): PetExpression | null {
  try {
    const p = new URLSearchParams(window.location.search).get('expr');
    if (p && isValidExpression(p)) return p;
  } catch {
    // ignore
  }
  return null;
}

export const App: React.FC = () => {
  const windowVisible = useWindowVisibility();
  const windowVisibleRef = useRef(windowVisible);
  windowVisibleRef.current = windowVisible;
  const updates = useAppUpdates();
  const [dismissedUpdate, setDismissedUpdate] = useState('');
  const updateKey = updateNoticeKey(updates.status);
  const showUpdate = shouldShowUpdateNotice(updates.status) && dismissedUpdate !== updateKey;
  const [config, setConfig] = useState(createDefaultConfig);
  const [connectionState, setConnectionState] = useState<ConnectionState>('disconnected');
  const [statusToast, setStatusToast] = useState<string>('');
  const [transcript, setTranscript] = useState<TranscriptState>({
    userText: '',
    assistantText: '',
    interrupted: false,
  });
  const [audioLevel, setAudioLevel] = useState(0);
  const [isUserSpeaking, setIsUserSpeaking] = useState(false);
  const [isAssistantSpeaking, setIsAssistantSpeaking] = useState(false);
  const [isToolActive, setIsToolActive] = useState(false);
  const [micMuted, setMicMuted] = useState(false);
  const [cameraState, setCameraState] = useState<'off' | 'starting' | 'on'>('off');
  const [screenState, setScreenState] = useState<'off' | 'starting' | 'on'>('off');
  const cameraOn = cameraState === 'on';
  const screenOn = screenState === 'on';

  const [petHovered, setPetHovered] = useState(false);
  const [dockHovered, setDockHovered] = useState(false);
  const [bubbleHovered, setBubbleHovered] = useState(false);
  const [subtitleVisible, setSubtitleVisible] = useState(false);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [quickExprOpen, setQuickExprOpen] = useState(false);
  const [previewExpression, setPreviewExpression] = useState<PetExpression | null>(
    getInitialPreviewExpression
  );
  const [transientExpr, setTransientExpr] = useState<PetExpression | null>(null);
  const [customAvatarUrl, setCustomAvatarUrl] = useState<string | null>(null);

  const transientTimerRef = useRef<number | null>(null);
  const toastTimerRef = useRef<number | null>(null);
  const clientRef = useRef<MossLiveClient | null>(null);
  const configRef = useRef(config);
  configRef.current = config;
  const modeOverride = useMemo(() => getInitialModeOverride(), []);

  const showToast = useCallback((text: string, durationMs = 3200) => {
    setStatusToast(text);
    if (toastTimerRef.current) window.clearTimeout(toastTimerRef.current);
    toastTimerRef.current = window.setTimeout(() => {
      setStatusToast('');
    }, durationMs);
  }, []);

  const flashExpression = useCallback((exp: PetExpression, durationMs = 1600) => {
    setTransientExpr(exp);
    if (transientTimerRef.current) window.clearTimeout(transientTimerRef.current);
    transientTimerRef.current = window.setTimeout(() => {
      setTransientExpr(null);
    }, durationMs);
  }, []);

  const handlePetContextMenu = useCallback((event: React.MouseEvent) => {
    event.preventDefault();
    event.stopPropagation();
    setQuickExprOpen(false);
    window.mosspuff?.setIgnoreMouseEvents(false);
    window.mosspuff?.showPetContextMenu();
  }, []);

  // Load config & listen to live changes from the side settings window
  useEffect(() => {
    if (!window.mosspuff) return;
    let current = true;
    let configReceived = false;
    let avatarReceived = false;
    window.mosspuff
      .loadConfig()
      .then((loaded) => {
        if (!current || configReceived) return;
        configRef.current = loaded;
        setConfig(loaded);
      })
      .catch(() => {
        if (current && !configReceived) showToast('读取配置失败，请打开设置重新读取', 5000);
      });

    window.mosspuff
      .loadCustomAvatar?.()
      .then((res) => {
        if (!current || avatarReceived) return;
        setCustomAvatarUrl(res?.dataUrl ?? null);
      })
      .catch(() => {});

    const unsubCfg = window.mosspuff.onConfigChanged((next) => {
      configReceived = true;
      const state = clientRef.current?.getState();
      if (configRef.current.activeProviderId !== next.activeProviderId
        && (state === 'connecting' || state === 'connected' || state === 'paused')) {
        showToast('接口切换将在重新连接后生效', 5000);
      }
      configRef.current = next;
      setConfig(next);
      clientRef.current?.updateSessionLive(next);
    });
    const unsubAvatar = window.mosspuff.onCustomAvatarChanged?.((url) => {
      avatarReceived = true;
      setCustomAvatarUrl(url);
    });
    const unsubSettings = window.mosspuff.onSettingsOpenChange((open) => {
      setSettingsOpen(open);
    });
    const unsubExpr = window.mosspuff.onPreviewExpressionChanged((expr) => {
      setPreviewExpression(expr);
    });
    const unsubWake = window.mosspuff.onSecondInstanceWake(() => {
      flashExpression('beam', 1800);
      showToast('我已经在桌面上等你啦', 2200);
    });

    return () => {
      current = false;
      unsubCfg();
      unsubAvatar?.();
      unsubSettings();
      unsubExpr();
      unsubWake();
    };
  }, [flashExpression, showToast]);

  // Initialize MOSS-Live client once
  useEffect(() => {
    const client = new MossLiveClient({
      onConnectionChange: (st, detail) => {
        setConnectionState(st);
        window.mosspuff?.reportConnectionStatus({ state: st, detail });
        if (st === 'connected') {
          flashExpression('awake', 1500);
        }
        if (detail) {
          showToast(detail, st === 'error' ? 5000 : 2200);
        }
      },
      onTranscriptChange: (next) => {
        setTranscript(next);
        if (next.userText || next.assistantText) {
          setSubtitleVisible(true);
        } else {
          setSubtitleVisible(false);
        }
      },
      onAudioLevel: (lvl) => { if (windowVisibleRef.current) setAudioLevel(lvl); },
      onMicLevel: (lvl) => window.mosspuff?.reportMicLevel(lvl),
      onUserSpeechChange: (speaking) => setIsUserSpeaking(speaking),
      onAssistantSpeakingChange: (speaking) => setIsAssistantSpeaking(speaking),
      onInterrupted: () => flashExpression('barge_in', 1400),
      onToolActivity: (active) => setIsToolActive(active),
      onModelExpression: (exp) => flashExpression(exp, 4500),
      onVideoStateChange: (source, active) => {
        if (source === 'camera') setCameraState(active ? 'on' : 'off');
        if (source === 'screen') setScreenState(active ? 'on' : 'off');
      },
      onMediaStateChange: (source, state) => {
        if (source === 'camera') setCameraState(state);
        else setScreenState(state);
      },
      onError: (msg) => {
        flashExpression('alert', 2200);
        window.mosspuff?.reportConnectionStatus({ state: clientRef.current?.getState() ?? 'disconnected', detail: msg });
        showToast(msg, 5200);
      },
    });
    clientRef.current = client;

    // Listen for connect/disconnect requests initiated from Settings window or Tray menu
    const unsubCmd = window.mosspuff?.onConnectCommand((action) => {
      if (action === 'disconnect') {
        setConnectionState('disconnected');
        setCameraState('off');
        setScreenState('off');
        setIsAssistantSpeaking(false);
        setIsUserSpeaking(false);
        setIsToolActive(false);
        window.mosspuff?.reportConnectionStatus({ state: 'disconnected', detail: '已断开连接' });
        showToast('已断开连接', 1600);
        void client.disconnect();
      } else {
        const latest = configRef.current;
        const key = getActiveProvider(latest).apiKey.trim();
        if (!key) {
          window.mosspuff?.reportConnectionStatus({
            state: 'error',
            detail: '请先填写当前接口的 API Key',
          });
          showToast('请先填写当前接口的 API Key');
          return;
        }
        setConnectionState('connecting');
        flashExpression('awake', 1800);
        window.mosspuff?.reportConnectionStatus({ state: 'connecting', detail: '正在连接…' });
        showToast('正在唤醒毛球…', 2200);
        void client.connect(latest).catch((err) => {
          const msg = `连接失败: ${err instanceof Error ? err.message : String(err)}`;
          setConnectionState('error');
          window.mosspuff?.reportConnectionStatus({ state: 'error', detail: msg });
          showToast(msg, 5000);
        });
      }
    });

    return () => {
      unsubCmd?.();
      client.dispose();
      clientRef.current = null;
    };
  }, [flashExpression, showToast]);

  // Auto-hide speech bubble after 5 seconds of quiet (pause timer while speaking or hovered)
  useEffect(() => {
    if (!subtitleVisible) return;
    if (isUserSpeaking || isAssistantSpeaking || bubbleHovered) return;

    const timer = window.setTimeout(() => {
      setSubtitleVisible(false);
      setTranscript({ userText: '', assistantText: '', interrupted: false });
    }, 5000);

    return () => window.clearTimeout(timer);
  }, [subtitleVisible, transcript, isUserSpeaking, isAssistantSpeaking, bubbleHovered]);

  const handleToggleConnection = async () => {
    const client = clientRef.current;
    if (!client) return;
    if (
      connectionState === 'connected' ||
      connectionState === 'paused' ||
      connectionState === 'connecting'
    ) {
      // Optimistic disconnect
      setConnectionState('disconnected');
      setCameraState('off');
      setScreenState('off');
      setIsAssistantSpeaking(false);
      setIsUserSpeaking(false);
      setIsToolActive(false);
      showToast('已断开连接', 1600);
      void client.disconnect();
      return;
    }
    if (!getActiveProvider(config).apiKey.trim()) {
      window.mosspuff?.toggleSettingsWindow();
      showToast('请先在设置中填写 API Key');
      return;
    }
    // Optimistic connect
    setConnectionState('connecting');
    flashExpression('awake', 1800);
    showToast('正在唤醒毛球…', 2200);
    try {
      await client.connect(config);
    } catch (err) {
      setConnectionState('disconnected');
      flashExpression('alert', 2000);
      showToast(`连接失败: ${err instanceof Error ? err.message : String(err)}`, 4500);
    }
  };

  const handleToggleMic = () => {
    const next = !micMuted;
    setMicMuted(next);
    clientRef.current?.setMicMuted(next);
    showToast(next ? '麦克风已静音' : '麦克风已开启', 1400);
  };

  const handleToggleCamera = async () => {
    showToast(cameraState === 'starting' ? '正在取消开启摄像头…' : cameraOn ? '正在关闭摄像头…' : '正在开启摄像头…', 1600);
    const actual = await clientRef.current?.toggleCamera();
    if (actual === true) {
      flashExpression('screen_watch', 1800);
      showToast('摄像头已开启，毛球能看见你啦', 2000);
    }
  };

  const handleToggleScreen = async () => {
    showToast(screenState === 'starting' ? '正在取消屏幕共享…' : screenOn ? '正在停止共享…' : '正在共享屏幕…', 1600);
    const actual = await clientRef.current?.toggleScreen();
    if (actual === true) {
      flashExpression('screen_watch', 1800);
      showToast('屏幕共享已开启，毛球正在看你的屏幕', 2000);
    }
  };

  const activeExpression: PetExpression = useMemo(() => {
    if (previewExpression) return previewExpression;
    if (transientExpr) return transientExpr;
    if (connectionState === 'paused') return 'nap';
    if (isToolActive) return 'working';
    if (isAssistantSpeaking) return 'talk';
    if (isUserSpeaking) return 'listen';
    if (cameraOn || screenOn) return 'screen_watch';
    return 'idle';
  }, [
    previewExpression,
    transientExpr,
    connectionState,
    isToolActive,
    isAssistantSpeaking,
    isUserSpeaking,
    cameraOn,
    screenOn,
  ]);

  const theme = useMemo(() => getThemeById(config.themeId), [config.themeId]);
  const isLive = connectionState === 'connected' || connectionState === 'paused';
  const isActiveOrConnecting = isLive || connectionState === 'connecting';
  const showDock =
    petHovered ||
    dockHovered ||
    settingsOpen ||
    quickExprOpen ||
    connectionState !== 'connected';

  const activeSubtitle = transcript.assistantText || transcript.userText;
  const hasTopOverlay = Boolean(
    showUpdate || statusToast || (config.showSubtitles && subtitleVisible && activeSubtitle)
  );
  const petScale = normalizePetScale(config.petScale);
  const supportsVideo = PROVIDER_DEFINITIONS[getActiveProvider(config).protocol].supportsVideo;
  const useCustomAvatar = !modeOverride && config.characterMode === 'custom' && Boolean(customAvatarUrl);
  const canvasMode: CharacterMode =
    modeOverride ?? (config.characterMode === 'custom' ? 'devil' : config.characterMode ?? 'devil');

  useEffect(() => {
    window.mosspuff?.setTopInteractive(hasTopOverlay);
  }, [hasTopOverlay]);

  useEffect(() => {
    window.mosspuff?.setQuickExprInteractive?.(quickExprOpen);
  }, [quickExprOpen]);

  useEffect(() => {
    if (config.characterMode === 'custom') setQuickExprOpen(false);
  }, [config.characterMode]);

  useEffect(() => () => {
    if (transientTimerRef.current !== null) window.clearTimeout(transientTimerRef.current);
    if (toastTimerRef.current !== null) window.clearTimeout(toastTimerRef.current);
  }, []);

  return (
    <div className={`pet-viewport${windowVisible ? '' : ' window-hidden'}`}>
      {/* Top text zone: stays unscaled (1:1) so subtitles & toasts stay crisp at any petScale */}
      <div className="top-stage">
        {showUpdate && <UpdateNotice status={updates.status} busy={updates.busy} retryAction={updates.retryAction} run={updates.run} compact onDismiss={() => setDismissedUpdate(updateKey)} />}
        {!showUpdate && statusToast && (
          <div className="status-pill" data-interactive="true" role="status" aria-live="polite">
            {statusToast}
          </div>
        )}

        {!showUpdate && config.showSubtitles && subtitleVisible && activeSubtitle && (
          <div
            className="speech-bubble"
            data-interactive="true"
            onMouseEnter={() => {
              setBubbleHovered(true);
            }}
            onMouseLeave={() => setBubbleHovered(false)}
          >
            {transcript.userText && (
              <div className="bubble-user">你：{transcript.userText}</div>
            )}
            {transcript.assistantText && (
              <div className="bubble-assistant">
                {transcript.assistantText}
                {transcript.interrupted && (
                  <span className="interrupt-tag">
                    <Zap size={10} /> 已打断
                  </span>
                )}
              </div>
            )}
          </div>
        )}
      </div>

      {/* Scaled pet + dock stage anchored at bottom-center */}
      <div
        className="pet-body-stage"
        style={{ transform: `translateX(-50%) scale(${petScale})` }}
      >
        <div className="pet-stage">
          {useCustomAvatar && customAvatarUrl ? (
            <CustomPetAvatar
              src={customAvatarUrl}
              onImageError={() => {
                setCustomAvatarUrl(null);
                showToast('自定义图片无法显示，已恢复内置形象，请重新导入', 5000);
              }}
              shape={config.customAvatarShape === 'circle' ? 'circle' : 'auto'}
              connectionState={connectionState}
              audioLevel={audioLevel}
              isUserSpeaking={isUserSpeaking}
              isVisionActive={cameraOn || screenOn}
              onPetClick={() => {
                flashExpression('beam', 1500);
              }}
              onPetDizzy={() => {
                flashExpression('dizzy', 2400);
                showToast('呜哇——被戳晕啦 @_@', 2000);
              }}
              onWheelScale={(delta) => {
                void window.mosspuff?.stepPetScale(delta).then((s) => {
                  showToast(`缩放 ${Math.round(s * 100)}%`, 1100);
                });
              }}
              onContextMenu={handlePetContextMenu}
              onHoverChange={setPetHovered}
            />
          ) : (
            <FluffPetCanvas
              visible={windowVisible}
              theme={theme}
              characterMode={canvasMode}
              bodyStyle={config.bodyStyle || 'fluff'}
              expression={activeExpression}
              connectionState={connectionState}
              audioLevel={audioLevel}
              isUserSpeaking={isUserSpeaking}
              isVisionActive={cameraOn || screenOn}
              onPetClick={() => {
                flashExpression('beam', 1500);
              }}
              onPetDizzy={() => {
                flashExpression('dizzy', 2400);
                showToast('呜哇——被戳晕啦 @_@', 2000);
              }}
              onWheelScale={(delta) => {
                void window.mosspuff?.stepPetScale(delta).then((s) => {
                  showToast(`缩放 ${Math.round(s * 100)}%`, 1100);
                });
              }}
              onContextMenu={handlePetContextMenu}
              onHoverChange={setPetHovered}
            />
          )}
        </div>

        {/* Bottom minimalist dark-frosted capsule dock */}
        <div
          className={`dock-wrap ${showDock ? 'visible' : ''}`}
          data-interactive="true"
          onMouseEnter={() => {
            setDockHovered(true);
          }}
          onMouseLeave={() => setDockHovered(false)}
        >
          <div className="dock-pill">
            <button
              className={`dock-btn primary ${isLive ? 'live' : ''} ${connectionState === 'connecting' ? 'connecting' : ''} ${connectionState === 'paused' ? 'paused' : ''}`}
              onClick={handleToggleConnection}
              title={
                isActiveOrConnecting
                  ? connectionState === 'connecting'
                    ? '正在连接，点击取消'
                    : '挂断'
                  : '连接语音通话'
              }
            >
              {isActiveOrConnecting ? <PhoneOff size={15} /> : <Phone size={15} />}
              <span className="dock-status-dot" />
            </button>

            <button
              className={`dock-btn ${micMuted ? 'danger' : ''}`}
              onClick={handleToggleMic}
              disabled={!isLive}
              aria-pressed={micMuted}
              title={micMuted ? '取消静音' : '静音麦克风'}
            >
              {micMuted ? <MicOff size={15} /> : <Mic size={15} />}
            </button>

            <button
              className={`dock-btn ${cameraOn ? 'active' : ''}`}
              onClick={handleToggleCamera}
              disabled={cameraState === 'off' && (!isLive || !supportsVideo)}
              aria-busy={cameraState === 'starting'}
              aria-pressed={cameraOn}
              title={cameraState === 'starting' ? '正在开启，点击取消开启摄像头' : cameraOn ? '关闭摄像头' : '开启摄像头'}
            >
              {cameraState === 'starting' ? <RefreshCw size={15} className="spin" /> : cameraOn ? <Camera size={15} /> : <CameraOff size={15} />}
            </button>

            <button
              className={`dock-btn ${screenOn ? 'active' : ''}`}
              onClick={handleToggleScreen}
              disabled={screenState === 'off' && (!isLive || !supportsVideo)}
              aria-busy={screenState === 'starting'}
              aria-pressed={screenOn}
              title={screenState === 'starting' ? '正在开启，点击取消屏幕共享' : screenOn ? '停止共享屏幕' : '共享屏幕'}
            >
              {screenState === 'starting' ? <RefreshCw size={15} className="spin" /> : screenOn ? <Monitor size={15} /> : <MonitorOff size={15} />}
            </button>

            {config.characterMode !== 'custom' && <button
              aria-expanded={quickExprOpen}
              aria-controls="quick-expressions"
              className={`dock-btn ${quickExprOpen || previewExpression ? 'active' : ''}`}
              onClick={() => setQuickExprOpen((v) => !v)}
              title="速切常用表情"
            >
              <Sparkles size={15} />
            </button>}

            <button
              className={`dock-btn ${settingsOpen ? 'active' : ''}`}
              onClick={() => {
                setQuickExprOpen(false);
                window.mosspuff?.toggleSettingsWindow();
              }}
              title="打开侧边设置窗"
            >
              <Settings size={15} />
            </button>
          </div>
        </div>
      </div>

      {/* Unscaled 1:1 quick-expression picker so labels stay legible when pet is shrunk */}
      {quickExprOpen && config.characterMode !== 'custom' && (
        <div
          className="quick-expr-bar"
          id="quick-expressions"
          role="group"
          aria-label="常用表情"
          onKeyDown={(e) => { if (e.key === 'Escape') setQuickExprOpen(false); }}
          style={{ bottom: `${Math.round(86 * petScale)}px` }}
          data-interactive="true"
          onMouseEnter={() => {
            setDockHovered(true);
          }}
          onMouseLeave={() => setDockHovered(false)}
        >
          {QUICK_EXPRESSIONS.map((id) => {
            const meta = EXPRESSION_RECIPES[id];
            return (
              <button
                key={id}
                className={`quick-expr-btn ${previewExpression === id ? 'active' : ''}`}
                onClick={() => {
                  const next = previewExpression === id ? null : id;
                  setPreviewExpression(next);
                  window.mosspuff?.setPreviewExpression(next);
                }}
              >
                {meta.label}
              </button>
            );
          })}
        </div>
      )}
    </div>
  );
};
