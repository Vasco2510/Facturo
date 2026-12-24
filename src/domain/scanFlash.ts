/**
 * Destello verde al leer un código (bloque 231): menos de medio segundo de luz verde, con un difuminado de 2 a 3 px
 * alrededor de la zona de la cámara. Es la confirmación que se ve, igual que el pitido es la que se oye.
 * El verde es fijo (no depende del tema): sale sobre el video, que es oscuro o de cualquier color, y «verde = leído»
 * es lo que espera quien usa un lector de supermercado.
 */

/** Cuánto dura el destello, en ms. Menos de 500 para no tapar la siguiente lectura. */
export const SCAN_FLASH_MS = 380;
/** Difuminado alrededor del recuadro de lectura, en px (entre 2 y 3). */
export const SCAN_FLASH_BLUR_PX = 3;
/** Grosor de la línea verde, en px. */
export const SCAN_FLASH_RING_PX = 2;
/** Verde de «leído». */
export const SCAN_FLASH_COLOR = '#22c55e';

/** Variables CSS del destello (las aplica `applyTheme` junto con las del tema). */
export function scanFlashVars(): Record<string, string> {
  return {
    '--scan-flash': SCAN_FLASH_COLOR,
    '--scan-flash-ms': `${SCAN_FLASH_MS}ms`,
    '--scan-flash-shadow': `0 0 ${SCAN_FLASH_BLUR_PX}px ${SCAN_FLASH_RING_PX}px ${SCAN_FLASH_COLOR}`,
  };
}

/**
 * Estado del destello: un contador que cambia en cada lectura aceptada. El componente lo usa como `key` para que la
 * animación vuelva a empezar aunque se lean dos códigos seguidos. `until` es cuándo se apaga.
 */
export interface FlashState {
  n: number;
  until: number;
}

export const NO_FLASH: FlashState = { n: 0, until: 0 };

/** Una lectura aceptada enciende el destello otra vez. */
export function flashOn(prev: FlashState, now: number): FlashState {
  return { n: prev.n + 1, until: now + SCAN_FLASH_MS };
}

/** ¿Se ve el destello en este momento? */
export function flashVisible(s: FlashState, now: number): boolean {
  return s.n > 0 && now < s.until;
}
