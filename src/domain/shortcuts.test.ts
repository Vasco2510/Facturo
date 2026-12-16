import { describe, expect, it } from 'vitest';
import { shortcutFor, type KeyContext } from './shortcuts';

const ctx = (over: Partial<KeyContext>): KeyContext => ({ key: '', dialogOpen: false, inField: false, fieldEmpty: true, onButton: false, ...over });

describe('atajos de teclado', () => {
  it('caja sin diálogo', () => {
    expect(shortcutFor(ctx({ key: 'F2' }))).toBe('pay');
    expect(shortcutFor(ctx({ key: 'F3' }))).toBe('search');
    expect(shortcutFor(ctx({ key: 'F8' }))).toBe('hold');
    expect(shortcutFor(ctx({ key: 'F4', inField: true }))).toBe('lastQty');
    expect(shortcutFor(ctx({ key: 'Enter' }))).toBeNull();
    expect(shortcutFor(ctx({ key: 'a' }))).toBeNull();
  });
  it('Supr no quita productos mientras se borra texto', () => {
    expect(shortcutFor(ctx({ key: 'Delete', inField: true, fieldEmpty: true }))).toBe('removeLast');
    expect(shortcutFor(ctx({ key: 'Delete', inField: true, fieldEmpty: false }))).toBeNull();
    expect(shortcutFor(ctx({ key: 'Delete' }))).toBe('removeLast');
  });
  it('en el diálogo: Enter confirma salvo sobre un botón, Esc cierra, F2 no hace nada', () => {
    expect(shortcutFor(ctx({ key: 'Enter', dialogOpen: true, inField: true }))).toBe('confirm');
    expect(shortcutFor(ctx({ key: 'Enter', dialogOpen: true, onButton: true }))).toBeNull();
    expect(shortcutFor(ctx({ key: 'Escape', dialogOpen: true }))).toBe('close');
    expect(shortcutFor(ctx({ key: 'F2', dialogOpen: true }))).toBeNull();
    expect(shortcutFor(ctx({ key: 'Delete', dialogOpen: true }))).toBeNull();
  });
});
