import { EncodeHintType, QRCodeDecoderErrorCorrectionLevel, QRCodeEncoder } from '@zxing/library';

/**
 * Código QR con el codificador de zxing, que la app ya trae para la cámara (bloque 249): sin paquetes nuevos. Se carga
 * con `import()` desde la pantalla de la boleta, así la caja no lo descarga hasta cobrar.
 */

export type QrLevel = 'L' | 'M' | 'Q' | 'H';
/** Margen blanco obligatorio alrededor del QR, en módulos. */
export const QR_QUIET = 4;

/** Matriz del QR: true = módulo oscuro. */
export function qrMatrix(text: string, level: QrLevel = 'M'): boolean[][] {
  const hints = new Map<EncodeHintType, unknown>([[EncodeHintType.CHARACTER_SET, 'UTF-8']]);
  const m = QRCodeEncoder.encode(text, QRCodeDecoderErrorCorrectionLevel.fromString(level), hints).getMatrix();
  const out: boolean[][] = [];
  for (let y = 0; y < m.getHeight(); y++) {
    const row: boolean[] = [];
    for (let x = 0; x < m.getWidth(); x++) row.push(m.get(x, y) === 1);
    out.push(row);
  }
  return out;
}

/** Trazo SVG de los módulos oscuros (corridas horizontales juntas), ya corrido por el margen. */
export function qrSvgPath(matrix: boolean[][], quiet = QR_QUIET): string {
  const parts: string[] = [];
  matrix.forEach((row, y) => {
    let x = 0;
    while (x < row.length) {
      if (!row[x]) {
        x++;
        continue;
      }
      const start = x;
      while (x < row.length && row[x]) x++;
      parts.push(`M${start + quiet} ${y + quiet}h${x - start}v1h-${x - start}z`);
    }
  });
  return parts.join('');
}
