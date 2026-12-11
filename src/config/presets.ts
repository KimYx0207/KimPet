import type { VoiceInfo } from '../types/electron';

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

export const BUILTIN_VOICES: VoiceInfo[] = [
  { id: '6c3152b1-1d4f-4e49-ade3-09f447712fec', name: '暖暖（官方女声）' },
  { id: '6cc93520-3207-4f7a-bca9-2d560b9c306b', name: '沐沐（官方男声）' },
];

export function getThemeById(id: string): PetTheme {
  return PET_THEMES.find((t) => t.id === id) ?? PET_THEMES[0];
}
