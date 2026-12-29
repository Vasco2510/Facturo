import { pinInput, PIN_HINT, PIN_LENGTH } from '../domain/pin';

/**
 * Casilla de PIN (bloque 246): solo números, como mucho 6, teclado numérico en el celular. Oculta salvo que la persona
 * marque «Ver PIN» (`show`), nunca sola.
 */
export function PinField({
  value,
  onChange,
  label,
  show,
  autoFocus,
  isNew,
  id,
}: {
  value: string;
  onChange: (pin: string) => void;
  label: string;
  show: boolean;
  autoFocus?: boolean;
  /** PIN nuevo (crear o cambiar): ayuda al gestor de contraseñas a no rellenarlo. */
  isNew?: boolean;
  id?: string;
}) {
  // Bloque 210: etiqueta visible encima (antes solo el placeholder, que desaparece al escribir); dígitos grandes y
  // espaciados para leerlos con «Ver PIN».
  return (
    <label className="pin-field">
      <span className="pin-field-label">{label}</span>
    <input
      id={id}
      // eslint-disable-next-line jsx-a11y/no-autofocus -- en la pantalla de ingreso lo primero es escribir el PIN
      autoFocus={autoFocus}
      type={show ? 'text' : 'password'}
      inputMode="numeric"
      pattern="[0-9]*"
      autoComplete={isNew ? 'new-password' : 'off'}
      maxLength={PIN_LENGTH}
      placeholder={'·'.repeat(PIN_LENGTH)}
      title={PIN_HINT}
      aria-describedby={id ? `${id}-ayuda` : undefined}
      value={value}
      onChange={(e) => onChange(pinInput(e.target.value))}
    />
    </label>
  );
}

/** Casilla «Ver PIN» / «Ver contraseña»: apagada al empezar; solo la prende quien escribe. */
export function ShowSecret({ checked, onChange, label = 'Ver PIN' }: { checked: boolean; onChange: (v: boolean) => void; label?: string }) {
  return (
    <label className="show-secret">
      <input type="checkbox" checked={checked} onChange={(e) => onChange(e.target.checked)} /> {label}
    </label>
  );
}
