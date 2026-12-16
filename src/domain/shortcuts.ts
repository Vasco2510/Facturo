/** Atajos de teclado de la caja (PC). La lógica es pura para poder probarla. */
export type ShortcutAction = 'pay' | 'close' | 'lastQty' | 'removeLast' | 'confirm' | 'search' | 'hold';

export interface KeyContext {
  key: string;
  dialogOpen: boolean;
  /** El foco está en un campo de texto. */
  inField: boolean;
  /** Ese campo está vacío (p. ej. el de escaneo sin nada escrito). */
  fieldEmpty: boolean;
  /** El foco está en un botón o una lista (Enter ya hace clic ahí). */
  onButton: boolean;
  /** El foco está en un campo de varias líneas. */
  inTextarea?: boolean;
}

export const SHORTCUT_HELP: { keys: string; label: string }[] = [
  { keys: 'F2', label: 'cobrar' },
  { keys: 'F3', label: 'buscar por nombre' },
  { keys: 'F4', label: 'cantidad del último' },
  { keys: 'Supr', label: 'quitar el último' },
  { keys: 'F8', label: 'poner en espera' },
  { keys: 'Enter', label: 'confirmar cobro' },
  { keys: 'Esc', label: 'cerrar' },
];

export function shortcutFor(c: KeyContext): ShortcutAction | null {
  if (c.dialogOpen) {
    if (c.key === 'Escape') return 'close';
    if (c.key === 'Enter' && !c.onButton && !c.inTextarea) return 'confirm';
    return null;
  }
  switch (c.key) {
    case 'F2':
      return 'pay';
    case 'F3':
      return 'search';
    case 'F4':
      return 'lastQty';
    case 'F8':
      return 'hold';
    case 'Delete':
      // Solo si no está borrando texto en un campo.
      return !c.inField || c.fieldEmpty ? 'removeLast' : null;
    case 'Escape':
      return 'close';
    default:
      return null;
  }
}

/** Arma el contexto desde un evento del navegador. */
export function keyContext(e: KeyboardEvent, dialogOpen: boolean): KeyContext {
  const t = e.target as HTMLElement | null;
  const tag = t?.tagName ?? '';
  const inField = tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || !!t?.isContentEditable;
  const value = (t as HTMLInputElement | null)?.value ?? '';
  return { key: e.key, dialogOpen, inField, fieldEmpty: value === '', onButton: tag === 'BUTTON' || tag === 'A' || tag === 'SELECT', inTextarea: tag === 'TEXTAREA' };
}
