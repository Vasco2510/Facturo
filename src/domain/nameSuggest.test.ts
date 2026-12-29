import { describe, expect, it } from 'vitest';
import type { CatalogBaseItem } from './catalogBase';
import {
  applyNameCandidate,
  buildNameIndex,
  candidateFromCatalog,
  candidateFromPantry,
  candidateText,
  searchNames,
  shortName,
} from './nameSuggest';
import { PANTRY_TEMPLATE } from './pantryTemplate';
import { initialRegisterState, scanCode, skipDictation, withoutCode } from './productRegister';

const item = (id: string, name: string, extra: Partial<CatalogBaseItem> = {}): CatalogBaseItem => ({
  id, source: 'mercado', sourceId: id, name, unit: 'und', igv: 'gravado', perishable: false, edited: false, hidden: false, updatedAt: '2026-12-27T00:00:00Z', category: 'Licores', ...extra,
});

const CATALOG = [
  item('1', 'Pisco QUEIROLO Quebranta Botella 750ml', { brand: 'Santiago Queirolo', content: '750 ml', barcode: '7750885000016' }),
  item('2', 'Pisco Quebranta TACAMA Botella 700ml', { brand: 'Tacama', content: '700 ml' }),
  item('3', 'Cerveza PILSEN CALLAO Lata 355ml', { brand: 'Pilsen Callao', content: '355 ml' }),
  item('4', 'Vino Tinto TABERNERO Borgoña Botella 750ml', { brand: 'Tabernero', content: '750 ml' }),
  item('5', 'Ron oculto', { hidden: true }),
];
const index = buildNameIndex(CATALOG.map((i) => candidateFromCatalog(i, 'Supermercados del Perú')).filter((c) => c !== null));

describe('nombre corto de una ficha', () => {
  it('sin la marca, el tamaño ni el envase, y sin mayúsculas sostenidas', () => {
    expect(shortName('Pisco QUEIROLO Quebranta Botella 750ml', 'Santiago Queirolo')).toBe('Pisco Quebranta');
    expect(shortName('Cerveza PILSEN CALLAO Lata 355ml', 'Pilsen Callao')).toBe('Cerveza');
    expect(shortName('Vino Tinto TABERNERO Borgoña Botella 750ml', 'Tabernero')).toBe('Vino Tinto Borgoña');
    expect(shortName('Cerveza IPA Lata 473ml')).toBe('Cerveza IPA');
    expect(shortName('Queirolo', 'Queirolo')).toBe('Queirolo');
  });
});

describe('buscar a media palabra', () => {
  it('cada palabra escrita es el comienzo de alguna palabra, en cualquier orden', () => {
    expect(searchNames(index, 'pis').map((c) => c.key)).toEqual(['cb:2', 'cb:1']);
    expect(searchNames(index, 'queir pis').map((c) => candidateText(c))).toEqual(['Pisco Quebranta · Santiago Queirolo · 750 ml']);
    expect(searchNames(index, 'tab borg')[0].name).toBe('Vino Tinto Borgoña');
    expect(searchNames(index, 'pilsen 355')[0].key).toBe('cb:3');
    expect(searchNames(index, 'pilsen 355 ml')[0].key).toBe('cb:3');
  });

  it('poco texto, nada que calce, ocultas y ya registradas no se proponen', () => {
    expect(searchNames(index, 'p')).toEqual([]);
    expect(searchNames(index, 'whisky')).toEqual([]);
    expect(searchNames(index, 'ron')).toEqual([]);
    const exclude = new Set(['pisco quebranta tacama 700 ml']);
    expect(searchNames(index, 'pisco', { exclude }).map((c) => c.key)).toEqual(['cb:1']);
    expect(searchNames(index, 'pisco', { limit: 1 })).toHaveLength(1);
  });

  it('la plantilla de bodega también sugiere, y lo repetido queda una vez', () => {
    const inca = PANTRY_TEMPLATE.find((p) => p.brand === 'Inca Kola')!;
    const both = buildNameIndex([candidateFromPantry(inca), candidateFromPantry(inca)]);
    expect(both.items).toHaveLength(1);
    expect(searchNames(both, 'inca ko')[0]).toMatchObject({ name: inca.name, brand: 'Inca Kola', from: 'Plantilla de bodega' });
  });
});

describe('elegir una sugerencia en Registrar', () => {
  const cand = searchNames(index, 'queir pis')[0];

  it('llena nombre, marca, contenido y categoría; con código interno propone el EAN de la ficha', () => {
    const s = applyNameCandidate(skipDictation(withoutCode(initialRegisterState(), [])), cand);
    expect(s.form).toMatchObject({ name: 'Pisco Quebranta', brand: 'Santiago Queirolo', content: '750 ml', category: 'Licores', unit: 'und' });
    expect(s.marks.name).toBe('media');
    expect(s.barcode).toBe('7750885000016');
    expect(s.codeSource).toBe('escaneo');
    expect(s.warnings.at(-1)).toContain('confírmalo pasando el lector');
  });

  it('con un código ya escaneado no lo cambia', () => {
    const scanned = skipDictation(scanCode(initialRegisterState(), '7751234567893', [], []));
    const s = applyNameCandidate(scanned, cand);
    expect(s.barcode).toBe('7751234567893');
    expect(s.warnings).toEqual(scanned.warnings);
  });
});
