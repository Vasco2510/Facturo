import { useState } from 'react';
import { safeStorage } from '../../data/aiClient';
import { readScanSound, SCAN_SOUNDS, writeScanSound, type ScanSound } from '../../scanner/beep';
import { scanFeedback } from '../../scanner/feedback';

/**
 * Equipo › Configuración › Sonido al escanear (bloques 191 y 220): qué suena en este equipo al leer un código.
 * Al elegir uno se escucha, para que la persona sepa qué eligió (Nielsen: visibilidad del estado).
 */
export function ScanSoundSettings() {
  const [sound, setSound] = useState<ScanSound>(() => readScanSound(safeStorage()));
  function choose(next: ScanSound) {
    writeScanSound(safeStorage(), next);
    setSound(next);
    if (next !== 'off') scanFeedback(true);
  }
  return (
    <section className="card" aria-label="Sonido al escanear">
      <h2>Sonido al escanear</h2>
      <p className="muted">
        Suena cada vez que se lee bien un código, y dos tonos graves si no se pudo usar. Solo en este equipo; la vibración
        del celular queda aunque elijas «Sin sonido».
      </p>
      <div className="methods" role="radiogroup" aria-label="Sonido al leer un código">
        {SCAN_SOUNDS.map((s) => (
          <button key={s.id} type="button" role="radio" aria-checked={sound === s.id} className={sound === s.id ? 'selected' : ''} title={s.help} onClick={() => choose(s.id)}>
            {s.label}
          </button>
        ))}
      </div>
      <p className="muted">{SCAN_SOUNDS.find((s) => s.id === sound)?.help}</p>
      <div className="row">
        <button type="button" onClick={() => scanFeedback(true)}>Probar: código leído</button>
        <button type="button" onClick={() => scanFeedback(false)}>Probar: código con problema</button>
      </div>
    </section>
  );
}
