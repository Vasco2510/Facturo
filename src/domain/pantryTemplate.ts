/**
 * Plantilla de bodega peruana (bloque 155): un catálogo inicial incluido en la app para no crear producto por
 * producto. Cada ítem trae nombre genérico, marca (solo texto: sin logos ni imágenes), contenido, categoría, afectación
 * del IGV y si es perecible. NO trae códigos de barras ni precios: el código se asocia al escanear el producto real y
 * el precio sale del costo o de la factura. Por eso el alta crea los productos **inactivos**, con precio 0 y un
 * código interno (200…), hasta que tengan precio.
 *
 * Función pura: `pantryProductInputs` arma los productos a crear (omite los que ya existen) y los entrega a
 * `repo.importProducts`, que funciona igual con los dos backends. Las marcas salen de `KNOWN_BRANDS` y las categorías
 * de `KNOWN_CATEGORIES` (productDictation.ts); las pruebas comprueban que no se inventen otras.
 */
import { internalEAN13 } from './barcode';
import { nextInternalCode } from './productRegister';
import { cleanProfile, productLabel, type IgvKind } from './productProfile';
import { foldText } from './search';
import type { Product, Unit } from './types';

export interface PantryItem {
  /** Grupo de la pantalla «Elegir de la plantilla» (es más fino que la categoría). */
  group: string;
  /** Nombre genérico: la marca y el contenido van en su campo (bloque 154). */
  name: string;
  brand?: string;
  content?: string;
  category: string;
  unit: Unit;
  igv?: IgvKind;
  perishable?: boolean;
  shelfLifeDays?: number;
  aliases?: string[];
}

/** Nota que llevan los productos creados desde la plantilla (se borra al ponerles precio y código real). */
export const PANTRY_NOTE = 'De la plantilla: falta código y precio';

type Defaults = Partial<Pick<PantryItem, 'unit' | 'igv' | 'perishable' | 'shelfLifeDays' | 'aliases'>> & { category: string };

/** Filas «Nombre | Marca | Contenido» (marca y contenido pueden ir vacíos). */
function rows(group: string, defaults: Defaults, lines: string[]): PantryItem[] {
  return lines.map((line) => {
    const [name, brand, content] = line.split('|').map((x) => x.trim());
    return { group, name, ...(brand ? { brand } : {}), ...(content ? { content } : {}), ...defaults, unit: defaults.unit ?? 'und' };
  });
}

/** Un producto de una marca en varios contenidos: «Gaseosa | Inca Kola | 500 ml», «… | 1 L»… */
const sizes = (name: string, brand: string, contents: string[]) => contents.map((c) => `${name} | ${brand} | ${c}`);
/** Varias marcas con el mismo producto y contenidos. */
const brands = (name: string, list: string[], contents: string[]) => list.flatMap((b) => sizes(name, b, contents));
/** Productos sin marca ni contenido (a granel). */
const bare = (names: string[]) => names.map((n) => `${n} | |`);

const GASEOSAS = rows('Gaseosas', { category: 'Bebidas', aliases: ['cola', 'soda'] }, [
  ...sizes('Gaseosa', 'Inca Kola', ['300 ml', '500 ml', '1 L', '1.5 L', '2.5 L', '3 L']),
  ...sizes('Gaseosa sin azúcar', 'Inca Kola', ['500 ml', '1.5 L']),
  ...sizes('Gaseosa', 'Coca-Cola', ['300 ml', '500 ml', '1 L', '1.5 L', '2.5 L', '3 L']),
  ...sizes('Gaseosa sin azúcar', 'Coca-Cola', ['500 ml', '1.5 L']),
  ...sizes('Gaseosa', 'Pepsi', ['500 ml', '1 L', '1.5 L', '3 L']),
  ...brands('Gaseosa', ['Sprite', 'Fanta'], ['500 ml', '1.5 L', '3 L']),
  ...brands('Gaseosa', ['Guaraná', 'Seven Up', 'Concordia'], ['500 ml', '1.5 L']),
  ...sizes('Gaseosa', 'Kola Real', ['500 ml', '1.5 L', '3 L']),
  ...sizes('Gaseosa', 'Big Cola', ['600 ml', '1.5 L', '3 L']),
]);

