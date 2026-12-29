// Política de licencias de los paquetes npm (bloque 196, docs/PAQUETES.md).
// Lógica pura: recibe el contenido de package-lock.json y dice qué paquete tiene una licencia que no se acepta.

/** Licencias que se aceptan sin condiciones. */
export const ALLOWED_LICENSES = [
  'MIT', 'ISC', 'BSD-2-Clause', 'BSD-3-Clause', '0BSD', 'Apache-2.0', 'Unlicense', 'CC0-1.0', 'BlueOak-1.0.0', 'Python-2.0',
] as const;

/** Licencias aceptadas con una condición que hay que respetar. */
export const CONDITIONAL_LICENSES: Readonly<Record<string, string>> = {
  'MPL-2.0': 'se usa sin modificar sus archivos (copyleft por archivo)',
  'CC-BY-4.0': 'datos con atribución (por ejemplo caniuse-lite)',
  'CC-BY-3.0': 'datos con atribución',
  // Bloque 206: la fuente de la marca Facturo (@fontsource/manrope). Se incrusta en la app; la fuente no se vende sola
  // y su aviso de licencia viaja con el paquete.
  'OFL-1.1': 'fuentes incrustadas en la app, sin venderlas solas y con su aviso de licencia',
};

/**
 * Binarios de libvips (LGPL-3.0) que trae `sharp`, dependencia de miniflare → wrangler (bloque 238). Solo corren en la
 * máquina de desarrollo para simular el Worker: nunca llegan al celular ni al Worker publicado, se usan sin modificar
 * y enlazados dinámicamente. La prueba exige que sigan siendo `dev`.
 */
export const SHARP_LIBVIPS_REASON = 'libvips (LGPL) de sharp, solo en desarrollo vía wrangler/miniflare; no se distribuye';
const SHARP_BINARIES = [
  'sharp-libvips-darwin-arm64', 'sharp-libvips-darwin-x64', 'sharp-libvips-linux-arm', 'sharp-libvips-linux-arm64',
  'sharp-libvips-linux-ppc64', 'sharp-libvips-linux-riscv64', 'sharp-libvips-linux-s390x', 'sharp-libvips-linux-x64',
  'sharp-libvips-linuxmusl-arm64', 'sharp-libvips-linuxmusl-x64', 'sharp-wasm32', 'sharp-win32-arm64', 'sharp-win32-ia32',
  'sharp-win32-x64',
];

/** Paquetes concretos aceptados fuera de la regla, con su motivo. Todos deben ser de desarrollo. */
export const LICENSE_EXCEPTIONS: Readonly<Record<string, string>> = Object.fromEntries(
  SHARP_BINARIES.map((b) => [`@img/${b}`, SHARP_LIBVIPS_REASON]),
);

export type LicenseVerdict = 'permitida' | 'condicion' | 'prohibida' | 'sin-licencia';

export interface PackageLicense {
  /** Nombre del paquete (sin `node_modules/`). */
  name: string;
  version: string;
  license: string;
  verdict: LicenseVerdict;
  dev: boolean;
  /** Condición o motivo de la excepción. */
  note?: string;
}

interface LockEntry { version?: string; license?: string | { type?: string }; dev?: boolean; link?: boolean }
interface LockFile { packages?: Record<string, LockEntry> }

const allowed = new Set<string>(ALLOWED_LICENSES);

function verdictOfId(id: string): LicenseVerdict {
  if (allowed.has(id)) return 'permitida';
  if (id in CONDITIONAL_LICENSES) return 'condicion';
  return 'prohibida';
}

const RANK: Record<LicenseVerdict, number> = { permitida: 0, condicion: 1, prohibida: 2, 'sin-licencia': 3 };

/**
 * Clasifica una expresión SPDX: `A OR B` vale lo mejor de sus partes (se elige la licencia), `A AND B` lo peor
 * (se cumplen las dos). Acepta paréntesis y `WITH` (la excepción no cambia el veredicto).
 */
export function licenseVerdict(expression: string | undefined | null): LicenseVerdict {
  const text = (expression ?? '').trim();
  if (!text || /^(UNLICENSED|SEE LICENSE IN)/i.test(text)) return 'sin-licencia';
  const tokens = text.replace(/[()]/g, (m) => ` ${m} `).split(/\s+/).filter(Boolean);
  let pos = 0;
  const parseAtom = (): LicenseVerdict => {
    const tok = tokens[pos++];
    if (tok === '(') {
      const v = parseOr();
      pos++; // ')'
      return v;
    }
    const v = verdictOfId((tok ?? '').replace(/\+$/, ''));
    if (tokens[pos]?.toUpperCase() === 'WITH') pos += 2; // la excepción («WITH x») no cambia el veredicto
    return v;
  };
  const parseAnd = (): LicenseVerdict => {
    let v = parseAtom();
    while (tokens[pos]?.toUpperCase() === 'AND') { pos++; const w = parseAtom(); if (RANK[w] > RANK[v]) v = w; }
    return v;
  };
  const parseOr = (): LicenseVerdict => {
    let v = parseAnd();
    while (tokens[pos]?.toUpperCase() === 'OR') { pos++; const w = parseAnd(); if (RANK[w] < RANK[v]) v = w; }
    return v;
  };
  return parseOr();
}

function licenseText(l: LockEntry['license']): string {
  if (!l) return '';
  return typeof l === 'string' ? l : l.type ?? '';
}

/** Recorre package-lock.json (lockfileVersion 2 o 3) y clasifica cada paquete instalado. */
export function lockLicenses(lock: LockFile): PackageLicense[] {
  const out: PackageLicense[] = [];
  for (const [path, entry] of Object.entries(lock.packages ?? {})) {
    if (!path || entry.link) continue; // la raíz es Facturo (UNLICENSED a propósito)
    const name = path.slice(path.lastIndexOf('node_modules/') + 'node_modules/'.length);
    const license = licenseText(entry.license);
    let verdict = licenseVerdict(license);
    let note: string | undefined;
    if (name in LICENSE_EXCEPTIONS) { verdict = 'permitida'; note = LICENSE_EXCEPTIONS[name]; }
    else if (verdict === 'condicion') {
      const ids = license.replace(/[()]/g, ' ').split(/\s+/).filter((id) => id in CONDITIONAL_LICENSES);
      note = ids.map((id) => `${id}: ${CONDITIONAL_LICENSES[id]}`).join('; ');
    }
    out.push({ name, version: entry.version ?? '', license, verdict, dev: entry.dev === true, ...(note ? { note } : {}) });
  }
  return out.sort((a, b) => a.name.localeCompare(b.name));
}

/** Los paquetes que no pasan la política (prohibidos o sin licencia). */
export function licenseProblems(lock: LockFile): PackageLicense[] {
  return lockLicenses(lock).filter((p) => p.verdict === 'prohibida' || p.verdict === 'sin-licencia');
}

/** Resumen legible para la consola y PROGRESS. */
export function licenseSummary(list: PackageLicense[]): string {
  const count = (v: LicenseVerdict) => list.filter((p) => p.verdict === v).length;
  return `${list.length} paquetes: ${count('permitida')} permitidas, ${count('condicion')} con condición, `
    + `${count('prohibida')} prohibidas, ${count('sin-licencia')} sin licencia`;
}
