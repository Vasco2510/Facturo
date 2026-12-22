import { useState } from 'react';
import { safeStorage } from '../../data/aiClient';
import { readScanSound, writeScanSound } from '../../scanner/beep';
import { scanFeedback } from '../../scanner/feedback';

/** Equipo › Configuración › Sonido al escanear (bloque 191): el pitido de caja, encendido o apagado en este equipo. */
export function ScanSoundSettings() {
  const [on, setOn] = useState(() => readScanSound(safeStorage()));
  function toggle(next: boolean) {
    writeScanSound(safeStorage(), next);
    setOn(next);
    if (next) scanFeedback(true);
  }
  return (
    <section className="card" aria-label="Sonido al escanear">
      <h2>Sonido al escanear</h2>
      <p className="muted">
        Un pitido como el de la caja del supermercado cada vez que se lee bien un código, y dos tonos graves si no se
        pudo usar. Solo en este equipo; la vibración del celular queda aunque lo apagues.
      </p>
      <label className="row">
        <input type="checkbox" checked={on} onChange={(e) => toggle(e.target.checked)} /> Pitar al leer un código
      </label>
      <div className="row">
        <button type="button" onClick={() => scanFeedback(true)}>Probar: código leído</button>
        <button type="button" onClick={() => scanFeedback(false)}>Probar: código con problema</button>
      </div>
    </section>
  );
}
