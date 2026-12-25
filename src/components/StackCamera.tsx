import type { ReactNode } from 'react';
import { CameraScanner } from '../scanner/CameraScanner';
import { formatPEN } from '../domain/money';
import { SCAN_STATUS_LABEL, scanLogSummary, type ScanLogItem } from '../domain/scanScreen';
import { scanCountLabel, type ScanEntry } from '../domain/stackScan';
import type { CartLine } from '../domain/types';
import { LastQtyStepper } from './LastQtyStepper';
import { Ico } from './Ico';

interface Props {
  /** Resumen en vivo del carrito («3 productos · S/ 12.50»). */
  summary: string;
  /** Lecturas de esta cámara que sumaron al carrito (la más nueva al final): para «Deshacer el último». */
  stack: readonly ScanEntry[];
  /** Bloque 223: todo lo leído, también lo no registrado y las consultas (la más nueva primero). */
  log?: readonly ScanLogItem[];
  /** Último mensaje de la Caja (lo que se sumó o el error). */
  message: { text: string; kind: 'ok' | 'error' } | null;
  /** Código repetido esperando confirmación. */
  repeat: string | null;
  onCode: (code: string) => void;
  onRepeat: (code: string) => void;
  onConfirmRepeat: () => void;
  onDismissRepeat: () => void;
  onUndo: () => void;
  /** Bloque 222: el último leído (si se cuenta por unidades) para subir su cantidad sin volver a escanear. */
  lastLine?: CartLine | null;
  onSetQty?: (productId: string, quantity: number) => void;
  /** Bloque 223: Vender (suma al carrito) o Consultar (solo precio). Sin `onMode` no se muestra el cambio. */
  mode?: 'vender' | 'consultar';
  onMode?: (mode: 'vender' | 'consultar') => void;
  /** Registrar un código que no está (solo si el usuario puede). */
  onRegister?: (code: string) => void;
  /** Bloque 240: descartar un código no registrado leído por casualidad (papelera roja «Desechar»). */
  onDiscard?: (code: string) => void;
  /** Debajo del mensaje: precio en otras tiendas del código no registrado (bloque 232). */
  extra?: ReactNode;
  onClose: () => void;
  /** Cobrar sin cerrar a mano la cámara (solo si el usuario puede vender y hay algo). */
  onPay?: () => void;
}

/**
 * Pantalla Escanear (bloques 120 y 223): arriba una franja de cámara de a lo más el 20 % del alto; debajo el total en
 * vivo, Vender/Consultar, la cantidad del último leído y la lista de lecturas en letra pequeña (nombre, precio,
 * agregado / no registrado con «Registrar»); abajo «Deshacer el último», «Cobrar» y «Listo». Lectura continua: cada
 * código pita y se suma; el mismo código seguido dentro de 1.5 s no se suma: se pregunta «¿Sumar otro igual?».
 */
export function StackCamera({ summary, stack, log = [], message, extra, repeat, onCode, onRepeat, onConfirmRepeat, onDismissRepeat, onUndo, lastLine, onSetQty, mode = 'vender', onMode, onRegister, onDiscard, onClose, onPay }: Props) {
  const last = stack[stack.length - 1];
  return (
    <div className="stack-camera scan-screen" role="dialog" aria-modal="true" aria-label="Cámara: escanea los productos uno tras otro">
      <CameraScanner strip onCode={onCode} onRepeat={onRepeat} />
      <div className="stack-camera-top">
        <strong className="stack-camera-total" aria-live="polite">{summary}</strong>
        <small>{log.length ? scanLogSummary(log) : scanCountLabel(stack)}</small>
      </div>
      {onMode && (
        <div className="methods scan-modes" role="radiogroup" aria-label="Qué hacer con lo que leo">
          {(['vender', 'consultar'] as const).map((m) => (
            <button key={m} type="button" role="radio" aria-checked={mode === m} className={mode === m ? 'selected' : ''} onClick={() => onMode(m)}>
              {m === 'vender' ? 'Vender' : 'Consultar precio'}
            </button>
          ))}
        </div>
      )}
      {repeat ? (
        <div className="stack-camera-repeat" role="alert">
          <span>Leíste el mismo código otra vez. ¿Lleva otro igual?</span>
          <button type="button" className="primary" onClick={onConfirmRepeat}>Sumar otro</button>
          <button type="button" onClick={onDismissRepeat}>No</button>
        </div>
      ) : (
        <>
          {message && <p className={`scan-message ${message.kind === 'error' ? 'error' : 'ok'}`} aria-live="polite">{message.text}</p>}
          {extra}
          {lastLine && onSetQty && mode === 'vender' && <LastQtyStepper compact line={lastLine} onSet={(q) => onSetQty(lastLine.productId, q)} />}
        </>
      )}
      <ol className="scan-log" aria-label="Lo leído">
        {log.map((i) => (
          <li key={i.key} className={`scan-log-item ${i.status}`}>
            <span className="scan-log-name">{i.name ?? `Código ${i.code}`}</span>
            <span className="scan-log-meta">
              {i.priceCents != null && <span>{formatPEN(i.priceCents)}</span>}
              {i.status === 'registrado' && i.quantity != null && i.quantity !== 1 && <span>× {i.quantity}</span>}
              <span className="scan-log-status">{SCAN_STATUS_LABEL[i.status]}</span>
              {i.status === 'no-registrado' && onRegister && (
                <button type="button" className="link" onClick={() => onRegister(i.code)}>Registrar</button>
              )}
              {i.status === 'no-registrado' && onDiscard && (
                <button type="button" className="discard" onClick={() => onDiscard(i.code)} aria-label={`Desechar el código ${i.code}`} title="No registrar: se leyó por casualidad">
                  <Ico name="papelera" /> Desechar
                </button>
              )}
            </span>
          </li>
        ))}
      </ol>
      <div className="stack-camera-bottom">
        <div className="stack-camera-actions">
          <button type="button" onClick={onUndo} disabled={!last} title={last ? `Quitar ${last.name}` : undefined}>
            ↶ Deshacer el último
          </button>
          {onPay && <button type="button" className="primary" onClick={onPay}>Cobrar</button>}
          <button type="button" onClick={onClose}>Listo</button>
        </div>
      </div>
    </div>
  );
}
