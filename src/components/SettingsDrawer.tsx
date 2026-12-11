import React, { useEffect, useRef, useState } from 'react';
import {
  Check,
  ExternalLink,
  Eye,
  EyeOff,
  ImagePlus,
  Phone,
  PhoneOff,
  Plus,
  RefreshCw,
  Save,
  Trash2,
  Upload,
  X,
} from 'lucide-react';
import type {
  ApiProviderProfile,
  ConnectionState,
  PetExpression,
  ProviderProtocol,
  ScreenSourceInfo,
  StoredConfig,
  VoiceInfo,
} from '../types/electron';
import { BUILTIN_VOICES, PET_THEMES } from '../config/presets';
import {
  ALL_EXPRESSIONS,
  EXPRESSION_GROUPS,
  type ExpressionGroup,
} from '../config/expressions';

type TabKey = 'connect' | 'persona' | 'look';

const SCENARIO_MODES: Array<{
  value: 'normal' | 'eager' | 'cautious';
  label: string;
  desc: string;
}> = [
  { value: 'normal', label: '默认', desc: '日常自然对话节奏' },
  { value: 'eager', label: '积极', desc: '主动接话与高频互动' },
  { value: 'cautious', label: '谨慎', desc: '抗干扰，长停顿不抢话' },
];

const CHARACTER_MODES: Array<{
  value: 'devil' | 'angel' | 'classic' | 'custom';
  label: string;
  desc: string;
}> = [
  { value: 'devil', label: '小恶魔', desc: '黑毛球 · 红角红翅' },
  { value: 'angel', label: '小天使', desc: '白毛球 · 金环蓝翅' },
  { value: 'classic', label: '纯毛球', desc: '无配饰 · 可选 5 色' },
  { value: 'custom', label: '自定义', desc: '导入 PNG / GIF 图片' },
];

