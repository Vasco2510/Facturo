import { useState } from 'react';
import { safeStorage } from '../../data/aiClient';
import { clearRemembered, readRememberHours, REMEMBER_CHOICES, rememberLabel, writeRememberHours, type RememberHours } from '../../domain/rememberedSession';

/**
 * Equipo › Configuración › Mantener la sesión (bloque 221): cuánto tiempo sin usar la app sigue abierta la sesión en
 * ESTE equipo, para no escribir el PIN cada vez que se cierra el navegador.
 */
export function RememberSessionSettings() {
  const [hours, setHours] = useState<RememberHours>(() => readRememberHours(safeStorage()));
  function choose(next: RememberHours) {
    const store = safeStorage();
    writeRememberHours(store, next);
    if (next === 0 && store) clearRemembered(store); // desde ahora solo la pestaña
    setHours(next);
  }
  return (
    <section className="card" aria-label="Mantener la sesión">
      <h2>Mantener la sesión en este equipo</h2>
      <p className="muted">
        Si cierras la app o el navegador, al volver entras directo y en la misma pantalla, sin escribir tu PIN, mientras no
        pase este tiempo sin usarla. «Bloquear» o «Cambiar de usuario» siempre la cierran. En un celular que usan varias
        personas, elige un tiempo corto.
      </p>
      <label className="field">
        <span>Cerrar la sesión después de</span>
        <select value={hours} onChange={(e) => choose(Number(e.target.value) as RememberHours)}>
          {REMEMBER_CHOICES.map((h) => (
            <option key={h} value={h}>{h === 0 ? rememberLabel(h) : `${rememberLabel(h)} sin usarla`}</option>
          ))}
        </select>
      </label>
    </section>
  );
}
