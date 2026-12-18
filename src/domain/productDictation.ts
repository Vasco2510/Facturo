/**
 * Del dictado a la ficha, sin IA (bloque 182). `parseProductDictation` lee lo que el dueño dice en voz alta (o lo que
 * devuelve el reconocimiento de voz de Chrome: sin puntuación, números a veces en cifras y a veces en palabras,
 * «punto»/«coma», «soles», «céntimos») y arma un borrador con cada campo y su confianza. `productFromDraft` convierte
 * el borrador en un alta normal (la misma validación de `resolveProductSave`). `codeFromScan` limpia lo que lee el
 * escáner o la cámara (EAN/UPC, QR con GS1 Digital Link u otro QR).
 *
 * Cómo funciona: el texto se pasa a minúsculas, se quitan las muletillas («eh», «este»), los números en palabras se
 * vuelven cifras y los montos de dinero se marcan con «¤». Luego cada campo busca sus palabras clave sobre una copia
 * sin tildes (`foldText`, misma longitud) y «consume» lo que entiende: lo duro (precio, costo, stock…) deja un
 * separador «|»; lo blando (marca, contenido, «a granel») solo deja espacios. El nombre es el primer trozo que queda.
 * Lo que no se entiende vuelve en `leftover` para que la pantalla lo muestre.
 */
import { isValidGS1 } from './barcode';
import { localDayKey } from './closing';
import { isValidDay } from './expiry';
import { formatPEN, parsePEN } from './money';
import { resolveProductSave, type ProductSaveInput } from './productSave';
import { foldText } from './search';
import type { Cents, Product, Unit } from './types';

export type Confidence = 'alta' | 'media' | 'baja';

export interface DraftField<T> {
  value: T;
  confidence: Confidence;
}

/** Contenido del envase en unidades base: mililitros, gramos o unidades del paquete. */
export interface DraftContent {
  amount: number;
  unit: 'ml' | 'g' | 'und';
  label: string; // «500 ml», «1.5 L», «250 g», «6 und»
}

export interface DraftCategory {
  name: string;
  isNew: boolean; // true = propuesta: no existe todavía en el catálogo
}

export interface DraftSupplier {
  id?: string;
  name: string;
  isNew: boolean;
}

export interface ProductDraft {
  /** El dictado ya limpio (minúsculas, números en cifras, «¤» delante de los montos). */
  text: string;
  name?: DraftField<string>;
  brand?: DraftField<string>;
  content?: DraftField<DraftContent>;
  unit: DraftField<Unit>;
  category?: DraftField<DraftCategory>;
  priceCents?: DraftField<Cents>;
  costCents?: DraftField<Cents>;
  stock?: DraftField<number>;
  minStock?: DraftField<number>;
  supplier?: DraftField<DraftSupplier>;
  /** Vencimiento del stock inicial, AAAA-MM-DD. */
  expiry?: DraftField<string>;
  note?: DraftField<string>;
  /** Trozos del dictado que no se entendieron. */
  leftover: string[];
  /** Avisos para revisar (costo mayor que el precio, fecha pasada, monto adivinado…). */
  warnings: string[];
}

export interface DictationContext {
  categories: readonly string[];
  suppliers: readonly { id: string; name: string }[];
  /** Marcas extra además de las conocidas (`KNOWN_BRANDS`). */
  brands?: readonly string[];
  /** Hoy (AAAA-MM-DD), para completar el año del vencimiento. Por defecto, el día local. */
  today?: string;
}

// ---------------------------------------------------------------------------------------------------------------
// Marcas y categorías conocidas de bodega peruana

/** Marcas frecuentes en bodegas del Perú, con la categoría que sugieren. */
export const KNOWN_BRANDS: readonly { name: string; category?: string }[] = [
  ...['Inca Kola', 'Coca-Cola', 'Pepsi', 'Sprite', 'Fanta', 'Guaraná', 'Concordia', 'Kola Real', 'Big Cola', 'Oro',
    'San Luis', 'San Mateo', 'Cielo', 'Socosani', 'Frugos', 'Pulp', 'Cifrut', 'Sporade', 'Gatorade', 'Powerade',
    'Red Bull', 'Volt', 'Seven Up'].map((name) => ({ name, category: 'Bebidas' })),
  ...['Pilsen', 'Cristal', 'Cusqueña', 'Corona', 'Tabernero', 'Cartavio', 'Pomalca', 'Santiago Queirolo']
    .map((name) => ({ name, category: 'Licores' })),
  ...['Gloria', 'Laive', 'Pura Vida', 'Ideal', 'Bonlé', 'Milkito', 'Danlac', 'Bella Holandesa']
    .map((name) => ({ name, category: 'Lácteos' })),
  ...['Costeño', 'Paisana', 'Faraón', 'Valle Norte', 'Primor', 'Cocinero', 'Ideal Cocina', 'Capri', 'Don Vittorio',
    'Lucchetti', 'Molitalia', 'Nicolini', 'Anita', 'Florida', 'Campomar','Alacena', 'Maggi', 'Ajinomoto',
    'Ajinomen', 'Kirma', 'Altomayo', 'Nescafé', 'Cafetal', 'McCormick', 'Blanca Flor', 'Bells', 'Dos Caballos',
    'Casa Grande', 'Emsal', 'Lobos', 'Pardos', 'Santa Catalina', 'Tondero', 'Negrita', 'Universal'].map((name) => ({ name, category: 'Abarrotes' })),
  ...['Field', 'Soda V', 'Casino', 'Morochas', 'Margarita', 'Oreo', 'Ritz', 'Glacitas', 'Picaras', 'Chomp',
    'Club Social', 'Tentación', 'Charada', 'Rellenitas', 'Coronita', 'San Jorge']
    .map((name) => ({ name, category: 'Galletas' })),
  ...['Sublime', 'Triángulo', 'Princesa', 'Cua Cua', 'Doña Pepa', 'Donofrio', 'Nestlé', 'Halls', 'Trident', 'Adams',
    'Ambrosoli', 'Arcor'].map((name) => ({ name, category: 'Golosinas' })),
  ...['Lay\'s', 'Doritos', 'Cheetos', 'Piqueo Snax', 'Karinto', 'Inka Chips', 'Cuates', 'Tor-tees', 'Chizitos']
    .map((name) => ({ name, category: 'Snacks' })),
  ...['Sapolio', 'Bolívar', 'Opal', 'Ariel', 'Ace', 'Patito', 'Clorox', 'Poett','Ayudín', 'Marsella']
    .map((name) => ({ name, category: 'Limpieza' })),
  ...['Colgate', 'Dento', 'Kolynos', 'Elite', 'Suave', 'Noble', 'Paracas', 'Protex', 'Camay', 'Rexona', 'Pantene',
    'Sedal', 'Head & Shoulders', 'Huggies', 'Babysec', 'Nosotras', 'Ladysoft', 'Gillette', 'Johnson\'s']
    .map((name) => ({ name, category: 'Cuidado personal' })),
  ...['Bimbo', 'Unión', 'Winter\'s', 'Todinno'].map((name) => ({ name, category: 'Panadería' })),
  ...['San Fernando', 'Otto Kunz', 'Braedt', 'La Segoviana', 'Razzeto'].map((name) => ({ name, category: 'Embutidos' })),
];

