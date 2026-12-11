export interface WindowPosition { windowX: number; windowY: number }

export const POSITION_SAVE_DELAY_MS = 250;

/** Persist a burst of native move events once, without writing on the drag path. */
export class WindowPositionPersistence {
  private pending?: WindowPosition;
  private saved?: WindowPosition;
  private timer?: ReturnType<typeof setTimeout>;
  private reportedFailure = false;

  constructor(
    private readonly save: (position: WindowPosition) => void,
    private readonly onError: (error: unknown) => void,
    private readonly delayMs = POSITION_SAVE_DELAY_MS,
  ) {}

  queue(windowX: number, windowY: number): void {
    if (!Number.isFinite(windowX) || !Number.isFinite(windowY)) return;
    this.pending = { windowX: Math.round(windowX), windowY: Math.round(windowY) };
    if (this.timer !== undefined) clearTimeout(this.timer);
    this.timer = setTimeout(() => this.flush(), this.delayMs);
    this.timer.unref?.();
  }

  flush(): void {
    if (this.timer !== undefined) clearTimeout(this.timer);
    this.timer = undefined;
    const position = this.pending;
    if (!position) return;
    if (this.saved?.windowX === position.windowX && this.saved?.windowY === position.windowY) {
      this.pending = undefined;
      return;
    }
    try {
      this.save(position);
      this.saved = position;
      this.pending = undefined;
      this.reportedFailure = false;
    } catch (error) {
      // Keep the latest position for the next drag/quit, but don't open an error
      // dialog every animation frame or spin a retry timer on a full disk.
      if (!this.reportedFailure) {
        this.reportedFailure = true;
        this.onError(error);
      }
    }
  }
}
