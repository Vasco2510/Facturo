import { boletaFileName, boletaPaper, type Boleta, type PaperRow } from '../domain/boleta';
import { qrMatrix, QR_QUIET } from '../domain/qr';

/**
 * La boleta como imagen JPG (bloque 249), dibujada en un canvas con las mismas filas que el papel: sin paquetes, pesa
 * ~150 KB y se comparte por WhatsApp o se guarda en la galería. Ancho de un ticket de 80 mm a buena resolución.
 */

const WIDTH = 420; // px de diseño; se dibuja al doble
const SCALE = 2;
const PAD = 22;
const FONT = 'ui-monospace, Menlo, Consolas, monospace';
const SIZE = { small: 12, normal: 14, big: 18 } as const;
const QR_PX = 170;
const INK = '#000';
const STAMP = '#b00020';

type Op = { y: number; draw: (ctx: CanvasRenderingContext2D, y: number) => void };

function wrap(ctx: CanvasRenderingContext2D, text: string, max: number): string[] {
  const words = text.split(/\s+/);
  const out: string[] = [];
  let line = '';
  for (const w of words) {
    const next = line ? `${line} ${w}` : w;
    if (ctx.measureText(next).width <= max || !line) line = next;
    else {
      out.push(line);
      line = w;
    }
  }
  if (line) out.push(line);
  return out;
}

const fontOf = (r: { strong?: boolean; big?: boolean; small?: boolean }) => `${r.strong ? '700 ' : ''}${r.big ? SIZE.big : r.small ? SIZE.small : SIZE.normal}px ${FONT}`;

/** Calcula dónde va cada fila (necesita el contexto para medir el texto) y cuánto mide todo. */
function layout(ctx: CanvasRenderingContext2D, rows: PaperRow[]): { ops: Op[]; height: number } {
  const inner = WIDTH - PAD * 2;
  const ops: Op[] = [];
  let y = PAD;
  for (const r of rows) {
    if (r.kind === 'rule') {
      const at = y + 6;
      ops.push({ y: at, draw: (c, yy) => {
        c.setLineDash([4, 3]);
        c.strokeStyle = INK;
        c.beginPath();
        c.moveTo(PAD, yy);
        c.lineTo(WIDTH - PAD, yy);
        c.stroke();
        c.setLineDash([]);
      } });
      y += 12;
    } else if (r.kind === 'stamp') {
      const at = y;
      ops.push({ y: at, draw: (c, yy) => {
        c.strokeStyle = STAMP;
        c.lineWidth = 2;
        c.strokeRect(PAD, yy, inner, 30);
        c.fillStyle = STAMP;
        c.font = `700 ${SIZE.normal}px ${FONT}`;
        c.textAlign = 'center';
        c.fillText(r.text, WIDTH / 2, yy + 20);
        c.lineWidth = 1;
      } });
      y += 40;
    } else if (r.kind === 'qr') {
      const at = y + 6;
      const m = qrMatrix(r.text, 'M');
      ops.push({ y: at, draw: (c, yy) => {
        const n = m.length + QR_QUIET * 2;
        const cell = QR_PX / n;
        const x0 = (WIDTH - QR_PX) / 2;
        c.fillStyle = '#fff';
        c.fillRect(x0, yy, QR_PX, QR_PX);
        c.fillStyle = INK;
        m.forEach((row, my) => row.forEach((dark, mx) => dark && c.fillRect(x0 + (mx + QR_QUIET) * cell, yy + (my + QR_QUIET) * cell, Math.ceil(cell), Math.ceil(cell))));
      } });
      y += QR_PX + 12;
    } else if (r.kind === 'pair') {
      const size = r.big ? SIZE.big : SIZE.normal;
      const at = y + size;
      ops.push({ y: at, draw: (c, yy) => {
        c.font = fontOf(r);
        c.fillStyle = INK;
        c.textAlign = 'left';
        c.fillText(r.left, PAD, yy);
        c.textAlign = 'right';
        c.fillText(r.right, WIDTH - PAD, yy);
      } });
      y += size * 1.45;
    } else {
      ctx.font = fontOf(r);
      const size = r.big ? SIZE.big : r.small ? SIZE.small : SIZE.normal;
      for (const line of wrap(ctx, r.text, inner)) {
        const at = y + size;
        ops.push({ y: at, draw: (c, yy) => {
          c.font = fontOf(r);
          c.fillStyle = INK;
          c.textAlign = r.center ? 'center' : 'left';
          c.fillText(line, r.center ? WIDTH / 2 : PAD, yy);
        } });
        y += size * 1.45;
      }
    }
  }
  return { ops, height: Math.ceil(y + PAD) };
}

export async function boletaJpeg(b: Boleta): Promise<Blob> {
  const rows = boletaPaper(b);
  const probe = document.createElement('canvas').getContext('2d')!;
  probe.font = `${SIZE.normal}px ${FONT}`;
  const { ops, height } = layout(probe, rows);
  const canvas = document.createElement('canvas');
  canvas.width = WIDTH * SCALE;
  canvas.height = height * SCALE;
  const ctx = canvas.getContext('2d')!;
  ctx.scale(SCALE, SCALE);
  ctx.fillStyle = '#fff';
  ctx.fillRect(0, 0, WIDTH, height);
  if (b.test) {
    // Marca de agua en diagonal: la imagen suelta (sin la app) también dice que es de prueba.
    ctx.save();
    ctx.translate(WIDTH / 2, height / 2);
    ctx.rotate(-Math.PI / 5);
    ctx.fillStyle = 'rgba(176, 0, 32, 0.12)';
    ctx.font = `700 72px ${FONT}`;
    ctx.textAlign = 'center';
    for (let k = -3; k <= 3; k++) ctx.fillText('PRUEBA', 0, k * 160);
    ctx.restore();
  }
  for (const op of ops) op.draw(ctx, op.y);
  return new Promise((resolve, reject) => canvas.toBlob((blob) => (blob ? resolve(blob) : reject(new Error('No se pudo crear la imagen'))), 'image/jpeg', 0.9));
}

/** Comparte la imagen (WhatsApp, galería) si el equipo puede; si no, la descarga. */
export async function shareOrDownloadBoleta(b: Boleta): Promise<'compartida' | 'descargada'> {
  const blob = await boletaJpeg(b);
  const name = boletaFileName(b, 'jpg');
  const file = new File([blob], name, { type: 'image/jpeg' });
  const nav = navigator as Navigator & { canShare?: (d: { files: File[] }) => boolean };
  if (nav.canShare?.({ files: [file] }) && nav.share) {
    try {
      await nav.share({ files: [file], title: name });
      return 'compartida';
    } catch (e) {
      if ((e as Error).name === 'AbortError') return 'compartida';
    }
  }
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = name;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 10_000);
  return 'descargada';
}
