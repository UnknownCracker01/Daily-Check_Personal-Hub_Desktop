/**
 * Ask-First Auto-Backup Scheduler.
 * Never performs silent writes — always emits an Ask-First prompt to the UI.
 */
export class AutoBackupScheduler {
  private timer: NodeJS.Timeout | null = null;

  constructor(
    private readonly onAskFirstPrompt: (reason: string) => void,
    private readonly checkIntervalMs: number = 60 * 60 * 1000,
  ) {}

  start(lastBackupIso: string | null, intervalDays: number): void {
    this.stop();
    const check = () => {
      if (!lastBackupIso) {
        this.onAskFirstPrompt('Initial scheduled backup recommended');
        return;
      }
      const elapsedDays = (Date.now() - Date.parse(lastBackupIso)) / (1000 * 60 * 60 * 24);
      if (Number.isFinite(elapsedDays) && elapsedDays >= Math.max(1, intervalDays)) {
        this.onAskFirstPrompt(`Scheduled backup due (${Math.floor(elapsedDays)} days since last)`);
      }
    };
    this.timer = setInterval(check, this.checkIntervalMs);
    this.timer.unref?.();
  }

  stop(): void {
    if (this.timer) {
      clearInterval(this.timer);
      this.timer = null;
    }
  }
}
