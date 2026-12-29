/**
 * Cobro con Yape (bloque 266, pedido de V45C0): el dueño sube en Equipo › Configuración la foto de su QR de Yape; la
 * app LEE el QR (zxing, en el navegador) y guarda solo su texto, más el número y el nombre del titular. Al elegir
 * Yape en el cobro se dibuja ese QR nítido y grande con el monto a yapear, el número y el titular (para que el cliente
 * compruebe a quién le paga). No se guarda ninguna imagen: el QR se vuelve a dibujar desde su texto.
 */

export interface YapeSettings {
  /** Lo que dice el QR de Yape de la tienda (vacío = sin QR). */
  qrText: string;
  /** Celular de Yape, 9 dígitos que empiezan en 9 (vacío = no se muestra). */
  phone: string;
  /** Nombre del titular tal como lo muestra Yape («Víctor E. P.»). */
  holder: string;
}

export const DEFAULT_YAPE: YapeSettings = { qrText: '', phone: '', holder: '' };

export const YAPE_LIMITS = { qrText: 1200, holder: 60 } as const;

const str = (v: unknown) => (typeof v === 'string' ? v : '');

/** Completa lo que falte (datos de antes del bloque 266 = sin Yape). */
export function normalizeYape(raw: unknown): YapeSettings {
  const r = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>;
  return { qrText: str(r.qrText), phone: str(r.phone), holder: str(r.holder) };
}

/** Solo dígitos: «987 654 321» / «+51 987-654-321» → «987654321». */
export function cleanYapePhone(text: string): string {
  const digits = text.replace(/\D/g, '');
  return digits.length === 11 && digits.startsWith('51') ? digits.slice(2) : digits;
}

/** «987654321» → «987 654 321». */
export function formatYapePhone(phone: string): string {
  const d = cleanYapePhone(phone);
  return d.length === 9 ? `${d.slice(0, 3)} ${d.slice(3, 6)} ${d.slice(6)}` : phone.trim();
}

/** Primer problema o null. Mismas reglas que `pos_yape_problem` (migración 0043). */
export function yapeProblem(y: YapeSettings): string | null {
  if (typeof y?.qrText !== 'string' || typeof y?.phone !== 'string' || typeof y?.holder !== 'string') return 'Los datos de Yape no tienen la forma esperada';
  if (y.qrText.length > YAPE_LIMITS.qrText) return `El QR de Yape es demasiado largo (hasta ${YAPE_LIMITS.qrText} caracteres)`;
  if (/[\u0000-\u001f\u007f]/.test(y.qrText)) return 'El QR de Yape tiene caracteres que no se pueden guardar';
  if (y.phone && !/^9\d{8}$/.test(y.phone)) return 'El celular de Yape debe tener 9 dígitos y empezar en 9';
  if (y.holder.trim() !== y.holder) return 'El titular de Yape no debe empezar ni terminar con espacios';
  if (y.holder.length > YAPE_LIMITS.holder) return `El titular de Yape puede tener hasta ${YAPE_LIMITS.holder} caracteres`;
  return null;
}

/** Limpia lo escrito en el formulario (número con espacios o +51, titular con espacios de más). */
export function cleanYape(y: YapeSettings): YapeSettings {
  return { qrText: y.qrText.trim(), phone: cleanYapePhone(y.phone), holder: y.holder.replace(/\s+/g, ' ').trim() };
}

/** ¿Hay algo que mostrar al cobrar con Yape? */
export function yapeReady(y: YapeSettings | undefined): boolean {
  return !!y && (y.qrText !== '' || y.phone !== '');
}

/** Textos del panel de cobro con Yape. */
export function yapePanel(y: YapeSettings, amountText: string): { title: string; phone: string; holder: string; steps: string[] } {
  const steps = y.qrText
    ? ['Abre Yape y toca «Escanear QR».', `Yapea ${amountText}.`, 'Muestra la pantalla de «¡Yapeaste!» antes de irte.']
    : [`Yapea ${amountText} al número de arriba.`, 'Muestra la pantalla de «¡Yapeaste!» antes de irte.'];
  return { title: `Yapea ${amountText}`, phone: y.phone ? formatYapePhone(y.phone) : '', holder: y.holder, steps };
}

/** Aviso que acompaña al formulario en Configuración. */
export const YAPE_NOTICE =
  'Sube una foto o captura de tu QR de Yape (en Yape: «Mi QR» › descargar). La app lee el código y guarda solo su ' +
  'texto, no la foto; al cobrar con Yape lo muestra grande con el monto. Revisa que el titular sea el tuyo.';
