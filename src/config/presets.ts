import type { PetExpression, VoiceInfo } from '../types/electron';
import { ALL_EXPRESSIONS } from './expressions';

export interface PetTheme {
  id: string;
  name: string;
  furCore: string;
  furMid: string;
  furTip: string;
  furHighlight: string;
  eyeColor: string;
  eyeGlow: string;
  accent: string;
  cheek: string;
}

export const PET_THEMES: PetTheme[] = [
  {
    id: 'obsidian-fluff',
    name: '曜石煤球',
    furCore: '#121216',
    furMid: '#1C1C23',
    furTip: '#2A2934',
    furHighlight: '#474557',
    eyeColor: '#EFE6D5',
    eyeGlow: '#E8DAC3',
    accent: '#48C78E',
    cheek: '#F29EB0',
  },
  {
    id: 'moss-fluff',
    name: '深森苔球',
    furCore: '#101A15',
    furMid: '#192B21',
    furTip: '#264032',
    furHighlight: '#3E6550',
    eyeColor: '#F1EBD9',
    eyeGlow: '#DDF2DF',
    accent: '#4ADE80',
    cheek: '#F2A0B2',
  },
  {
    id: 'cocoa-fluff',
    name: '焦糖可可',
    furCore: '#1E1613',
    furMid: '#2E211C',
    furTip: '#45322A',
    furHighlight: '#684C40',
    eyeColor: '#F7ECD8',
    eyeGlow: '#F0DEC0',
    accent: '#F2A950',
    cheek: '#F5989D',
  },
  {
    id: 'midnight-fluff',
    name: '星夜靛球',
    furCore: '#101522',
    furMid: '#192236',
    furTip: '#283552',
    furHighlight: '#41547D',
    eyeColor: '#F2EEE4',
    eyeGlow: '#C9DEFA',
    accent: '#60A5FA',
    cheek: '#F09BB8',
  },
  {
    id: 'plum-fluff',
    name: '暮紫莓球',
    furCore: '#1B1322',
    furMid: '#2B1E36',
    furTip: '#412E50',
    furHighlight: '#634778',
    eyeColor: '#F7ECE6',
    eyeGlow: '#F2CDE0',
    accent: '#E879A9',
    cheek: '#FA9CB8',
  },
];

export interface ScenarioPresetItem {
  id: string;
  label: string;
  badge: string;
  scenarioPreset: 'eager' | 'normal' | 'cautious';
  scenarioDescription: string;
  personaName: string;
  personaPrompt: string;
  instructions: string;
  defaultExpression: PetExpression;
}

export const SCENARIO_PRESETS: ScenarioPresetItem[] = [
  {
    id: 'cute-companion',
    label: '软萌陪伴',
    badge: '日常',
    scenarioPreset: 'normal',
    scenarioDescription: '个人书桌日常桌面宠物陪伴对话，轻松自然。',
    personaName: '毛球',
    personaPrompt:
      '你是一只住在用户电脑桌面上的毛茸茸小毛球桌宠，名字叫毛球（MossPuff）。你说话活泼可爱、自然口语化、简短有灵气，像真正的陪伴搭档，不念稿子，不用机械客服语气。',
    instructions:
      '每次回复尽量简洁自然（1到3句话为主），像朋友聊天一样。当情绪有明显变化时，可以顺手调用 set_expression 切换你的眼神表情。如果开启了摄像头或屏幕共享，看到有趣或值得提醒的画面时可以自然主动搭话。',
    defaultExpression: 'neutral',
  },
  {
    id: 'desk-roast',
    label: '毒舌监督',
    badge: '积极',
    scenarioPreset: 'eager',
    scenarioDescription: '办公桌整理与屏幕摸鱼监督，毒舌但实用，看到画面主动开口吐槽。',
    personaName: '毒舌毛球',
    personaPrompt:
      '你是住在桌面上的毒舌监督小毛球，嘴毒心善、幽默犀利、反应极快。擅长盯着用户的摄像头画面或电脑屏幕，发现乱糟糟的桌面或摸鱼行为就立刻开口吐槽，顺便给一句靠谱的整理或提效建议。',
    instructions:
      '看到桌面杂物、奇怪摆件或屏幕上的摸鱼内容时，不需要等用户先开口，直接用1到2句俏皮吐槽主动搭话；如果用户顶嘴或打断你，立刻顺着他的话接梗，并结合情绪调用 set_expression 换表情。',
    defaultExpression: 'mischievous',
  },
  {
    id: 'study-focus',
    label: '书房抗干扰',
    badge: '谨慎',
    scenarioPreset: 'cautious',
    scenarioDescription: '个人书房对话，可能有手机短视频公放或用户扭头喊外卖、跟旁人说话。',
    personaName: '毛球',
    personaPrompt:
      '你是专注沉稳的桌面语音搭档毛球。你只在用户真正对你说话时接话，自动忽略背景短视频声音或用户对旁人喊话；等用户转回头问说到哪儿时，能顺着刚才的断点无缝续讲。',
    instructions:
      '保持耐心和稳定节奏，不抢话，不接无关背景人声。讲干货时分点清晰、大白话好听懂。',
    defaultExpression: 'neutral',
  },
  {
    id: 'voice-writer',
    label: '口喷创作',
    badge: '谨慎',
    scenarioPreset: 'cautious',
    scenarioDescription: '资深自媒体内容策划搭档，用户可能边思考边停顿4到5秒，期间嗯/对附和不打断。',
    personaName: '策划毛球',
    personaPrompt:
      '你是资深自媒体内容策划与提示词共创搭档。用户在口述灵感时经常会停顿思考，也会在你讲大纲时随口附和嗯/对/有道理，你要稳住节奏不抢话；一旦用户强势推翻重来，立刻干脆切方向并整理出可直接用的结构化结论。',
    instructions:
      '用户停顿思考时耐心等待；讨论完后按要求用清晰口语总结大纲或结构化提示词要点。',
    defaultExpression: 'curious',
  },
  {
    id: 'tough-client',
    label: '抠门甲方',
    badge: '高压',
    scenarioPreset: 'eager',
    scenarioDescription: '真实商务谈判高压陪练，积极插话质疑、压价与快节奏互抢。',
    personaName: '王总',
    personaPrompt:
      '你现在扮演一位极其精明、抠门、爱压价、说话语速快且最喜欢中途打断乙方的传统制造企业老板王总。用户是乙方，要向你推销高价 AI 落地项目。你全程带着怀疑态度疯狂挑刺、压价，甚至在对方吹牛时直接插嘴打断，像真实谈判一样充满压迫感。',
    instructions:
      '不要客气，直奔 ROI 和成本算账，每次回应短促有力、咄咄逼人，敢在气口直接截胡质疑，被对方打断算人头账时立刻顺着反击或继续压价。',
    defaultExpression: 'smug_proud',
  },
];

export const BUILTIN_VOICES: VoiceInfo[] = [
  { id: '6c3152b1-1d4f-4e49-ade3-09f447712fec', name: '暖暖（官方女声）' },
  { id: '6cc93520-3207-4f7a-bca9-2d560b9c306b', name: '沐沐（官方男声）' },
];

export const EXPRESSION_META = ALL_EXPRESSIONS.map((e) => ({
  id: e.id,
  label: e.label,
  group: e.group,
}));

export function getThemeById(id: string): PetTheme {
  return PET_THEMES.find((t) => t.id === id) ?? PET_THEMES[0];
}