/** Palabras del nombre que sugieren una categoría (las de varias palabras primero). */
const CATEGORY_WORDS: readonly [string, string[]][] = [
  ['Snacks', ['papas fritas', 'papitas', 'chizito', 'chizitos', 'chifle', 'chifles', 'piqueo', 'canchita', 'tortee', 'tortees']],
  ['Cuidado personal', ['pasta dental', 'crema dental', 'papel higienico', 'toalla higienica', 'toallas higienicas', 'shampoo', 'champu', 'acondicionador', 'cepillo', 'desodorante', 'panal', 'panales', 'afeitar', 'jabon de tocador', 'colonia', 'talco']],
  ['Limpieza', ['jabon de ropa', 'jabon para ropa', 'bolsa de basura', 'bolsas de basura', 'detergente', 'lejia', 'lavavajilla', 'lavavajillas', 'desinfectante', 'limpiatodo', 'quitagrasa', 'escoba', 'trapeador', 'esponja', 'suavizante', 'ambientador']],
  ['Embutidos', ['hot dog', 'jamon', 'jamonada', 'salchicha', 'salchichas', 'chorizo', 'mortadela', 'tocino']],
  ['Licores', ['cerveza', 'cervezas', 'ron', 'vino', 'pisco', 'whisky', 'vodka', 'anisado', 'sangria', 'chicha de jora']],
  ['Bebidas', ['gaseosa', 'gaseosas', 'agua', 'jugo', 'refresco', 'nectar', 'energizante', 'rehidratante', 'chicha morada', 'te helado']],
  ['Lácteos', ['leche', 'yogur', 'yogurt', 'queso', 'mantequilla', 'margarina', 'manjar', 'manjarblanco']],
  ['Galletas', ['galleta', 'galletas', 'wafer', 'wafers', 'soda', 'vainilla']],
  ['Golosinas', ['chocolate', 'chocolates', 'caramelo', 'caramelos', 'chupetin', 'chupetines', 'chicle', 'chicles', 'gomitas', 'marshmallow', 'turron']],
  ['Panadería', ['pan', 'panes', 'keke', 'bizcocho', 'tostadas', 'paneton', 'empanada', 'alfajor', 'alfajores']],
  ['Frutas y verduras', ['papa', 'papas', 'cebolla', 'tomate', 'limon', 'limones', 'platano', 'platanos', 'manzana', 'naranja', 'zanahoria', 'ajo', 'camote', 'yuca', 'palta', 'choclo']],
  ['Abarrotes', ['arroz', 'azucar', 'aceite', 'fideo', 'fideos', 'tallarin', 'tallarines', 'spaghetti', 'menestra', 'menestras', 'lenteja', 'lentejas', 'frejol', 'frijol', 'frejoles', 'harina', 'sal', 'avena', 'atun', 'conserva', 'sardina', 'filete de atun', 'cafe', 'te', 'filtrante', 'infusion', 'mayonesa', 'ketchup', 'mostaza', 'salsa', 'sazonador', 'vinagre', 'huevo', 'huevos', 'quinua', 'sillao', 'pallares', 'garbanzo', 'polenta', 'gelatina', 'mazamorra', 'flan', 'cocoa', 'chuno']],
  ['Hogar', ['vela', 'velas', 'fosforo', 'fosforos', 'pila', 'pilas', 'foco', 'focos', 'encendedor', 'carbon', 'bolsa', 'bolsas', 'tapers']],
  ['Mascotas', ['comida para perro', 'comida para gato', 'croquetas']],
];

/** Las categorías que reconoce el dictado (las usa también la plantilla de bodega, bloque 155). */
export const KNOWN_CATEGORIES: readonly string[] = CATEGORY_WORDS.map(([name]) => name);

/** Otros nombres con los que el negocio puede llamar a la misma categoría. */
const CATEGORY_SYNONYMS: Record<string, string[]> = {
  'Abarrotes': ['abarrote', 'despensa', 'comestible', 'vivere', 'basico'],
  'Bebidas': ['gaseosa', 'refresco', 'bebidas sin alcohol'],
  'Lácteos': ['lacteo', 'leche', 'lacteos y derivados'],
  'Galletas': ['galleta', 'galletas y snacks'],
  'Golosinas': ['golosina', 'dulce', 'confiteria', 'caramelo'],
  'Snacks': ['snack', 'piqueo', 'bocadito'],
  'Limpieza': ['limpieza del hogar', 'detergente', 'articulos de limpieza'],
  'Cuidado personal': ['higiene', 'aseo', 'aseo personal', 'higiene personal', 'tocador', 'perfumeria'],
  'Licores': ['licor', 'cerveza', 'bebidas alcoholica', 'licoreria', 'trago'],
  'Embutidos': ['embutido', 'fiambre', 'carne'],
  'Panadería': ['pan', 'panaderia', 'panaderia y pasteleria'],
  'Frutas y verduras': ['verdura', 'fruta', 'verduleria'],
  'Hogar': ['bazar', 'varios'],
  'Mascotas': ['mascota'],
};

// ---------------------------------------------------------------------------------------------------------------
// Limpieza del texto y números en palabras

const FILLERS = new Set(['eh', 'este', 'pues', 'bueno', 'oye', 'pe', 'ok', 'okey', 'okay', 'aja', 'ah', 'osea', 'digamos', 'ya', 'listo', 'mira']);
const FILLER_PAIRS = [['o', 'sea'], ['a', 'ver'], ['por', 'favor'], ['ya', 'esta']];
const isFillerSound = (w: string) => /^(?:e+h+m*|e+m+|mm+h*|a+h+|e+)$/.test(w);

const UNITS: Record<string, number> = { cero: 0, uno: 1, un: 1, una: 1, primero: 1, dos: 2, tres: 3, cuatro: 4, cinco: 5, seis: 6, siete: 7, ocho: 8, nueve: 9 };
const TEENS: Record<string, number> = {
  diez: 10, once: 11, doce: 12, trece: 13, catorce: 14, quince: 15, dieciseis: 16, diecisiete: 17, dieciocho: 18,
  diecinueve: 19, veinte: 20, veintiuno: 21, veintiun: 21, veintiuna: 21, veintidos: 22, veintitres: 23,
  veinticuatro: 24, veinticinco: 25, veintiseis: 26, veintisiete: 27, veintiocho: 28, veintinueve: 29,
};
const TENS: Record<string, number> = { treinta: 30, cuarenta: 40, cincuenta: 50, sesenta: 60, setenta: 70, ochenta: 80, noventa: 90 };
const HUNDREDS: Record<string, number> = {
  cien: 100, ciento: 100, doscientos: 200, doscientas: 200, trescientos: 300, trescientas: 300, cuatrocientos: 400,
  cuatrocientas: 400, quinientos: 500, quinientas: 500, seiscientos: 600, seiscientas: 600, setecientos: 700,
  setecientas: 700, ochocientos: 800, ochocientas: 800, novecientos: 900, novecientas: 900,
};
/** «un»/«una» solo es el número 1 delante de estas palabras; si no, es un artículo («una galleta»). */
const ONE_BEFORE = new Set(['litro', 'litros', 'kilo', 'kilos', 'kilogramo', 'sol', 'docena', 'mil', 'unidad', 'galon', 'cuarto', 'gramo', 'mililitro']);
const isNumberWord = (w: string) => w in UNITS || w in TEENS || w in TENS || w in HUNDREDS || w === 'mil';

