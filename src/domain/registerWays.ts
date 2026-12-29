import type { ModuleSection } from './access';

/**
 * Las vías para registrar productos (bloque 190), para la tarjeta «Cómo registrar productos» de Vitrina › Productos.
 * Ayuda en contexto (Nielsen 10) y reconocer antes que recordar (Nielsen 6): cada vía dice cuándo conviene y lleva a su
 * pantalla. `section` = pantalla a la que lleva; `here` = se hace en esta misma pantalla (el formulario de abajo).
 */
export interface RegisterWay {
  id: 'voz' | 'formulario' | 'plantilla' | 'importar' | 'comprobante' | 'caja';
  title: string;
  /** Cuándo conviene, en una línea. */
  when: string;
  /** Cómo se hace, en una línea. */
  how: string;
  section?: ModuleSection;
  here?: boolean;
  /** Botón para ir. */
  action: string;
}

export const REGISTER_WAYS: readonly RegisterWay[] = [
  {
    id: 'voz',
    title: 'Escanear y dictar',
    when: 'Para registrar productos uno por uno con el celular en la mano. La forma más rápida.',
    how: 'Escaneas el código (suena el pitido), dices cómo es —nombre, marca, contenido, precio, costo, stock— y revisas antes de guardar.',
    section: 'registrar',
    action: 'Ir a Registrar',
  },
  {
    id: 'formulario',
    title: 'Formulario',
    when: 'Para un producto con muchos datos (por mayor, granel, combo) o para corregir uno que ya existe.',
    how: 'Llenas los campos de «Nuevo producto», más abajo. También puedes tocar «Dictar» para que se llenen solos.',
    here: true,
    action: 'Ir al formulario',
  },
  {
    id: 'plantilla',
    title: 'Plantilla de bodega',
    when: 'Al empezar: crea de una vez los productos típicos de una bodega, sin precio y desactivados.',
    how: 'Eliges lo que vendes; después les pones código y precio al escanearlos en Registrar.',
    section: 'plantilla',
    action: 'Ir a Plantilla',
  },
  {
    id: 'importar',
    title: 'Importar desde Excel',
    when: 'Si ya tienes tu lista de productos y precios en Excel o en otro sistema.',
    how: 'Guardas la hoja como CSV y la subes; antes de aplicar ves qué se crea y qué se cambia.',
    section: 'importar',
    action: 'Ir a Importar',
  },
  {
    id: 'comprobante',
    title: 'Desde la factura del proveedor',
    when: 'Cuando llega mercadería: registras la compra y, de paso, el costo y el stock.',
    how: 'Tomas foto a la factura o boleta, copias las líneas y la aplicas.',
    section: 'comprobantes',
    action: 'Ir a Comprobantes',
  },
  {
    id: 'caja',
    title: 'En la caja, al vender',
    when: 'Si un cliente trae algo que todavía no está registrado.',
    how: 'Al escanear un código desconocido en la Caja, «Registrar rápido» pide lo mínimo; quien tenga permiso lo autoriza.',
    section: 'vender',
    action: 'Ir a la Caja',
  },
];

/** Las vías que la persona puede usar: las de esta pantalla y las de pantallas que tiene permitidas. */
export function registerWaysFor(allowed: readonly ModuleSection[]): RegisterWay[] {
  return REGISTER_WAYS.filter((w) => w.here || (w.section != null && allowed.includes(w.section)));
}