function getApiKeyConsole(
  provider: ApiProviderProfile
): { url: string; label: string; title: string } | null {
  const lowerUrl = (provider.baseUrl || '').trim().toLowerCase();
  if (provider.protocol === 'moss-live' || lowerUrl.includes('mosi.cn')) {
    return {
      url: 'https://platform.mosi.cn/',
      label: '获取 Key',
      title: '前往 MOSS 开放平台 (platform.mosi.cn) 获取 API Key',
    };
  }
  if (provider.protocol === 'openai-realtime' || lowerUrl.includes('openai.com')) {
    return {
      url: 'https://platform.openai.com/api-keys',
      label: '获取 Key',
      title: '前往 OpenAI 控制台获取 API Key',
    };
  }
  if (lowerUrl) {
    try {
      const normalized = provider.baseUrl
        .trim()
        .replace(/^wss:\/\//i, 'https://')
        .replace(/^ws:\/\//i, 'http://');
      const parsed = new URL(normalized);
      if (parsed.protocol === 'https:' || parsed.protocol === 'http:') {
        return {
          url: parsed.origin,
          label: '打开站点',
          title: `前往 ${parsed.origin}`,
        };
      }
    } catch {
      // ignore invalid partial URL while user is typing
    }
  }
  return null;
}

const DEFAULT_PROVIDERS: ApiProviderProfile[] = [
  {
    id: 'moss-live-default',
    name: 'MOSS-Live',
    protocol: 'moss-live',
    baseUrl: 'wss://api.mosi.cn/v1/realtime',
    apiKey: '',
    model: 'moss-live-1.1',
  },
  {
    id: 'openai-realtime-default',
    name: 'OpenAI Realtime',
    protocol: 'openai-realtime',
    baseUrl: 'wss://api.openai.com/v1/realtime',
    apiKey: '',
    model: 'gpt-4o-realtime-preview',
  },
];

const FALLBACK_CONFIG: StoredConfig = {
  providers: DEFAULT_PROVIDERS,
  activeProviderId: 'moss-live-default',
  apiKey: '',
  model: 'moss-live-1.1',
  voiceId: '6c3152b1-1d4f-4e49-ade3-09f447712fec',
  themeId: 'obsidian-fluff',
  characterMode: 'devil',
  customAvatarFile: '',
  customAvatarShape: 'auto',
  bodyStyle: 'fluff',
  petScale: 0.78,
  scenarioPreset: 'normal',
  scenarioDescription: '个人书桌日常对话',
  personaName: 'Mochi',
  personaPrompt: '',
  instructions: '',
  replyLanguage: 'zh',
  idleTimeoutS: 20,
  wakePolicy: 'speech_and_vision',
  showSubtitles: true,
  alwaysOnTop: true,
  autoLaunch: true,
};

const KimBrandBadge: React.FC<{ size?: number }> = ({ size = 22 }) => (
  <svg
    width={size}
    height={size}
    viewBox="0 0 32 32"
    fill="none"
    xmlns="http://www.w3.org/2000/svg"
    aria-label="K"
  >
    <circle
      cx="16"
      cy="16"
      r="14.5"
      fill="#0D0D11"
      stroke="rgba(243, 237, 224, 0.45)"
      strokeWidth="1.5"
    />
    <path
      d="M11 9.2H14.1V15.2L19.6 9.2H23.3L17.3 15.6L23.7 22.8H19.8L15.1 17.5L14.1 18.6V22.8H11V9.2Z"
      fill="#FFFFFF"
    />
  </svg>
);

export const SettingsWindowApp: React.FC = () => {
  const [config, setConfig] = useState<StoredConfig>(FALLBACK_CONFIG);
  const [connStatus, setConnStatus] = useState<{ state: ConnectionState; detail?: string }>({
    state: 'disconnected',
    detail: '未连接',
  });
  const [micLevel, setMicLevel] = useState(0);
  const [previewExpression, setPreviewExpression] = useState<PetExpression | null>(null);
  const [tab, setTab] = useState<TabKey>('connect');
  const [exprGroup, setExprGroup] = useState<ExpressionGroup>('voice');
  const [showKey, setShowKey] = useState(false);
  const [savedFeedback, setSavedFeedback] = useState(false);
  const [voices, setVoices] = useState<VoiceInfo[]>(BUILTIN_VOICES);
  const [loadingVoices, setLoadingVoices] = useState(false);
  const [voiceNotice, setVoiceNotice] = useState('');
  const [screenSources, setScreenSources] = useState<ScreenSourceInfo[]>([]);
  const [selectedSource, setSelectedSource] = useState('');
  const [customAvatarUrl, setCustomAvatarUrl] = useState<string | null>(null);
  const [avatarNotice, setAvatarNotice] = useState('');

  const dragRef = useRef({ dragging: false });
  const savedTimerRef = useRef<number | null>(null);

  useEffect(() => {
    if (!window.mosspuff) return;
    window.mosspuff
      .loadConfig()
      .then((loaded) => setConfig(loaded))
      .catch(() => {});

    window.mosspuff
      .loadCustomAvatar?.()
      .then((res) => setCustomAvatarUrl(res?.dataUrl ?? null))
      .catch(() => {});

    window.mosspuff
      .getConnectionStatus()
      .then((st) => setConnStatus(st))
      .catch(() => {});

    const unsubCfg = window.mosspuff.onConfigChanged((next) => setConfig(next));
    const unsubAvatar = window.mosspuff.onCustomAvatarChanged?.((url) =>
      setCustomAvatarUrl(url)
    );
    const unsubExpr = window.mosspuff.onPreviewExpressionChanged((expr) =>
      setPreviewExpression(expr)
    );
    const unsubConn = window.mosspuff.onConnectionStatusChanged((st) => setConnStatus(st));
    const unsubMic = window.mosspuff.onMicLevelChanged((lvl) => setMicLevel(lvl));

    return () => {
      unsubCfg();
      unsubAvatar?.();
      unsubExpr();
      unsubConn();
      unsubMic();
    };
  }, []);

  useEffect(() => {
    if (tab === 'persona' && window.mosspuff) {
      window.mosspuff
        .getScreenSources()
        .then((list) => {
          setScreenSources(list);
          if (list.length > 0 && !selectedSource) {
            setSelectedSource(list[0].id);
          }
        })
        .catch(() => {});
    }
  }, [tab, selectedSource]);

  const providers = config.providers?.length ? config.providers : DEFAULT_PROVIDERS;
  const activeProvider =
    providers.find((p) => p.id === config.activeProviderId) ?? providers[0];

  const handleSave = (patch: Partial<StoredConfig>) => {
    setConfig((prev) => ({ ...prev, ...patch }));
    void window.mosspuff?.saveConfig(patch);
  };

  const updateActiveProviderLocal = (patch: Partial<ApiProviderProfile>, persistNow = false) => {
    const nextProviders = providers.map((p) =>
      p.id === activeProvider.id ? { ...p, ...patch } : p
    );
    const nextActive = nextProviders.find((p) => p.id === activeProvider.id) ?? nextProviders[0];
    const nextPatch: Partial<StoredConfig> = {
      providers: nextProviders,
      activeProviderId: nextActive.id,
      apiKey: nextActive.apiKey,
      model: nextActive.model,
    };
    setConfig((prev) => ({ ...prev, ...nextPatch }));
    if (persistNow) {
      void window.mosspuff?.saveConfig(nextPatch);
    }
  };

  const handleAddProvider = () => {
    const id = `custom-${Date.now()}`;
    const newItem: ApiProviderProfile = {
      id,
      name: `自定义接口 ${providers.length + 1}`,
      protocol: 'openai-realtime',
      baseUrl: 'wss://api.openai.com/v1/realtime',
      apiKey: '',
      model: 'gpt-4o-realtime-preview',
    };
    const nextProviders = [...providers, newItem];
    handleSave({
      providers: nextProviders,
      activeProviderId: id,
      apiKey: '',
      model: newItem.model,
    });
  };

  const handleDeleteProvider = (id: string) => {
    if (providers.length <= 1) return;
    const remaining = providers.filter((p) => p.id !== id);
    const nextActive = remaining[0];
    handleSave({
      providers: remaining,
      activeProviderId: nextActive.id,
      apiKey: nextActive.apiKey,
      model: nextActive.model,
    });
  };

  const handleExplicitSave = async () => {
    const cleanedProviders = providers.map((p) => ({
      ...p,
      name: p.name.trim() || '未命名接口',
      baseUrl: p.baseUrl.trim(),
      apiKey: p.apiKey.trim(),
      model: p.model.trim(),
    }));
    const active =
      cleanedProviders.find((p) => p.id === activeProvider.id) ?? cleanedProviders[0];
    const next: StoredConfig = {
      ...config,
      providers: cleanedProviders,
      activeProviderId: active.id,
      apiKey: active.apiKey,
      model: active.model,
    };
    setConfig(next);
    await window.mosspuff?.saveConfig(next);
    setSavedFeedback(true);
    if (savedTimerRef.current) window.clearTimeout(savedTimerRef.current);
    savedTimerRef.current = window.setTimeout(() => setSavedFeedback(false), 1800);
  };

  const handleSaveAndConnect = async () => {
    const isActive =
      connStatus.state === 'connected' ||
      connStatus.state === 'paused' ||
      connStatus.state === 'connecting';

    if (isActive) {
      setConnStatus({ state: 'disconnected', detail: '已断开' });
      window.mosspuff?.requestDisconnect();
      return;
    }

    const trimmedKey = activeProvider.apiKey.trim();
    if (!trimmedKey) {
      setConnStatus({ state: 'error', detail: `请先填写「${activeProvider.name}」的 API Key` });
      return;
    }

    await handleExplicitSave();
    setConnStatus({ state: 'connecting', detail: `正在连接 ${activeProvider.name}…` });
    window.mosspuff?.requestConnect();
  };

  const handleSelectExpr = (expr: PetExpression | null) => {
    setPreviewExpression(expr);
    window.mosspuff?.setPreviewExpression(expr);
  };

  const handleFetchVoices = async () => {
    if (!activeProvider.apiKey.trim()) {
      setVoiceNotice('请先填写当前接口 API Key');
      return;
    }
    setLoadingVoices(true);
    setVoiceNotice('');
    try {
      const res = await window.mosspuff.fetchVoices(
        activeProvider.apiKey.trim(),
        activeProvider.baseUrl.trim()
      );
      if (res.ok && res.voices.length > 0) {
        const merged = [...BUILTIN_VOICES];
        for (const v of res.voices) {
          if (!merged.some((m) => m.id === v.id)) {
            merged.push(v);
          }
        }
        setVoices(merged);
        setVoiceNotice(`已同步 ${res.voices.length} 个音色`);
      } else {
        setVoiceNotice(res.error || '未获取到额外音色');
      }
    } finally {
      setLoadingVoices(false);
    }
  };

  const handleHeaderPointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    if ((e.target as HTMLElement).closest('button')) return;
    e.currentTarget.setPointerCapture(e.pointerId);
    dragRef.current = { dragging: true };
    window.mosspuff?.startWindowDrag();
  };

  const handleHeaderPointerMove = (_e: React.PointerEvent<HTMLDivElement>) => {
    if (!dragRef.current.dragging) return;
    window.mosspuff?.moveWindowDrag();
  };

  const handleHeaderPointerUp = (e: React.PointerEvent<HTMLDivElement>) => {
    if (!dragRef.current.dragging) return;
    e.currentTarget.releasePointerCapture(e.pointerId);
    dragRef.current.dragging = false;
    window.mosspuff?.endWindowDrag();
  };

  const groupExpressions = ALL_EXPRESSIONS.filter((e) => e.group === exprGroup);
  const isLiveOrConnecting =
    connStatus.state === 'connected' ||
    connStatus.state === 'paused' ||
    connStatus.state === 'connecting';
  const handlePickCustomAvatar = async () => {
    setAvatarNotice('');
    const res = await window.mosspuff?.pickCustomAvatar?.();
    if (!res || res.canceled) return;
    if (!res.ok) {
      setAvatarNotice(res.error || '导入图片失败');
      return;
    }
    if (res.dataUrl) {
      setCustomAvatarUrl(res.dataUrl);
    }
    setAvatarNotice('已切换为自定义形象');
  };

  const handleClearCustomAvatar = async () => {
    setAvatarNotice('');
    await window.mosspuff?.clearCustomAvatar?.();
    setCustomAvatarUrl(null);
    setAvatarNotice('已清除自定义形象');
  };

  const apiKeyConsole = getApiKeyConsole(activeProvider);

  const scalePercent = Math.round((config.petScale ?? 0.78) * 100);

  return (
    <div className="settings-window-shell">
      <div className="settings-card-full">
        <div
          className="settings-header draggable-header"
          onPointerDown={handleHeaderPointerDown}
          onPointerMove={handleHeaderPointerMove}
          onPointerUp={handleHeaderPointerUp}
        >
          <div className="brand-header-group">
            <KimBrandBadge size={22} />
            <span className="settings-title">老金桌宠 设置</span>
          </div>
          <button
            className="icon-btn-sm"
            onClick={() => window.mosspuff?.closeSettingsWindow()}
            title="关闭设置"
          >
            <X size={16} />
          </button>
        </div>

        <div className="settings-tabs">
          <button
            className={`tab-btn ${tab === 'connect' ? 'active' : ''}`}
            onClick={() => setTab('connect')}
          >
            接口与连接
          </button>
          <button
            className={`tab-btn ${tab === 'persona' ? 'active' : ''}`}
            onClick={() => setTab('persona')}
          >
            人设与待机
          </button>
          <button
            className={`tab-btn ${tab === 'look' ? 'active' : ''}`}
            onClick={() => setTab('look')}
          >
            外观与表情
          </button>
        </div>

        <div className="settings-body-full">
          {tab === 'connect' && (
            <div className="form-stack-lg">
              {/* Multi-provider profile selector + Add custom API */}
              <div className="field">
                <div className="field-label-row">
                  <label>接口配置（支持添加多个 API / 中转站）</label>
                  <button className="link-btn" onClick={handleAddProvider}>
                    <Plus size={12} /> 添加接口
                  </button>
                </div>
                <div className="provider-tabs">
                  {providers.map((p) => (
                    <div
                      key={p.id}
                      className={`provider-pill ${p.id === activeProvider.id ? 'active' : ''}`}
                      onClick={() =>
                        handleSave({
                          activeProviderId: p.id,
                          apiKey: p.apiKey,
                          model: p.model,
                        })
                      }
                    >
                      <span>{p.name}</span>
                      {providers.length > 1 && (
                        <button
                          className="provider-del-btn"
                          title="删除此接口"
                          onClick={(e) => {
                            e.stopPropagation();
                            handleDeleteProvider(p.id);
                          }}
                        >
                          <Trash2 size={11} />
                        </button>
                      )}
                    </div>
                  ))}
                </div>
              </div>

              <div className="field-row">
                <div className="field flex-1">
                  <label>接口名称</label>
                  <input
                    type="text"
                    value={activeProvider.name}
                    placeholder="例如：MOSS-Live / 我的中转站"
                    onChange={(e) => updateActiveProviderLocal({ name: e.target.value })}
                  />
                </div>
                <div className="field" style={{ width: 162 }}>
                  <label>实时协议</label>
                  <select
                    value={activeProvider.protocol}
                    onChange={(e) =>
                      updateActiveProviderLocal(
                        { protocol: e.target.value as ProviderProtocol },
                        true
                      )
                    }
                  >
                    <option value="moss-live">MOSS-Live 全双工</option>
                    <option value="openai-realtime">OpenAI Realtime</option>
                    <option value="custom-ws">自定义 WebSocket</option>
                  </select>
                </div>
              </div>

              <div className="field">
                <label>Base URL（实时接口地址）</label>
                <input
                  type="text"
                  value={activeProvider.baseUrl}
                  placeholder="wss://api.mosi.cn/v1/realtime 或自定义中转地址"
                  onChange={(e) => updateActiveProviderLocal({ baseUrl: e.target.value })}
                />
              </div>

              <div className="field-row">
                <div className="field flex-1">
                  <div className="field-label-row">
                    <label>API Key</label>
                    {apiKeyConsole && (
                      <button
                        type="button"
                        className="link-btn"
                        title={apiKeyConsole.title}
                        onClick={() => window.mosspuff?.openExternal(apiKeyConsole.url)}
                      >
                        <ExternalLink size={11} />
                        {apiKeyConsole.label}
                      </button>
                    )}
                  </div>
                  <div className="input-with-icon">
                    <input
                      type={showKey ? 'text' : 'password'}
                      value={activeProvider.apiKey}
                      placeholder="仅保存于本机"
                      onChange={(e) => updateActiveProviderLocal({ apiKey: e.target.value })}
                    />
                    <button
                      className="eye-toggle"
                      onClick={() => setShowKey((s) => !s)}
                      title={showKey ? '隐藏' : '显示'}
                    >
                      {showKey ? <EyeOff size={15} /> : <Eye size={15} />}
                    </button>
                  </div>
                </div>
                <div className="field" style={{ width: 152 }}>
                  <label>模型 ID</label>
                  <input
                    type="text"
                    value={activeProvider.model}
                    placeholder="moss-live-1.1"
                    onChange={(e) => updateActiveProviderLocal({ model: e.target.value })}
                  />
                </div>
              </div>

              <div className="action-bar-row">
                <button className="btn-secondary" onClick={handleExplicitSave}>
                  {savedFeedback ? <Check size={14} /> : <Save size={14} />}
                  <span>{savedFeedback ? '已保存' : '保存配置'}</span>
                </button>
                <button
                  className={`btn-primary ${isLiveOrConnecting ? 'danger' : ''}`}
                  onClick={handleSaveAndConnect}
                >
                  {isLiveOrConnecting ? <PhoneOff size={14} /> : <Phone size={14} />}
                  <span>
                    {connStatus.state === 'connecting'
                      ? '连接中（点击取消）'
                      : isLiveOrConnecting
                        ? '断开连接'
                        : '保存并立即连接'}
                  </span>
                </button>
              </div>

              <div className={`conn-banner state-${connStatus.state}`}>
                <span className="conn-dot" />
                <span className="conn-text">
                  {connStatus.detail ||
                    (connStatus.state === 'connected'
                      ? '已连接 · 全双工在线'
                      : connStatus.state === 'paused'
                        ? '待机中 · 直接开口唤醒'
                        : '未连接')}
                </span>
                {(connStatus.state === 'connected' || connStatus.state === 'paused') && (
                  <div className="mic-meter" title="麦克风拾音音量">
                    <div
                      className="mic-meter-fill"
                      style={{ width: `${Math.max(8, Math.round(micLevel * 100))}%` }}
                    />
                  </div>
                )}
              </div>

              <div className="field">
                <label>接话风格</label>
                <div className="mode-grid">
                  {SCENARIO_MODES.map((m) => (
                    <button
                      key={m.value}
                      className={`mode-card ${config.scenarioPreset === m.value ? 'active' : ''}`}
                      onClick={() => handleSave({ scenarioPreset: m.value })}
                    >
                      <span className="mode-title">{m.label}</span>
                      <span className="mode-desc">{m.desc}</span>
                    </button>
                  ))}
                </div>
              </div>

              <div className="field-row">
                <div className="field flex-1">
                  <label>场景说明（选填）</label>
                  <input
                    type="text"
                    value={config.scenarioDescription}
                    placeholder="如：个人书房对话、桌面监督"
                    onChange={(e) => handleSave({ scenarioDescription: e.target.value })}
                  />
                </div>
                <div className="field" style={{ width: 175 }}>
                  <div className="field-label-row">
                    <label>语音音色</label>
                    <button
                      className="link-btn"
                      onClick={handleFetchVoices}
                      disabled={loadingVoices}
                    >
                      <RefreshCw size={11} className={loadingVoices ? 'spin' : ''} />
                      同步
                    </button>
                  </div>
                  <select
                    value={config.voiceId}
                    onChange={(e) => handleSave({ voiceId: e.target.value })}
                  >
                    {voices.map((v) => (
                      <option key={v.id} value={v.id}>
                        {v.name}
                      </option>
                    ))}
                  </select>
                </div>
              </div>
              {voiceNotice && <div className="hint-text">{voiceNotice}</div>}
            </div>
          )}

          {tab === 'persona' && (
            <div className="form-stack-lg">
              <div className="field-row">
                <div className="field flex-1">
                  <label>名称</label>
                  <input
                    type="text"
                    value={config.personaName}
                    onChange={(e) => handleSave({ personaName: e.target.value })}
                  />
                </div>
                <div className="field flex-1">
                  <label>回复语言</label>
                  <select
                    value={config.replyLanguage}
                    onChange={(e) => handleSave({ replyLanguage: e.target.value })}
                  >
                    <option value="zh">中文 (zh)</option>
                    <option value="auto">自动跟随 (auto)</option>
                    <option value="en">English (en)</option>
                    <option value="ja">日本語 (ja)</option>
                  </select>
                </div>
              </div>

              <div className="field">
                <label>角色人设</label>
                <textarea
                  rows={4}
                  value={config.personaPrompt}
                  onChange={(e) => handleSave({ personaPrompt: e.target.value })}
                />
              </div>

              <div className="field">
                <label>互动与视觉提醒规则</label>
                <textarea
                  rows={3}
                  value={config.instructions}
                  onChange={(e) => handleSave({ instructions: e.target.value })}
                />
              </div>

              <div className="field-row">
                <div className="field flex-1">
                  <label>自动待机（秒，0 为关闭）</label>
                  <input
                    type="number"
                    min={0}
                    max={60}
                    value={config.idleTimeoutS}
                    onChange={(e) =>
                      handleSave({
                        idleTimeoutS: Math.max(0, Math.min(60, Number(e.target.value) || 0)),
                      })
                    }
                  />
                </div>
                <div className="field flex-1">
                  <label>唤醒方式</label>
                  <select
                    value={config.wakePolicy}
                    onChange={(e) =>
                      handleSave({
                        wakePolicy: e.target.value as 'speech' | 'speech_and_vision' | 'none',
                      })
                    }
                  >
                    <option value="speech_and_vision">语音 + 视觉唤醒</option>
                    <option value="speech">仅语音唤醒</option>
                    <option value="none">不等待首句</option>
                  </select>
                </div>
              </div>

              {screenSources.length > 0 && (
                <div className="field">
                  <label>共享屏幕画面源</label>
                  <select
                    value={selectedSource}
                    onChange={(e) => {
                      setSelectedSource(e.target.value);
                      void window.mosspuff?.setPreferredScreenSource(e.target.value);
                    }}
                  >
                    {screenSources.map((s) => (
                      <option key={s.id} value={s.id}>
                        {s.name}
                      </option>
                    ))}
                  </select>
                </div>
              )}

              <div className="toggle-row">
                <label className="checkbox-label">
                  <input
                    type="checkbox"
                    checked={config.showSubtitles}
                    onChange={(e) => handleSave({ showSubtitles: e.target.checked })}
                  />
                  显示头顶字幕气泡（5 秒静默自动隐藏）
                </label>
                <label className="checkbox-label">
                  <input
                    type="checkbox"
                    checked={config.alwaysOnTop}
                    onChange={(e) => {
                      handleSave({ alwaysOnTop: e.target.checked });
                      window.mosspuff?.setAlwaysOnTop(e.target.checked);
                    }}
                  />
                  窗口置顶
                </label>
                <label className="checkbox-label">
                  <input
                    type="checkbox"
                    checked={config.autoLaunch ?? true}
                    onChange={(e) => handleSave({ autoLaunch: e.target.checked })}
                  />
                  开机自动启动
                </label>
              </div>
            </div>
          )}

          {tab === 'look' && (
            <div className="form-stack-lg">
              {/* Overall Scale Control */}
              <div className="field">
                <div className="field-label-row">
                  <label>毛球缩放大小（滚轮可调，文字区保持清晰原尺寸）</label>
                  <span className="scale-value">{scalePercent}%</span>
                </div>
                <div className="scale-control-row">
                  <input
                    type="range"
                    className="scale-slider"
                    min={50}
                    max={140}
                    step={2}
                    value={scalePercent}
                    onChange={(e) => handleSave({ petScale: Number(e.target.value) / 100 })}
                  />
                  <div className="scale-presets">
                    {[
                      { label: '小', val: 0.65 },
                      { label: '标准', val: 0.78 },
                      { label: '大', val: 1.0 },
                    ].map((s) => (
                      <button
                        key={s.label}
                        className={`preset-chip ${Math.abs((config.petScale ?? 0.78) - s.val) < 0.03 ? 'active' : ''}`}
                        onClick={() => handleSave({ petScale: s.val })}
                      >
                        {s.label}
                      </button>
                    ))}
                  </div>
                </div>
              </div>

              <div className="field">
                <label>桌宠形象</label>
                <div className="mode-grid-2">
                  {CHARACTER_MODES.map((m) => (
                    <button
                      key={m.value}
                      className={`mode-card ${config.characterMode === m.value ? 'active' : ''}`}
                      onClick={() => handleSave({ characterMode: m.value })}
                    >
                      <span className="mode-title">{m.label}</span>
                      <span className="mode-desc">{m.desc}</span>
                    </button>
                  ))}
                </div>
              </div>

              {config.characterMode === 'custom' && (
                <div className="field">
                  <label>自定义形象图片</label>
                  <div className="custom-avatar-panel">
                    <div
                      className={`custom-avatar-thumb shape-${config.customAvatarShape === 'circle' ? 'circle' : 'auto'}`}
                    >
                      {customAvatarUrl ? (
                        <img src={customAvatarUrl} alt="自定义形象预览" draggable={false} />
                      ) : (
                        <ImagePlus size={22} />
                      )}
                    </div>
                    <div className="custom-avatar-meta">
                      <div className="custom-avatar-actions">
                        <button
                          type="button"
                          className="btn-secondary btn-compact"
                          onClick={handlePickCustomAvatar}
                        >
                          <Upload size={13} />
                          <span>{customAvatarUrl ? '更换图片 / 动图' : '选择图片 / 动图'}</span>
                        </button>
                        {customAvatarUrl && (
                          <button
                            type="button"
                            className="btn-ghost-danger"
                            onClick={handleClearCustomAvatar}
                          >
                            <Trash2 size={12} />
                            <span>清除</span>
                          </button>
                        )}
                      </div>
                      <div className="style-row">
                        <button
                          type="button"
                          className={`preset-chip ${(config.customAvatarShape ?? 'auto') === 'auto' ? 'active' : ''}`}
                          onClick={() => handleSave({ customAvatarShape: 'auto' })}
                        >
                          原图透明轮廓
                        </button>
                        <button
                          type="button"
                          className={`preset-chip ${config.customAvatarShape === 'circle' ? 'active' : ''}`}
                          onClick={() => handleSave({ customAvatarShape: 'circle' })}
                        >
                          圆形徽章裁切
                        </button>
                      </div>
                      <span className="field-hint">
                        支持 PNG / WebP / GIF / JPG（≤ 8MB），推荐透明背景 PNG 或动图 GIF；自带呼吸悬浮与语音律动。
                      </span>
                      {avatarNotice && <span className="voice-notice">{avatarNotice}</span>}
                    </div>
                  </div>
                </div>
              )}

              {config.characterMode !== 'custom' && (
                <div className="field">
                  <label>轮廓质感</label>
                  <div className="style-row">
                    <button
                      className={`preset-chip ${config.bodyStyle === 'fluff' ? 'active' : ''}`}
                      onClick={() => handleSave({ bodyStyle: 'fluff' })}
                    >
                      顺毛绒边
                    </button>
                    <button
                      className={`preset-chip ${config.bodyStyle === 'smooth' ? 'active' : ''}`}
                      onClick={() => handleSave({ bodyStyle: 'smooth' })}
                    >
                      纯圆光滑
                    </button>
                  </div>
                </div>
              )}

              {config.characterMode === 'classic' && (
                <div className="field">
                  <label>纯毛球配色</label>
                  <div className="theme-grid">
                    {PET_THEMES.map((t) => (
                      <button
                        key={t.id}
                        className={`theme-chip ${config.themeId === t.id ? 'active' : ''}`}
                        onClick={() => handleSave({ themeId: t.id })}
                      >
                        <span
                          className="theme-dot"
                          style={{
                            background: `radial-gradient(circle at 35% 35%, ${t.furHighlight}, ${t.furCore})`,
                            borderColor: t.eyeColor,
                          }}
                        />
                        <span>{t.name}</span>
                      </button>
                    ))}
                  </div>
                </div>
              )}

              {config.characterMode !== 'custom' && (
                <div className="field">
                  <div className="field-label-row">
                    <label>30 套发光表情（点击预览，对话时 AI 也会自动切换）</label>
                    {previewExpression && (
                      <button className="link-btn" onClick={() => handleSelectExpr(null)}>
                        恢复自动
                      </button>
                    )}
                  </div>

                  <div className="expr-group-tabs">
                    {EXPRESSION_GROUPS.map((g) => (
                      <button
                        key={g.id}
                        className={`expr-group-btn ${exprGroup === g.id ? 'active' : ''}`}
                        onClick={() => setExprGroup(g.id)}
                      >
                        {g.label}
                      </button>
                    ))}
                  </div>

                  <div className="expr-grid">
                    {groupExpressions.map((item) => (
                      <button
                        key={item.id}
                        className={`expr-chip ${previewExpression === item.id ? 'active' : ''}`}
                        onClick={() =>
                          handleSelectExpr(previewExpression === item.id ? null : item.id)
                        }
                      >
                        <span className="expr-label">{item.label}</span>
                        <span className="expr-kaomoji">{item.id}</span>
                      </button>
                    ))}
                  </div>
                </div>
              )}
            </div>
          )}
        </div>

        <div className="settings-footer">
          <KimBrandBadge size={16} />
          <span>关注公众号“老金带你玩AI”</span>
        </div>
      </div>
    </div>
  );
};