/** Lee una serie de números en palabras desde `i` («dos mil veintisiete», «ciento veinte», «treinta y cinco»). */
function readNumberWords(words: readonly string[], i: number): { value: number; end: number } | null {
  let total = 0;
  let cur = 0;
  let stage = 0; // 0 nada · 4 tras «mil» · 3 tras centenas · 2 tras decenas · 1 cerrado
  let any = false;
  let j = i;
  while (j < words.length) {
    const w = words[j];
    if (w === 'mil' && stage !== 4) {
      total += (cur || 1) * 1000;
      cur = 0;
      stage = 4;
    } else if (w in HUNDREDS && (stage === 0 || stage === 4)) {
      cur += HUNDREDS[w];
      stage = 3;
    } else if (w in TENS && (stage === 0 || stage === 3 || stage === 4)) {
      cur += TENS[w];
      stage = 2;
    } else if ((w in TEENS || w in UNITS) && (stage === 0 || stage === 3 || stage === 4)) {
      cur += TEENS[w] ?? UNITS[w];
      stage = 1;
    } else if (w === 'y' && stage === 2 && j + 1 < words.length && UNITS[words[j + 1]] > 0) {
      cur += UNITS[words[j + 1]];
      stage = 1;
      j += 2;
      any = true;
      continue;
    } else break;
    any = true;
    j++;
  }
  return any ? { value: total + cur, end: j } : null;
}

