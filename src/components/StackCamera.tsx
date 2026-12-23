import { CameraScanner } from '../scanner/CameraScanner';
import { scanCountLabel, type ScanEntry } from '../domain/stackScan';
import type { CartLine } from '../domain/types';
import { LastQtyStepper } from './LastQtyStepper';

interface Props {
  /** Resumen en vivo del carrito («3 productos · S/ 12.50»). */
  summary: string;
  /** Lecturas de esta cámara (la más nueva al final). */
  stack: readonly ScanEntry[];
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
  onClose: () => void;
  /** Cobrar sin cerrar a mano la cámara (solo si el usuario puede vender y hay algo). */
  onPay?: () => void;
}

/**
 * Cámara a pantalla completa que sigue escaneando (bloque 120): cada código suma al carrito con pitido y
 * vibración; arriba el contador y el total en vivo; abajo «Deshacer el último» y «Listo». El mismo código
 * seguido dentro de 1.5 s no se suma: se pregunta «¿Sumar otro igual?».
 */
export function StackCamera({ summary, stack, message, repeat, onCode, onRepeat, onConfirmRepeat, onDismissRepeat, onUndo, lastLine, onSetQty, onClose, onPay }: Props) {
  const last = stack[stack.length - 1];
  return (
    <div className="stack-camera" role="dialog" aria-modal="true" aria-label="Cámara: escanea los productos uno tras otro">
      <div className="stack-camera-top">
        <strong className="stack-camera-total" aria-live="polite">{summary}</strong>
        <small>{scanCountLabel(stack)}</small>
      </div>
      <CameraScanner fullScreen onCode={onCode} onRepeat={onRepeat} />
      <div className="stack-camera-bottom">
        {repeat ? (
          <div className="stack-camera-repeat" role="alert">
            <span>Leíste el mismo código otra vez. ¿Lleva otro igual?</span>
            <button type="button" className="primary" onClick={onConfirmRepeat}>Sumar otro</button>
            <button type="button" onClick={onDismissRepeat}>No</button>
          </div>
        ) : (
          message && <p className={message.kind === 'error' ? 'error' : 'ok'} aria-live="polite">{message.text}</p>
        )}
        {lastLine && onSetQty && !repeat && <LastQtyStepper compact line={lastLine} onSet={(q) => onSetQty(lastLine.productId, q)} />}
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