const AGUAS = rows('Aguas y jugos', { category: 'Bebidas' }, [
  ...sizes('Agua sin gas', 'San Luis', ['625 ml', '2.5 L']),
  ...sizes('Agua con gas', 'San Luis', ['625 ml']),
  ...sizes('Agua sin gas', 'Cielo', ['625 ml', '2.5 L', '7 L']),
  ...sizes('Agua sin gas', 'San Mateo', ['625 ml', '2.5 L']),
  ...sizes('Agua con gas', 'San Mateo', ['500 ml']),
  ...brands('Néctar', ['Frugos', 'Pulp'], ['315 ml', '1 L']),
  ...sizes('Refresco', 'Cifrut', ['500 ml', '1.5 L', '3 L']),
  ...sizes('Rehidratante', 'Sporade', ['500 ml']),
  ...sizes('Rehidratante', 'Gatorade', ['500 ml', '1 L']),
  ...sizes('Rehidratante', 'Powerade', ['500 ml']),
  'Energizante | Red Bull | 250 ml',
  'Energizante | Volt | 300 ml',
  'Energizante | Oro | 300 ml',
  'Chicha morada | | 500 ml',
  'Té helado | | 500 ml',
]);

const FIDEOS = rows('Fideos y pastas', { category: 'Abarrotes' }, [
  ...sizes('Spaghetti', 'Don Vittorio', ['250 g', '500 g', '1 kg']),
  ...brands('Spaghetti', ['Lucchetti', 'Molitalia', 'Nicolini', 'Anita', 'Florida', 'Campomar'], ['250 g', '500 g']),
  ...brands('Tallarín', ['Don Vittorio', 'Lucchetti'], ['250 g', '500 g']),
  ...brands('Canuto', ['Don Vittorio', 'Lucchetti', 'Molitalia'], ['250 g']),
  ...brands('Codito', ['Don Vittorio', 'Lucchetti'], ['250 g']),
  ...brands('Tornillo', ['Don Vittorio', 'Lucchetti'], ['250 g']),
  ...brands('Cabello de ángel', ['Don Vittorio', 'Lucchetti', 'Nicolini'], ['250 g']),
  ...brands('Fideo para sopa', ['Anita', 'Don Vittorio'], ['250 g']),
  ...brands('Fideo instantáneo pollo', ['Ajinomen', 'Kirma'], ['85 g']),
  'Fideo instantáneo carne | Ajinomen | 85 g',
  'Fideo instantáneo en vaso | Ajinomen | 65 g',
  'Fideo instantáneo | Maggi | 85 g',
]);

const ARROZ = rows('Arroz, azúcar, aceite y sal', { category: 'Abarrotes' }, [
  ...brands('Arroz extra', ['Costeño', 'Paisana', 'Faraón', 'Valle Norte'], ['750 g', '5 kg']),
  ...sizes('Azúcar rubia', 'Cartavio', ['1 kg', '5 kg']),
  ...sizes('Azúcar blanca', 'Cartavio', ['1 kg']),
  ...brands('Azúcar rubia', ['Casa Grande', 'Dos Caballos'], ['1 kg']),
  ...brands('Aceite vegetal', ['Primor', 'Cocinero'], ['500 ml', '1 L', '5 L']),
  ...brands('Aceite vegetal', ['Capri', 'Ideal Cocina'], ['1 L']),
  ...brands('Sal de mesa', ['Emsal', 'Lobos'], ['1 kg']),
  'Harina de trigo | Blanca Flor | 1 kg',
  'Harina preparada | Blanca Flor | 1 kg',
  'Harina de trigo | Pardos | 1 kg',
  'Maicena | Negrita | 180 g',
  'Avena | Santa Catalina | 300 g',
  ...brands('Lenteja', ['Costeño', 'Paisana'], ['500 g']),
  ...brands('Frejol canario', ['Costeño', 'Paisana'], ['500 g']),
  ...brands('Garbanzo', ['Costeño', 'Paisana'], ['500 g']),
  ...brands('Pallares', ['Costeño', 'Paisana'], ['500 g']),
  'Arveja partida | Costeño | 500 g',
  'Quinua | | 500 g',
  'Chuño | | 500 g',
]);

