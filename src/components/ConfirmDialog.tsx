import { useEffect, useRef } from 'react';
import { useBackClose } from '../session/backStack';

/**
 * Confirmación al centro de la pantalla (bloque 240): una pregunta corta en letra de 16 px y dos botones grandes.
 * «No» queda enfocado para que un Enter por accidente (el del lector USB) no confirme. Escape y «atrás» cancelan.
 */
export function ConfirmDialog({
  question,
  confirmLabel,
  danger = false,
  onConfirm,
  onCancel,
}: {
  question: string;
  confirmLabel: string;
  danger?: boolean;
  onConfirm: () => void;
  onCancel: () => void;
}) {
  const noRef = useRef<HTMLButtonElement>(null);
  const cancelRef = useRef(onCancel);
  cancelRef.current = onCancel;
  useBackClose(true, onCancel);
  useEffect(() => {
    noRef.current?.focus();
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        cancelRef.current();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);
  return (
    <div className="confirm-scrim" onClick={onCancel}>
      <div className="confirm-dialog" role="alertdialog" aria-modal="true" aria-labelledby="confirm-question" onClick={(e) => e.stopPropagation()}>
        <p id="confirm-question">{question}</p>
        <div className="confirm-actions">
          <button ref={noRef} type="button" onClick={onCancel}>No</button>
          <button type="button" className={danger ? 'danger' : 'primary'} onClick={onConfirm}>{confirmLabel}</button>
        </div>
      </div>
    </div>
  );
}
