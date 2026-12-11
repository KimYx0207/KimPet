import type { MossPuffApi } from '../../shared/contracts';
export type { ApiProviderProfile, ConnectionState, MossPuffApi, PetExpression, ProviderProtocol, ScreenSourceInfo, StoredConfig, VoiceInfo } from '../../shared/contracts';

declare global {
  interface Window { mosspuff: MossPuffApi; }
}
