import { forwardRef, useState } from 'react';
import { normalizeBarcode } from '../domain/barcode';
import { useScanTarget } from './ScannerContext';

/**
 * Campo siempre enfocado para lectores USB/Bluetooth: el lector "escribe" el código
 * y termina con Enter. También sirve para digitar el código a mano.
 * Acepta "3*775..." para sumar 3 unidades de una vez.
 * Bloque 268: mientras está en pantalla también recibe el lector aunque el foco esté en otro lado (`useScanTarget`).
 */
export const ScanInput = forwardRef<HTMLInputElement, { onCode: (code: string, qty?: number) => void }>(function ScanInput({ onCode }, ref) {
  const [value, setValue] = useState('');
  useScanTarget((code) => {
    const c = normalizeBarcode(code);
    if (c) onCode(c);
  });
  return (
    <form
      className="scan-input"
      onSubmit={(e) => {
        e.preventDefault();
        const m = /^(\d+)\s*[*xX]\s*(.+)$/.exec(value.trim());
        const qty = m ? Number(m[1]) : undefined;
        const code = normalizeBarcode(m ? m[2] : value);
        if (code) onCode(code, qty);
        setValue('');
      }}
    >
      <input
        ref={ref}
        autoFocus
        inputMode="numeric"
        autoComplete="off"
        placeholder="Escanea o escribe el código y Enter (3*código = 3 unidades)"
        value={value}
        onChange={(e) => setValue(e.target.value)}
        aria-label="Código de barras"
        data-scan-field
      />
      <button type="submit">Agregar</button>
    </form>
  );
});