const CONSERVAS = rows('Conservas, salsas y condimentos', { category: 'Abarrotes' }, [
  ...brands('Atún en aceite', ['Florida', 'Campomar'], ['170 g']),
  'Atún en agua | Florida | 170 g',
  ...brands('Filete de atún', ['Florida', 'Campomar', 'Primor'], ['170 g']),
  ...brands('Sardina en tomate', ['Florida', 'Campomar'], ['425 g']),
  'Jurel en tomate | Florida | 425 g',
  'Durazno en almíbar | Gloria | 820 g',
  ...sizes('Mayonesa', 'Alacena', ['190 g', '400 g', '1 kg']),
  'Kétchup | Alacena | 400 g',
  'Mostaza | Alacena | 200 g',
  'Ají en pasta | Alacena | 200 g',
  'Salsa de tomate | Alacena | 200 g',
  'Ají amarillo molido | | 100 g',
  'Rocoto molido | | 100 g',
  'Sillao | Ajinomoto | 150 ml',
  'Vinagre blanco | | 500 ml',
  'Vinagre tinto | | 500 ml',
  'Sazonador completo | Ajinomoto | 100 g',
  'Sazonador | Maggi | 100 g',
  'Caldo de gallina en cubos | Maggi | 8 und',
  ...brands('Pimienta molida', ['McCormick'], ['20 g']),
  'Comino molido | McCormick | 20 g',
  'Orégano | McCormick | 10 g',
  'Palillo molido | McCormick | 20 g',
  'Ajo molido | McCormick | 20 g',
  'Canela en polvo | McCormick | 20 g',
  'Clavo de olor | McCormick | 10 g',
  ...brands('Café instantáneo', ['Nescafé', 'Altomayo', 'Kirma'], ['50 g']),
  'Café pasado | Cafetal | 250 g',
  'Té filtrante | | 25 sobres',
  'Manzanilla filtrante | | 25 sobres',
  'Anís filtrante | | 25 sobres',
  'Cocoa en polvo | | 200 g',
  ...brands('Gelatina', ['Universal'], ['150 g']),
  'Flan de vainilla | Universal | 120 g',
  'Mazamorra morada en polvo | Universal | 100 g',
  'Polvo de hornear | | 100 g',
]);

const HUEVOS = rows('Huevos', { category: 'Abarrotes', perishable: true, shelfLifeDays: 28 }, [
  'Huevos | | 1 und',
  'Huevos | | 15 und',
  'Huevos | | 30 und',
]);

const EMBUTIDOS = rows('Embutidos', { category: 'Embutidos', perishable: true, shelfLifeDays: 30 }, [
  ...brands('Hot dog', ['San Fernando', 'Otto Kunz', 'Braedt', 'Razzeto'], ['8 und']),
  ...brands('Salchicha tipo Viena', ['San Fernando', 'Otto Kunz', 'Braedt', 'La Segoviana'], ['200 g']),
  ...brands('Jamonada', ['San Fernando', 'Otto Kunz', 'Braedt', 'La Segoviana'], ['250 g']),
  ...brands('Jamón del país', ['San Fernando', 'Otto Kunz'], ['250 g']),
  ...brands('Jamón de pavo', ['San Fernando', 'Braedt'], ['250 g']),
  ...brands('Mortadela', ['San Fernando', 'Braedt'], ['250 g']),
  ...brands('Chorizo parrillero', ['San Fernando', 'Otto Kunz', 'Braedt'], ['250 g']),
  'Tocino | San Fernando | 200 g',
  'Nuggets de pollo | San Fernando | 300 g',
  'Hamburguesa de pollo | San Fernando | 4 und',
  'Hamburguesa de res | San Fernando | 4 und',
]);

