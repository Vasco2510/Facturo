import { describe, expect, it } from 'vitest';
import {
  DEFAULT_CASH_GREETING,
  DEFAULT_MODULE_NAMES,
  DEFAULT_TEXTS,
  TEXT_LIMITS,
  cashGreetingOf,
  headerNameOf,
  moduleLabel,
  normalizeTexts,
  sameTexts,
  textsProblem,
  trimTexts,
} from './texts';
import { APP_MODULES, resolveNav, visibleModules } from './access';
import { DEFAULT_SETTINGS, normalizeSettings, settingsProblem } from './settings';
import { ticketModel, TICKET_DISCLAIMER } from './ticket';
import { sampleSale } from './appearance';
import { settingsChangeText } from './activity';
import type { User } from './users';

const owner = { id: 'u1', name: 'Dueño', role: 'owner', active: true, permissions: [] } as unknown as User;

describe('Textos editables (bloque 144): valores por defecto', () => {
  it('los nombres de fábrica son los de APP_MODULES', () => {
    expect(APP_MODULES.map((m) => DEFAULT_MODULE_NAMES[m.id])).toEqual(APP_MODULES.map((m) => m.label));
  });

  it('de fábrica: cabecera con el nombre del negocio, saludo de siempre, ticket como antes', () => {
    expect(DEFAULT_SETTINGS.texts).toEqual(DEFAULT_TEXTS);
    expect(headerNameOf(DEFAULT_SETTINGS)).toBe('Mi Tienda');
    expect(headerNameOf({ businessName: 'Bodega Rosita', texts: DEFAULT_TEXTS })).toBe('Bodega Rosita');
    expect(cashGreetingOf(DEFAULT_TEXTS)).toBe(DEFAULT_CASH_GREETING);
    const t = ticketModel(sampleSale(), DEFAULT_SETTINGS, () => 'hoy');
    expect(t.header).toEqual(['Mi Tienda']);
    expect(t.footer).toEqual([DEFAULT_SETTINGS.ticketFooter, TICKET_DISCLAIMER]);
    for (const m of APP_MODULES) expect(moduleLabel(m.id, DEFAULT_TEXTS)).toBe(m.label);
    expect(moduleLabel('caja', undefined)).toBe('Caja');
  });

  it('vacío vuelve al valor por defecto', () => {
    const t = { ...DEFAULT_TEXTS, headerName: '   ', cashGreeting: '  ', moduleNames: { caja: ' ', vitrina: '' } };
    expect(headerNameOf({ businessName: 'Rosita', texts: t })).toBe('Rosita');
    expect(cashGreetingOf(t)).toBe(DEFAULT_CASH_GREETING);
    expect(moduleLabel('caja', t)).toBe('Caja');
    expect(moduleLabel('vitrina', t)).toBe('Vitrina');
    expect(trimTexts(t).moduleNames).toEqual({});
  });

  it('migra los datos guardados antes: sin textos queda todo como estaba', () => {
    const old = normalizeSettings({ businessName: 'Bodega Rosita', ticketFooter: 'Vuelva pronto' });
    expect(old.texts).toEqual(DEFAULT_TEXTS);
    expect(old.ticketFooter).toBe('Vuelva pronto');
    // Datos raros: se descartan módulos desconocidos y valores que no son texto.
    const raw = normalizeTexts({ headerName: 5, cashGreeting: 'Hola', moduleNames: { caja: 'Vender', otro: 'X', equipo: 3, finanzas: '  ' } });
    expect(raw).toEqual({ ...DEFAULT_TEXTS, cashGreeting: 'Hola', moduleNames: { caja: 'Vender' } });
    expect(normalizeTexts(null)).toEqual(DEFAULT_TEXTS);
  });
});