/** Pasa el dictado a un texto uniforme: minúsculas, sin muletillas, números en cifras y montos con «¤». */
export function normalizeDictation(text: string): string {
  let s = text.normalize('NFC').toLowerCase();
  s = s.replace(/s\/\.?\s*(?=\d)/g, ' ¤'); // «S/ 3.50», «s/.3,50»
  s = s.replace(/(\d)[,.](\d)/g, '$1.$2').replace(/(\d{1,3}):(\d{2})(?!\d)/g, '$1.$2'); // coma decimal y «3:50»
  s = s.replace(/([a-zñáéíóúü])-(?=[a-zñáéíóúü])/g, '$1 '); // «coca-cola»
  s = s.replace(/:/g, ' ').replace(/[,;!?¡¿"“”«»()…]/g, ' | ').replace(/\.(?!\d)|(?<!\d)\./g, ' | ');
  s = s.replace(/(\d)([a-zñ]+)/g, '$1 $2').replace(/(^|\s)x(?=\d)/g, '$1x ');
  const raw = s.split(/\s+/).filter(Boolean);
  const fold = raw.map((w) => foldText(w));
  // Muletillas
  const keep: number[] = [];
  for (let i = 0; i < raw.length; i++) {
    const pair = FILLER_PAIRS.find(([a, b]) => fold[i] === a && fold[i + 1] === b);
    if (pair) { i++; continue; }
    if (FILLERS.has(fold[i]) || isFillerSound(fold[i])) continue;
    keep.push(i);
  }
  const words = keep.map((i) => raw[i]);
  const folded = keep.map((i) => fold[i]);
  // Números en palabras
  const out: string[] = [];
  for (let i = 0; i < words.length;) {
    const w = folded[i];
    if ((w === 'un' || w === 'una' || w === 'uno') && !ONE_BEFORE.has(folded[i + 1] ?? '') && !isNumberWord(folded[i + 1] ?? '')) {
      out.push(words[i]);
      i++;
      continue;
    }
    if (w === '1/2') { out.push('medio'); i++; continue; }
    if (w === '1/4') { out.push('cuarto'); i++; continue; }
    const n = isNumberWord(w) ? readNumberWords(folded, i) : null;
    if (n) {
      out.push(String(n.value));
      i = n.end;
      continue;
    }
    out.push(words[i]);
    i++;
  }
  // «tres punto cincuenta», «dos coma cinco», docenas
  const joined: string[] = [];
  for (let i = 0; i < out.length; i++) {
    const w = foldText(out[i]);
    const prev = joined[joined.length - 1];
    if ((w === 'punto' || w === 'coma') && prev && /^\d+$/.test(prev) && /^\d+$/.test(out[i + 1] ?? '')) {
      joined[joined.length - 1] = `${prev}.${out[i + 1]}`;
      i++;
    } else if (w === 'docena' || w === 'docenas') {
      if (prev && /^\d+$/.test(prev)) joined[joined.length - 1] = String(Number(prev) * 12);
      else if (prev && foldText(prev) === 'media') joined[joined.length - 1] = '6';
      else joined.push('12');
      joined.push('unidades');
    } else joined.push(out[i]);
  }
  s = ` ${joined.join(' ')} `;
  // Dinero: «3 soles con 50», «3 soles 50 céntimos», «3.50 soles», «50 céntimos», «3 con 50»
  s = s.replace(/(¤\d+(?:\.\d+)?)\s+(?:nuevos\s+)?sol(?:es)?(?![a-zñ])/g, '$1');
  s = s.replace(/(?<![\d.¤])(\d+)\s+(?:nuevos\s+)?sol(?:es)?\s+(?:con\s+|y\s+)?(\d{1,2})(\s+c[eé]ntimos?)?(?![\d.a-zñ])(?!\s+(?:unidades|und|botellas|latas|paquetes|ml|gramos|kilos|litros|en\s+stock))/g,
    (_m, a: string, b: string, cts?: string) => ` ¤${a}.${cts || b.length === 2 ? b.padStart(2, '0') : b + '0'} `);
  s = s.replace(/(?<![\d.¤])(\d+(?:\.\d{1,2})?)\s+(?:nuevos\s+)?sol(?:es)?(?![a-zñ])/g, ' ¤$1 ');
  s = s.replace(/(?<![\d.¤])(\d{1,2})\s+c[eé]ntimos?(?![a-zñ])/g, (_m, b: string) => ` ¤0.${b.padStart(2, '0')} `);
  s = s.replace(/(?<![\d.¤])(\d{1,3})\s+con\s+(\d{1,2})(?![\d.])(?!\s+(?:unidades|und|ml|gramos|kilos|litros))/g,
    (_m, a: string, b: string) => ` ¤${a}.${b.length === 2 ? b : b + '0'} `);
  return s.replace(/(?:\|\s*)+/g, '| ').replace(/\s+/g, ' ').replace(/^[\s|]+|[\s|]+$/g, '');
}

// ---------------------------------------------------------------------------------------------------------------
// Texto de trabajo: lo que se entiende se «consume»

const B = '(?<![a-z0-9ñ¤.])';
const E = '(?![a-z0-9ñ])';
const UNITW = 'ml|mililitros?|cc|l|lt|lts|litros?|g|gr|grs|gramos?|kg|kgs|kilos?|kilogramos?|unidades|unidad|und|u|' +
  'botellas?|latas?|paquetes?|cajas?|bolsas?|sobres?|piezas?|sacos?|blisters?|tiras?|rollos?|frascos?|potes?|tarros?|meses|dias|semanas';
const NOTUNIT = `(?!\\s+(?:de\\s+)?(?:${UNITW})${E})`;
const AMT = `(¤\\d+(?:\\.\\d{1,2})?|\\d{1,2}\\s+\\d{2}(?![\\d.])${NOTUNIT}|\\d+(?:\\.\\d{1,2})?(?![\\d.])${NOTUNIT})`;
const PER_KILO = `(?:\\s+(?:el|por|x|al|cada)\\s+(?:kilo|kg)${E})`;
/** «a 50 céntimos la unidad», «a 1.50 cada uno»: no cambia nada, solo se consume. */
const PER_UNIT = `(?:\\s+(?:la|por|cada|c\\/u)\\s+(?:unidad|uno|una)${E}|\\s+c\\/u)?`;

class Work {
  s: string;
  f: string;
  constructor(s: string) {
    const f = foldText(s);
    this.f = f;
    // foldText conserva la longitud de un texto NFC; si no (algún carácter raro), se trabaja sin tildes.
    this.s = f.length === s.length ? s : f;
  }
  take(start: number, end: number, hard: boolean) {
    if (end <= start) return;
    const pad = (t: string) => t.slice(0, start) + (hard ? '|' + ' '.repeat(end - start - 1) : ' '.repeat(end - start)) + t.slice(end);
    this.s = pad(this.s);
    this.f = pad(this.f);
  }
  /** Recorre las coincidencias; si `fn` devuelve 'hard'/'soft', esa parte queda consumida. */
  scan(src: string, fn: (m: RegExpExecArray) => 'hard' | 'soft' | false | void) {
    const re = new RegExp(src, 'gd');
    let m: RegExpExecArray | null;
    while ((m = re.exec(this.f))) {
      const r = fn(m);
      if (r) this.take(m.index, m.index + m[0].length, r === 'hard');
      if (!m[0]) re.lastIndex++;
    }
  }
  /** El texto original (con tildes) de un grupo. */
  orig(m: RegExpExecArray, g: number): string {
    const ix = m.indices?.[g];
    return ix ? this.s.slice(ix[0], ix[1]) : '';
  }
}

function amountOf(raw: string): { cents: number; confidence: Confidence; warning?: string } | null {
  const t = raw.trim();
  if (t.startsWith('¤')) {
    const c = parsePEN(t.slice(1));
    return c == null ? null : { cents: c, confidence: 'alta' };
  }
  const two = /^(\d{1,2})\s+(\d{2})$/.exec(t);
  if (two) return { cents: Number(two[1]) * 100 + Number(two[2]), confidence: 'alta' };
  // Chrome a veces escribe «tres cincuenta» como «350»: se lee como S/ 3.50, pero con confianza baja.
  if (/^[1-9]\d{2}$/.test(t) && !t.endsWith('00')) {
    const cents = Number(t);
    return { cents, confidence: 'baja', warning: `Entendí ${formatPEN(cents)} donde se oyó «${t}»: revisa el monto` };
  }
  const c = parsePEN(t);
  return c == null ? null : { cents: c, confidence: 'alta' };
}

const MONTHS: Record<string, number> = {
  enero: 1, febrero: 2, marzo: 3, abril: 4, mayo: 5, junio: 6, julio: 7, agosto: 8, septiembre: 9, setiembre: 9,
  octubre: 10, noviembre: 11, diciembre: 12,
};
const pad2 = (n: number) => String(n).padStart(2, '0');
const lastDay = (y: number, m: number) => new Date(Date.UTC(y, m, 0)).getUTCDate();
const escapeRe = (t: string) => t.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const words = (t: string) => t.split(/\s+/).filter(Boolean);
const capitalize = (t: string) => (t ? t[0].toLocaleUpperCase('es') + t.slice(1) : t);
const titleCase = (t: string) => words(t).map(capitalize).join(' ');
/** Singular simple para comparar categorías: «licores» → «licor», «bebidas» → «bebida». */
function singular(w: string): string {
  if (w.length > 4 && w.endsWith('es') && /[rlndz]es$/.test(w)) return w.slice(0, -2);
  if (w.length > 3 && w.endsWith('s')) return w.slice(0, -1);
  return w;
}
const catKey = (t: string) => words(foldText(t)).map(singular).join(' ');

function fmtAmount(n: number): string {
  return String(Math.round(n * 1000) / 1000);
}

/** Etiqueta del contenido: «500 ml», «1.5 L», «250 g», «1 kg», «6 und». */
export function contentLabel(c: Pick<DraftContent, 'amount' | 'unit'>): string {
  if (c.unit === 'und') return `${fmtAmount(c.amount)} und`;
  if (c.unit === 'ml') return c.amount >= 1000 ? `${fmtAmount(c.amount / 1000)} L` : `${fmtAmount(c.amount)} ml`;
  return c.amount >= 1000 ? `${fmtAmount(c.amount / 1000)} kg` : `${fmtAmount(c.amount)} g`;
}

const LIQUID_WORDS = ['aceite', 'leche', 'agua', 'gaseosa', 'jugo', 'vinagre', 'yogur', 'yogurt', 'cerveza', 'sillao', 'lejia', 'detergente liquido', 'shampoo', 'refresco', 'vino', 'pisco', 'ron'];

const LEAD = new Set(['registra', 'registrar', 'registrame', 'agrega', 'agregar', 'agregame', 'anota', 'anotar', 'ingresa', 'ingresar',
  'nuevo', 'nueva', 'producto', 'articulo', 'el', 'la', 'los', 'las', 'un', 'una', 'unos', 'unas', 'es', 'son', 'se', 'llama',
  'tengo', 'hay', 'de', 'del', 'y', 'con', 'a', 'que', 'otro', 'otra', 'siguiente', 'ahora', 'tambien']);
const TRAIL = new Set(['de', 'del', 'el', 'la', 'los', 'las', 'y', 'con', 'a', 'en', 'x', 'por', 'que', 'para', 'al', 'es', 'un',
  'una', 'lo', 'le', 'se', 'me', 'su', 'tiene', 'viene', 'trae', 'son', 'o']);

// ---------------------------------------------------------------------------------------------------------------

/** Lee el dictado y arma el borrador de la ficha. Nunca falla: lo que no entiende queda en `leftover`. */
export function parseProductDictation(text: string, ctx: DictationContext): ProductDraft {
  const clean = normalizeDictation(text);
  const w = new Work(clean);
  const today = ctx.today ?? localDayKey(new Date().toISOString());
  const warnings: string[] = [];
  const draft: ProductDraft = { text: clean, unit: { value: 'und', confidence: 'media' }, leftover: [], warnings };
  let granel = false;
  let packUnits = false;

  // 1. Nota: todo lo que sigue a «nota»/«observación»
  w.scan(`${B}(?:nota|observacion|observaciones|comentario|ojo)${E}\\s*(?:\\|\\s*)?(?:que\\s+)?(.+)$`, (m) => {
    const note = w.orig(m, 1).replace(/[|]/g, ' ').replace(/¤/g, 'S/ ').replace(/\s+/g, ' ').trim();
    if (!note) return false;
    draft.note = { value: capitalize(note), confidence: 'alta' };
    return 'hard';
  });

  // 2. Vencimiento
  const monthsRe = Object.keys(MONTHS).join('|');
  const dateRe = `(?:(\\d{1,2})[\\/\\-.](\\d{1,2})[\\/\\-.](\\d{4}|\\d{2})|(\\d{4})-(\\d{1,2})-(\\d{1,2})|(?:(\\d{1,2})\\s+(?:de\\s+)?)?(${monthsRe})${E}(?:\\s+(?:(?:de|del)\\s+)?(\\d{4}|\\d{2})(?![\\d.])${NOTUNIT})?|(\\d{1,2})[\\/\\-](\\d{4}))`;
  w.scan(`${B}(?:fecha\\s+de\\s+vencimiento|vencimiento|vence|vencen|vencera|caduca|expira|vto|fecha\\s+de\\s+caducidad)${E}(?:\\s+(?:el|en|para|a|de|del|es|fines\\s+de|finales\\s+de))*\\s+${dateRe}`, (m) => {
    if (draft.expiry) return false;
    let y: number | undefined;
    let mo: number;
    let d: number | undefined;
    if (m[1]) { d = +m[1]; mo = +m[2]; y = +m[3]; }
    else if (m[4]) { y = +m[4]; mo = +m[5]; d = +m[6]; }
    else if (m[8]) { d = m[7] ? +m[7] : undefined; mo = MONTHS[m[8]]; y = m[9] ? +m[9] : undefined; }
    else { mo = +m[10]; y = +m[11]; }
    if (y != null && y < 100) y += 2000;
    const year0 = Number(today.slice(0, 4));
    let year = y ?? year0;
    const dayOf = (yy: number) => `${yy}-${pad2(mo)}-${pad2(d ?? lastDay(yy, mo))}`;
    if (mo < 1 || mo > 12) return false;
    if (y == null && dayOf(year) < today) year++;
    const day = dayOf(year);
    if (!isValidDay(day)) return false;
    draft.expiry = { value: day, confidence: y != null && d != null ? 'alta' : 'media' };
    if (day < today) warnings.push(`El vencimiento ${day} ya pasó`);
    return 'hard';
  });

  // 3. Proveedor conocido nombrado con su palabra clave («lo trae Alicorp», «proveedor Don Lucho»)
  const supplierKw = '(?:proveedor(?:a)?(?:\\s+es)?|distribuidor(?:a)?(?:\\s+es)?|(?:me\\s+)?(?:lo|la|los|las)\\s+traen?|me\\s+traen?|traido\\s+por|lo\\s+compro\\s+(?:a|en|donde)|de\\s+la\\s+distribuidora)';
  const knownSuppliers = [...ctx.suppliers].sort((a, b) => b.name.length - a.name.length);
  const brandNames = new Set([...KNOWN_BRANDS.map((b) => b.name), ...(ctx.brands ?? [])].map((b) => foldText(b)));
  for (const sup of knownSuppliers) {
    if (draft.supplier) break;
    const key = foldText(sup.name).replace(/\s+/g, ' ');
    if (!key) continue;
    const nameRe = escapeRe(key).replace(/ /g, '\\s+');
    w.scan(`${B}(?:${supplierKw}\\s+(?:(?:el|la|don|dona)\\s+)?)?(${nameRe})${E}`, (m) => {
      if (draft.supplier) return false;
      const withKw = m[0].length > m[1].length;
      // Sin palabra clave, solo si el nombre no es también una marca (ej. «Gloria»).
      if (!withKw && (brandNames.has(key) || key.length < 4)) return false;
      draft.supplier = { value: { id: sup.id, name: sup.name, isNew: false }, confidence: withKw ? 'alta' : 'media' };
      return 'hard';
    });
  }

  // 4. Stock mínimo
  w.scan(`${B}(?:stock\\s+minimo|minimo|minima|avisa(?:me|r)?\\s+cuando\\s+(?:queden|quede|haya|tenga)|alerta(?:\\s+(?:en|con|cuando\\s+queden?))?|cuando\\s+queden?|reponer\\s+(?:cuando\\s+queden?|con))${E}(?:\\s+(?:de|es|en|a|solo|menos\\s+de))*\\s+(\\d+)(?![\\d.])(?:\\s+(?:${UNITW})${E})?`, (m) => {
    if (draft.minStock) return false;
    draft.minStock = { value: Number(m[1]), confidence: 'alta' };
    return 'hard';
  });

  // 5. Costo
  const setCost = (raw: string, confidence?: Confidence) => {
    const a = amountOf(raw);
    if (!a || draft.costCents) return false;
    draft.costCents = { value: a.cents, confidence: confidence && a.confidence === 'alta' ? confidence : a.confidence };
    if (a.warning) warnings.push(a.warning);
    return true;
  };
  const setPrice = (raw: string, confidence?: Confidence) => {
    const a = amountOf(raw);
    if (!a || draft.priceCents) return false;
    draft.priceCents = { value: a.cents, confidence: confidence && a.confidence === 'alta' ? confidence : a.confidence };
    if (a.warning) warnings.push(a.warning);
    return true;
  };
  const costKw = '(?:me\\s+cuestan?|costo(?:\\s+de\\s+compra)?|el\\s+costo|precio\\s+de\\s+compra|(?:lo|la|los|las)\\s+compr(?:o|e|amos)(?:\\s+(?:a|en))?|compr(?:o|e|amos)\\s+(?:a|en)|me\\s+(?:lo\\s+|la\\s+|los\\s+|las\\s+)?(?:sale|salen|dejan|venden|dan)|compra|al\\s+por\\s+mayor)';
  w.scan(`${B}${costKw}${E}(?:\\s+(?:es|de|en|a|por|cada\\s+un[oa]|la\\s+unidad))*\\s+${AMT}${PER_KILO}?${PER_UNIT}`, (m) => {
    if (!setCost(m[1])) return false;
    if (new RegExp(PER_KILO).test(m[0])) granel = true;
    return 'hard';
  });

  // 6. Precio de venta con palabra clave
  const priceKw = '(?:(?:lo|la|los|las)\\s+vend(?:o|emos|e)|vend(?:o|emos)|se\\s+vende|se\\s+venden|vende|precio(?:\\s+de\\s+venta)?(?:\\s+al\\s+publico)?|al\\s+publico|venta|(?:lo|la|los|las)\\s+(?:pongo|dejo|damos|doy)|sale|salen|vale|valen)';
  w.scan(`${B}${priceKw}${E}${PER_KILO}?(?:\\s+(?:es|de|en|a|al|por|cada\\s+un[oa]|la\\s+unidad))*\\s+${AMT}${PER_KILO}?${PER_UNIT}`, (m) => {
    if (!setPrice(m[1])) return false;
    if (new RegExp(PER_KILO).test(m[0])) granel = true;
    return 'hard';
  });

  // 7. «cuesta 2.80»: costo si además se dijo el precio; si no, es el precio
  const pending: string[] = [];
  w.scan(`${B}(?:cuesta|cuestan|esta|estan)${E}(?:\\s+(?:a|en))?\\s+${AMT}${PER_KILO}?${PER_UNIT}`, (m) => {
    if (!amountOf(m[1])) return false;
    pending.push(m[1]);
    if (new RegExp(PER_KILO).test(m[0])) granel = true;
    return 'hard';
  });

  // 8. Precio sin palabra clave: «a 3.50», «4.20 el kilo», «el kilo a 4.20»
  w.scan(`${B}(?:(?:el|por|x)\\s+(?:kilo|kg)\\s+)?a\\s+${AMT}${PER_KILO}?${PER_UNIT}`, (m) => {
    if (!setPrice(m[1])) return false;
    if (/kilo|kg/.test(m[0])) granel = true;
    return 'hard';
  });
  w.scan(`${B}${AMT}${PER_KILO}`, (m) => {
    if (!setPrice(m[1])) return false;
    granel = true;
    return 'hard';
  });
  for (const raw of pending) {
    if (draft.priceCents) {
      if (!setCost(raw)) draft.leftover.push(`cuesta ${raw.replace('¤', 'S/ ')}`);
    } else setPrice(raw, 'media');
  }

  // 9. Stock inicial
  const setStock = (m: RegExpExecArray, unitWord: string | undefined, confidence: Confidence): 'hard' | false => {
    if (draft.stock) return false;
    const u = unitWord ? foldText(unitWord) : '';
    if (/^(?:ml|mililitros?|cc|l|lt|lts|litros?|g|gr|grs|gramos?|meses|dias|semanas)$/.test(u)) return false;
    const n = Number(m[1]);
    if (!Number.isFinite(n)) return false;
    if (/^(?:kg|kgs|kilos?|kilogramos?)$/.test(u)) granel = true;
    draft.stock = { value: n, confidence };
    return 'hard';
  };
  w.scan(`${B}(?:stock(?:\\s+inicial)?|inventario(?:\\s+inicial)?|tengo|tenemos|hay|llegaron|entraron|ingresan|ingresaron|cantidad|me\\s+quedan|quedan|compre|compramos|traje|trajeron)${E}(?:\\s+(?:de|es|en|son|como|unas?|unos|ahorita))*\\s+(\\d+(?:\\.\\d+)?)(?![\\d.])(?:\\s+(${UNITW})${E})?(?:\\s+(?:en\\s+(?:stock|tienda|almacen)))?`,
    (m) => setStock(m, m[2], 'alta'));
  w.scan(`${B}(\\d+(?:\\.\\d+)?)(?![\\d.])(?:\\s+(${UNITW})${E})?\\s+en\\s+(?:stock|tienda|almacen)${E}`, (m) => setStock(m, m[2], 'alta'));

  // 10. Proveedor nuevo con palabra clave
  w.scan(`${B}${supplierKw}${E}\\s+([^|¤\\d]+)`, (m) => {
    if (draft.supplier) return false;
    const ix = m.indices?.[1];
    if (!ix) return false;
    let list = words(w.s.slice(ix[0], ix[1]));
    while (list.length && /^(?:el|la|los|las|a|de|del)$/.test(foldText(list[0]))) list.shift();
    if (!list.length) return false;
    const confidence: Confidence = list.length > 4 ? 'baja' : 'media';
    list = list.slice(0, 4);
    const name = titleCase(list.join(' '));
    const found = ctx.suppliers.find((x) => foldText(x.name) === foldText(name));
    draft.supplier = found
      ? { value: { id: found.id, name: found.name, isNew: false }, confidence: 'alta' }
      : { value: { name, isNew: true }, confidence };
    // Consumir solo hasta la última palabra usada.
    const used = list.join(' ');
    const rel = foldText(w.s.slice(ix[0], ix[1])).indexOf(foldText(used));
    w.take(m.index, rel >= 0 ? ix[0] + rel + used.length : ix[1], true);
    return false;
  });

  // 11. Categoría dicha
  w.scan(`${B}(?:categoria|rubro|seccion)${E}(?:\\s+(?:de|es|en|la))*\\s+([^|¤\\d]+)`, (m) => {
    if (draft.category) return false;
    const ix = m.indices?.[1];
    if (!ix) return false;
    const list = words(w.s.slice(ix[0], ix[1])).slice(0, 3);
    if (!list.length) return false;
    // La categoría más larga que coincida con el comienzo de lo dicho.
    let picked: DraftField<DraftCategory> | undefined;
    let usedWords = 0;
    for (let n = list.length; n >= 1 && !picked; n--) {
      const k = catKey(list.slice(0, n).join(' '));
      const existing = ctx.categories.find((c) => catKey(c) === k);
      if (existing) { picked = { value: { name: existing, isNew: false }, confidence: 'alta' }; usedWords = n; }
    }
    if (!picked) {
      usedWords = Math.min(list.length, 2);
      picked = { value: { name: capitalize(list.slice(0, usedWords).join(' ')), isNew: true }, confidence: 'media' };
    }
    draft.category = picked;
    const used = list.slice(0, usedWords).join(' ');
    const rel = foldText(w.s.slice(ix[0], ix[1])).indexOf(foldText(used));
    w.take(m.index, rel >= 0 ? ix[0] + rel + used.length : ix[1], true);
    return false;
  });

  // 12. Granel
  w.scan(`${B}(?:a\\s+granel|granel|suelto|suelta|sueltos|sueltas|al\\s+peso|por\\s+peso|por\\s+kilo|por\\s+kg|el\\s+kilo|x\\s+kilo)${E}`, () => {
    granel = true;
    return 'soft';
  });

  // 13. Contenido
  const setContent = (amount: number, unit: DraftContent['unit'], confidence: Confidence) => {
    if (draft.content || !(amount > 0)) return false;
    const value = { amount: Math.round(amount * 1000) / 1000, unit };
    draft.content = { value: { ...value, label: contentLabel(value) }, confidence };
    return true;
  };
  const baseOf = (u: string): { unit: 'ml' | 'g'; factor: number } | null => {
    if (/^(?:ml|mililitros?|cc)$/.test(u)) return { unit: 'ml', factor: 1 };
    if (/^(?:l|lt|lts|litros?)$/.test(u)) return { unit: 'ml', factor: 1000 };
    if (/^(?:g|gr|grs|gramos?)$/.test(u)) return { unit: 'g', factor: 1 };
    if (/^(?:kg|kgs|kilos?|kilogramos?)$/.test(u)) return { unit: 'g', factor: 1000 };
    return null;
  };
  w.scan(`${B}(?:(\\d+(?:\\.\\d+)?)\\s+)?(litros?|lts?|kilos?|kg)\\s+y\\s+medio${E}`, (m) => {
    const b = baseOf(m[2]);
    return b && setContent(((m[1] ? Number(m[1]) : 1) + 0.5) * b.factor, b.unit, 'alta') ? 'soft' : false;
  });
  w.scan(`${B}(?:(?:un|una|1)\\s+)?medio\\s+(?:de\\s+)?(litro|kilo|kg)${E}`, (m) => {
    const b = baseOf(m[1]);
    return b && setContent(0.5 * b.factor, b.unit, 'alta') ? 'soft' : false;
  });
  w.scan(`${B}(\\d+(?:\\.\\d+)?)\\s*(ml|mililitros?|cc|l|lt|lts|litros?|g|gr|grs|gramos?|kg|kgs|kilos?|kilogramos?)${E}`, (m) => {
    const b = baseOf(m[2]);
    return b && setContent(Number(m[1]) * b.factor, b.unit, 'alta') ? 'soft' : false;
  });
  w.scan(`${B}(?:(?:un|una|1)\\s+)?cuarto(?:\\s+(?:de\\s+)?(litro|kilo|kg)${E})?${E}`, (m) => {
    if (draft.content) return false;
    if (m[1]) {
      const b = baseOf(m[1]);
      return b && setContent(0.25 * b.factor, b.unit, 'alta') ? 'soft' : false;
    }
    const liquid = LIQUID_WORDS.some((x) => new RegExp(`${B}${x}${E}`).test(w.f));
    return setContent(250,liquid ? 'ml' : 'g', 'media') ? 'soft' : false;
  });
  w.scan(`${B}(?:un\\s+)?six\\s+pack(?:\\s+de)?${E}(?!\\s+\\d)`, () => {
    if (!setContent(6, 'und', 'alta')) return false;
    packUnits = true;
    return 'soft';
  });
  w.scan(`${B}(?:six\\s+pack|pack|paquete|caja|tira|bolsa|blister|display|x)(?:\\s+de)?(?:\\s+x)?\\s+(\\d+)(?![\\d.])(?:\\s+(?:unidades|unidad|und|u|botellas|latas|sobres|bolsitas|piezas|galletas))?${E}`, (m) => {
    if (!setContent(Number(m[1]), 'und', /^(?:caja|bolsa)/.test(m[0].trim()) ? 'media' : 'alta')) return false;
    packUnits = true;
    return 'soft';
  });
  w.scan(`${B}(?:de|con|trae|viene\\s+con)\\s+(\\d+)\\s+(?:unidades|und|u|sobres|bolsitas|piezas)${E}`, (m) => {
    if (!setContent(Number(m[1]), 'und', 'media')) return false;
    packUnits = true;
    return 'soft';
  });

  // 14. Stock sin palabra clave: «24 unidades», «24 botellas»
  w.scan(`${B}(\\d+)\\s+(unidades|und|botellas|latas|paquetes|bolsas|sobres|cajas|frascos|tarros|potes|rollos)${E}`, (m) => setStock(m, m[2], 'media'));

  // 15. Marca: «marca X» y luego las conocidas
  const allBrands = [...KNOWN_BRANDS.map((b) => b.name), ...(ctx.brands ?? [])].sort((a, b) => b.length - a.length);
  const brandKey = (b: string) => foldText(b).replace(/[-'&]/g, ' ').replace(/\s+/g, ' ').trim();
  const knownBrand = (t: string) => allBrands.find((b) => brandKey(b) === brandKey(t));
  w.scan(`${B}marca${E}(?:\\s+(?:es|de))?\\s+([a-zñ0-9']+)(?:\\s+([a-zñ0-9']+))?`, (m) => {
    if (draft.brand) return false;
    const two = m[2] ? knownBrand(`${m[1]} ${m[2]}`) : undefined;
    const one = knownBrand(m[1]);
    const pairWord = /^(?:don|dona|la|el|san|santa|los|las)$/.test(m[1]);
    const name = two ?? one ?? titleCase(m[2] && pairWord ? `${w.orig(m, 1)} ${w.orig(m, 2)}` : w.orig(m, 1));
    draft.brand = { value: name, confidence: two || one ? 'alta' : 'media' };
    const end = two || (pairWord && m[2]) ? m.index + m[0].length : m.indices![1]![1];
    w.take(m.index, end, false);
    return false;
  });
  if (draft.brand) {
    // La misma marca dicha otra vez («lejía clorox … marca clorox») no va al nombre.
    w.scan(`${B}${escapeRe(brandKey(draft.brand.value)).replace(/ /g, "[\\s\\-']*")}${E}`, () => 'soft');
  }
  if (!draft.brand) {
    for (const b of allBrands) {
      const re = escapeRe(brandKey(b)).replace(/ /g, "[\\s\\-']*");
      let hit = false;
      w.scan(`${B}${re}${E}`, () => {
        if (hit) return false;
        hit = true;
        return 'soft';
      });
      if (hit) {
        draft.brand = { value: b, confidence: 'alta' };
        break;
      }
    }
  }

  // 16. Montos sueltos: el primero es el precio; otro menor, el costo
  w.scan(`(¤\\d+(?:\\.\\d{1,2})?)`, (m) => {
    const a = amountOf(m[1]);
    if (!a) return false;
    if (!draft.priceCents) return setPrice(m[1], 'media') ? 'hard' : false;
    if (!draft.costCents && a.cents < draft.priceCents.value) return setCost(m[1], 'media') ? 'hard' : false;
    return false;
  });
  w.scan(`${B}(\\d+\\.\\d{1,2})(?![\\d.])${NOTUNIT}`, (m) => {
    if (draft.priceCents) return false;
    return setPrice(m[1], 'baja') ? 'hard' : false;
  });

  // 17. Nombre: el primer trozo con palabras; el resto queda como no entendido
  const segments = w.s.split('|');
  let nameIndex = -1;
  segments.forEach((seg, i) => {
    const list = words(seg);
    while (list.length && LEAD.has(foldText(list[0]))) list.shift();
    while (list.length && TRAIL.has(foldText(list[list.length - 1]))) list.pop();
    const piece = list.join(' ').replace(/¤/g, 'S/ ');
    if (!piece || !/[a-zñáéíóúü0-9]/i.test(piece)) return;
    if (nameIndex < 0 && /[a-zñáéíóúü]/i.test(piece)) {
      nameIndex = i;
      const confidence: Confidence = list.length > 7 ? 'baja' : list.length > 5 ? 'media' : 'alta';
      draft.name = { value: capitalize(piece), confidence };
    } else draft.leftover.push(piece);
  });

  // 18. Unidad
  if (granel) draft.unit = { value: 'kg', confidence: 'alta' };
  else if (draft.content || packUnits) draft.unit = { value: 'und', confidence: 'alta' };
  if (draft.unit.value === 'kg' && draft.content && !packUnits && draft.content.value.unit === 'g' && draft.content.value.amount === 1000) {
    delete draft.content; // «1 kilo» en un producto a granel es la unidad de venta, no el envase
  }
  if (draft.stock && draft.unit.value === 'und' && !Number.isInteger(draft.stock.value)) {
    draft.stock = { value: Math.round(draft.stock.value), confidence: 'baja' };
    warnings.push('El stock de un producto por unidad va en números enteros');
  }

  // 19. Categoría por el nombre y la marca
  if (!draft.category) draft.category = guessCategory([draft.name?.value ?? '', draft.brand?.value ?? ''].join(' '), draft.brand?.value, ctx.categories);
  if (!draft.category) delete draft.category;

  // 20. Revisiones
  if (draft.priceCents && draft.costCents && draft.costCents.value > draft.priceCents.value) {
    warnings.push(`El costo (${formatPEN(draft.costCents.value)}) es mayor que el precio (${formatPEN(draft.priceCents.value)})`);
    draft.costCents.confidence = 'baja';
    draft.priceCents.confidence = draft.priceCents.confidence === 'alta' ? 'media' : draft.priceCents.confidence;
  }
  if (draft.priceCents && draft.priceCents.value > 100_000) draft.priceCents.confidence = 'baja';
  return draft;
}

/** Categoría más parecida: una existente cuyo nombre aparece, la sugerida por las palabras o la marca, o una nueva. */
export function guessCategory(text: string, brand: string | undefined, categories: readonly string[]): DraftField<DraftCategory> | undefined {
  const f = ` ${words(foldText(text)).join(' ')} `;
  const fs = ` ${words(foldText(text)).map(singular).join(' ')} `;
  // 1) Una categoría existente nombrada en el producto («Galletas» y «galleta soda»)
  for (const c of [...categories].sort((a, b) => b.length - a.length)) {
    const k = catKey(c);
    if (k && fs.includes(` ${k} `)) return { value: { name: c, isNew: false }, confidence: 'media' };
  }
  // 2) Palabras típicas o la marca
  // Gana la palabra que aparece primero («galleta de leche» es galleta, no lácteo); a igual lugar, la más larga.
  let proposal: string | undefined;
  let best = { at: Infinity, len: 0 };
  for (const [cat, list] of CATEGORY_WORDS) {
    for (const x of list) {
      const at = f.indexOf(` ${x} `);
      if (at >= 0 && (at < best.at || (at === best.at && x.length > best.len))) {
        best = { at, len: x.length };
        proposal = cat;
      }
    }
  }
  if (!proposal && brand) proposal = KNOWN_BRANDS.find((b) => b.name === brand)?.category;
  if (!proposal) return undefined;
  const keys = [proposal, ...(CATEGORY_SYNONYMS[proposal] ?? [])].map(catKey);
  const existing = categories.find((c) => keys.includes(catKey(c)));
  if (existing) return { value: { name: existing, isNew: false }, confidence: 'media' };
  return { value: { name: proposal, isNew: true }, confidence: 'baja' };
}

// ---------------------------------------------------------------------------------------------------------------
// Del borrador al producto

/**
 * Nombre del producto (bloque 154): solo el nombre, «Gaseosa»; la marca, el contenido y la nota van en su propio campo
 * de la ficha. Si el dictado no trajo nombre, se usa la marca (el producto se llama como ella).
 */
export function draftProductName(draft: Pick<ProductDraft, 'name' | 'brand'>): string {
  const name = draft.name?.value.trim().replace(/\s+/g, ' ') ?? '';
  if (name) return capitalize(name);
  return capitalize(draft.brand?.value.trim().replace(/\s+/g, ' ') ?? '');
}

/** Nombre completo para mostrar y buscar: «Gaseosa Inca Kola 500 ml» (nombre + marca + contenido, sin repetir). */
export function draftFullName(draft: Pick<ProductDraft, 'name' | 'brand' | 'content'>): string {
  const parts: string[] = [];
  const name = draft.name?.value.trim() ?? '';
  if (name) parts.push(name);
  const brand = draft.brand?.value.trim();
  if (brand && !foldText(name).includes(foldText(brand))) parts.push(brand);
  const label = draft.content?.value.label;
  if (label && !foldText(name).includes(foldText(label))) parts.push(label);
  return capitalize(parts.join(' ').replace(/\s+/g, ' ').trim());
}

export interface DraftProductContext {
  barcode: string;
  products: readonly Product[];
  suppliers: readonly { id: string }[];
}

export type DraftProductResult =
  | {
    /** Listo para `repo.saveProduct` (alta: lleva el stock inicial). */
    input: ProductSaveInput;
    initialStock: number;
    /** Vencimiento del stock inicial (para su recepción). */
    expiry?: string;
    /** Proveedor dicho que todavía no existe: la pantalla puede crearlo y volver a armar el producto. */
    newSupplier?: string;
    /** Categoría propuesta que todavía no existe en el catálogo (las categorías son texto libre). */
    newCategory?: string;
  }
  | { error: string };

/** Arma el producto del borrador y lo valida como el alta normal (`resolveProductSave`). */
export function productFromDraft(draft: ProductDraft, ctx: DraftProductContext): DraftProductResult {
  const name = draftProductName(draft);
  if (!name) return { error: 'Falta el nombre del producto' };
  if (!draft.priceCents || !(draft.priceCents.value > 0)) return { error: 'Falta el precio de venta' };
  const unit = draft.unit.value;
  const stock = draft.stock?.value ?? 0;
  if (unit === 'und' && !Number.isInteger(stock)) return { error: 'El stock de un producto por unidad va en números enteros' };
  if (draft.expiry && !isValidDay(draft.expiry.value)) return { error: 'La fecha de vencimiento no es válida' };
  const supplier = draft.supplier?.value;
  const input: ProductSaveInput = {
    barcode: ctx.barcode,
    name,
    priceCents: draft.priceCents.value,
    unit,
    active: true,
    stock,
    minStock: draft.minStock?.value ?? 0,
    ...(draft.costCents ? { costCents: draft.costCents.value } : {}),
    ...(draft.category?.value.name.trim() ? { category: draft.category.value.name.trim() } : {}),
    ...(supplier && !supplier.isNew && supplier.id ? { supplierId: supplier.id } : {}),
    // Marca, contenido y nota van a su campo de la ficha (bloque 154), no dentro del nombre.
    ...(draft.brand?.value.trim() ? { brand: draft.brand.value.trim() } : {}),
    ...(draft.content?.value.label.trim() ? { content: draft.content.value.label.trim() } : {}),
    ...(draft.note?.value.trim() ? { note: draft.note.value.trim() } : {}),
  };
  const r = resolveProductSave({ products: ctx.products, suppliers: ctx.suppliers }, input);
  if ('error' in r) return r;
  if (r.kind !== 'create') return { error: 'El borrador solo sirve para productos nuevos' };
  return {
    input,
    initialStock: r.initialStock,
    ...(draft.expiry && r.initialStock > 0 ? { expiry: draft.expiry.value } : {}),
    ...(supplier?.isNew ? { newSupplier: supplier.name } : {}),
    ...(draft.category?.value.isNew ? { newCategory: draft.category.value.name } : {}),
  };
}

// ---------------------------------------------------------------------------------------------------------------
// Lo que lee el escáner o la cámara

export type ScanKind = 'ean13' | 'ean8' | 'upca' | 'gtin14' | 'gs1' | 'interno';

export type ScanResult = { code: string; kind: ScanKind; warning?: string } | { error: string };

export const SCAN_CODE_MAX = 200;

/** GTIN de 14 dígitos con 0 adelante → EAN-13 (así lo leen los lectores de caja). */
function shortGtin(gtin: string): string {
  return gtin.length === 14 && gtin.startsWith('0') ? gtin.slice(1) : gtin;
}

/**
 * Código a guardar a partir de lo escaneado: un EAN/UPC queda igual; un QR con GS1 Digital Link (`…/01/<GTIN>…`) o
 * con la cadena GS1 `(01)<GTIN>` da el GTIN; cualquier otro QR se guarda como código interno (con aviso si es un
 * enlace o si es muy largo).
 */
export function codeFromScan(text: string): ScanResult {
  const raw = text.replace(/[\r\n\t\u001d]+/g, (c) => (c.includes('\u001d') ? '\u001d' : ' ')).trim();
  if (!raw) return { error: 'No se leyó ningún código' };
  const digits = raw.replace(/\s+/g, '');
  if (/^\d+$/.test(digits)) {
    if (isValidGS1(digits)) {
      if (digits.length === 13) return { code: digits, kind: 'ean13' };
      if (digits.length === 8) return { code: digits, kind: 'ean8' };
      if (digits.length === 12) return { code: digits, kind: 'upca' };
      if (digits.length === 14) return { code: shortGtin(digits), kind: 'gtin14' };
    }
    // Cadena GS1 sin paréntesis: 01 + GTIN-14 + más datos (lote, vencimiento…)
    if (digits.length > 16 && digits.startsWith('01') && isValidGS1(digits.slice(2, 16))) return { code: shortGtin(digits.slice(2, 16)), kind: 'gs1' };
    if (digits.length > SCAN_CODE_MAX) return { error: `El código es muy largo (más de ${SCAN_CODE_MAX} caracteres)` };
    const warning = [8, 12, 13, 14].includes(digits.length) ? 'El dígito verificador no cuadra: se guarda como código interno; vuelve a escanear si es un código de barras' : undefined;
    return { code: digits, kind: 'interno', ...(warning ? { warning } : {}) };
  }
  // GS1 Digital Link: https://dominio/…/01/07750182000000/10/LOTE?17=…
  const link = /^(?:https?:\/\/)?[^\s/]+(?:\/[^\s?#]*)*?\/01\/(\d{8,14})(?:[/?#]|$)/i.exec(raw);
  if (link) {
    const gtin = link[1].padStart(14, '0');
    if (isValidGS1(gtin)) return { code: link[1].length === 14 ? shortGtin(link[1]) : link[1], kind: 'gs1' };
  }
  const element = /\(01\)\s*(\d{14})/.exec(raw) ?? /^\u001d?01(\d{14})/.exec(raw);
  if (element && isValidGS1(element[1])) return { code: shortGtin(element[1]), kind: 'gs1' };
  const code = raw.replace(/\s+/g, ' ');
  if (code.length > SCAN_CODE_MAX) return { error: `El código es muy largo (más de ${SCAN_CODE_MAX} caracteres): no parece de un producto` };
  const isUrl = /^(?:https?:\/\/|www\.)/i.test(code);
  return {
    code,
    kind: 'interno',
    ...(isUrl ? { warning: 'Es un enlace, no un código de producto: se guarda tal cual como código interno' } : {}),
  };
}