const LACTEOS_LARGA = rows('Lácteos', { category: 'Lácteos' }, [
  ...brands('Leche evaporada', ['Gloria', 'Ideal', 'Pura Vida', 'Bonlé', 'Laive'], ['400 g']),
  ...brands('Leche evaporada', ['Gloria', 'Ideal'], ['170 g']),
  'Leche evaporada light | Gloria | 400 g',
  ...brands('Leche condensada', ['Nestlé', 'Gloria', 'Laive'], ['393 g']),
  ...brands('Leche UHT entera', ['Gloria', 'Laive'], ['1 L']),
  'Leche UHT descremada | Gloria | 1 L',
  'Leche UHT chocolatada | Gloria | 200 ml',
  'Leche chocolatada | Milkito | 180 ml',
  ...brands('Leche en polvo', ['Gloria', 'Ideal'], ['400 g']),
]);

const LACTEOS_FRESCOS = rows('Lácteos', { category: 'Lácteos', perishable: true, shelfLifeDays: 20 }, [
  ...sizes('Yogur', 'Gloria', ['500 ml', '1 L', '1.7 L']),
  ...sizes('Yogur sabor fresa', 'Gloria', ['500 ml', '1 L']),
  ...sizes('Yogur sabor durazno', 'Gloria', ['500 ml', '1 L']),
  ...sizes('Yogur sabor vainilla', 'Gloria', ['500 ml', '1 L']),
  ...sizes('Yogur', 'Laive', ['500 ml', '1 L']),
  'Yogur | Pura Vida | 500 ml',
  'Yogur | Danlac | 1 L',
  ...brands('Yogur bebible', ['Gloria', 'Laive'], ['180 ml']),
  'Queso fresco | | 1 kg',
  'Queso fresco | Gloria | 250 g',
  ...brands('Queso edam', ['Gloria', 'Laive'], ['250 g']),
  'Queso mantecoso | Laive | 250 g',
  'Queso crema | Gloria | 200 g',
  'Queso rallado | Gloria | 100 g',
  ...brands('Mantequilla', ['Gloria', 'Laive'], ['100 g', '200 g']),
  ...brands('Margarina', ['Laive'], ['200 g']),
  'Manjarblanco | Gloria | 250 g',
  'Manjarblanco | Laive | 250 g',
  'Crema de leche | Gloria | 200 ml',
  'Leche fresca | Gloria | 1 L',
]);

const LIMPIEZA = rows('Limpieza', { category: 'Limpieza' }, [
  ...brands('Detergente en polvo', ['Bolívar', 'Opal'], ['380 g', '800 g', '2 kg']),
  ...brands('Detergente en polvo', ['Ariel', 'Ace'], ['400 g', '850 g']),
  'Detergente en polvo | Patito | 400 g',
  ...brands('Detergente líquido', ['Ariel', 'Bolívar', 'Ace'], ['1 L']),
  ...sizes('Lejía', 'Clorox', ['500 ml', '1 L', '2 L']),
  ...brands('Lejía', ['Sapolio', 'Ayudín'], ['1 L']),
  ...brands('Lavavajilla en crema', ['Ayudín', 'Sapolio'], ['180 g', '400 g']),
  'Lavavajilla en crema | Ayudín | 900 g',
  ...brands('Lavavajilla líquido', ['Sapolio', 'Ayudín'], ['500 ml']),
  ...brands('Jabón de ropa en barra', ['Bolívar', 'Marsella', 'Sapolio'], ['230 g']),
  ...brands('Limpiatodo', ['Sapolio', 'Poett'], ['900 ml']),
  ...brands('Desinfectante', ['Sapolio', 'Poett', 'Clorox'], ['900 ml']),
  'Quitagrasa | Sapolio | 500 ml',
  'Bolsa de basura | | 10 und',
  'Bolsa de basura grande | | 10 und',
  'Escoba | | 1 und',
  'Recogedor | | 1 und',
  'Trapeador | | 1 und',
  'Esponja de cocina | | 1 und',
  'Paño absorbente | | 1 und',
  'Guantes de limpieza | | 1 par',
  ...brands('Papel higiénico', ['Elite', 'Suave', 'Noble', 'Paracas'], ['4 rollos']),
  'Papel higiénico | Elite | 12 rollos',
  ...brands('Papel toalla', ['Elite', 'Noble'], ['2 rollos']),
  ...brands('Servilletas', ['Elite', 'Paracas', 'Noble'], ['100 und']),
]);

