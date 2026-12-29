import { FACTURO_BRAND, FACTURO_MARK, MADE_WITH } from '../domain/brand';

/**
 * Marca de Facturo (bloque 206): isotipo + nombre en Manrope 800 (fuente servida por la app, funciona sin internet;
 * su hoja se importa en main.tsx y diseno.tsx).
 * Solo en la puerta de la nube (entrar / crear la cuenta) y en la firma; la marca del negocio no cambia.
 */
export function FacturoMark({ size = 40 }: { size?: number }) {
  const m = FACTURO_MARK;
  return (
    <svg className="facturo-mark" width={size} height={size} viewBox={m.viewBox} aria-hidden="true" focusable="false">
      <rect width="64" height="64" rx={m.square.rx} fill={m.square.fill} />
      <path d={m.receipt.d} fill={m.receipt.fill} />
      <path d={m.letter.d} fill={m.letter.fill} />
    </svg>
  );
}

/** Logotipo completo: isotipo, nombre y, si se pide, el lema. */
export function FacturoLogo({ tagline = false }: { tagline?: boolean }) {
  return (
    <div className="facturo-logo">
      <FacturoMark />
      <span className="facturo-logo-text">
        <span className="facturo-name">{FACTURO_BRAND.name}</span>
        {tagline && <span className="facturo-tagline">{FACTURO_BRAND.tagline}</span>}
      </span>
    </div>
  );
}

/** Firma discreta al pie: «Hecho con Facturo». */
export function MadeWithFacturo() {
  return (
    <p className="made-with">
      <FacturoMark size={16} />
      <span>{MADE_WITH}</span>
    </p>
  );
}
