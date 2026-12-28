import fs from 'node:fs';
import path from 'node:path';

export interface RecoverySlotState {
  active_slot: 'slot-a' | 'slot-b';
  consecutive_failures: number;
  last_healthy_at: string | null;
  fallback_triggered: boolean;
}

const MAX_BOOT_FAILURES = 3;

export function readSlotState(stateDir: string): RecoverySlotState {
  const file = path.join(stateDir, 'recovery-slots.json');
  try {
    if (!fs.existsSync(file)) {
      return {
        active_slot: 'slot-a',
        consecutive_failures: 0,
        last_healthy_at: null,
        fallback_triggered: false,
      };
    }
    return JSON.parse(fs.readFileSync(file, 'utf8')) as RecoverySlotState;
  } catch {
    return {
      active_slot: 'slot-a',
      consecutive_failures: 0,
      last_healthy_at: null,
      fallback_triggered: false,
    };
  }
}

export function recordBootAttempt(stateDir: string): RecoverySlotState {
  const curr = readSlotState(stateDir);
  const nextFailures = curr.consecutive_failures + 1;
  let active_slot = curr.active_slot;
  let fallback_triggered = curr.fallback_triggered;
  if (nextFailures >= MAX_BOOT_FAILURES) {
    active_slot = curr.active_slot === 'slot-a' ? 'slot-b' : 'slot-a';
    fallback_triggered = true;
  }
  const next: RecoverySlotState = {
    active_slot,
    consecutive_failures: nextFailures >= MAX_BOOT_FAILURES ? 0 : nextFailures,
    last_healthy_at: curr.last_healthy_at,
    fallback_triggered,
  };
  fs.mkdirSync(stateDir, { recursive: true, mode: 0o700 });
  fs.writeFileSync(path.join(stateDir, 'recovery-slots.json'), JSON.stringify(next, null, 2), { mode: 0o600 });
  return next;
}

export function markBootHealthy(stateDir: string): RecoverySlotState {
  const curr = readSlotState(stateDir);
  const next: RecoverySlotState = {
    ...curr,
    consecutive_failures: 0,
    last_healthy_at: new Date().toISOString(),
    fallback_triggered: false,
  };
  fs.mkdirSync(stateDir, { recursive: true, mode: 0o700 });
  fs.writeFileSync(path.join(stateDir, 'recovery-slots.json'), JSON.stringify(next, null, 2), { mode: 0o600 });
  return next;
}
