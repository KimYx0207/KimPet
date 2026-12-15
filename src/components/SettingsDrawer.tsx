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
import { getActiveProvider, mossMemoryIssue } from '../../shared/config';
import { PROVIDER_DEFINITIONS } from '../../shared/providers';
import { useSettingsDraft } from '../application/useSettingsDraft';
import { useAppUpdates } from '../application/useAppUpdates';
import { UpdateNotice } from './UpdateNotice';
import {
  ALL_EXPRESSIONS,
  EXPRESSION_GROUPS,
  type ExpressionGroup,
} from '../config/expressions';

type TabKey = 'connect' | 'persona' | 'look';
const SETTINGS_TABS: TabKey[] = ['connect', 'persona', 'look'];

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
  const settings = useSettingsDraft();
  const updates = useAppUpdates();
  const config = settings.config;
  const providers = config.providers;
  const activeProvider = getActiveProvider(config);
  const capabilities = PROVIDER_DEFINITIONS[activeProvider.protocol];
  const memoryUrl = activeProvider.baseUrl.trim();
  const memoryIssue = activeProvider.protocol === 'moss-live' ? mossMemoryIssue(memoryUrl) : '';
  const memory = activeProvider.mossMemory?.baseUrl === memoryUrl ? activeProvider.mossMemory : undefined;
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
  const [avatarBusy, setAvatarBusy] = useState(false);
  const [sourceNotice, setSourceNotice] = useState('');
  const [sourceRefresh, setSourceRefresh] = useState(0);
  const avatarBusyRef = useRef(false);
  const connectPendingRef = useRef(false);
  const voiceRequestRef = useRef(0);

  const dragRef = useRef({ dragging: false });
  const savedTimerRef = useRef<number | null>(null);

  useEffect(() => {
    if (!window.mosspuff) return;
    let current = true;
    let avatarReceived = false;
    let connectionReceived = false;
    window.mosspuff
      .loadCustomAvatar?.()
      .then((res) => { if (current && !avatarReceived) setCustomAvatarUrl(res?.dataUrl ?? null); })
      .catch(() => {});

    window.mosspuff
      .getConnectionStatus()
      .then((st) => { if (current && !connectionReceived) setConnStatus(st); })
      .catch(() => {});

    const unsubAvatar = window.mosspuff.onCustomAvatarChanged?.((url) => {
      avatarReceived = true;
      setCustomAvatarUrl(url);
    });
    const unsubExpr = window.mosspuff.onPreviewExpressionChanged((expr) =>
      setPreviewExpression(expr)
    );
    const unsubConn = window.mosspuff.onConnectionStatusChanged((st) => {
      connectionReceived = true;
      setConnStatus(st);
    });
    const unsubMic = window.mosspuff.onMicLevelChanged((lvl) => setMicLevel(lvl));

    return () => {
      current = false;
      unsubAvatar?.();
      unsubExpr();
      unsubConn();
      unsubMic();
    };
  }, []);

  useEffect(() => {
    if (!settings.ready || tab !== 'persona' || !capabilities.supportsVideo || !window.mosspuff) return;
    let current = true;
    window.mosspuff.getScreenSources().then((list) => {
      if (!current) return;
      setScreenSources(list);
      setSelectedSource((selected) => {
        if (selected && !list.some((source) => source.id === selected)) {
          setSourceNotice('原共享窗口已关闭，请重新选择画面后再共享');
          return '';
        }
        return selected;
      });
    }).catch((error) => {
      if (current) setSourceNotice(`读取共享画面失败：${error instanceof Error ? error.message : String(error)}`);
    });
    return () => { current = false; };
  }, [settings.ready, tab, sourceRefresh, capabilities.supportsVideo]);

  useEffect(() => () => {
    if (savedTimerRef.current !== null) window.clearTimeout(savedTimerRef.current);
    if (dragRef.current.dragging) window.mosspuff?.endWindowDrag();
  }, []);

  const handleSave = (patch: Partial<StoredConfig>) => {
    setSavedFeedback(false);
    void settings.savePatch(patch);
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
    setSavedFeedback(false);
    if (persistNow) void settings.savePatch(nextPatch);
    else settings.update(nextPatch);
  };

  const handleAddProvider = () => {
    const id = `custom-${Date.now()}`;
    const newItem: ApiProviderProfile = {
      id,
      name: `自定义接口 ${providers.length + 1}`,
      protocol: 'openai-realtime',
      baseUrl: PROVIDER_DEFINITIONS['openai-realtime'].defaultBaseUrl,
      apiKey: '',
      model: PROVIDER_DEFINITIONS['openai-realtime'].defaultModel,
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
    const nextActive = remaining.find((p) => p.id === activeProvider.id) ?? remaining[0];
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
    settings.update({ providers: cleanedProviders, activeProviderId: active.id });
    if (!await settings.save()) return false;
    setSavedFeedback(true);
    if (savedTimerRef.current) window.clearTimeout(savedTimerRef.current);
    savedTimerRef.current = window.setTimeout(() => setSavedFeedback(false), 1800);
    return true;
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

    if (connectPendingRef.current || settings.saving || !settings.ready) return;
    connectPendingRef.current = true;
    try {
      if (!await handleExplicitSave()) return;
      setConnStatus({ state: 'connecting', detail: `正在连接 ${activeProvider.name}…` });
      window.mosspuff?.requestConnect();
    } finally {
      connectPendingRef.current = false;
    }
  };

  const handleSelectExpr = (expr: PetExpression | null) => {
    setPreviewExpression(expr);
    window.mosspuff?.setPreviewExpression(expr);
  };

  useEffect(() => {
    voiceRequestRef.current += 1;
    setVoices(BUILTIN_VOICES);
    setVoiceNotice('');
    setLoadingVoices(false);
  }, [activeProvider.id]);

  const handleFetchVoices = async () => {
    if (!activeProvider.apiKey.trim()) {
      setVoiceNotice('请先填写当前接口 API Key');
      return;
    }
    const request = ++voiceRequestRef.current;
    setLoadingVoices(true);
    setVoiceNotice('');
    try {
      const res = await window.mosspuff.fetchVoices(activeProvider.apiKey.trim(), activeProvider.baseUrl.trim());
      if (request !== voiceRequestRef.current) return;
      if (res.ok && res.voices.length > 0) {
        const merged = [...BUILTIN_VOICES];
        for (const voice of res.voices) if (!merged.some((item) => item.id === voice.id)) merged.push(voice);
        setVoices(merged);
        setVoiceNotice(`已同步 ${res.voices.length} 个音色`);
      } else setVoiceNotice(res.error || '未获取到额外音色');
    } catch (error) {
      if (request === voiceRequestRef.current) setVoiceNotice(`同步失败：${error instanceof Error ? error.message : String(error)}`);
    } finally {
      if (request === voiceRequestRef.current) setLoadingVoices(false);
    }
  };

  const handleHeaderPointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    if (e.button !== 0) return;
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
    dragRef.current.dragging = false;
    if (e.currentTarget.hasPointerCapture(e.pointerId)) e.currentTarget.releasePointerCapture(e.pointerId);
    window.mosspuff?.endWindowDrag();
  };

  const handleTabKeyDown = (event: React.KeyboardEvent<HTMLDivElement>) => {
    const current = SETTINGS_TABS.indexOf(tab);
    let next: TabKey;
    if (event.key === 'ArrowRight') next = SETTINGS_TABS[(current + 1) % SETTINGS_TABS.length];
    else if (event.key === 'ArrowLeft') next = SETTINGS_TABS[(current + SETTINGS_TABS.length - 1) % SETTINGS_TABS.length];
    else if (event.key === 'Home') next = SETTINGS_TABS[0];
    else if (event.key === 'End') next = SETTINGS_TABS[SETTINGS_TABS.length - 1];
    else return;
    event.preventDefault();
    setTab(next);
    event.currentTarget.querySelector<HTMLButtonElement>(`#settings-tab-${next}`)?.focus();
  };

  const groupExpressions = ALL_EXPRESSIONS.filter((e) => e.group === exprGroup);
  const isLiveOrConnecting =
    connStatus.state === 'connected' ||
    connStatus.state === 'paused' ||
    connStatus.state === 'connecting';
  const handlePickCustomAvatar = async () => {
    if (avatarBusyRef.current) return;
    avatarBusyRef.current = true;
    setAvatarBusy(true);
    setAvatarNotice('');
    try {
      const res = await window.mosspuff.pickCustomAvatar();
      if (res.canceled) return;
      if (!res.ok || !res.dataUrl) {
        setAvatarNotice(res.error || '导入图片失败，原形象已保留');
        return;
      }
      setCustomAvatarUrl(res.dataUrl);
      setAvatarNotice('已切换为自定义形象');
    } catch (error) {
      setAvatarNotice(`导入图片失败：${error instanceof Error ? error.message : String(error)}`);
    } finally {
      avatarBusyRef.current = false;
      setAvatarBusy(false);
    }
  };

  const handleClearCustomAvatar = async () => {
    if (avatarBusyRef.current) return;
    avatarBusyRef.current = true;
    setAvatarBusy(true);
    setAvatarNotice('');
    try {
      const result = await window.mosspuff.clearCustomAvatar();
      if (!result.ok) throw new Error('清除未完成，请重试');
      setCustomAvatarUrl(null);
      setAvatarNotice('已清除自定义形象');
    } catch (error) {
      setAvatarNotice(`清除失败：${error instanceof Error ? error.message : String(error)}`);
    } finally {
      avatarBusyRef.current = false;
      setAvatarBusy(false);
    }
  };

  const apiKeyConsole = getApiKeyConsole(activeProvider);

  const scalePercent = Math.round((config.petScale ?? 0.78) * 100);

  return (
    <div className="settings-window-shell" onKeyDown={(event) => {
      if (event.key === 'Escape' && !event.nativeEvent.isComposing) window.mosspuff?.closeSettingsWindow();
    }}>
      <div className="settings-card-full">
        <div
          className="settings-header draggable-header"
          onPointerDown={handleHeaderPointerDown}
          onPointerMove={handleHeaderPointerMove}
          onPointerUp={handleHeaderPointerUp}
          onPointerCancel={handleHeaderPointerUp}
          onLostPointerCapture={() => {
            if (dragRef.current.dragging) { dragRef.current.dragging = false; window.mosspuff?.endWindowDrag(); }
          }}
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

        <div className="settings-tabs" role="tablist" aria-label="设置分类" onKeyDown={handleTabKeyDown}>
          <button
            className={`tab-btn ${tab === 'connect' ? 'active' : ''}`}
            role="tab"
            id="settings-tab-connect"
            aria-selected={tab === 'connect'}
            aria-controls="settings-panel"
            tabIndex={tab === 'connect' ? 0 : -1}
            onClick={() => setTab('connect')}
          >
            接口与连接
          </button>
          <button
            className={`tab-btn ${tab === 'persona' ? 'active' : ''}`}
            role="tab"
            id="settings-tab-persona"
            aria-selected={tab === 'persona'}
            aria-controls="settings-panel"
            tabIndex={tab === 'persona' ? 0 : -1}
            onClick={() => setTab('persona')}
          >
            人设与待机
          </button>
          <button
            className={`tab-btn ${tab === 'look' ? 'active' : ''}`}
            role="tab"
            id="settings-tab-look"
            aria-selected={tab === 'look'}
            aria-controls="settings-panel"
            tabIndex={tab === 'look' ? 0 : -1}
            onClick={() => setTab('look')}
          >
            外观与表情
          </button>
        </div>

        <div className="settings-save-status" role={settings.error ? 'alert' : 'status'} aria-live="polite">
          <span>{settings.error || (settings.loading ? '正在读取配置…' : settings.saving ? '正在保存…' : settings.dirty ? '有修改尚未保存' : '配置已保存至本机')}</span>
          {!settings.ready && !settings.loading && <button className="link-btn" onClick={() => void settings.reload()}>重新读取</button>}
          {settings.ready && settings.error && <button className="link-btn" onClick={() => void settings.save()}>重试保存</button>}
        </div>
        {avatarNotice && <div className="settings-save-status" role="status">{avatarNotice}</div>}
        <fieldset className="settings-body-full" id="settings-panel" role="tabpanel" aria-labelledby={`settings-tab-${tab}`} disabled={!settings.ready} aria-busy={settings.loading}>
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
                    >
                      <button type="button" className="provider-select-btn" aria-pressed={p.id === activeProvider.id}
                        onClick={() => handleSave({ activeProviderId: p.id })}>
                        <span>{p.name}</span>
                      </button>
                      {providers.length > 1 && (
                        <button
                          className="provider-del-btn"
                          title={`删除接口 ${p.name}`}
                          aria-label={`删除接口 ${p.name}`}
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
                {isLiveOrConnecting && <span className="field-hint" role="status">接口切换将在重新连接后生效</span>}
              </div>

              <div className="field-row">
                <div className="field flex-1">
                  <label htmlFor="provider-name">接口名称</label>
                  <input
                    type="text"
                    id="provider-name"
                    value={activeProvider.name}
                    placeholder="例如：MOSS-Live / 我的中转站"
                    onChange={(e) => updateActiveProviderLocal({ name: e.target.value })}
                  />
                </div>
                <div className="field" style={{ width: 162 }}>
                  <label htmlFor="provider-protocol">实时协议</label>
                  <select
                    id="provider-protocol"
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
                    <option value="custom-ws">自定义 MOSS 兼容接口</option>
                  </select>
                </div>
              </div>

              <div className="field">
                <label htmlFor="provider-url">Base URL（实时接口地址）</label>
                <input
                  type="text"
                  id="provider-url"
                  value={activeProvider.baseUrl}
                  placeholder="wss://api.mosi.cn/v1/realtime 或自定义中转地址"
                  onChange={(e) => updateActiveProviderLocal({ baseUrl: e.target.value })}
                />
              </div>

              <div className="field-row">
                <div className="field flex-1">
                  <div className="field-label-row">
                    <label htmlFor="provider-key">API Key</label>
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
                      id="provider-key"
                      value={activeProvider.apiKey}
                      placeholder="输入当前接口的 API Key"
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
                  <span className="field-hint">连接时会发送给上方 Base URL 对应的服务，请确认地址可信。</span>
                </div>
                <div className="field" style={{ width: 152 }}>
                  <label htmlFor="provider-model">模型 ID</label>
                  <input
                    type="text"
                    id="provider-model"
                    value={activeProvider.model}
                    placeholder="moss-live-1.1"
                    onChange={(e) => updateActiveProviderLocal({ model: e.target.value })}
                  />
                </div>
              </div>

              {activeProvider.protocol === 'moss-live' && (
                <div className="field">
                  <div className="field-label-row">
                    <label className="checkbox-label">
                      <input
                        id="moss-memory"
                        type="checkbox"
                        aria-describedby="moss-memory-hint"
                        disabled={!!memoryIssue}
                        checked={memory?.enabled ?? false}
                        onChange={(e) => updateActiveProviderLocal({
                          mossMemory: {
                            enabled: e.target.checked,
                            userId: memory?.userId ?? crypto.randomUUID(),
                            baseUrl: memoryUrl,
                          },
                        })}
                      />
                      MOSS 长期记忆
                    </label>
                    {memory && (
                      <button type="button" className="link-btn" onClick={() => {
                        if (window.confirm('重置后将无法通过此配置找回旧记忆，云端数据仍会保留。确认更换记忆身份？')) {
                          updateActiveProviderLocal({ mossMemory: { ...memory, userId: crypto.randomUUID() } });
                        }
                      }}>重置记忆身份</button>
                    )}
                  </div>
                  <span className="field-hint" id="moss-memory-hint">
                    {memoryIssue || '开启后会向此接口发送本机随机 ID，服务端可跨会话记住偏好。关闭不会删除云端记忆。保存后下次连接生效。'}
                  </span>
                  {activeProvider.mossMemory && !memory && (
                    <span className="field-hint">保存新地址会移除原地址的记忆身份。要保留它，请另加接口。</span>
                  )}
                </div>
              )}

              <div className="action-bar-row">
                <button className="btn-secondary" onClick={handleExplicitSave} disabled={settings.saving}>
                  {savedFeedback ? <Check size={14} /> : <Save size={14} />}
                  <span>{settings.saving ? '保存中…' : savedFeedback ? '已保存' : '保存配置'}</span>
                </button>
                <button
                  className={`btn-primary ${isLiveOrConnecting ? 'danger' : ''}`}
                  onClick={handleSaveAndConnect}
                  disabled={settings.saving && !isLiveOrConnecting}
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

              <div className={`conn-banner state-${connStatus.state}`} role="status" aria-live="polite">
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
                  <label htmlFor="scenario-description">场景说明（选填）</label>
                  <input
                    type="text"
                    id="scenario-description"
                    value={config.scenarioDescription}
                    placeholder="如：个人书房对话、桌面监督"
                    onChange={(e) => handleSave({ scenarioDescription: e.target.value })}
                  />
                </div>
                {capabilities.supportsVoiceCatalog && <div className="field" style={{ width: 175 }}>
                  <div className="field-label-row">
                    <label htmlFor="voice-id">语音音色</label>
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
                    id="voice-id"
                    value={config.voiceId}
                    onChange={(e) => handleSave({ voiceId: e.target.value })}
                  >
                    {voices.map((v) => (
                      <option key={v.id} value={v.id}>
                        {v.name}
                      </option>
                    ))}
                  </select>
                </div>}
              </div>
              {!capabilities.supportsVoiceCatalog && <div className="hint-text">当前接口使用模型默认音色。</div>}
              {activeProvider.protocol !== 'openai-realtime' && <div className="field">
                <label className="checkbox-label" htmlFor="interrupt-on-speech">
                  <input id="interrupt-on-speech" type="checkbox" checked={config.interruptOnSpeech}
                    onChange={(event) => handleSave({ interruptOnSpeech: event.target.checked })} />
                  检测到我说话就打断
                </label>
                <span className="field-hint">开启后，检测到你说话会立即停止当前回复；关闭后，由语音服务判断是否打断。</span>
              </div>}
              {voiceNotice && <div className="hint-text">{voiceNotice}</div>}
            </div>
          )}

          {tab === 'persona' && (
            <div className="form-stack-lg">
              <div className="field-row">
                <div className="field flex-1">
                  <label htmlFor="persona-name">名称</label>
                  <input
                    type="text"
                    id="persona-name"
                    value={config.personaName}
                    onChange={(e) => handleSave({ personaName: e.target.value })}
                  />
                </div>
                <div className="field flex-1">
                  <label htmlFor="reply-language">回复语言</label>
                  <select
                    id="reply-language"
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
                <label htmlFor="persona-prompt">角色人设</label>
                <textarea
                  rows={4}
                  id="persona-prompt"
                    value={config.personaPrompt}
                  onChange={(e) => handleSave({ personaPrompt: e.target.value })}
                />
              </div>

              <div className="field">
                <label htmlFor="persona-instructions">互动与视觉提醒规则</label>
                <textarea
                  rows={3}
                  id="persona-instructions"
                  value={config.instructions}
                  onChange={(e) => handleSave({ instructions: e.target.value })}
                />
              </div>

              <div className="field-row">
                <div className="field flex-1">
                  <label htmlFor="idle-timeout">自动待机（秒，0 为关闭）</label>
                  <input
                    type="number"
                    min={0}
                    max={60}
                    id="idle-timeout"
                    value={config.idleTimeoutS}
                    onChange={(e) =>
                      handleSave({
                        idleTimeoutS: Math.max(0, Math.min(60, Number(e.target.value) || 0)),
                      })
                    }
                  />
                </div>
                <div className="field flex-1">
                  <label htmlFor="wake-policy">唤醒方式</label>
                  <select
                    id="wake-policy"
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

              {capabilities.supportsVideo && (
                <div className="field">
                  <div className="field-label-row">
                    <label htmlFor="screen-source">下次共享使用的画面源</label>
                    <button className="link-btn" onClick={() => setSourceRefresh((value) => value + 1)}>刷新画面列表</button>
                  </div>
                  <select
                    id="screen-source"
                    value={selectedSource}
                    onChange={(e) => {
                      const next = e.target.value;
                      const previous = selectedSource;
                      setSelectedSource(next);
                      void window.mosspuff.setPreferredScreenSource(next).then(() => {
                        setSourceNotice('选择已保存，将在下次开启共享时使用');
                      }).catch((error) => {
                        setSelectedSource(previous);
                        setSourceNotice(`选择失败：${error instanceof Error ? error.message : String(error)}`);
                      });
                    }}
                  >
                    <option value="" disabled>{sourceNotice.includes('已关闭') ? '请重新选择共享画面' : '系统默认显示器（尚未指定）'}</option>
                    {screenSources.map((s) => (
                      <option key={s.id} value={s.id}>
                        {s.name}
                      </option>
                    ))}
                  </select>
                  {sourceNotice && <span className="field-hint" role="status">{sourceNotice}</span>}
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
                  <label htmlFor="pet-scale">毛球缩放大小（滚轮可调，文字区保持清晰原尺寸）</label>
                  <span className="scale-value">{scalePercent}%</span>
                </div>
                <div className="scale-control-row">
                  <input
                    type="range"
                    className="scale-slider"
                    min={50}
                    max={140}
                    step={2}
                    id="pet-scale"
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
                        <img src={customAvatarUrl} alt="自定义形象预览" draggable={false} onError={() => { setCustomAvatarUrl(null); setAvatarNotice('图片无法显示，请重新导入有效图片'); }} />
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
                          disabled={avatarBusy}
                        >
                          <Upload size={13} />
                          <span>{customAvatarUrl ? '更换图片 / 动图' : '选择图片 / 动图'}</span>
                        </button>
                        {customAvatarUrl && (
                          <button
                            type="button"
                            className="btn-ghost-danger"
                            onClick={handleClearCustomAvatar}
                            disabled={avatarBusy}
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
                    <label>{ALL_EXPRESSIONS.length} 套发光表情（点击预览，对话时 AI 也会自动切换）</label>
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
        </fieldset>
        <div className="settings-update-section"><UpdateNotice status={updates.status} busy={updates.busy} retryAction={updates.retryAction} run={updates.run} /></div>

        <div className="settings-footer">
          <KimBrandBadge size={16} />
          <span>关注公众号“老金带你玩AI”</span>
        </div>
      </div>
    </div>
  );
};