const HOGAR = rows('Hogar', { category: 'Hogar' }, [
  'Pilas AA | | 2 und',
  'Pilas AAA | | 2 und',
  'Fósforos | | 1 caja',
  'Velas | | 4 und',
  'Encendedor | | 1 und',
  'Foco LED | | 1 und',
  'Carbón | | 3 kg',
]);

const CUIDADO = rows('Cuidado personal', { category: 'Cuidado personal' }, [
  ...sizes('Pasta dental', 'Colgate', ['75 ml', '100 ml']),
  ...brands('Pasta dental', ['Dento', 'Kolynos'], ['75 ml']),
  'Cepillo de dientes | Colgate | 1 und',
  'Enjuague bucal | Colgate | 250 ml',
  ...brands('Jabón de tocador', ['Protex', 'Camay', 'Rexona'], ['110 g']),
  ...sizes('Shampoo', 'Sedal', ['340 ml']),
  'Shampoo | Pantene | 400 ml',
  'Shampoo | Head & Shoulders | 375 ml',
  'Shampoo en sachet | Sedal | 1 und',
  'Acondicionador | Sedal | 340 ml',
  'Desodorante en barra | Rexona | 50 g',
  'Desodorante en aerosol | Rexona | 150 ml',
  ...brands('Pañales talla M', ['Huggies', 'Babysec'], ['30 und']),
  ...brands('Pañales talla G', ['Huggies', 'Babysec'], ['30 und']),
  'Pañales talla XG | Babysec | 30 und',
  ...brands('Toallas higiénicas', ['Nosotras', 'Ladysoft'], ['8 und']),
  'Protectores diarios | Nosotras | 15 und',
  'Máquina de afeitar | Gillette | 1 und',
  'Espuma de afeitar | Gillette | 150 g',
  'Algodón | | 50 g',
  'Alcohol | | 250 ml',
  'Alcohol en gel | | 250 ml',
  'Curitas | | 10 und',
]);

const GALLETAS = rows('Galletas', { category: 'Galletas' }, [
  ...brands('Galleta de soda', ['Field', 'Soda V', 'Casino'], ['6 und']),
  ...brands('Galleta de agua', ['Field', 'Casino'], ['6 und']),
  ...sizes('Galleta rellena chocolate', 'Oreo', ['6 und']),
  ...sizes('Galleta rellena vainilla', 'Oreo', ['6 und']),
  ...brands('Galleta rellena chocolate', ['Field', 'Casino'], ['6 und']),
  ...brands('Galleta rellena vainilla', ['Field', 'Casino'], ['6 und']),
  ...brands('Galleta rellena fresa', ['Field', 'Casino'], ['6 und']),
  ...brands('Galleta', ['Ritz', 'Margarita', 'Glacitas', 'Morochas', 'Club Social', 'Tentación', 'Charada', 'Rellenitas', 'Coronita', 'Picaras'], ['6 und']),
  'Galleta de coco | Field | 6 und',
  'Galleta de avena | Field | 6 und',
  'Galleta integral | Field | 6 und',
]);

