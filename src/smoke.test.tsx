import { describe, expect, it } from 'vitest';

// Prueba de humo sin navegador: cada pantalla se dibuja una vez en el servidor sin lanzar errores.
// No reemplaza la prueba en un navegador real (bloque 26), pero atrapa fallos de render tempranos.
function fakeBrowser() {
  const data = new Map<string, string>();
  const storage = {
    getItem: (k: string) => data.get(k) ?? null,
    setItem: (k: string, v: string) => void data.set(k, v),
    removeItem: (k: string) => void data.delete(k),
  };
  const g = globalThis as Record<string, unknown>;
  g.localStorage = storage;
  const session = new Map<string, string>();
  g.sessionStorage = {
    getItem: (k: string) => session.get(k) ?? null,
    setItem: (k: string, v: string) => void session.set(k, v),
    removeItem: (k: string) => void session.delete(k),
  };
  g.window = { localStorage: storage, matchMedia: () => ({ matches: false }), addEventListener: () => {}, removeEventListener: () => {} };
  return storage;
}

describe('pantallas (render en servidor)', () => {
  it('la caja, el historial, el cierre y cada módulo se dibujan', async () => {
    const storage = fakeBrowser();
    storage.setItem('pos-app/cart', JSON.stringify({ v: 1, lines: [{ productId: 'p1', barcode: '2000000000015', name: 'Arroz', unitPriceCents: 480, quantity: 2, stock: 40, discount: { kind: 'percent', value: 10, reason: 'fecha' } }] }));
    storage.setItem('pos-app/held-sales', JSON.stringify({ v: 1, held: [{ id: 'h1', at: '2026-12-16T15:00:00Z', cashier: 'Caja 1', note: 'fue por pan', lines: [{ productId: 'p2', barcode: '2000000000022', name: 'Azúcar', unitPriceCents: 420, quantity: 1, stock: 10 }] }] }));
    const { renderToString } = await import('react-dom/server');
    const { createElement } = await import('react');
    const { App } = await import('./App');
    const { SettingsProvider } = await import('./settings/SettingsContext');
    const { HistoryView } = await import('./components/HistoryView');
    const { ClosingView } = await import('./components/ClosingView');
    const { ModuleView } = await import('./components/ModuleView');
    const { visibleModules, resolveNav } = await import('./domain/access');
    const { ImportProducts } = await import('./components/admin/ImportProducts');
    const { ReportsView } = await import('./components/admin/ReportsView');
    const { LabelsView } = await import('./components/admin/LabelsView');
    const { CustomersView } = await import('./components/admin/CustomersView');
    const { PromotionsView } = await import('./components/admin/PromotionsView');
    const { InventoryReport } = await import('./components/admin/InventoryReport');
    const { AccountingReport } = await import('./components/admin/AccountingReport');
    const { SuppliersView } = await import('./components/admin/SuppliersView');
    const { InventoryView } = await import('./components/admin/InventoryView');
    const { PurchasesView } = await import('./components/admin/PurchasesView');
    const { ExpiryView } = await import('./components/admin/ExpiryView');
    const { CreditView } = await import('./components/admin/CreditView');
    const { WasteReport } = await import('./components/admin/WasteReport');
    const { ShiftPanel } = await import('./components/ShiftPanel');
    const { CheckoutView } = await import('./components/CheckoutView');
    const { LabelsSheet } = await import('./print/LabelsSheet');
    const { shelfLabel } = await import('./domain/labels');
    const { BackupView } = await import('./components/admin/BackupView');
    const { ActivityView } = await import('./components/admin/ActivityView');
    const { StorageAlert } = await import('./components/StorageAlert');
    const { initData } = await import('./data');
    // Sin IndexedDB (como aquí) la app sigue con localStorage.
    expect((await initData()).kind).toBe('localStorage');
    const { repo } = await import('./data');
    const { writeSession } = await import('./domain/login');
    const { LoginView } = await import('./components/LoginView');
    const { TeamView, TeamForm } = await import('./components/admin/TeamView');
    const { newDraft } = await import('./domain/team');
    const users = await repo.listUsers();
    // Sin sesión en la pestaña se dibuja la pantalla de ingreso con el Dueño (instalación nueva: sin PIN).
    const login = renderToString(createElement(SettingsProvider, null, createElement(App, { initialUsers: users })));
    expect(login).toContain('¿Quién entra?');
    expect(login).toContain('Dueño');
    expect(login).toContain('sin PIN');
    expect(login).toContain('Hecho con Facturo');
    expect(login).not.toContain('Cobrar');
    expect(renderToString(createElement(LoginView, { users: [], onLogin: () => {} }))).toContain('No hay usuarios activos');
    // Con sesión del Dueño entra a Inicio (bloque 224): accesos rápidos y los dos botones grandes.
    writeSession(globalThis.sessionStorage, { userId: users[0].id, at: '2026-12-16T15:00:00Z' });
    const { startRemembered, withNav, writeRemembered } = await import('./domain/rememberedSession');
    // Recordada en Caja: al abrir, vuelve a donde estaba.
    const inCaja = (id: string) => writeRemembered(globalThis.localStorage, withNav(startRemembered(id, new Date()), 'caja', 'vender', new Date()));
    globalThis.localStorage.removeItem('pos-app/remembered-session');
    const inicio = renderToString(createElement(SettingsProvider, null, createElement(App, { initialUsers: users }))).replace(/<!-- -->/g, '');
    for (const t of ['aria-label="Inicio"', 'Accesos rápidos', 'Consultar precio', 'Movimiento del día', 'Ver todo', '>Escanear<', 'Cambiar el segundo botón']) expect(inicio).toContain(t);
    expect(inicio).not.toContain('Cobrar');
    inCaja(users[0].id);
    const html = renderToString(createElement(SettingsProvider, null, createElement(App, { initialUsers: users })));
    // Bloque 233: la franja es una línea («Nombre – Rol» y el menú); Mi PIN y Cambiar de usuario están en el menú.
    // Bloque 248: si el nombre es el rol, sale una sola vez.
    expect(html.replace(/<!-- -->/g, '')).toContain('<span class="topbar-who">Dueño</span>');
    expect(html).toContain('aria-label="Menú"');
    expect(html).not.toContain('Mi PIN');
    // Bloque 256: los módulos van en la barra lateral (PC); en Caja no hay barra inferior (tiene su barra de cobro).
    for (const label of ['Almacén', 'Caja', 'Vitrina', 'Cuentas', 'Finanzas', 'Equipo']) expect(html).toContain(`<span>${label}</span></button>`);
    expect(html).toContain('class="side-nav"');
    expect(html).not.toContain('class="bottom-nav"');
    const { AppMenu } = await import('./components/AppMenu');
    const noop0 = () => {};
    const menuProps = { user: { name: 'Rosa', role: 'vendedor' as const }, modules: visibleModules(users[0]), current: 'caja' as const, canConfigure: true, onlyOnePerson: false, onHome: noop0, onModule: noop0, onConfigure: noop0, onPin: noop0, onLock: noop0, onClose: noop0 };
    const menu = renderToString(createElement(AppMenu, menuProps)).replace(/<!-- -->/g, '');
    for (const t of ['Rosa – Vendedor', 'Ir a', 'Inicio', 'Caja', 'Mi cuenta', 'Mi PIN', 'Configuración', 'Cambiar de usuario', 'Cerrar el menú']) expect(menu, t).toContain(t);
    expect(menu).not.toContain('Salir de la nube');
    const cloudMenu = renderToString(createElement(AppMenu, { ...menuProps, onlyOnePerson: true, account: { email: 'duena@tienda.pe', becameOwner: true, onSignOut: noop0 } })).replace(/<!-- -->/g, '');
    for (const t of ['duena@tienda.pe', 'Quedaste como dueño del negocio', 'Bloquear', 'Salir de la nube']) expect(cloudMenu, t).toContain(t);
    expect(html).not.toContain('Admin');
    expect(html).toContain('Arroz');
    expect(html).toContain('Cobrar');
    expect(html).toContain("fecha"); // el descuento de línea guardado se muestra
    expect(html).toContain('fue por pan'); // venta en espera guardada
    expect(html).toContain('Atender a otro cliente'); // bloque 234/259: dentro de «Más opciones»
    // Bloque 259: barrita de clientes a la vez (el de la espera y el del carrito), un solo campo y «Escanear».
    for (const t of ['Clientes que se atienden a la vez', 'sale-chip active', 'Ver la lista de cada cliente', 'Escanea o busca: nombre, 1 L, 500 g', 'Escanear</button>'])
      expect(html.replace(/<!-- -->/g, ''), t).toContain(t);
    expect(html).not.toContain('Buscar por nombre, categoría o código');
    expect(html).toContain('Más opciones');
    const wrap = (el: ReturnType<typeof createElement>) => renderToString(createElement(SettingsProvider, null, el));
    expect(wrap(createElement(HistoryView))).toBeTruthy();
    expect(wrap(createElement(ClosingView))).toContain('Cierre');
    // Bloque 110: cada pantalla de cada módulo se dibuja para el dueño, con las pestañas de su módulo.
    const owner0 = users[0];
    const modules = visibleModules(owner0);
    expect(modules.map((m) => m.id)).toEqual(['caja', 'vitrina', 'almacen', 'cuentas', 'finanzas', 'equipo']);
    const screen = (mod: (typeof modules)[number], section: (typeof modules)[number]['sections'][number]['id'], u = owner0) =>
      wrap(createElement(ModuleView, { module: mod, section, onGo: () => {}, user: u }));
    for (const m of modules) {
      for (const s of m.sections) {
        const out = screen(m, s.id);
        expect(out, `${m.label} › ${s.label}`).toBeTruthy();
        // Con más de una pantalla, el módulo muestra sus pestañas.
        if (m.sections.length > 1) for (const other of m.sections) expect(out).toContain(`>${other.label}</button>`);
      }
    }
    const byId = (id: string) => modules.find((m) => m.id === id)!;
    // Bloque 228: Vitrina › Mercado (sin lecturas todavía; en local, importar el archivo del recolector).
    const mercado = screen(byId('vitrina'), 'mercado');
    for (const t of ['Comparar con el mercado', 'Importar precios', 'Cargando']) expect(mercado, t).toContain(t);
    // Bloques 241–244: Vitrina › Precios y ofertas (pestañas y estado inicial).
    const estrategia = screen(byId('vitrina'), 'estrategia');
    for (const t of ['Precios y ofertas', 'Costos de factura', 'Precio sugerido', 'Plan de ofertas', 'Cargando']) expect(estrategia, t).toContain(t);
    expect(screen(byId('caja'), 'vender')).toContain('Cobrar');
    expect(screen(byId('caja'), 'vender')).not.toContain('Pantallas de');
    const productsScreen = screen(byId('vitrina'), 'productos');
    expect(productsScreen).toContain('Nuevo producto');
    // Bloque 190: cómo registrar productos (abierta con pocos productos) y las herramientas de precios agrupadas.
    for (const text of ['¿Cómo registrar productos?', 'Escanear y dictar', 'Ir a Registrar', 'Precios y revisión', 'id="product-form"']) expect(productsScreen).toContain(text);
    expect(screen(byId('vitrina'), 'importar')).toContain('Cargando');
    // Bloque 183: Vitrina › Registrar, el paso a paso con y sin reconocimiento de voz.
    const reg = screen(byId('vitrina'), 'registrar');
    for (const text of ['1. Escanea el código', 'Sin código', 'Cerrar cámara', 'Código de barras', 'Todavía no registraste', 'Se guarda en este equipo']) expect(reg, text).toContain(text);
    const { RegisterProductsView } = await import('./components/admin/RegisterProductsView');
    const reg0 = await import('./domain/productRegister');
    const dictStep = reg0.setTranscript(reg0.withoutCode(reg0.initialRegisterState(), []), 'gaseosa inca kola de 500 ml a 3.50');
    const withVoice = wrap(createElement(RegisterProductsView, { user: 'Dueño', initial: dictStep, speech: true }));
    for (const text of ['2. Dicta cómo es', '</svg> Dictar', 'Llenar la ficha', 'Escribir a mano', 'gaseosa inca kola de 500 ml a 3.50', '2000000000015']) expect(withVoice, text).toContain(text);
    expect(withVoice).not.toContain('no reconoce voz');
    // Bloque 192: la guía de qué decir, marcada en vivo con lo ya dictado (marca y contenido sí; el precio también).
    const plainVoice = withVoice.replace(/<!-- -->/g, '');
    for (const text of ['Qué decir', 'Marca', ': Inca Kola', ': 500 ml', 'Cuántos tienes', '«tengo 24»', 'Ya está lo necesario']) expect(plainVoice, text).toContain(text);
    // …y «Dictar» en el formulario de Productos, con su panel.
    expect(productsScreen).toContain('</svg> Dictar');
    // Bloque 194: revisión del catálogo por peso, con qué hacer y quién lo registró.
    const { CatalogReview } = await import('./components/admin/CatalogReview');
    const reviewed = wrap(createElement(CatalogReview, { open: true, onPick: () => {}, products: [
      { id: 'r1', barcode: '7750182000123', name: 'Sin precio', priceCents: 0, stock: 0, minStock: 0, unit: 'und' as const, active: true, audit: { createdBy: 'Ana' } },
      { id: 'r2', barcode: '7751271001342', name: 'Sin proveedor', priceCents: 100, costCents: 50, category: 'X', stock: 0, minStock: 0, unit: 'und' as const, active: true },
    ] })).replace(/<!-- -->/g, '');
    for (const text of ['Impide vender (1)', 'No se puede cobrar', 'lo registró Ana', 'Recomendado', 'Por completar según quién los registró: Ana 1']) expect(reviewed, text).toContain(text);
    // Bloque 193: Vitrina › Registros (quién registró cada producto y cuándo).
    const registry = screen(byId('vitrina'), 'registros');
    expect(registry).toMatch(/Cargando|Registros de productos/);
    const { DictationPanel } = await import('./components/admin/DictationPanel');
    const panel = wrap(createElement(DictationPanel, { categories: [], suppliers: [], speech: true, onFill: () => {}, onClose: () => {} })).replace(/<!-- -->/g, '');
    for (const text of ['Qué decir', 'Falta decir: qué es y precio de venta', '</svg> Hablar', 'Llenar el formulario', 'Asistente: Sin IA']) expect(panel, text).toContain(text);
    expect(panel).not.toContain('Vencimiento');
    const noVoice = wrap(createElement(RegisterProductsView, { user: 'Dueño', initial: dictStep, speech: false }));
    for (const text of ['no reconoce voz', 'micrófono del teclado', 'Llenar la ficha', '<textarea']) expect(noVoice, text).toContain(text);
    expect(noVoice).not.toContain('</svg> Dictar');
    // Detección real: con webkitSpeechRecognition en window aparece el botón del micrófono.
    const { speechSupported } = await import('./speech/recognition');
    expect(speechSupported()).toBe(false);
    expect(speechSupported({ webkitSpeechRecognition: class {} as never })).toBe(true);
    const filled = reg0.applyDictation(dictStep, { categories: ['Bebidas'], suppliers: [], today: '2026-12-18' });
    const review = wrap(createElement(RegisterProductsView, { user: 'Dueño', initial: { ...filled, saved: [{ id: 'x', name: 'Pan', isNew: true }] }, speech: false, inCloud: true }));
    for (const text of ['3. Revisa y guarda', 'Guardar producto', 'Dejar en borrador', 'Descartar', 'Volver a dictar', 'mark-alta', 'seguro', 'Precio de venta S/', '3.50', 'Subir foto', 'Tomar foto', '1 producto registrado', 'Se guarda en la nube', 'Vence', 'Proveedor']) expect(review, text).toContain(text);
    // Bloque 271: «Guardar producto» va en la fila del precio de venta, y los borradores tienen su lista.
    expect(review).toMatch(/class="reg-price-row".*Precio de venta S\/.*Guardar producto/s);
    const { RegisterDraftList } = await import('./components/admin/RegisterProductsView');
    const { draftItemOf } = await import('./domain/registerDrafts');
    const draftList = wrap(createElement(RegisterDraftList, { drafts: [{ id: 'b1', updatedAt: '2026-12-28T15:00:00Z', user: 'Dueño', item: draftItemOf(filled) }], onResume: () => {}, onDiscard: () => {}, now: new Date('2026-12-28T15:10:00Z') })).replace(/<!-- -->/g, '');
    for (const text of ['Borradores (1)', 'Seguir', 'Borrar', 'hace 10 min', 'por revisar']) expect(draftList, text).toContain(text);
    expect(wrap(createElement(RegisterDraftList, { drafts: [], onResume: () => {}, onDiscard: () => {} }))).toBe('');
    // Bloque 264: el nombre es un campo que busca fichas (sin abrir la lista hasta que se escribe).
    expect(review).toContain('class="reg-name"');
    // Bloque 184: el asistente por defecto es «Sin IA» y su elección vive en Equipo › Configuración › Asistente.
    expect(withVoice.replace(/<!-- -->/g, '')).toContain('Asistente: Sin IA');
    const settingsScreen = screen(byId('equipo'), 'configuracion');
    for (const text of ['Asistente', 'Sin IA (reglas de siempre)', 'IA en la nube (gratis primero; Claude al final)', 'Otra API compatible con OpenAI', 'nunca datos de clientes', 'necesita la nube', 'Este mes en este equipo']) expect(settingsScreen, text).toContain(text);
    // Bloque 191: el pitido de caja se apaga o prueba en este equipo.
    for (const text of ['Sonido al escanear', 'Caja de supermercado', 'Probar: código leído']) expect(settingsScreen, text).toContain(text);
    // Bloque 221: cuánto se recuerda la sesión en este equipo.
    for (const text of ['Mantener la sesión en este equipo', '12 horas sin usarla', 'No recordar (cerrar al salir)']) expect(settingsScreen, text).toContain(text);
    // Bloque 266: el QR de Yape de la tienda se sube aquí.
    for (const text of ['Cobro con Yape', 'Foto o captura de tu QR de Yape', 'Celular de Yape', 'Titular (como sale en Yape)', 'Avisos de yapeos', 'Activar avisos de yapeos']) expect(settingsScreen, text).toContain(text);
    // Bloque 269: el lector de pistola o de mesa se configura y se prueba en este equipo.
    for (const text of ['Lector de código de barras (pistola o de mesa)', 'Escuchar el', 'El lector termina con', 'Enter (lo normal)', 'Probar lector', 'Prueba del lector: lee un código aquí']) expect(settingsScreen, text).toContain(text);
    // Bloque 270: lector de mesa por puerto serie (fuera del navegador: sin https ni Web Serial, lo explica).
    for (const text of ['Lector por puerto serie (COM)', 'https']) expect(settingsScreen, text).toContain(text);
    expect(screen(byId('cuentas'), 'cierre')).toContain('Cierre');
    // Bloque 122: el inicio de Cuentas es el Movimiento del día.
    expect(byId('cuentas').sections[0].id).toBe('movimiento');
    const dayView = screen(byId('cuentas'), 'movimiento');
    for (const text of ['Movimiento del día', 'Cobrado', 'Compras', 'Gastos', 'Contra ayer y', 'pasado']) expect(dayView).toContain(text);
    expect(screen(byId('almacen'), 'inventario')).toContain('Proveedores');
    // Bloque 166: Almacén › Resumen (primera pantalla del módulo).
    expect(byId('almacen').sections[0].id).toBe('resumen');
    expect(screen(byId('almacen'), 'resumen')).toMatch(/Cargando|Calculando/);
    {
      const { WarehouseSummaryReport } = await import('./components/almacen/WarehouseSummaryView');
      const s = { stock: { atCostCents: 4400, atPriceCents: 6000, withoutCost: 1, negative: 0 }, runningOut: { count: 1, names: ['Leche'] }, expiry: { expired: 1, soon: 2, atRiskCents: 1200 }, overstock: { count: 1, valueCents: 4000 }, order: { costCents: 2400, suppliers: 1, lines: 2 }, top: [{ productId: 'l', name: 'Leche', quantity: 28, netCents: 11200 }], confidence: 'media' as const };
      const html = wrap(createElement(WarehouseSummaryReport, { s, onGo: () => {}, allowed: ['semana', 'ofertas'] }));
      for (const text of ['Valor del stock', 'Se acaba en 7 días', 'Vencidos y por vencer', 'Sobrestock', 'Pedido de la semana', 'Ver el pedido de la semana', 'Lo más vendido', 'Leche']) expect(html).toContain(text);
      expect(html).not.toContain('Ver estadísticas'); // sin permiso para esa pantalla
      // Bloque 169: recomendación de la semana (aceptar abre la pantalla solo si se puede).
      const { WeeklyAdviceList } = await import('./components/almacen/WeeklyAdvice');
      const card = (id: string, screen: 'semana' | 'inventario', action: string) => ({ id, kind: 'agotarse' as const, fact: 'Leche: quedan 3 y se acaba en 1 día', action, why: 'Se pierden ventas.', whySource: 'reglas' as const, screen, status: 'pendiente' as const, edited: false });
      const advice = wrap(createElement(WeeklyAdviceList, { cards: [card('f1', 'semana', 'Pedir 8 und. de Leche'), card('f2', 'inventario', 'Retirar 2 de Yogurt vencido')], dispatch: () => {}, onGo: () => {}, allowed: ['semana'] }));
      for (const text of ['Pedir 8 und. de Leche', 'Aceptar y abrir el pedido de la semana', 'Editar', 'Descartar', '2 por decidir']) expect(advice).toContain(text);
      expect(advice).not.toContain('Aceptar y abrir vencimientos');
      expect(wrap(createElement(WeeklyAdviceList, { cards: [], dispatch: () => {}, allowed: [] }))).toContain('no hay nada urgente');
    }
    // Bloque 165: Almacén › Ofertas (vigentes, sobrestock, evaluador).
    expect(screen(byId('almacen'), 'ofertas')).toMatch(/Cargando|Calculando/);
    {
      const { OffersReport } = await import('./components/almacen/OffersView');
      const p = { id: 'p', barcode: '775', name: 'Gaseosa', priceCents: 300, costCents: 200, stock: 50, minStock: 0, caseUnits: 12, unit: 'und' as const, active: true };
      const html = wrap(createElement(OffersReport, { data: { products: [p], sales: [], promotions: [] }, today: '2026-12-28', onOffer: () => {} }));
      for (const text of ['Ofertas vigentes', 'No hay ofertas vigentes', 'Sobrestock', 'no se vende', 'Poner en oferta', '¿Conviene la promoción del proveedor?', 'Gaseosa']) expect(html).toContain(text);
    }
    // Bloque 164: Almacén › Pedido de la semana.
    // Se cargan con lazy: el render del servidor muestra el «Cargando…» del Suspense o, si el módulo ya llegó, «Calculando…».
    expect(screen(byId('almacen'), 'semana')).toMatch(/Cargando|Calculando/);
    {
      const { WeeklyOrderPlanner } = await import('./components/almacen/WeeklyOrderView');
      const p = { id: 'p', barcode: '775', name: 'Leche', priceCents: 400, costCents: 300, stock: 0, minStock: 6, caseUnits: 6, unit: 'und' as const, active: true };
      const html = wrap(createElement(WeeklyOrderPlanner, { data: { products: [p], suppliers: [{ id: 's', name: 'Gloria', leadDays: 2 }], movements: [], sales: [], business: 'Bodega' }, today: '2026-12-28' }));
      for (const text of ['Días a cubrir', 'Presupuesto', 'Sin proveedor', 'Copiar para WhatsApp', 'llega al mínimo', 'Exportar CSV']) expect(html).toContain(text);
    }
    // Bloque 162: Almacén › Estadísticas (el reporte ya calculado, sin esperar al repositorio).
    expect(screen(byId('almacen'), 'estadisticas')).toMatch(/Cargando|Calculando/);
    {
      const { ProductStatsReport } = await import('./components/almacen/ProductStatsView');
      const html = wrap(createElement(ProductStatsReport, { sales: [], products: [{ id: 'p', barcode: 'p', name: 'Fideos', priceCents: 100, stock: 3, unit: 'und', active: true, minStock: 0 }], today: '2026-12-15' }));
      for (const text of ['Ranking', 'Más vendidos', 'Sin venta', 'Fideos', 'nunca', 'Exportar CSV', 'Proyección', 'Poco historial', 'nada se acaba']) expect(html).toContain(text);
    }
    expect(screen(byId('cuentas'), 'clientes')).toContain('Fiado');
    // Bloque 124: Cuentas › Comprobantes, la lista y el botón para registrar uno nuevo.
    expect(screen(byId('cuentas'), 'comprobantes')).toContain('Nuevo comprobante');
    // Bloque 211: Cuentas con PageHeader, StatCard y vacíos que dicen qué hacer.
    expect(dayView).toContain('data-slot="stat-card"');
    const clientes = screen(byId('cuentas'), 'clientes');
    for (const text of ['Clientes y fiado', 'aria-pressed="true"', 'Dejaron de venir']) expect(clientes, text).toContain(text);
    const porPagar = screen(byId('cuentas'), 'porpagar');
    for (const text of ['Cuentas por pagar', 'Vence en 7 días', 'data-slot="stat-card"']) expect(porPagar, text).toContain(text);
    const docsList211 = (await import('./components/PurchaseDocsView')).PurchaseDocsList;
    expect(wrap(createElement(docsList211, { docs: [], onOpen: () => {}, onReview: () => {}, onNew: () => {} }))).toContain('Registrar el primero');
    // Bloque 254: Almacén › Pedidos, con la foto de la factura para leerla en dos pasos, la lista y su detalle.
    const pedidos = screen(byId('almacen'), 'pedidos');
    for (const text of ['Pedidos de proveedores', 'Nuevo pedido: foto de la factura', 'Sin foto']) expect(pedidos, text).toContain(text);
    const { OrdersList } = await import('./components/almacen/OrdersView');
    const orderDoc = { id: 'o1', type: 'factura', supplierRuc: '20601234565', supplierName: 'Distribuidora Los Andes', number: 'F001-9', issuedOn: '2026-12-20', condition: 'contado', baseCents: 0, igvCents: 0, totalCents: 4800, linesIncludeIgv: true, lines: [], hasPhoto: true, status: 'borrador', createdAt: '2026-12-20T10:00:00Z', createdBy: 'Dueño', updatedAt: '' } as const;
    const orders = wrap(createElement(OrdersList, { docs: [{ ...orderDoc, lines: [] }], onOpen: () => {} }));
    for (const text of ['Distribuidora Los Andes', 'Factura F001-9', '48.00', '1 pedido por revisar', 'con foto', 'Buscar']) expect(orders, text).toContain(text);
    // Bloque 127: Cuentas › Por pagar, con totales, saldo por proveedor y el formulario del pago.
    const payables = screen(byId('cuentas'), 'porpagar');
    for (const text of ['Cuentas por pagar', 'Por pagar', 'Vencido', 'Vence en 7 días', 'Saldo por proveedor', 'Comprobantes a crédito']) expect(payables, text).toContain(text);
    const { SupplierPaymentForm } = await import('./components/PayablesView');
    const payDoc = { id: 'd1', type: 'factura', supplierRuc: '', supplierName: 'Distribuidora SAC', number: 'F001-7', issuedOn: '2026-12-01', condition: 'credito', dueOn: '2026-12-20', baseCents: 10000, igvCents: 1800, totalCents: 11800, linesIncludeIgv: false, lines: [], hasPhoto: false, status: 'aplicado', createdAt: '', createdBy: '', updatedAt: '' } as const;
    const payForm = wrap(createElement(SupplierPaymentForm, { p: { doc: { ...payDoc, lines: [] }, paidCents: 3000, balanceCents: 8800, daysLeft: 3, status: 'por_vencer', payments: [] }, user: 'Dueño', onPaid: () => {} }));
    for (const text of ['88.00', 'Transferencia', 'Efectivo', 'N° de operación', 'Registrar pago']) expect(payForm, text).toContain(text);
    // Bloque 126: el editor tiene «Pegar texto», y «Leer la foto» solo si hay un lector de fotos (bloque 139) y foto.
    const { PurchaseDocEditor, InvoiceReadSummary, PurchaseDocsList } = await import('./components/PurchaseDocsView');
    // Bloque 128: la lista con buscador, filtros, totales del período y el CSV para el contador.
    const docsList = wrap(createElement(PurchaseDocsList, { docs: [{ ...payDoc, lines: [] }, { ...payDoc, id: 'd2', number: 'F001-8', status: 'borrador', lines: [] }], onOpen: () => {}, onReview: () => {} }));
    for (const text of ['Buscar', 'Desde', 'Estado', 'Este mes', 'Exportar CSV (contador)', 'F001-7', 'Borradores por aplicar', 'Base', 'IGV', '118.00']) expect(docsList, text).toContain(text);
    expect(wrap(createElement(PurchaseDocsList, { docs: [], onOpen: () => {}, onReview: () => {} }))).toContain('Todavía no hay comprobantes');
    const { emptyPurchaseForm } = await import('./domain/purchaseDraft');
    const editorProps = { user: 'Dueño', initial: emptyPurchaseForm('2026-12-17'), onClose: () => {} };
    const editor = wrap(createElement(PurchaseDocEditor, { ...editorProps, initialPhoto: null }));
    expect(editor).toContain('Pegar texto');
    expect(editor).not.toContain('Leer la foto');
    const reader = { id: 'x', label: 'OCR de prueba', readText: async () => '' };
    expect(wrap(createElement(PurchaseDocEditor, { ...editorProps, initialPhoto: 'data:image/jpeg;base64,AAA', photoReader: reader }))).toContain('Leer la foto');
    const summary = wrap(createElement(InvoiceReadSummary, {
      filled: [{ field: 'number', label: 'Serie-número', value: 'F001-12345', confidence: 'alta' }, { field: 'supplierName', label: 'Razón social', value: 'BODEGA EL VECINO', confidence: 'baja' }],
      unmatched: [{ text: '24 GALLETA 0.85 20.34', description: 'GALLETA SODA', quantity: 24, amountCents: 2034, confidence: 'alta' }],
      warnings: ['Las líneas leídas no suman la base ni el total: puede faltar alguna línea.'],
      onClose: () => {},
    }));
    for (const text of ['F001-12345', 'Confianza alta', 'Revisar', 'GALLETA SODA', 'puede faltar']) expect(summary, text).toContain(text);
    expect(screen(byId('finanzas'), 'contador')).toContain('Exportar CSV');
    // Bloque 212: «Flujo de caja» (Pronto) ya no está en el menú.
    // Bloque 212: Reportes, Inventario y Para el contador con título; vistas con aria-pressed y lista en el celular.
    const reportes = screen(byId('finanzas'), 'reportes');
    for (const text of ['Reportes', 'aria-label="Reporte"', 'aria-pressed="true"']) expect(reportes, text).toContain(text);
    const inventario = screen(byId('almacen'), 'inventario');
    for (const text of ['Inventario', 'aria-label="Tarea"', 'subviews-select', 'Recepción']) expect(inventario, text).toContain(text);
    const contador = screen(byId('finanzas'), 'contador');
    const { monthLabel } = await import('./domain/accounting');
    const { localDayKey: limaDay } = await import('./domain/closing');
    expect(contador).toContain(monthLabel(limaDay(new Date().toISOString()).slice(0, 7)));
    expect(contador).not.toContain('type="month"');
    expect(byId('finanzas').sections.map((s) => s.id)).not.toContain('flujo');
    // Bloque 261: Finanzas › Análisis (calcula al cargar; el reporte se dibuja con datos de ejemplo).
    expect(screen(byId('finanzas'), 'analisis')).toContain('Calculando');
    const { AnalyticsReport } = await import('./components/admin/AnalyticsView');
    const { businessAnalytics } = await import('./domain/analytics');
    const demo = businessAnalytics({
      today: '2026-12-27',
      products: [{ id: 'v', barcode: 'v', name: 'Vino Tabernero', priceCents: 2500, stock: 4, unit: 'und', active: true, minStock: 0, costCents: 1800 }],
      sales: [{ id: 's1', number: 1, createdAt: '2026-12-26T23:10:00Z', cashier: 'Ana', customer: null, status: 'completed', subtotalCents: 0, taxCents: 0, totalCents: 1400, payments: [{ method: 'yape', amountCents: 1400 }], lines: [{ productId: 'c', barcode: 'c', name: 'Cerveza', unitPriceCents: 700, quantity: 2, lineTotalCents: 1400, unitCostCents: 500 }] }],
    });
    const analysis = wrap(createElement(AnalyticsReport, { a: demo })).replace(/<!-- -->/g, '');
    for (const text of ['Ticket promedio', 'Ganancia bruta', 'Plata parada en productos', 'Ventas por día', 'Productos que más ganancia dejan', 'Horas pico', 'Cómo te pagan', 'Yape', 'Vino Tabernero', 'compras vistas por'])
      expect(analysis, text).toContain(text);
    // Bloque 131: Finanzas › Ingresos y gastos (carga diferida; el reporte con un registro, un automático y un anulado).
    const { FinanceReport } = await import('./components/admin/FinanceView');
    const fin = await import('./domain/finance');
    const rent = fin.newFinanceEntry({ day: '2026-12-01', kind: 'egreso', category: 'alquiler', amountCents: 80_000, account: 'banco', note: 'Local' }, { id: 'f1', at: '2026-12-01T10:00:00Z', user: 'Dueña' });
    const gone = fin.voidFinanceEntry(fin.newFinanceEntry({ day: '2026-12-02', kind: 'egreso', category: 'servicios', amountCents: 9_000, account: 'caja' }, { id: 'f2', at: '2026-12-02T10:00:00Z', user: 'Dueña' }), 'repetido', { at: '2026-12-02T11:00:00Z', user: 'Dueña' });
    const book = fin.financeLedger([rent, gone], fin.autoFinanceEntries({ sales: [{ id: 's1', number: 1, createdAt: '2026-12-05T15:00:00Z', cashier: 'Ana', customer: null, status: 'completed', subtotalCents: 0, taxCents: 0, totalCents: 1400, payments: [{ method: 'efectivo', amountCents: 1400 }], lines: [] }] }));
    const finProps = { ledger: book, filter: { month: '2026-12', showVoided: true }, onFilter: () => {}, months: ['2026-12'], today: '2026-12-10', onSave: async () => true, onVoid: async () => true };
    const finHtml = wrap(createElement(FinanceReport, { ...finProps, canEdit: true })).replace(/<!-- -->/g, '');
    for (const text of ['Ingresos y gastos', 'Totales de', 'Alquiler del local', 'Entró solo: Ventas del día en efectivo', 'anulado por Dueña: repetido', 'Añadir registro', 'Corregir', 'Ver anulados'])
      expect(finHtml, text).toContain(text);
    expect(wrap(createElement(FinanceReport, { ...finProps, canEdit: false }))).not.toContain('Añadir registro');
    expect(screen(byId('equipo'), 'configuracion')).toContain('Vitrina › Apariencia');
    expect(screen(byId('equipo'), 'configuracion')).not.toContain('Restaurar colores');
    // Bloque 140: Vitrina › Apariencia por secciones, con vista previa de Caja, ticket y tarjeta, y sus tres botones.
    const look = screen(byId('vitrina'), 'apariencia');
    for (const text of ['Marca', 'Colores', 'Letras', 'Estilo', 'Textos', 'Ícono', 'Nombre del negocio', 'Subir logo', 'Vista previa', 'Ticket N° 000012', 'Tarjeta de producto', 'Cobrar', 'Guardar', 'Descartar cambios', 'Restaurar todo']) {
      expect(look, text).toContain(text);
    }
    const { AppearanceView } = await import('./components/admin/AppearanceEditor');
    const sections = { colores: 'Color principal', letras: 'Tamaño de letra', estilo: 'Botones de la Caja', textos: 'Saludo de la Caja', icono: 'ícono de la pestaña' } as const;
    for (const [id, text] of Object.entries(sections)) {
      expect(wrap(createElement(AppearanceView, { initialSection: id as keyof typeof sections })), id).toContain(text);
    }
    // Bloque 145: el ícono de la app en 192 y 512 px, con la inicial si no hay logo.
    const icon = wrap(createElement(AppearanceView, { initialSection: 'icono' }));
    for (const text of ['192 × 192 px', '512 × 512 px', 'Agregar a la pantalla de inicio', 'sin internet']) expect(icon, text).toContain(text);
    expect(icon).not.toContain('Pronto');
    // Bloque 146: versiones de la apariencia y archivo .json.
    for (const text of ['Versiones y archivo', 'Exportar apariencia (.json)', 'Importar apariencia (.json)', 'Cada «Guardar» deja una versión']) expect(look, text).toContain(text);
    // Bloque 141: temas listos y modo claro / oscuro / automático.
    const colors = wrap(createElement(AppearanceView, { initialSection: 'colores' }));
    for (const text of ['Temas listos', 'Vino y azul marino', 'Verde fresco', 'Azul océano', 'Grafito', 'Claro', 'Oscuro', 'Automático', 'Colores oscuros']) {
      expect(colors, text).toContain(text);
    }
    // Bloque 142: colores de cabecera, botones y avisos; estilo con esquinas, densidad y botones de la Caja.
    for (const text of ['Cabecera', 'Botones principales', 'Alertas', 'Errores', 'se elige solo']) expect(colors, text).toContain(text);
    const style = wrap(createElement(AppearanceView, { initialSection: 'estilo' }));
    for (const text of ['Esquinas', 'Rectas', 'Redondas', 'Densidad', 'Compacta', 'Amplia', 'Enormes', 'Estilo de fábrica', 'Lista de la venta', 'Siempre compacta', '--radius-btn', '--cash-btn-height']) {
      expect(style, text).toContain(text);
    }
    // Bloque 143: letras por parte (texto, títulos, grosor y total de la Caja) y la vista previa las usa.
    const letters = wrap(createElement(AppearanceView, { initialSection: 'letras' }));
    for (const text of ['Letra del texto', 'Letra de los títulos', 'Grosor de los títulos', 'Extra negrita', 'Tamaño del total en la Caja', 'Enorme', 'Letras de fábrica', '--font-heading', '--heading-weight', '--total-size', 'Venta actual']) {
      expect(letters, text).toContain(text);
    }
    expect(letters).not.toContain('Una letra para títulos y otra para el texto');
    // Bloque 144: textos editables y la vista previa muestra los módulos y el saludo.
    const textsView = wrap(createElement(AppearanceView, { initialSection: 'textos' }));
    for (const text of ['Nombre en la cabecera', 'Saludo de la Caja', 'Encabezado del ticket', 'Agradecimiento del ticket', 'Redes o WhatsApp', 'Pie del ticket', 'Nombres de los módulos', 'Finanzas', 'Textos por defecto', 'Carrito vacío']) {
      expect(textsView, text).toContain(text);
    }
    expect(textsView).not.toContain('Pronto.</strong> Saludo');
    expect(screen(byId('equipo'), 'respaldo')).toContain('localStorage');
    expect(screen(byId('equipo'), 'usuarios')).toContain('Cargando');
    // Equipo: lista de usuarios y formulario con casillas agrupadas por módulo y su explicación.
    expect(wrap(createElement(TeamView, { actorId: users[0].id }))).toContain('Cargando');
    const teamList = wrap(createElement(TeamView, { actorId: users[0].id, initialUsers: users }));
    expect(teamList).toContain('Nuevo usuario');
    expect(teamList).toContain('Todos los permisos');
    expect(wrap(createElement(TeamView, { actorId: 'nadie', initialUsers: users }))).toContain('No tienes permiso');
    // En la nube (bloque 176): invitar con correo, la invitación pendiente y quien espera que lo activen.
    const cloudTeam = [...users,
      { id: 'invitacion:1', name: 'Nueva', role: 'vendedor' as const, permissions: [], pinHash: null, active: false, createdAt: '2026-12-17T00:00:00Z', email: 'nueva@tienda.pe', invited: true },
      { id: 'u-9', name: 'Registrado', role: 'vendedor' as const, permissions: [], pinHash: null, active: false, createdAt: '2026-12-17T00:00:00Z', email: 'reg@tienda.pe' }];
    const cloudList = wrap(createElement(TeamView, { actorId: users[0].id, initialUsers: cloudTeam, cloud: true }));
    for (const text of ['Invitar usuario', 'Invitación pendiente', 'nueva@tienda.pe', 'Quitar invitación', 'Editar invitación', 'Desactivado o por activar', 'Ver / reactivar']) expect(cloudList, text).toContain(text);
    const inviteForm = wrap(createElement(TeamForm, { actor: users[0], users, initial: newDraft(users[0]), cloud: true, onCancel: () => {}, onSaved: () => {} }));
    for (const text of ['Invitar usuario', 'type="email"', 'Guardar invitación']) expect(inviteForm, text).toContain(text);
    expect(inviteForm).not.toContain('PIN inicial');
    const teamForm = wrap(createElement(TeamForm, { actor: users[0], users, initial: newDraft(users[0]), onCancel: () => {}, onSaved: () => {} }));
    for (const text of ['Nuevo usuario', 'PIN inicial', 'Volver a los permisos del rol', 'Vitrina', 'Gestionar el equipo', 'Escanear productos, cobrar']) {
      expect(teamForm).toContain(text);
    }
    expect(wrap(createElement(ReportsView))).toContain('Devoluciones');
    expect(wrap(createElement(ReportsView))).not.toContain('Para el contador');
    expect(wrap(createElement(AccountingReport))).toContain('Exportar CSV');
    expect(wrap(createElement(SuppliersView, { user: 'Admin' }))).toContain('Cargando');
    expect(wrap(createElement(InventoryView, { user: 'Admin' }))).toContain('Proveedores');
    expect(wrap(createElement(InventoryReport))).toBe('');
    expect(wrap(createElement(PurchasesView))).toContain('Exportar CSV');
    expect(wrap(createElement(InventoryView, { user: 'Admin' }))).toContain('Vencimientos');
    expect(wrap(createElement(ExpiryView, { user: 'Admin' }))).toContain('lote que vence primero');
    expect(wrap(createElement(InventoryView, { user: 'Admin' }))).toContain('Mermas');
    expect(wrap(createElement(WasteReport, { refresh: 0 }))).toContain('Cargando');
    const { BulkShrinkReport } = await import('./components/admin/BulkShrinkReport');
    expect(wrap(createElement(BulkShrinkReport, { refresh: 0 }))).toContain('Cargando');
    expect(wrap(createElement(ShiftPanel, { user: 'Caja 1', sales: [] }))).toContain('Turno de caja');
    expect(wrap(createElement(LabelsView))).toContain('Imprimir etiquetas');
    // Bloque 155: elegir de la plantilla de bodega.
    const { PantryTemplateView } = await import('./components/admin/PantryTemplateView');
    expect(wrap(createElement(PantryTemplateView, { user: 'Dueño' }))).toContain('Cargando');
    // Bloque 158: asistente «Cargar mi tienda».
    const { StoreSetupView } = await import('./components/admin/StoreSetupView');
    expect(wrap(createElement(StoreSetupView, { user: 'Dueño', allowed: ['plantilla'] }))).toContain('Cargar mi tienda');
    // Bloque 189: catálogo base (con el backend local avisa que vive en la nube).
    const { CatalogBaseView } = await import('./components/admin/CatalogBaseView');
    expect(wrap(createElement(CatalogBaseView, { user: 'Dueño' }))).toContain('vive en la nube');
    // Bloque 170: ordenar catálogo (la pantalla carga; la lista muestra propuestas, duplicados y el botón de aplicar).
    const { CatalogTidyView, CatalogTidyList } = await import('./components/admin/CatalogTidyView');
    expect(wrap(createElement(CatalogTidyView, { user: 'Dueño' }))).toContain('Ordenar catálogo');
    const { tidyPlan } = await import('./domain/catalogTidy');
    const raw = [
      { id: 't1', barcode: '7750000000011', name: 'GASEOSA INCAKOLA 500ML', priceCents: 250, stock: 1, minStock: 0, unit: 'und', active: true },
      { id: 't2', barcode: '7750000000012', name: 'Gaseosa', brand: 'Inca Kola', content: '500 ml', category: 'Bebidas', priceCents: 250, stock: 1, minStock: 0, unit: 'und', active: true },
    ] as import('./domain/types').Product[];
    const tidy = wrap(createElement(CatalogTidyList, { proposals: tidyPlan(raw, { categories: ['Bebidas'] }), products: raw, onApply: () => {} }));
    expect(tidy).toContain('Gaseosa Inca Kola 500 ml');
    expect(tidy).toContain('Posible duplicado de');
    expect(tidy).toContain('Aplicar 1 marcada');
    expect(wrap(createElement(CatalogTidyList, { proposals: [], products: [], onApply: () => {} }))).toContain('ya está ordenado');
    // Bloque 152: guía de porciones (sin productos a granel aún, avisa cómo crearlos).
    const { PortionGuideView } = await import('./components/admin/PortionGuideView');
    expect(wrap(createElement(PortionGuideView))).toContain('Guía de porciones');
    const { PortionGuideSheet } = await import('./print/PortionGuideSheet');
    const { productGuide } = await import('./domain/portionGuide');
    const hoja = wrap(createElement(PortionGuideSheet, { guides: [productGuide({ id: 'q', barcode: 'Q', name: 'Queso', priceCents: 1200, unit: 'kg', stock: 1, minStock: 0, active: true })!], businessName: 'Bodega' })).replace(/<!-- -->/g, '');
    for (const text of ['portion-card', 'Queso', 'el kg', '83 g', 'Bodega']) expect(hoja).toContain(text);
    expect(wrap(createElement(CustomersView, { user: 'Admin' }))).toContain('Buscar cliente');
    expect(wrap(createElement(CustomersView, { user: 'Admin' }))).toContain('Fiado');
    expect(wrap(createElement(CreditView, { user: 'Admin' }))).toContain('Cargando'); // bloque 211: estado de carga; el vacío «Nadie fía todavía» lo cubre e2e/cuentas.e2e.ts
    expect(wrap(createElement(PromotionsView, { user: 'Admin' }))).toContain('Crear promoción');
    expect(wrap(createElement(BackupView))).toContain('localStorage');
    expect(wrap(createElement(StorageAlert))).toBe('');
    expect(wrap(createElement(ActivityView))).toContain('Exportar CSV');
    // Bloque 218: la franja de la demo dice que es demo, el PIN y que se borra al recargar.
    const { DemoBanner } = await import('./components/DemoBanner');
    const demoBanner = wrap(createElement(DemoBanner)).replace(/<!-- -->/g, '');
    for (const text of ['Demo', 'datos ficticios', '123456', 'se borra al recargar', 'role="note"']) expect(demoBanner, text).toContain(text);
    // Bloque 213: Configuración por secciones plegables, botón propio para la foto del QR y lo «de este equipo» aparte.
    const { SettingsView } = await import('./components/admin/SettingsView');
    const config213 = wrap(createElement(SettingsView)).replace(/<!-- -->/g, '');
    for (const text of ['settings-section', 'Datos del negocio', 'Cobro con Yape', 'Elegir foto del QR', 'En este equipo', 'settings-save']) expect(config213, text).toContain(text);
    expect(config213).not.toContain('Choose File');
    for (const [view, title] of [[ActivityView, 'Actividad'], [BackupView, 'Respaldo']] as const) expect(wrap(createElement(view))).toContain(`>${title}</h1>`);
    const sheet = renderToString(createElement(LabelsSheet, { labels: [shelfLabel({ id: 'x', barcode: '7750182002363', name: 'Leche', priceCents: 450, stock: 1, unit: 'und', active: true, minStock: 0 })], businessName: 'Tienda' }));
    expect(sheet).toContain('Leche');
    expect(sheet).toContain('<svg');

    // Bloque 109: permisos en toda la app, con un vendedor y un administrador.
    const { SessionProvider } = await import('./session/SessionContext');
    const { DiscountForm } = await import('./components/DiscountForm');
    const owner = users[0];
    const ana = await repo.saveUser({ name: 'Ana', role: 'vendedor' }, owner.id);
    await repo.setUserPin(ana.id, '333300', ana.id);
    const mia = await repo.saveUser({ name: 'Mía', role: 'admin', permissions: ['vender', 'ver_historial', 'descuentos', 'anular_devolver', 'productos', 'ver_reportes'] }, owner.id);
    await repo.setUserPin(mia.id, '222200', mia.id);
    let team = await repo.listUsers();
    const asUser = (id: string) => {
      writeSession(globalThis.sessionStorage, { userId: id, at: '2026-12-16T15:00:00Z' });
      inCaja(id);
      return wrap(createElement(App, { initialUsers: team }));
    };
    // Vendedor: Caja, Historial y su turno; sin Admin. El dueño aún no tiene PIN, pero Mía sí:
    // ella puede autorizar descuentos, así que el botón se ve.
    const vendor = asUser(ana.id);
    expect(vendor).toContain('Cobrar');
    // Su historial y su turno están en Cuentas (bloque 110).
    expect(vendor).toContain('<span>Cuentas</span></button>');
    for (const label of ['Vitrina', 'Finanzas', 'Equipo']) expect(vendor).not.toContain(`<span>${label}</span></button>`);
    expect(vendor).toContain('Descuento a la venta');
    // Si nadie más que el vendedor tiene PIN, nadie puede autorizar: el botón no aparece.
    const alone = team.filter((u) => u.id === ana.id || u.id === owner.id);
    const vendorAlone = renderToString(createElement(SettingsProvider, null, createElement(SessionProvider, { value: { user: team.find((u) => u.id === ana.id)!, users: alone } }, createElement(CheckoutView, { cashier: 'Ana' }))));
    expect(vendorAlone).toContain('Cobrar');
    expect(vendorAlone).not.toContain('Descuento a la venta');
    // Bloque 118: el vendedor tiene «consultar precios»: ve el botón Consultar. La ficha se dibuja con foto, por mayor, promo y stock.
    expect(vendorAlone).toContain('Consultar');
    // Bloque 119: en el celular, Cobrar fijo abajo con cantidad y total, Buscar a un toque y carrito compacto.
    for (const text of ['class="cash-bar"', 'cash-bar-pay', 'Buscar producto por nombre', 'has-cash-bar', 'line-remove', 'totals-pay']) expect(vendorAlone).toContain(text);
    expect(vendorAlone).toMatch(/\d+ productos? · S\//);
    const { CheckoutDialog } = await import('./components/CheckoutDialog');
    const cobro = wrap(createElement(CheckoutDialog, { totalCents: 1250, onCancel: () => {}, onConfirm: async () => {} }));
    for (const text of ['dialog dialog-full', 'dialog-actions', 'Confirmar venta']) expect(cobro).toContain(text);
    const { PriceCardView } = await import('./components/CheckoutView');
    const { priceCard } = await import('./domain/priceCheck');
    const fichaProduct = { id: 'f1', barcode: '7750000000999', name: 'Gaseosa 500 ml', priceCents: 300, unit: 'und' as const, stock: 2, minStock: 5, active: true, wholesale: [{ minQty: 12, priceCents: 280 }] };
    const ficha = renderToString(createElement(PriceCardView, { card: priceCard(fichaProduct, { day: '2026-12-16', photo: 'data:image/jpeg;base64,AAAA', promotions: [{ id: 'pr', productId: 'f1', kind: 'nxm', n: 3, m: 2, active: true, createdBy: 'Admin', createdAt: '2026-12-01T00:00:00Z' }] }), onAdd: () => {}, onClose: () => {} }));
    for (const text of ['Gaseosa 500 ml', 'data:image/jpeg;base64,AAAA', 'Por mayor: ', 'desde 12 a', 'Lleva 3, paga 2', 'mínimo 5: reponer', 'Agregar al carrito']) expect(ficha).toContain(text);
    // Cámara con productos apilados (bloque 120): contador y total en vivo, deshacer y la pregunta por el código repetido.
    const { StackCamera } = await import('./components/StackCamera');
    const noop = () => {};
    const camProps = { summary: '3 productos · S/ 12.50', stack: [{ productId: 'p1', name: 'Arroz', quantity: 1 }, { productId: 'p2', name: 'Azúcar', quantity: 2 }], message: { text: 'Azúcar — S/ 4.20', kind: 'ok' as const }, repeat: null, onCode: noop, onRepeat: noop, onConfirmRepeat: noop, onDismissRepeat: noop, onUndo: noop, onClose: noop, onPay: noop };
    const cam = renderToString(createElement(StackCamera, camProps));
    for (const text of ['stack-camera', '3 productos · S/ 12.50', '2 lecturas', 'Azúcar — S/ 4.20', 'Deshacer el último', 'Cobrar', 'Listo', '<video']) expect(cam).toContain(text);
    const camRepeat = renderToString(createElement(StackCamera, { ...camProps, repeat: '7750000000999', stack: [], onPay: undefined }));
    for (const text of ['¿Lleva otro igual?', 'Sumar otro', 'Apunta a un código']) expect(camRepeat).toContain(text);
    expect(camRepeat).not.toContain('>Cobrar<');
    // Bloque 222: cantidad del último leído con ▲ ▼ dentro de la cámara (no mientras pregunta por el repetido).
    const arroz = { productId: 'p1', barcode: '2000000000015', name: 'Arroz extra 1 kg', unitPriceCents: 480, quantity: 3, stock: 40 };
    const camQty = renderToString(createElement(StackCamera, { ...camProps, lastLine: arroz, onSetQty: noop })).replace(/<!-- -->/g, '').replace(/\u00a0/g, ' ');
    for (const text of ['Último leído', 'Arroz extra 1 kg', 'Sumar uno de Arroz extra 1 kg', 'Restar uno de Arroz extra 1 kg', '>3<', 'S/ 14.40', '>Más<']) expect(camQty, text).toContain(text);
    expect(renderToString(createElement(StackCamera, { ...camProps, repeat: '1', lastLine: arroz, onSetQty: noop }))).not.toContain('Último leído');
    // Bloque 232: precio en otras tiendas de un código no registrado (buscando, con precios, sin nada, sin red).
    const { LivePrices } = await import('./components/LivePrices');
    const liveBase = { code: '7750885012345', lookup: { label: () => '', lookup: async () => ({ status: 'not_found' as const }) }, online: false, fetchPrices: async () => null };
    const liveHit = { source: 'tottus', label: 'Tottus', name: 'Chocolate Sublime 30 g', priceCents: 230, regularCents: 230, offer: false, url: 'https://www.tottus.com.pe/x', match: 'nombre' as const };
    const liveWeb = { source: 'vivanda.com.pe', label: 'vivanda.com.pe', name: 'Chocolate Sublime 30 g - Vivanda', priceCents: 250, regularCents: 250, offer: false, url: 'https://www.vivanda.com.pe/x', match: 'web' as const };
    const liveAnswer = { ean: '7750885012345', query: 'Chocolate Sublime 30 g', at: '2026-12-24T15:00:00.000Z', web: true, results: [{ ...liveHit, source: 'plazavea', label: 'Plaza Vea', priceCents: 210, regularCents: 210, match: 'codigo' as const }, liveHit, liveWeb], notFound: ['Metro'], failed: ['Wong'] };
    const live = (initial: unknown) => renderToString(createElement(LivePrices, { ...liveBase, initial } as never)).replace(/<!-- -->/g, '').replace(/\u00a0/g, ' ');
    expect(live({ status: 'buscando', title: 'Chocolate Sublime 30 g' })).toContain('Buscando precios en supermercados y tiendas');
    const liveOk = live({ status: 'listo', title: 'Chocolate Sublime 30 g', answer: liveAnswer });
    for (const text of ['Chocolate Sublime 30 g', 'Plaza Vea', 'S/ 2.10', 'Tottus', 'S/ 2.30', 'vivanda.com.pe', 'S/ 2.50', 'promedio S/ 2.30', 'No respondieron: Wong', 'pueden no estar al día', 'noopener']) expect(liveOk, text).toContain(text);
    expect(live({ status: 'listo', title: 'X', answer: { ...liveAnswer, results: [], failed: [] } })).toContain('No lo encontramos en las tiendas ni en la web');
    expect(live({ status: 'sin-red', title: 'X' })).toContain('sin conexión');
    // Bloque 236: «Completar ficha» en el cuadro (solo si se puede registrar) y el alta rápida precargada.
    const withButton = renderToString(createElement(LivePrices, { ...liveBase, onComplete: () => {}, initial: { status: 'listo', title: 'Chocolate Sublime 30 g', answer: liveAnswer } } as never));
    expect(withButton).toContain('Completar ficha');
    expect(liveOk).not.toContain('Completar ficha');
    const { QuickRegister } = await import('./components/QuickRegister');
    const quick = wrap(createElement(QuickRegister, { barcode: '7750885012345', prefill: { name: 'Chocolate Sublime', content: '30 g', priceCents: 227, pricesUsed: 3 }, onSaved: () => {}, onCancel: () => {} })).replace(/<!-- -->/g, '').replace(/\u00a0/g, ' ');
    for (const t of ['Ficha completada con lo encontrado', 'S/ 2.27', 'promedio de 3 precios', 'Presentación', 'value="30 g"', 'value="2.27"', 'value="Chocolate Sublime"']) expect(quick, t).toContain(t);
    const quickEmpty = wrap(createElement(QuickRegister, { barcode: '7750885012345', onSaved: () => {}, onCancel: () => {} })).replace(/<!-- -->/g, '');
    expect(quickEmpty).toContain('Falta: nombre, precio de venta y presentación.');
    // Bloque 272: guardar es un ícono a la altura del precio, y un código con borrador se sigue desde donde quedó.
    expect(quickEmpty).toMatch(/class="quick-price-row".*Precio \(S\/\).*aria-label="Guardar y agregar"/s);
    expect(quickEmpty).not.toContain('>Guardar y agregar<');
    const drafts = await import('./domain/registerDrafts');
    const mem = new Map<string, string>();
    const store = { getItem: (k: string) => mem.get(k) ?? null, setItem: (k: string, v: string) => void mem.set(k, v), removeItem: (k: string) => void mem.delete(k) } as unknown as Storage;
    drafts.writeDrafts(store, [drafts.quickDraft('7751234567895', { name: 'Jabón Dove original', content: 'Caja 90g', price: '', stock: '', category: '' }, { at: new Date(Date.now() - 6 * 86_400_000).toISOString(), user: 'Escobar' })]);
    const resumed = wrap(createElement(QuickRegister, { barcode: '7751234567895', storage: store, onSaved: () => {}, onCancel: () => {} })).replace(/<!-- -->/g, '');
    for (const t of ['Se recuperó lo que dejaste hace 6 días', 'value="Jabón Dove original"', 'value="Caja 90g"', 'Borrar borrador']) expect(resumed, t).toContain(t);
    expect(renderToString(createElement(LivePrices, { ...liveBase, code: '2000000000015' } as never))).toBe('');
    // Bloque 223: pantalla Escanear: franja de cámara, Vender/Consultar y la lista de lo leído (con «Registrar» si falta).
    const log = [
      { key: '2', code: '7750000000999', status: 'no-registrado' as const, at: 2 },
      { key: '1', code: '2000000000015', status: 'registrado' as const, name: 'Arroz extra 1 kg', priceCents: 480, quantity: 1, at: 1 },
    ];
    const scanScreen = renderToString(createElement(StackCamera, { ...camProps, log, mode: 'vender', onMode: noop, onRegister: noop })).replace(/<!-- -->/g, '').replace(/\u00a0/g, ' ');
    for (const text of ['camera-strip', 'Vender', 'Consultar precio', 'Lo leído', 'Código 7750000000999', 'no registrado', '>Registrar<', 'Arroz extra 1 kg', 'S/ 4.80', 'agregado', '2 leídos · 1 sin registrar']) expect(scanScreen, text).toContain(text);
    // Bloque 151: «Sin código». El botón está en la Caja; la cuadrícula, las formas de venta y el teclado se dibujan.
    expect(vendorAlone).toContain('Sin código');
    const { BulkGrid, BulkEntry } = await import('./components/BulkCash');
    // El servidor separa los textos con comentarios y el formato de moneda usa un espacio duro: se aplana para comparar.
    const flat = (html: string) => html.replace(/<!-- -->/g, '').replace(/\u00a0/g, ' ');
    const apioG = { id: 'g1', barcode: '2000000000151', name: 'Apio', category: 'Verduras', priceCents: 600, unit: 'kg' as const, stock: 4, minStock: 0, active: true, bulk: { byWeight: true, byAmount: true, stockControl: 'approx' as const, minAmountCents: 20, portions: [{ id: 'p1', name: 'Atado chico', priceCents: 50, grams: 150, pieces: 3 }] } };
    const quesoG = { id: 'g2', barcode: '2000000000152', name: 'Queso fresco', priceCents: 1200, unit: 'kg' as const, stock: 2, minStock: 0, active: true };
    const galletaG = { id: 'g3', barcode: '7750000000151', name: 'Galleta', priceCents: 100, unit: 'und' as const, stock: 9, minStock: 0, active: true };
    const grid = flat(wrap(createElement(BulkGrid, { products: [galletaG, quesoG, apioG], recentIds: ['g2'], onPick: () => {}, onClose: () => {} })));
    for (const text of ['bulk-grid', 'bulk-tile', 'Apio', 'Queso fresco', 'S/ 12.00 / kg', 'product-thumb']) expect(grid).toContain(text);
    expect(grid).not.toContain('Galleta');
    expect(grid.indexOf('Queso fresco')).toBeLessThan(grid.indexOf('Apio')); // el usado hace poco, primero
    const entry = (product: typeof apioG | typeof quesoG, initial: { choice?: { form: 'weight' } | { form: 'amount' } | { form: 'portion'; portionId: string }; typed?: string }, lastKey?: string) =>
      flat(wrap(createElement(BulkEntry, { product, lastKey, initial, onBack: () => {}, onAdd: () => {} })));
    const porMonto = entry(apioG, { choice: { form: 'amount' }, typed: '1' });
    for (const text of ['Por peso', 'Por monto', 'Atado chico', 'bulk-keypad', 'Montos rápidos', 'Cobrar', 'de Apio = ', '167 g', 'Agregar al carrito']) expect(porMonto).toContain(text);
    const porcion = entry(apioG, { choice: { form: 'portion', portionId: 'p1' }, typed: '2' });
    expect(porcion).toContain('2 × Atado chico ≈ 6 unidades');
    expect(porcion).toContain('Stock aproximado');
    expect(porcion).not.toContain('Montos rápidos');
    const porPeso = entry(quesoG, { typed: '0.5' });
    for (const text of ['500 g de Queso fresco', 'Cobrar', 'bulk-form selected']) expect(porPeso).toContain(text);
    expect(porPeso).not.toContain('Por monto'); // el queso solo se vende por peso
    // La última forma usada sale primero entre las opciones.
    const ultima = entry(apioG, {}, 'portion:p1');
    expect(ultima.indexOf('Atado chico')).toBeLessThan(ultima.indexOf('Por peso'));
    // Una línea a granel en el carrito dice qué entregar.
    const cartPrev = storage.getItem('pos-app/cart');
    storage.setItem('pos-app/cart', JSON.stringify({ v: 1, lines: [{ productId: 'g2', barcode: '2000000000152', name: 'Queso fresco', unitPriceCents: 1200, quantity: 0.167, stock: 2, unit: 'kg', bulk: { form: 'amount', amountCents: 200, text: 'S/ 2.00 de Queso fresco = 167 g' } }] }));
    expect(flat(wrap(createElement(CheckoutView, { cashier: 'Caja 1' })))).toContain('Entregar: S/ 2.00 de Queso fresco = 167 g');
    if (cartPrev === null) storage.removeItem('pos-app/cart');
    else storage.setItem('pos-app/cart', cartPrev);
    // El formulario de Vitrina › Productos tiene las formas de venta a granel (solo con la unidad «A granel»).
    const { BulkEditor } = await import('./components/admin/BulkEditor');
    const { bulkDraftFrom } = await import('./domain/bulkDraft');
    const bulkEditor = flat(wrap(createElement(BulkEditor, { draft: bulkDraftFrom(apioG), onChange: () => {} })));
    for (const text of ['Formas de venta a granel', 'Por peso', 'Por monto', 'Porciones fijas (1/8)', 'Atado chico', 'Monto mínimo por venta', 'Control de stock del granel', 'Sin control']) expect(bulkEditor).toContain(text);
    // Bloque 121: fotos en la Caja. Un producto con foto se ve en miniatura en el carrito; sin foto, un ícono de paquete.
    // La foto se lee de a una y queda en memoria (en el servidor no corren los efectos: la dejamos leída antes).
    const { productPhotos } = await import('./data');
    const { ProductThumb } = await import('./components/ProductThumb');
    const conFoto = await repo.saveProduct({ barcode: '7750000000121', name: 'Galleta con foto', priceCents: 150, unit: 'und', active: true }, 'Admin');
    const FOTO = 'data:image/jpeg;base64,/9j/AAAA';
    await repo.setProductPhoto(conFoto.id, FOTO, 'Admin');
    expect(productPhotos.peek(conFoto.id)).toBeUndefined(); // nada se lee hasta que se pide
    expect(await productPhotos.load(conFoto.id)).toBe(FOTO);
    const cartBefore = storage.getItem('pos-app/cart');
    storage.setItem('pos-app/cart', JSON.stringify({ v: 1, lines: [{ productId: conFoto.id, barcode: conFoto.barcode, name: conFoto.name, unitPriceCents: 150, quantity: 3, stock: 0 }] }));
    const cajaConFoto = wrap(createElement(CheckoutView, { cashier: 'Caja 1' }));
    for (const text of ['product-thumb', FOTO, 'alt="Foto de Galleta con foto"', 'name-text']) expect(cajaConFoto).toContain(text);
    if (cartBefore === null) storage.removeItem('pos-app/cart');
    else storage.setItem('pos-app/cart', cartBefore);
    expect(renderToString(createElement(ProductThumb, { productId: conFoto.id, name: 'Galleta', size: 'sm' }))).toContain('product-thumb-sm');
    const sinFoto = renderToString(createElement(ProductThumb, { productId: 'sin-foto', name: 'Pan' }));
    expect(sinFoto).toContain('product-thumb-empty');
    expect(sinFoto).not.toContain('<img');
    const anaUser = team.find((u) => u.id === ana.id)!;
    const asAna = (el: ReturnType<typeof createElement>) => wrap(createElement(SessionProvider, { value: { user: anaUser, users: team } }, el));
    // Historial sin exportar (no ve reportes); Cierre solo con su turno.
    expect(asAna(createElement(HistoryView))).not.toContain('Descargar ventas');
    expect(wrap(createElement(HistoryView))).toContain('Descargar ventas');
    const turn = asAna(createElement(ClosingView, { cashier: 'Ana', showDay: false }));
    expect(turn).toContain('Turno de caja');
    expect(turn).not.toContain('Por medio de pago');
    // El descuento lo autoriza otro usuario con su PIN: se elige entre quienes tienen el permiso.
    const discount = asAna(createElement(DiscountForm, { title: 'Descuento', baseCents: 1000, onApply: () => {}, onCancel: () => {} }));
    expect(discount).toContain('Autoriza (dar descuentos)');
    expect(discount).toContain('Mía');
    expect(discount).toContain('PIN de Mía');
    expect(discount).not.toContain('PIN de administrador');

    // Administrador sin configuración, respaldo ni equipo: entra a Admin y ve solo lo suyo.
    team = await repo.listUsers();
    const admin = asUser(mia.id);
    for (const label of ['Caja', 'Vitrina', 'Almacén', 'Cuentas', 'Finanzas', 'Equipo']) expect(admin).toContain(`<span>${label}</span></button>`);
    const miaUser = team.find((u) => u.id === mia.id)!;
    const miaMods = visibleModules(miaUser);
    expect(Object.fromEntries(miaMods.map((m) => [m.id, m.sections.map((s) => s.id)]))).toEqual({
      caja: ['vender'], vitrina: ['productos', 'registrar', 'etiquetas', 'porciones', 'plantilla', 'cargar', 'catalogo', 'ordenar', 'registros', 'mercado'], almacen: ['estadisticas'], cuentas: ['historial', 'cierre', 'turnos'], finanzas: ['reportes', 'analisis', 'contador'], equipo: ['actividad'],
    });
    const asMia = (el: ReturnType<typeof createElement>) => wrap(createElement(SessionProvider, { value: { user: miaUser, users: team } }, el));
    const vitrina = resolveNav(miaUser, 'vitrina')!;
    const vitrinaView = asMia(createElement(ModuleView, { module: vitrina.module, section: vitrina.section, onGo: () => {}, user: miaUser }));
    expect(vitrinaView).toContain('>Etiquetas</button>');
    for (const text of ['Promociones', 'Importar']) expect(vitrinaView).not.toContain(`>${text}</button>`);
    // Pide Equipo › Respaldo sin permiso: queda en lo que sí tiene de Equipo (Actividad).
    const equipo = resolveNav(miaUser, 'equipo', 'respaldo')!;
    expect(equipo.section).toBe('actividad');
    const equipoView = asMia(createElement(ModuleView, { module: equipo.module, section: equipo.section, onGo: () => {}, user: miaUser }));
    expect(equipoView).toContain('Exportar CSV');
    for (const text of ['Configuración', 'Respaldo', 'Usuarios']) expect(equipoView).not.toContain(`>${text}</button>`);
    // En Productos edita, pero sin «cambiar precios» ni «importar en lote».
    const { ProductsView } = await import('./components/admin/ProductsView');
    const products = wrap(createElement(SessionProvider, { value: { user: miaUser, users: team } }, createElement(ProductsView, { user: 'Mía' })));
    expect(products).toContain('Nuevo producto');
    expect(products).not.toContain('Cambiar precios en lote');
    const full = wrap(createElement(ProductsView, { user: 'Dueño' }));
    expect(full).toContain('Cambiar precios en lote');
    expect(full).toContain('Precio sugerido desde el costo');
    expect(full).toContain('Margen por categoría');
    expect(products).not.toContain('Precio sugerido desde el costo');
    // Foto del producto (bloque 112): subir o tomar con la cámara.
    expect(full).toContain('Subir foto');
    expect(full).toContain('Tomar foto');
    expect(full).toContain('capture="environment"');
    // Vitrina en tarjetas (bloque 113): filtro por estado y tarjeta con foto, avisos y edición rápida según permisos.
    expect(full).toContain('Por reponer');
    const { ProductCard } = await import('./components/admin/ProductCard');
    const leche = { id: 'pc1', barcode: '7750000000011', name: 'Leche', category: 'Lácteos', priceCents: 450, stock: 0, minStock: 2, unit: 'und' as const, active: true };
    const card = (access: { edit: boolean; prices: boolean; stock: boolean; importBatch: boolean; receive: boolean }, photo: string | null) =>
      wrap(createElement(ProductCard, { access, p: leche, products: [leche], photo, minMarginPct: null, history: null, onQuickSave: async () => null, onEdit: () => {}, onHistory: () => {}, onToggle: () => {}, onReceive: () => {}, onAdjust: () => {} }));
    const ownerCard = card({ edit: true, prices: true, stock: true, importBatch: true, receive: true }, 'data:image/jpeg;base64,AAAA');
    for (const text of ['Leche', 'S/', 'Agotado', 'Edición rápida', 'Ficha', 'Ajuste', 'alt="Foto de Leche"']) expect(ownerCard).toContain(text);
    const viewOnly = card({ edit: false, prices: false, stock: false, importBatch: false, receive: false }, null);
    expect(viewOnly).toContain('Historial');
    for (const text of ['Edición rápida', 'Ficha', 'Ajuste']) expect(viewOnly).not.toContain(text);
    // Importar ya no está en Productos: es Vitrina › Importar.
    expect(full).not.toContain('Importar productos desde Excel');
    const importHtml = wrap(createElement(ImportProducts, { products: [], user: 'Dueño', onDone: () => {} }));
    expect(importHtml).toContain('Importar productos desde Excel');
    for (const text of ['Es lo que hay (ajuste)', 'Llegó (ingreso)', 'Una celda vacía no cambia nada', 'Elegir archivo (.xlsx o .csv)', 'Descargar plantilla (Excel)', 'Descargar plantilla (CSV)', '¿Qué va en cada columna?', 'accept=".xlsx,.csv']) expect(importHtml).toContain(text);
    // Con el permiso, ella misma autoriza el descuento sin volver a escribir su PIN.
    const own = wrap(createElement(SessionProvider, { value: { user: miaUser, users: team } }, createElement(DiscountForm, { title: 'Descuento', baseCents: 1000, onApply: () => {}, onCancel: () => {} })));
    expect(own).toContain('autorizas tú');
  }, 20_000); // dibuja todas las pantallas: con todas las pruebas en paralelo en Windows pasa los 5 s por defecto
});

// Bloque 177: Respaldo › Subir mis datos a la nube, en cada estado.
describe('subir los datos a la nube (render en servidor)', () => {
  it('sin nube, sin ser el dueño y con todo listo para subir', async () => {
    fakeBrowser();
    const { renderToString } = await import('react-dom/server');
    const { createElement } = await import('react');
    const { CloudUploadView } = await import('./components/admin/CloudUploadView');
    const { SEED_PRODUCTS } = await import('./data/seed');
    const { migrateState } = await import('./data/localRepository');
    const state = migrateState({ version: 1, products: SEED_PRODUCTS.map((p, i) => ({ ...p, id: `p${i}` })), customers: [], sales: [], movements: [], nextSaleNumber: 1 });
    const port = { importRows: async () => ({ uploaded: 0, skipped: 0, mapped: {}, errors: [] }), saveSettings: async () => {}, setQuickKeys: async () => {}, productPhoto: async () => 'skipped' as const, purchasePhoto: async () => 'skipped' as const };
    const view = (props: Record<string, unknown>) => renderToString(createElement(CloudUploadView, { port, isOwner: true, localSource: () => state, ...props } as never));
    expect(view({ port: null })).toContain('no está conectada a la nube');
    expect(view({ isOwner: false })).toContain('Solo el dueño puede subir');
    const ready = view({});
    for (const text of ['Subir mis datos a la nube', 'Subir a la nube', 'Elegir un respaldo .json', 'productos', 'configuración']) expect(ready).toContain(text);
    expect(view({ localSource: () => ({ ...state, products: [], suppliers: [], customers: [] }) })).toContain('productos');
  });
});

// Bloque 173: la puerta de la nube (VITE_BACKEND=supabase) se dibuja en cada estado, sin red y nunca en blanco.
describe('puerta de la nube (render en servidor)', () => {
  it('cada estado de CloudGate y el formulario de correo y contraseña', async () => {
    const { renderToString } = await import('react-dom/server');
    const { createElement } = await import('react');
    const { CloudGate } = await import('./components/CloudGate');
    const { FakeSupabase } = await import('./data/testing/fakeSupabase');
    const { EXPIRED_TEXT, OFFLINE_TEXT } = await import('./data/cloudAuth');
    const client = new FakeSupabase();
    const inner = createElement('p', null, 'APP-ADENTRO');
    const gate = (props: Record<string, unknown>) => renderToString(createElement(CloudGate, { client, ...props } as never, inner));

    const config = renderToString(createElement(CloudGate, { client: null, configError: 'Falta configurar Supabase: pon VITE_SUPABASE_URL' } as never, inner));
    expect(config).toContain('No se puede usar la nube');
    expect(config).toContain('Falta configurar Supabase');
    // Bloque 206: la puerta lleva la marca de Facturo (isotipo, nombre, lema) y la firma.
    expect(config).toContain('facturo-mark');
    expect(config).toContain('Todo tu negocio en un solo lugar');
    expect(config).toContain('Hecho con Facturo');
    expect(config).not.toContain('APP-ADENTRO');

    expect(gate({})).toContain('Conectando con la nube');
    const login = gate({ initial: { status: 'fuera' } });
    for (const text of ['Entrar a la nube', 'type="email"', 'type="password"', 'Crear mi cuenta', 'Entrar</button>']) expect(login).toContain(text);
    expect(login).not.toContain('APP-ADENTRO');
    expect(gate({ initial: { status: 'fuera', message: EXPIRED_TEXT, tone: 'aviso' } })).toContain('Tu sesión en la nube venció');

    const offline = gate({ initial: { status: 'error', message: OFFLINE_TEXT, email: 'duena@tienda.pe' } });
    for (const text of ['Sin internet', 'Reintentar', 'Salir de la nube', 'duena@tienda.pe']) expect(offline).toContain(text);

    const inside = gate({ initial: { status: 'dentro', email: 'duena@tienda.pe', profile: { id: 'u-1', name: 'duena', role: 'owner', active: true, becameOwner: true } } });
    // Bloque 233: sin barra de la nube arriba; el correo y «Salir de la nube» pasan al menú de la app.
    expect(inside).toContain('APP-ADENTRO');
    for (const text of ['Los datos se guardan en la nube', 'Salir de la nube']) expect(inside).not.toContain(text);
    expect(client.calls).toEqual([]); // dibujar no llama a la nube

    // Bloque 176: la app de adentro recibe el perfil de la nube y solo deja entrar a esa persona.
    const profile = { id: 'u-1', name: 'duena', role: 'owner' as const, active: true, becameOwner: false };
    const asFn = renderToString(createElement(CloudGate, { client, initial: { status: 'dentro', email: 'duena@tienda.pe', profile } } as never, ((p: { id: string }, a: { email: string }) => createElement('p', null, `PERFIL-${p.id} ${a.email}`)) as never));
    expect(asFn).toContain('PERFIL-u-1 duena@tienda.pe');
    const { CloudApp } = await import('./components/CloudApp');
    expect(renderToString(createElement(CloudApp, { profile }))).toContain('Leyendo los datos de la nube');
    const people = [
      { id: 'u-1', name: 'Dueña', role: 'owner' as const, permissions: [], pinHash: null, active: true, createdAt: '2026-12-01T00:00:00Z' },
      { id: 'u-2', name: 'Beto', role: 'vendedor' as const, permissions: [], pinHash: 'pin-en-la-nube', active: true, createdAt: '2026-12-02T00:00:00Z' },
    ];
    const cloudLogin = renderToString(createElement(CloudApp, { profile, initialUsers: people }));
    expect(cloudLogin).toContain('Dueña');
    expect(cloudLogin).not.toContain('Beto');
  });
  it('bloque 249: la boleta con su QR de SUNAT y el QR para el cliente, y la página pública del enlace', async () => {
    const { renderToString } = await import('react-dom/server');
    const { createElement } = await import('react');
    const { default: BoletaView } = await import('./components/BoletaView');
    const { default: BoletaPublic } = await import('./components/BoletaPublic');
    const { DEFAULT_SETTINGS } = await import('./domain/settings');
    const sale = {
      id: 's1', number: 12, createdAt: '2026-12-25T10:00:00', cashier: 'Dueño', customer: null,
      lines: [{ productId: 'p1', barcode: '1', name: 'Agua 625 ml', unitPriceCents: 150, quantity: 2, lineTotalCents: 300 }],
      subtotalCents: 254, taxCents: 46, totalCents: 300, payments: [{ method: 'efectivo' as const, amountCents: 300 }], status: 'completed' as const,
    };
    const html = renderToString(createElement(BoletaView, { sale, settings: DEFAULT_SETTINGS, onClose: () => {} }));
    for (const t of ['Boleta B001-00000012', 'BOLETA DE VENTA ELECTRÓNICA', 'PRUEBA · SIN VALOR LEGAL', 'QR SUNAT', 'Para el cliente', 'Imagen JPG', 'Listo']) expect(html).toContain(t);
    expect(html).toContain('<svg');
    expect(renderToString(createElement(BoletaPublic, { hash: '#boleta=xx' }))).toContain('Abriendo la boleta');
  });
  it('bloque 255: el QR pequeño de la compra en vivo y la página del cliente', async () => {
    const { renderToString } = await import('react-dom/server');
    const { createElement } = await import('react');
    const { LiveCartQr } = await import('./components/LiveCartQr');
    const { default: LiveCartPublic } = await import('./components/LiveCartPublic');
    const qr = renderToString(createElement(LiveCartQr, { link: 'https://facturo.test/#vivo=abcdefghijklmnopqrstuv', problem: null }));
    for (const t of ['Tu compra en vivo', 'QR de la compra en vivo', '60 min', '7 días', '<svg']) expect(qr, t).toContain(t);
    expect(renderToString(createElement(LiveCartQr, { link: null, problem: 'Sin internet: el QR en vivo vuelve cuando haya conexión.' }))).toContain('Sin internet');
    // Bloque 260: quién abrió el enlace.
    const seen = renderToString(createElement(LiveCartQr, { link: 'https://facturo.test/#vivo=abcdefghijklmnopqrstuv', problem: null, visits: [{ device: 'aaaaaaaaaaaaaaaa', brand: 'Samsung', model: 'SM-A155M', os: 'Android 13', browser: 'Chrome', firstAt: 0, lastAt: 0, count: 1 }] })).replace(/<!-- -->/g, '');
    expect(seen).toContain('Lo abrió: Samsung SM-A155M · Android 13 · Chrome');
    expect(renderToString(createElement(LiveCartPublic, { hash: '#vivo=abcdefghijklmnopqrstuv' }))).toContain('Cargando tu compra');
    expect(renderToString(createElement(LiveCartPublic, { hash: '#vivo=roto' }))).toContain('El enlace no es válido');
  });

  it('bloque 268: la consulta de precio del lector y la app con la escucha del lector', async () => {
    const { renderToString } = await import('react-dom/server');
    const { createElement } = await import('react');
    const { ScanPeek } = await import('./components/ScanPeek');
    const { ScannerProvider } = await import('./scanner/ScannerContext');
    const peek = renderToString(createElement(ScanPeek, { code: '2000000000015', onSell: () => {}, onClose: () => {} })).replace(/<!-- -->/g, '');
    for (const t of ['Consulta de precio', 'Código 2000000000015', 'Buscando', 'Cerrar']) expect(peek, t).toContain(t);
    // Sin «Vender» para quien no puede vender.
    expect(renderToString(createElement(ScanPeek, { code: '1', onClose: () => {} }))).not.toContain('Vender');
    // El proveedor no dibuja nada propio: la pantalla queda igual.
    expect(renderToString(createElement(ScannerProvider, null, createElement('p', null, 'PANTALLA')))).toBe('<p>PANTALLA</p>');
  });

  it('bloque 258: pasar la factura al inventario paso a paso (2 productos, lápiz y check)', async () => {
    fakeBrowser();
    const { renderToString } = await import('react-dom/server');
    const { createElement } = await import('react');
    const { GuidedIntake } = await import('./components/almacen/GuidedIntake');
    const { emptyPurchaseForm } = await import('./domain/purchaseDraft');
    const products = [
      { id: '1', barcode: '7750000000011', name: 'Galleta Kris 350 g', priceCents: 300, stock: 10, unit: 'und' as const, active: true, minStock: 0 },
      { id: '2', barcode: '7750000000028', name: 'Gaseosa Inca Kola 500 ml', priceCents: 300, stock: 10, unit: 'und' as const, active: true, minStock: 0 },
    ];
    const read = {
      supplierName: 'CYNKAT S.A.C.',
      number: 'B090-1',
      pricesIncludeIgv: true,
      lines: [
        { description: 'GALLETA KRIS GR 350 RDZ', quantity: 0.15, quantityText: '0.15', unitLabel: 'CAX30', unitValueCents: 3678, amountCents: 1839 },
        { description: 'GASEOSA INCA KOLA 500ML X12', quantity: 1, unitLabel: 'PQ', amountCents: 1800 },
        { description: 'OTRA', quantity: 1, unitLabel: 'UND', amountCents: 100 },
      ],
      via: 'IA (prueba)',
    };
    const noop = () => {};
    const html = renderToString(createElement(GuidedIntake, { user: 'Dueño', intake: { read, at: '2026-12-26T10:00:00Z', done: [] }, initialDoc: null, header: emptyPurchaseForm('2026-12-26'), photo: null, products, onReview: noop, onTemplate: noop, onBack: noop })).replace(/<!-- -->/g, '');
    for (const t of ['Pasar al inventario', 'CYNKAT S.A.C.', '1. Lo leído en la factura', 'GALLETA KRIS GR 350 RDZ', 'GASEOSA INCA KOLA 500ML X12', 'Producto de tu catálogo', 'Corregir: Producto de tu catálogo', 'Es correcto: Producto de tu catálogo', 'Productos 1–2 de 3', 'Revisar y sumar al inventario (0)'])
      expect(html, t).toContain(t);
    expect(html).not.toContain('OTRA');
  });
});
