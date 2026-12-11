// Compatibility entry point for the UI and existing integrations.
export { RealtimeSession as MossLiveClient } from '../application/realtime/session';
export type {
  RealtimeCallbacks as MossLiveCallbacks,
  TranscriptState,
  MediaSourceState,
  RealtimeSessionOptions,
} from '../application/realtime/session';