const GOLOSINAS = rows('Golosinas', { category: 'Golosinas' }, [
  ...brands('Chocolate', ['Sublime', 'Triángulo', 'Princesa', 'Cua Cua', 'Doña Pepa', 'Donofrio'], ['30 g']),
  'Chocolate con almendras | Sublime | 30 g',
  'Chocolate crocante | Nestlé | 30 g',
  'Tableta de chocolate | Nestlé | 100 g',
  'Tableta de chocolate | Sublime | 100 g',
  'Caramelo | Halls | 1 und',
  'Caramelos de leche | Arcor | 1 bolsa',
  ...brands('Caramelos masticables', ['Ambrosoli', 'Arcor'], ['1 bolsa']),
  ...brands('Chicle', ['Trident', 'Adams'], ['1 und']),
  'Chupetín | Arcor | 1 und',
  'Chupetín | | 1 und',
  'Gomitas | | 100 g',
  'Marshmallow | | 100 g',
  'Alfajor | Donofrio | 1 und',
  'Alfajor | Doña Pepa | 1 und',
  'Turrón | Doña Pepa | 1 und',
  'Obleas | | 1 und',
  'Helado en barra | Donofrio | 1 und',
  'Helado en vaso | Donofrio | 1 und',
]);

const SNACKS = rows('Snacks', { category: 'Snacks' }, [
  ...sizes('Papas fritas', 'Lay\'s', ['38 g', '90 g', '150 g']),
  'Papas fritas | Inka Chips | 28 g',
  'Chifles | Inka Chips | 50 g',
  ...sizes('Piqueo', 'Doritos', ['40 g', '120 g']),
  ...sizes('Piqueo', 'Cheetos', ['40 g', '100 g']),
  ...sizes('Piqueo', 'Piqueo Snax', ['40 g', '120 g']),
  ...brands('Piqueo', ['Karinto', 'Cuates', 'Tor-tees', 'Chizitos'], ['40 g']),
  'Canchita | | 100 g',
  'Maní | | 100 g',
  'Habas fritas | | 100 g',
  'Pasas | | 100 g',
]);

const PAN = rows('Panadería', { category: 'Panadería', perishable: true, shelfLifeDays: 3 }, [
  'Pan francés | | 1 und',
  'Pan de yema | | 1 und',
  'Pan ciabatta | | 1 und',
  'Pan integral | | 1 und',
  'Pan de hamburguesa | Bimbo | 4 und',
  'Pan de hot dog | Bimbo | 6 und',
  'Keke | | 1 und',
  'Empanada | | 1 und',
  'Tostadas | | 1 paquete',
]);

const PAN_ENVASADO = rows('Panadería', { category: 'Panadería', perishable: true, shelfLifeDays: 10 }, [
  ...brands('Pan de molde', ['Bimbo', 'Unión', 'Todinno'], ['450 g']),
  'Pan de molde integral | Bimbo | 450 g',
  'Panetón | Todinno | 900 g',
]);

const VERDURAS = rows('Verduras a granel', { category: 'Frutas y verduras', unit: 'kg', igv: 'exonerado', perishable: true, shelfLifeDays: 10 }, bare([
  'Papa blanca', 'Papa amarilla', 'Papa huayro', 'Papa canchán', 'Camote amarillo', 'Camote morado', 'Yuca', 'Olluco',
  'Cebolla roja', 'Cebolla blanca', 'Cebolla china', 'Ajo', 'Tomate', 'Zanahoria', 'Limón', 'Ají amarillo', 'Rocoto',
  'Pimiento', 'Choclo', 'Lechuga', 'Culantro', 'Perejil', 'Apio', 'Beterraga', 'Pepino', 'Zapallo', 'Zapallo macre',
  'Col', 'Brócoli', 'Coliflor', 'Vainita', 'Espinaca', 'Arveja verde', 'Habas', 'Jengibre', 'Nabo', 'Berenjena',
  'Hierbabuena', 'Huacatay',
]));

