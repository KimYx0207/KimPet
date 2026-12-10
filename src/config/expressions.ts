import type { PetExpression } from '../types/electron';

export type EyeShape =
  | 'orb'
  | 'crescent_up'
  | 'crescent_down'
  | 'line'
  | 'heart'
  | 'star4'
  | 'spiral'
  | 'chevron';

export type EyelidMask =
  | 'none'
  | 'top_flat'
  | 'bottom_flat'
  | 'slant_in'
  | 'slant_out';

export type MouthStyle =
  | 'smile'
  | 'dot'
  | 'open_smile'
  | 'open_o'
  | 'flat'
  | 'frown'
  | 'wavy'
  | 'cat'
  | 'dots3'
  | 'none';

export type FaceGlyph =
  | 'none'
  | 'zzz'
  | 'spark'
  | 'question'
  | 'bang'
  | 'tear'
  | 'sweat'
  | 'blush'
  | 'pulse_rings'
  | 'vision_rings'
  | 'check'
  | 'warn'
  | 'code';

export type ExpressionGroup = 'core' | 'joy' | 'mood' | 'daily' | 'agent';

export interface ExpressionRecipe {
  id: PetExpression;
  label: string;
  group: ExpressionGroup;
  leftEye: EyeShape;
  rightEye: EyeShape;
  leftScale?: number;
  rightScale?: number;
  eyelid?: EyelidMask;
  eyelidAmount?: number; // 0..0.75
  browLift?: number; // negative = higher, positive = lower
  browTilt?: number; // positive = angry (\ /), negative = sad (/ \)
  showBrows?: boolean;
  mouth: MouthStyle;
  lookBiasX?: number;
  lookBiasY?: number;
  headTilt?: number;
  furBristle?: number; // 0 = relaxed, 1 = puffed/shocked
  eyeTint?: string; // optional override color (semantic low-saturation)
  glyph?: FaceGlyph;
}

export const EXPRESSION_GROUPS: Array<{ id: ExpressionGroup; label: string }> = [
  { id: 'core', label: '核心语音' },
  { id: 'joy', label: '喜悦亲密' },
  { id: 'mood', label: '情绪反应' },
  { id: 'daily', label: '日常视觉' },
  { id: 'agent', label: '状态工具' },
];

