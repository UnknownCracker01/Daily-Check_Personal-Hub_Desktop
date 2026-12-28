import { powerMonitor } from 'electron';

export const DEFAULT_IDLE_LOCK_SECONDS = 15 * 60; // 15 minutes

export class AutoLockManager {
  private timer: NodeJS.Timeout | null = null;

  constructor(
    private readonly onLock: () => void,
    private readonly idleSeconds: number = DEFAULT_IDLE_LOCK_SECONDS,
  ) {}

  start(): void {
    this.stop();
    powerMonitor.on('suspend', this.handleOsLock);
    powerMonitor.on('lock-screen', this.handleOsLock);

    this.timer = setInterval(() => {
      try {
        if (powerMonitor.getSystemIdleTime() >= this.idleSeconds) {
          this.onLock();
        }
      } catch {
        // Ignore headless environment errors
      }
    }, 15_000);
    this.timer.unref?.();
  }

  private handleOsLock = () => {
    this.onLock();
  };

  stop(): void {
    if (this.timer) {
      clearInterval(this.timer);
      this.timer = null;
    }
    powerMonitor.removeListener('suspend', this.handleOsLock);
    powerMonitor.removeListener('lock-screen', this.handleOsLock);
  }
}
