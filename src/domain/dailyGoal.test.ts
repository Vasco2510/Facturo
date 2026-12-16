import { describe, expect, it } from 'vitest';
import { goalProblem, goalProgress, goalText, normalizeGoal } from './dailyGoal';
import { DEFAULT_SETTINGS, normalizeSettings, settingsProblem } from './settings';
import { settingsChangeText } from './activity';

describe('meta de venta del día', () => {
  it('calcula el avance, lo que falta y cuándo se cumple', () => {
    expect(goalProgress(50000, null)).toBeNull();
    const half = goalProgress(75000, 150000)!;
    expect(half).toMatchObject({ doneCents: 75000, leftCents: 75000, pct: 50, barPct: 50, reached: false });
    expect(goalText(half)).toMatch(/^Meta del día: S\/\s750\.00 de S\/\s1,?500\.00 \(50 %\) · faltan S\/\s750\.00$/);
    const over = goalProgress(180000, 150000)!;
    expect(over).toMatchObject({ leftCents: 0, pct: 120, barPct: 100, reached: true });
    expect(goalText(over)).toMatch(/^Meta del día cumplida/);
    expect(goalProgress(-500, 1000)).toMatchObject({ doneCents: 0, pct: 0 });
    expect(goalProgress(999, 1000)!.pct).toBe(99);
  });

  it('se guarda en la configuración y queda en la bitácora', () => {
    expect(normalizeGoal(150000)).toBe(150000);
    expect(normalizeGoal(0)).toBeNull();
    expect(normalizeGoal(12.5)).toBeNull();
    expect(normalizeGoal('100')).toBeNull();
    expect(normalizeSettings({ dailyGoalCents: 150000 }).dailyGoalCents).toBe(150000);
    expect(normalizeSettings({ dailyGoalCents: -1 }).dailyGoalCents).toBeNull();
    expect(goalProblem(null)).toBeNull();
    expect(settingsProblem({ ...DEFAULT_SETTINGS, dailyGoalCents: 0 })).toMatch(/meta del día/);
    expect(settingsChangeText(DEFAULT_SETTINGS, { ...DEFAULT_SETTINGS, dailyGoalCents: 150000 })).toBe('Cambió: meta del día');
  });
});
