/**
 * Destello verde al leer un código (bloque 231): luz verde alrededor de la zona de la cámara. Es la confirmación que
 * se ve, igual que el pitido es la que se oye. Bloque 240 (pedido de V45C0): más «cuerpo» para distinguirlo de un
 * vistazo en la tienda (línea gruesa, halo ancho por fuera y un brillo por dentro) y algo más largo, siempre bajo 1 s.
 * El verde es fijo (no depende del tema): sale sobre el video, que es oscuro o de cualquier color, y «verde = leído»
 * es lo que espera quien usa un lector de supermercado.
 */

/** Cuánto dura el destello, en ms. Menos de 1 s para no tapar la siguiente lectura. */
export const SCAN_FLASH_MS = 650;
/** Difuminado del halo alrededor del recuadro de lectura, en px. */
export const SCAN_FLASH_BLUR_PX = 18;
/** Cuánto se extiende el halo hacia afuera, en px. */
export const SCAN_FLASH_RING_PX = 7;
/** Grosor del borde verde, en px. */
export const SCAN_FLASH_BORDER_PX = 5;
/** Verde de «leído». */
export const SCAN_FLASH_COLOR = '#22c55e';

/** Variables CSS del destello (las aplica `applyTheme` junto con las del tema). */
export function scanFlashVars(): Record<string, string> {
  return {
    '--scan-flash': SCAN_FLASH_COLOR,
    '--scan-flash-ms': `${SCAN_FLASH_MS}ms`,
    '--scan-flash-border': `${SCAN_FLASH_BORDER_PX}px`,
    '--scan-flash-shadow': `0 0 ${SCAN_FLASH_BLUR_PX}px ${SCAN_FLASH_RING_PX}px ${SCAN_FLASH_COLOR}, inset 0 0 ${Math.round(SCAN_FLASH_BLUR_PX / 2)}px ${Math.round(SCAN_FLASH_RING_PX / 2)}px ${SCAN_FLASH_COLOR}`,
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