const FRUTAS = rows('Frutas a granel', { category: 'Frutas y verduras', unit: 'kg', igv: 'exonerado', perishable: true, shelfLifeDays: 7 }, bare([
  'Plátano de seda', 'Plátano de isla', 'Manzana', 'Manzana delicia', 'Naranja', 'Mandarina', 'Palta fuerte',
  'Palta hass', 'Papaya', 'Piña', 'Uva', 'Fresa', 'Mango', 'Maracuyá', 'Sandía', 'Melón', 'Pera', 'Durazno',
  'Granadilla', 'Lúcuma', 'Chirimoya', 'Limón dulce', 'Aguaymanto', 'Ciruela',
]));

/** Los grupos en el orden de la pantalla. */
export const PANTRY_TEMPLATE: readonly PantryItem[] = [
  GASEOSAS, AGUAS, FIDEOS, ARROZ, CONSERVAS, HUEVOS, EMBUTIDOS, LACTEOS_LARGA, LACTEOS_FRESCOS, LIMPIEZA, HOGAR, CUIDADO,
  GALLETAS, GOLOSINAS, SNACKS, PAN, PAN_ENVASADO, VERDURAS, FRUTAS,
].flat();

/** Nombre completo de un ítem (el que ve la Caja): «Gaseosa Inca Kola 500 ml». */
export const pantryLabel = (item: Pick<PantryItem, 'name' | 'brand' | 'content'>): string => productLabel(item);

/** Clave estable de un ítem: sirve para marcarlo en la pantalla y para detectar los que ya están. */
export const pantryKey = (item: Pick<PantryItem, 'name' | 'brand' | 'content'>): string => foldText(pantryLabel(item));

export interface PantryGroup {
  id: string;
  label: string;
  items: readonly PantryItem[];
}

/** Los grupos en orden de aparición (Lácteos junta sus dos listas). */
export function pantryGroups(items: readonly PantryItem[] = PANTRY_TEMPLATE): PantryGroup[] {
  const map = new Map<string, PantryItem[]>();
  for (const it of items) {
    const list = map.get(it.group);
    if (list) list.push(it);
    else map.set(it.group, [it]);
  }
  return [...map].map(([label, list]) => ({ id: label, label, items: list }));
}

export type PantryProductInput = Omit<Product, 'id' | 'stock' | 'minStock'> & { stock: number; minStock: number };

export interface PantryPlan {
  /** Productos listos para `repo.importProducts`: inactivos, precio 0, sin stock, con código interno. */
  inputs: PantryProductInput[];
  /** Los que no se crean (ya están en el catálogo). */
  skipped: { label: string; reason: string }[];
}

/**
 * Arma el alta de los ítems elegidos. Omite los que ya existen (mismo nombre completo, activos o no). Cada producto
 * nuevo lleva un código interno consecutivo (200…), precio 0 y `active: false`: no se vende hasta tener precio.
 */
export function pantryProductInputs(items: readonly PantryItem[], existing: readonly Product[]): PantryPlan {
  const have = new Set(existing.map((p) => foldText(productLabel(p))));
  const inputs: PantryProductInput[] = [];
  const skipped: PantryPlan['skipped'] = [];
  let seq = Number(nextInternalCode(existing).slice(3, 12));
  for (const item of items) {
    const label = pantryLabel(item);
    const key = foldText(label);
    if (have.has(key)) {
      skipped.push({ label, reason: 'Ya está en tus productos' });
      continue;
    }
    have.add(key);
    const profile = cleanProfile(
      {
        brand: item.brand,
        content: item.content,
        note: PANTRY_NOTE,
        igv: item.igv,
        perishable: item.perishable,
        shelfLifeDays: item.shelfLifeDays,
        aliases: item.aliases,
      },
      { unit: item.unit, minStock: 0 },
    );
    if ('error' in profile) {
      skipped.push({ label, reason: profile.error });
      continue;
    }
    inputs.push({
      barcode: internalEAN13(seq++),
      name: item.name,
      priceCents: 0,
      unit: item.unit,
      active: false,
      stock: 0,
      minStock: 0,
      category: item.category,
      ...profile.profile,
    });
  }
  return { inputs, skipped };
}
