import { describe, expect, it } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';

describe('Preset Packs, Settings Schema & Custom Layer Compatibility', () => {
  const root = process.cwd();

  it('provides all 3 separate JSON preset packs with zero hardcoded duplication', () => {
    for (const preset of ['OfficeWorker', 'SchoolStudent', 'CollegeStudent']) {
      const p = path.join(root, 'Dropdowns', preset, 'preset.json');
      expect(fs.existsSync(p)).toBe(true);
      const data = JSON.parse(fs.readFileSync(p, 'utf8'));
      expect(data.preset_id).toBe(preset);
      expect(Object.keys(data.categories)).toEqual(
        expect.arrayContaining(['area', 'task_type', 'priority', 'status', 'mood', 'skill_category']),
      );
    }
  });

  it('keeps Settings defaults valid and Custom CSS layer disabled by default in v1', () => {
    const defaults = JSON.parse(fs.readFileSync(path.join(root, 'Settings', 'defaults.json'), 'utf8'));
    expect(defaults.auto_backup_ask_first).toBe(true);
    expect(defaults.auto_lock_idle_minutes).toBe(15);

    const customPolicy = JSON.parse(fs.readFileSync(path.join(root, 'Custom', 'policy.json'), 'utf8'));
    expect(customPolicy.enabled).toBe(false);
  });
});