export const EXPRESSION_RECIPES: Record<PetExpression, ExpressionRecipe> = {
  // ---- Core & Voice ----
  neutral: {
    id: 'neutral',
    label: '陪伴待机',
    group: 'core',
    leftEye: 'orb',
    rightEye: 'orb',
    showBrows: true,
    browLift: 0,
    browTilt: 0,
    mouth: 'smile',
  },
  listening: {
    id: 'listening',
    label: '专注聆听',
    group: 'core',
    leftEye: 'orb',
    rightEye: 'orb',
    leftScale: 1.07,
    rightScale: 1.07,
    showBrows: true,
    browLift: -3,
    mouth: 'dot',
    glyph: 'pulse_rings',
  },
  thinking: {
    id: 'thinking',
    label: '凝神思考',
    group: 'core',
    leftEye: 'orb',
    rightEye: 'orb',
    leftScale: 0.94,
    rightScale: 1.02,
    eyelid: 'top_flat',
    eyelidAmount: 0.16,
    showBrows: true,
    browLift: -2,
    browTilt: -0.1,
    lookBiasX: 0.45,
    lookBiasY: -0.55,
    mouth: 'dots3',
    eyeTint: '#F2E5C6',
  },
  speaking: {
    id: 'speaking',
    label: '温和回应',
    group: 'core',
    leftEye: 'orb',
    rightEye: 'orb',
    leftScale: 1.03,
    rightScale: 1.03,
    showBrows: true,
    browLift: -2,
    mouth: 'open_smile',
    glyph: 'pulse_rings',
  },
  curious: {
    id: 'curious',
    label: '歪头好奇',
    group: 'core',
    leftEye: 'orb',
    rightEye: 'orb',
    leftScale: 1.14,
    rightScale: 0.86,
    showBrows: true,
    browLift: -4,
    browTilt: -0.18,
    headTilt: 0.11,
    mouth: 'open_o',
    glyph: 'question',
  },
  sleeping: {
    id: 'sleeping',
    label: '静谧休眠',
    group: 'core',
    leftEye: 'crescent_down',
    rightEye: 'crescent_down',
    showBrows: false,
    mouth: 'dot',
    glyph: 'zzz',
    eyeTint: '#D8D2C5',
  },
  wake_spark: {
    id: 'wake_spark',
    label: '唤醒亮眸',
    group: 'core',
    leftEye: 'orb',
    rightEye: 'orb',
    leftScale: 1.14,
    rightScale: 1.14,
    showBrows: true,
    browLift: -6,
    mouth: 'smile',
    furBristle: 0.25,
    glyph: 'spark',
  },
  interrupted: {
    id: 'interrupted',
    label: '打断收声',
    group: 'core',
    leftEye: 'orb',
    rightEye: 'orb',
    leftScale: 1.12,
    rightScale: 1.12,
    showBrows: true,
    browLift: -7,
    mouth: 'open_o',
    furBristle: 0.55,
    glyph: 'bang',
  },

  // ---- Joy & Affection ----
  happy_squint: {
    id: 'happy_squint',
    label: '弯眼开心',
    group: 'joy',
    leftEye: 'crescent_up',
    rightEye: 'crescent_up',
    showBrows: false,
    mouth: 'smile',
    glyph: 'blush',
  },
  laughing: {
    id: 'laughing',
    label: '开怀大笑',
    group: 'joy',
    leftEye: 'crescent_up',
    rightEye: 'crescent_up',
    leftScale: 1.08,
    rightScale: 1.08,
    showBrows: false,
    mouth: 'open_smile',
    glyph: 'blush',
  },
  wink: {
    id: 'wink',
    label: '俏皮眨眼',
    group: 'joy',
    leftEye: 'orb',
    rightEye: 'crescent_up',
    showBrows: true,
    browLift: -2,
    headTilt: -0.07,
    mouth: 'cat',
    glyph: 'blush',
  },
  love_eyes: {
    id: 'love_eyes',
    label: '满眼喜欢',
    group: 'joy',
    leftEye: 'heart',
    rightEye: 'heart',
    showBrows: true,
    browLift: -3,
    mouth: 'smile',
    eyeTint: '#F7B8C8',
    glyph: 'blush',
  },
  shy_blush: {
    id: 'shy_blush',
    label: '害羞脸红',
    group: 'joy',
    leftEye: 'orb',
    rightEye: 'orb',
    leftScale: 0.94,
    rightScale: 0.94,
    eyelid: 'bottom_flat',
    eyelidAmount: 0.2,
    showBrows: true,
    browTilt: -0.22,
    lookBiasX: -0.35,
    lookBiasY: 0.25,
    mouth: 'wavy',
    glyph: 'blush',
  },
  starry_eyed: {
    id: 'starry_eyed',
    label: '崇拜星星眼',
    group: 'joy',
    leftEye: 'star4',
    rightEye: 'star4',
    showBrows: true,
    browLift: -4,
    mouth: 'open_smile',
    eyeTint: '#F8E3A3',
    glyph: 'spark',
  },
  smug_proud: {
    id: 'smug_proud',
    label: '得意骄傲',
    group: 'joy',
    leftEye: 'orb',
    rightEye: 'orb',
    eyelid: 'top_flat',
    eyelidAmount: 0.36,
    showBrows: true,
    browLift: -2,
    browTilt: 0.12,
    mouth: 'cat',
  },

  // ---- Moods & Dramatic ----
  pouty: {
    id: 'pouty',
    label: '委屈扁嘴',
    group: 'mood',
    leftEye: 'orb',
    rightEye: 'orb',
    eyelid: 'slant_out',
    eyelidAmount: 0.24,
    showBrows: true,
    browTilt: -0.35,
    mouth: 'frown',
    glyph: 'blush',
  },
  sad_droop: {
    id: 'sad_droop',
    label: '失落难过',
    group: 'mood',
    leftEye: 'orb',
    rightEye: 'orb',
    leftScale: 0.92,
    rightScale: 0.92,
    eyelid: 'slant_out',
    eyelidAmount: 0.32,
    showBrows: true,
    browLift: 2,
    browTilt: -0.45,
    lookBiasY: 0.35,
    mouth: 'frown',
    eyeTint: '#D2DCE8',
  },
  teary_cry: {
    id: 'teary_cry',
    label: '委屈落泪',
    group: 'mood',
    leftEye: 'chevron',
    rightEye: 'chevron',
    showBrows: true,
    browTilt: -0.42,
    mouth: 'wavy',
    eyeTint: '#CFE2F5',
    glyph: 'tear',
  },
  angry_glare: {
    id: 'angry_glare',
    label: '生气瞪眼',
    group: 'mood',
    leftEye: 'orb',
    rightEye: 'orb',
    eyelid: 'slant_in',
    eyelidAmount: 0.38,
    showBrows: true,
    browLift: 4,
    browTilt: 0.55,
    mouth: 'frown',
    furBristle: 0.45,
    eyeTint: '#F2A39B',
  },
  speechless: {
    id: 'speechless',
    label: '无语凝噎',
    group: 'mood',
    leftEye: 'line',
    rightEye: 'line',
    showBrows: false,
    mouth: 'flat',
    glyph: 'sweat',
  },
  side_eye: {
    id: 'side_eye',
    label: '暗中观察',
    group: 'mood',
    leftEye: 'orb',
    rightEye: 'orb',
    eyelid: 'top_flat',
    eyelidAmount: 0.4,
    showBrows: true,
    browLift: 1,
    lookBiasX: 0.85,
    mouth: 'flat',
  },
  shocked: {
    id: 'shocked',
    label: '震惊炸毛',
    group: 'mood',
    leftEye: 'orb',
    rightEye: 'orb',
    leftScale: 0.58,
    rightScale: 0.58,
    showBrows: true,
    browLift: -9,
    mouth: 'open_o',
    furBristle: 1.0,
    glyph: 'bang',
  },
  dizzy_spiral: {
    id: 'dizzy_spiral',
    label: '晕头转向',
    group: 'mood',
    leftEye: 'spiral',
    rightEye: 'spiral',
    showBrows: false,
    mouth: 'wavy',
    furBristle: 0.35,
    glyph: 'blush',
  },

  // ---- Daily & Vision ----
  watching: {
    id: 'watching',
    label: '盯屏观察',
    group: 'daily',
    leftEye: 'orb',
    rightEye: 'orb',
    leftScale: 1.06,
    rightScale: 1.06,
    showBrows: true,
    browLift: -2,
    mouth: 'dot',
    glyph: 'vision_rings',
  },
  aha_eureka: {
    id: 'aha_eureka',
    label: '灵光一现',
    group: 'daily',
    leftEye: 'orb',
    rightEye: 'orb',
    leftScale: 1.12,
    rightScale: 1.12,
    showBrows: true,
    browLift: -6,
    mouth: 'open_smile',
    eyeTint: '#F9E8B2',
    glyph: 'spark',
  },
  sleepy_drowsy: {
    id: 'sleepy_drowsy',
    label: '犯困打盹',
    group: 'daily',
    leftEye: 'orb',
    rightEye: 'orb',
    eyelid: 'top_flat',
    eyelidAmount: 0.52,
    showBrows: true,
    browLift: 4,
    mouth: 'open_o',
    glyph: 'zzz',
  },
  mischievous: {
    id: 'mischievous',
    label: '毒舌坏笑',
    group: 'daily',
    leftEye: 'orb',
    rightEye: 'orb',
    eyelid: 'slant_in',
    eyelidAmount: 0.26,
    showBrows: true,
    browTilt: 0.28,
    mouth: 'cat',
    eyeTint: '#F5DFB0',
  },

  // ---- Agent & Status ----
  coding_terminal: {
    id: 'coding_terminal',
    label: '后台干活',
    group: 'agent',
    leftEye: 'orb',
    rightEye: 'orb',
    eyelid: 'top_flat',
    eyelidAmount: 0.22,
    showBrows: true,
    lookBiasX: -0.35,
    mouth: 'dots3',
    eyeTint: '#C8EDD6',
    glyph: 'code',
  },
  task_verified: {
    id: 'task_verified',
    label: '任务搞定',
    group: 'agent',
    leftEye: 'crescent_up',
    rightEye: 'crescent_up',
    showBrows: false,
    mouth: 'smile',
    eyeTint: '#BBE6C8',
    glyph: 'check',
  },
  task_warning: {
    id: 'task_warning',
    label: '受阻提醒',
    group: 'agent',
    leftEye: 'orb',
    rightEye: 'orb',
    leftScale: 0.96,
    rightScale: 1.06,
    showBrows: true,
    browTilt: -0.25,
    mouth: 'wavy',
    eyeTint: '#F7D28E',
    glyph: 'warn',
  },
};

export const ALL_EXPRESSIONS: ExpressionRecipe[] = Object.values(EXPRESSION_RECIPES);

export function isValidExpression(name: string): name is PetExpression {
  return Object.prototype.hasOwnProperty.call(EXPRESSION_RECIPES, name);
}