describe('Textos editables: validación', () => {
  it('respeta el largo máximo de cada texto (después de quitar espacios)', () => {
    expect(textsProblem(DEFAULT_TEXTS)).toBeNull();
    expect(textsProblem({ ...DEFAULT_TEXTS, headerName: 'x'.repeat(TEXT_LIMITS.headerName) })).toBeNull();
    expect(textsProblem({ ...DEFAULT_TEXTS, headerName: ` ${'x'.repeat(TEXT_LIMITS.headerName)} ` })).toBeNull();
    expect(textsProblem({ ...DEFAULT_TEXTS, headerName: 'x'.repeat(TEXT_LIMITS.headerName + 1) })).toBe('Nombre en la cabecera: hasta 40 caracteres');
    expect(textsProblem({ ...DEFAULT_TEXTS, cashGreeting: 'x'.repeat(81) })).toMatch(/Saludo de la Caja: hasta 80/);
    expect(textsProblem({ ...DEFAULT_TEXTS, ticketHeader: 'x'.repeat(81) })).toMatch(/Encabezado del ticket/);
    expect(textsProblem({ ...DEFAULT_TEXTS, ticketSocial: 'x'.repeat(61) })).toMatch(/Redes o WhatsApp/);
    expect(textsProblem({ ...DEFAULT_TEXTS, ticketNote: 'x'.repeat(121) })).toMatch(/Pie del ticket/);
    expect(textsProblem({ ...DEFAULT_TEXTS, moduleNames: { cuentas: 'x'.repeat(16) } })).toBeNull();
    expect(textsProblem({ ...DEFAULT_TEXTS, moduleNames: { cuentas: 'x'.repeat(17) } })).toBe('Nombre del módulo Cuentas: hasta 16 caracteres');
  });

  it('dos módulos no pueden llamarse igual (sin importar mayúsculas)', () => {
    expect(textsProblem({ ...DEFAULT_TEXTS, moduleNames: { caja: 'vitrina' } })).toBe('Los módulos Caja y Vitrina no pueden llamarse igual');
    expect(textsProblem({ ...DEFAULT_TEXTS, moduleNames: { caja: 'Ventas', cuentas: 'VENTAS' } })).toMatch(/Caja y Cuentas/);
    // Intercambiar nombres sí se puede.
    expect(textsProblem({ ...DEFAULT_TEXTS, moduleNames: { caja: 'Vitrina', vitrina: 'Caja' } })).toBeNull();
  });

  it('la configuración no se guarda con textos inválidos', () => {
    expect(settingsProblem({ ...DEFAULT_SETTINGS, texts: { ...DEFAULT_TEXTS, ticketNote: 'x'.repeat(200) } })).toMatch(/Pie del ticket/);
    expect(settingsProblem({ ...DEFAULT_SETTINGS, ticketFooter: 'x'.repeat(201) })).toMatch(/agradecimiento/);
  });

  it('compara sin espacios de más y sin nombres iguales a los de fábrica', () => {
    expect(sameTexts(DEFAULT_TEXTS, { ...DEFAULT_TEXTS, moduleNames: { caja: 'Caja' } })).toBe(true);
    expect(sameTexts(DEFAULT_TEXTS, { ...DEFAULT_TEXTS, headerName: 'X' })).toBe(false);
  });
});

describe('Textos editables: dónde se ven', () => {
  it('la cabecera muestra los nombres propios de los módulos', () => {
    const texts = { ...DEFAULT_TEXTS, moduleNames: { caja: 'Vender', finanzas: 'Plata' } };
    const mods = visibleModules(owner, texts);
    expect(mods.map((m) => m.label)).toEqual(['Vender', 'Vitrina', 'Almacén', 'Cuentas', 'Plata', 'Equipo']);
    expect(visibleModules(owner).map((m) => m.label)).toEqual(['Caja', 'Vitrina', 'Almacén', 'Cuentas', 'Finanzas', 'Equipo']);
    expect(resolveNav(owner, 'finanzas', undefined, texts)?.module.label).toBe('Plata');
  });

  it('el ticket lleva encabezado, agradecimiento, redes y pie, sin líneas vacías', () => {
    const s = {
      ...DEFAULT_SETTINGS,
      businessName: 'Bodega Rosita',
      ticketFooter: '¡Gracias, vecino!',
      texts: { ...DEFAULT_TEXTS, headerName: 'Rosita', ticketHeader: ' Abierto de 7 a 22 h ', ticketSocial: 'WhatsApp 987 654 321', ticketNote: 'Cambios en 7 días' },
    };
    const t = ticketModel(sampleSale(), s, () => 'hoy');
    // El ticket usa el nombre del negocio, no el corto de la cabecera.
    expect(t.header).toEqual(['Bodega Rosita', 'Abierto de 7 a 22 h']);
    expect(t.footer).toEqual(['¡Gracias, vecino!', 'WhatsApp 987 654 321', 'Cambios en 7 días', TICKET_DISCLAIMER]);
    const sinGracias = ticketModel(sampleSale(), { ...s, ticketFooter: '  ', texts: DEFAULT_TEXTS }, () => 'hoy');
    expect(sinGracias.footer).toEqual([TICKET_DISCLAIMER]);
  });

  it('la bitácora nombra «textos» cuando cambian', () => {
    expect(settingsChangeText(DEFAULT_SETTINGS, { ...DEFAULT_SETTINGS, texts: { ...DEFAULT_TEXTS, cashGreeting: 'Hola' } })).toBe('Cambió: textos');
  });
});
