import { productLabel } from '../domain/productProfile';
import { lazy, Suspense, useCallback, useEffect, useMemo, useReducer, useRef, useState } from 'react';
import { bulkConflict, cartReducer, lineTotal, linesOverStock } from '../domain/cart';
import { lastCountedLine } from '../domain/quickQty';
import { addScanLog, type ScanLogItem } from '../domain/scanScreen';
import type { BulkSale } from '../domain/bulk';
import { checkoutTotals, discountLabel, isAutoDiscount, type DiscountInput } from '../domain/discount';
import { loadCart, refreshCart, saveCart } from '../domain/cartStorage';
import { formatPEN } from '../domain/money';
import { isValidQty, parseQty, parseScaleBarcode, scaleQuantity } from '../domain/scale';
import { printTicket } from '../print/printTicket';
import { useSettings } from '../settings/SettingsContext';
import { cashGreetingOf } from '../domain/texts';
import { DailyGoal } from './DailyGoal';
import { QuickKeysBar } from './QuickKeysBar';
import { SHORTCUT_HELP, keyContext, shortcutFor } from '../domain/shortcuts';
import { paymentLabel } from '../domain/payment';
import type { Product, Sale } from '../domain/types';
import { lowStockAfterSale } from '../domain/restock';
import { localDayKey } from '../domain/closing';
import { withPromotions, type Promotion } from '../domain/promotions';
import { tiersSummary } from '../domain/wholesale';
import { holdSale, loadHeld, renameHeld, saveHeld, takeHeld, type HeldSale } from '../domain/heldSales';
import { CURRENT_SALE, openSales, saleChips, showOpenSales } from '../domain/openSales';
import { repo } from '../data';
import { StackCamera } from './StackCamera';
import { LivePrices } from './LivePrices';
import type { FichaPrefill } from '../domain/fichaFill';
import { fetchLivePrices, scanLookup } from '../lookup';
import { takeCameraIntent, takeScanIntent } from '../domain/home';
import { ProductThumb } from './ProductThumb';
import { pushScan, undoLastScan, type ScanEntry } from '../domain/stackScan';
import { scanFeedback } from '../scanner/feedback';
import { CheckoutDialog } from './CheckoutDialog';
import { DiscountForm } from './DiscountForm';
import { BulkCash } from './BulkCash';
import { CashSearch } from './CashSearch';
import { OpenSalesBar } from './OpenSalesBar';
import { QuickRegister } from './QuickRegister';
import { deviceStorage, draftForCode, readDrafts } from '../domain/registerDrafts';
import { canBeAuthorized } from '../domain/authorize';
import { can } from '../domain/permissions';
import { priceCard, type PriceCard } from '../domain/priceCheck';
import { cashBarSummary } from '../domain/touchCash';
import { useSession } from '../session/SessionContext';
import { Ico } from './Ico';
import { ConfirmDialog } from './ConfirmDialog';
import { MoreOptions } from './MoreOptions';
import { canDecrease, lineTitle, removeQuestion, repeatedScan } from '../domain/cartRules';
import { cartIsCompact, cartShortName } from '../domain/cartCompact';
import { haptic } from '../domain/haptics';
import { useBackClose } from '../session/backStack';
import { liveSnapshot } from '../domain/liveCart';
import { useLiveCart } from '../live/useLiveCart';
import { LiveCartQr } from './LiveCartQr';
import { boletaFromSale } from '../domain/boleta';
import { boletaLink } from '../domain/boletaLink';
import { useScanTarget } from '../scanner/ScannerContext';

// Bloque 249: la boleta (con el codificador de QR) se descarga recién al primer cobro; el service worker ya la guarda.
const BoletaView = lazy(() => import('./BoletaView'));

export function CheckoutView({ cashier }: { cashier: string }) {
  // El carrito en curso se guarda en el navegador: si se recarga la página a media venta, vuelve.
  const [lines, dispatch] = useReducer(cartReducer, undefined, () => loadCart(window.localStorage));
  const [camera, setCamera] = useState(false);
  // Cámara con productos apilados (bloque 120): lecturas para «deshacer el último» y código repetido por confirmar.
  const [scans, setScans] = useState<ScanEntry[]>([]);
  // Bloque 223: todo lo leído con la cámara (también lo no registrado y las consultas), para la lista de la pantalla Escanear.
  const [scanLog, setScanLog] = useState<ScanLogItem[]>([]);
  const [repeat, setRepeat] = useState<string | null>(null);
  // Bloque 240: códigos ya leídos en esta venta (un código se escanea una sola vez) y la línea por quitar (papelera).
  const seenCodes = useRef(new Set<string>());
  const [clearing, setClearing] = useState(false);
  const [removing, setRemoving] = useState<string | null>(null);
  // «Sin código» (bloque 151): granel por peso, monto o porción.
  const [bulking, setBulking] = useState(false);
  const { settings } = useSettings();
  // Permisos (bloque 109): sin sesión (pruebas) se puede todo, como antes del login.
  const { user: me, users } = useSession();
  const mayCharge = !me || can(me, 'vender');
  const mayDiscount = !me || canBeAuthorized(users, 'descuentos', me);
  const mayRegister = !me || canBeAuthorized(users, 'productos', me);
  // Consultar precio (bloque 118): escanear muestra la ficha sin tocar el carrito.
  const mayConsult = !me || can(me, 'consultar_precios') || can(me, 'vender');
  const [consulting, setConsulting] = useState(false);
  const consultingRef = useRef(false);
  consultingRef.current = consulting && mayConsult;
  const [card, setCard] = useState<{ product: Product; view: PriceCard } | null>(null);
  const [unknown, setUnknown] = useState<string | null>(null);
  // Bloque 232: código no registrado (al vender o al consultar) cuyo precio se busca en otras tiendas.
  const [priceCode, setPriceCode] = useState<string | null>(null);
  // Bloque 236: ficha precargada por «Completar ficha» (nombre, presentación, precio promedio).
  const [prefill, setPrefill] = useState<FichaPrefill | null>(null);
  const [registering, setRegistering] = useState(false);
  const [message, setMessage] = useState<{ text: string; kind: 'ok' | 'error' } | null>(null);
  const restored = useRef(lines.length > 0);
  // Ventas en espera (bloque 45): también sobreviven a una recarga.
  const [held, setHeld] = useState<HeldSale[]>(() => loadHeld(window.localStorage));
  // Bloque 259: varios clientes a la vez. Nombre (opcional) y hora de inicio de la venta que está en el carrito.
  const [saleName, setSaleName] = useState('');
  const [openedAt, setOpenedAt] = useState('');
  const saleNameRef = useRef(saleName);
  saleNameRef.current = saleName;
  const openedAtRef = useRef(openedAt);
  openedAtRef.current = openedAt;
  // Carrito vacío = no hay venta (se borra su nombre); el primer producto marca la hora de inicio.
  const [seenLen, setSeenLen] = useState(-1);
  if (seenLen !== lines.length) {
    setSeenLen(lines.length);
    if (!lines.length) {
      if (saleName) setSaleName('');
      if (openedAt) setOpenedAt('');
    } else if (!openedAt) setOpenedAt(new Date().toISOString());
  }

  useEffect(() => {
    saveCart(window.localStorage, lines);
  }, [lines]);

  // Bloque 224: «Escanear» o «Consultar precio» en Inicio dejan un aviso de un solo uso: entrar con la cámara abierta.
  useEffect(() => {
    if (typeof sessionStorage === 'undefined') return;
    const intent = takeCameraIntent(sessionStorage);
    if (!intent) return;
    setConsulting(intent === 'consultar');
    openCamera();
  }, []);

  useEffect(() => {
    saveHeld(window.localStorage, held);
  }, [held]);

  useEffect(() => {
    if (!restored.current) return;
    let alive = true;
    repo.listProducts().then((products) => {
      if (!alive) return;
      const r = refreshCart(loadCart(window.localStorage), products);
      dispatch({ type: 'replace', lines: r.lines });
      setMessage({ text: ['Se recuperó la venta en curso.', ...r.notes].join(' '), kind: r.notes.length ? 'error' : 'ok' });
    });
    return () => {
      alive = false;
    };
  }, []);
  const [paying, setPaying] = useState(false);
  const [lastSale, setLastSale] = useState<Sale | null>(null);
  const [boletaOpen, setBoletaOpen] = useState(false);
  const inputRef = useRef<HTMLInputElement>(null);
  // Descuento a toda la venta: vive solo mientras dura la venta (no se guarda al recargar).
  const [saleDiscount, setSaleDiscount] = useState<DiscountInput | null>(null);
  const [discounting, setDiscounting] = useState<string | 'sale' | null>(null);
  // Promociones por cantidad: se muestran ya aplicadas; al registrar, el repositorio las recalcula.
  const [promos, setPromos] = useState<Promotion[]>([]);
  useEffect(() => {
    let alive = true;
    repo.listPromotions().then((p) => alive && setPromos(p));
    return () => {
      alive = false;
    };
  }, [lastSale]);
  const promosRef = useRef(promos);
  promosRef.current = promos;
  const shown = withPromotions(lines, promos, localDayKey(new Date().toISOString()));
  const totals = checkoutTotals(shown, saleDiscount);
  // Bloque 255: lo que ve el cliente en su celular con el QR en vivo (solo quien puede vender lo muestra).
  const live = useLiveCart(
    shown.length
      ? liveSnapshot(
          settings.businessName,
          shown.map((l, i) => ({
            name: l.name,
            quantity: l.quantity,
            unit: l.unit === 'kg' ? 'kg' : 'und',
            unitPriceCents: l.unitPriceCents,
            grossCents: lineTotal(l),
            lineDiscountCents: totals.lineDiscounts[i] ?? 0,
            ...(l.discount ? { note: discountLabel(l.discount) } : {}),
          })),
          totals.saleDiscountCents,
          totals.totalCents,
        )
      : null,
    mayCharge,
    openedAt,
  );
  useEffect(() => {
    if (!lines.length) setSaleDiscount(null);
  }, [lines.length]);
  const over = linesOverStock(lines);
  // Stock bajo tras la venta (bloque 88): el catálogo se relee al cambiar el carrito y después de cada venta.
  const [catalog, setCatalog] = useState<Product[]>([]);
  useEffect(() => {
    let alive = true;
    repo.listProducts().then((p) => alive && setCatalog(p));
    return () => {
      alive = false;
    };
  }, [lastSale, lines.length]);
  const lowAfter = useMemo(() => lowStockAfterSale(lines, catalog), [lines, catalog]);
  const chips = useMemo(() => saleChips(openSales({ lines, note: saleName, openedAt: openedAt || '\uffff' }, held)), [lines, saleName, openedAt, held]);

  const linesRef = useRef(lines);
  linesRef.current = lines;
  // Venta nueva (carrito vacío: cobrada, en espera o vaciada): los códigos se pueden volver a leer.
  if (!lines.length && seenCodes.current.size) seenCodes.current = new Set();
  const saleDiscountRef = useRef(saleDiscount);
  saleDiscountRef.current = saleDiscount;
  const heldRef = useRef(held);
  heldRef.current = held;

  /** Bloque 259: guarda la venta actual (sin preguntar nada) y deja la caja libre para atender a otro cliente. */
  const newCustomer = useCallback(() => {
    const current = linesRef.current;
    if (!current.length) return;
    const r = holdSale(heldRef.current, current, { note: saleNameRef.current, cashier, saleDiscount: saleDiscountRef.current, openedAt: openedAtRef.current || undefined });
    if ('error' in r) return setMessage({ text: r.error, kind: 'error' });
    setHeld(r.held);
    dispatch({ type: 'clear' });
    setSaleDiscount(null);
    setSaleName('');
    setOpenedAt('');
    setLastSale(null);
    setMessage({ text: 'Listo para otro cliente. La venta anterior quedó arriba: tócala para seguir con ella.', kind: 'ok' });
    inputRef.current?.focus();
  }, [cashier]);

  /** Pasa a atender a otro cliente: su lista vuelve al carrito y la de ahora queda guardada arriba. */
  async function switchTo(id: string) {
    if (id === CURRENT_SALE) return;
    const current = linesRef.current;
    let list = heldRef.current;
    const target = list.find((h) => h.id === id);
    if (!target) return;
    if (current.length) {
      const r = holdSale(list.filter((h) => h.id !== id), current, { note: saleName, cashier, saleDiscount, openedAt: openedAt || undefined });
      if ('error' in r) return setMessage({ text: r.error, kind: 'error' });
      list = [...r.held, target];
    }
    const t = takeHeld(list, id);
    if (!t.item) return;
    // Precios y stock al día: entre que se dejó y se retoma pudo cambiar el catálogo.
    const refreshed = refreshCart(t.item.lines, await repo.listProducts());
    setHeld(t.held);
    dispatch({ type: 'replace', lines: refreshed.lines });
    // Lo que ya está en su lista cuenta como leído (un código, una vez por venta).
    seenCodes.current = new Set(refreshed.lines.map((l) => l.barcode));
    setSaleDiscount(t.item.saleDiscount ?? null);
    setSaleName(t.item.note);
    setOpenedAt(t.item.openedAt ?? t.item.at);
    setLastSale(null);
    setMessage(refreshed.notes.length ? { text: refreshed.notes.join(' '), kind: 'error' } : null);
    inputRef.current?.focus();
  }

  function renameSale(id: string) {
    const now = id === CURRENT_SALE ? saleName : (held.find((h) => h.id === id)?.note ?? '');
    const answer = window.prompt('Nombre o seña del cliente (vacío = se nombra por su producto más raro)', now);
    if (answer == null) return;
    if (id === CURRENT_SALE) setSaleName(answer.trim().slice(0, 60));
    else setHeld(renameHeld(heldRef.current, id, answer));
  }

  function discardHeld(id: string) {
    const h = heldRef.current.find((x) => x.id === id);
    if (!h) return;
    if (!confirm(`¿Descartar la venta de «${chips.find((c) => c.id === id)?.label ?? heldTime(h)}»? No se registra nada.`)) return;
    setHeld(takeHeld(heldRef.current, id).held);
  }

  const scaleCfg = settings.scale;

  /** Muestra la ficha del producto (foto, precios, promociones y stock). No toca el carrito. */
  const showCard = useCallback(async (product: Product) => {
    const [photo, products] = await Promise.all([
      repo.getProductPhoto(product.id).catch(() => null),
      product.combo?.length ? repo.listProducts() : Promise.resolve([] as Product[]),
    ]);
    setCard({ product, view: priceCard(product, { promotions: promosRef.current, products, day: localDayKey(new Date().toISOString()), photo }) });
    setMessage(null);
    setUnknown(null);
    setPriceCode(null);
  }, []);

  /** Suma el código al carrito (o muestra su ficha en modo Consultar). Devuelve lo que se sumó, para deshacerlo. */
  const handleCode = useCallback(async (code: string, qtyIn?: number, opts: { tap?: boolean } = {}): Promise<ScanEntry | null> => {
    setLastSale(null);
    if (consultingRef.current) {
      let found = await repo.findProductByBarcode(code);
      const read = found ? null : parseScaleBarcode(code, scaleCfg);
      if (read) found = await repo.findProductByPlu(read.plu);
      if (!found) {
        scanFeedback(false);
        setCard(null);
        setUnknown(null);
        setPriceCode(code);
        setMessage({ text: `Código ${code} no registrado.`, kind: 'error' });
        return null;
      }
      scanFeedback(true);
      await showCard(found);
      return null;
    }
    let qty = qtyIn ?? 1;
    let product = await repo.findProductByBarcode(code);
    let viaScale = false;
    if (!product) {
      // ¿Etiqueta de balanza? Trae el PLU y el peso (o el precio) dentro del código.
      const read = parseScaleBarcode(code, scaleCfg);
      if (read) {
        product = await repo.findProductByPlu(read.plu);
        if (product) {
          qty = scaleQuantity(read, product.priceCents);
          viaScale = true;
        }
        else {
          scanFeedback(false);
          setMessage({ text: `Etiqueta de balanza con PLU ${read.plu}, pero ningún producto a granel tiene ese PLU. Asígnalo en Vitrina › Productos.`, kind: 'error' });
          setUnknown(null);
          return null;
        }
      }
    }
    // Bloque 240: un código, una vez por venta. Leído otra vez no suma: avisa, vibra y sube su línea (con su +1).
    // Las teclas rápidas (`tap`) son toques del vendedor, no lecturas: esas sí suman.
    const dup = product && !opts.tap ? repeatedScan(linesRef.current, product, code, seenCodes.current) : null;
    if (product && dup) {
      haptic('aviso');
      dispatch({ type: 'bringUp', productId: product.id });
      setUnknown(null);
      setPriceCode(null);
      setMessage({ text: dup, kind: 'error' });
      return null;
    }
    if (product && product.unit === 'kg' && qtyIn == null && !viaScale) {
      const answer = window.prompt(`Peso de ${productLabel(product)} en kg (ej. 0,750)`);
      if (answer == null) return null;
      qty = parseQty(answer);
      if (!isValidQty(qty, 'kg')) {
        scanFeedback(false);
        setMessage({ text: 'Peso inválido', kind: 'error' });
        return null;
      }
    }
    if (!product) {
      scanFeedback(false);
      setMessage({ text: `Código ${code} no registrado.`, kind: 'error' });
      setUnknown(code);
      setPriceCode(code);
      return null;
    }
    setUnknown(null);
    setPriceCode(null);
    setRegistering(false);
    scanFeedback(true);
    seenCodes.current.add(code.trim());
    dispatch({ type: 'scan', product, quantity: qty });
    setMessage({
      text: product.unit === 'kg' ? `${qty} kg de ${productLabel(product)} — ${formatPEN(lineTotal({ unitPriceCents: product.priceCents, quantity: qty }))}` : `${qty > 1 ? qty + ' × ' : ''}${productLabel(product)} — ${formatPEN(product.priceCents)}`,
      kind: 'ok',
    });
    inputRef.current?.focus();
    return { productId: product.id, name: productLabel(product), quantity: qty };
  }, [scaleCfg, showCard]);

  /** Lectura de la cámara apilada: suma y guarda la lectura para poder deshacerla. */
  const cameraCode = useCallback(async (code: string, qty?: number) => {
    setRepeat(null);
    const known = await repo.findProductByBarcode(code);
    const consult = consultingRef.current;
    const entry = await handleCode(code, qty);
    if (entry) setScans((s) => pushScan(s, entry));
    const base = { code, at: Date.now(), ...(known ? { name: productLabel(known), priceCents: known.priceCents } : {}) };
    if (consult) setScanLog((l) => addScanLog(l, { ...base, status: known ? 'consulta' : 'no-registrado' }));
    else if (entry) setScanLog((l) => addScanLog(l, { ...base, name: entry.name, status: 'registrado', quantity: entry.quantity }));
    else if (!known) setScanLog((l) => addScanLog(l, { ...base, status: 'no-registrado' }));
  }, [handleCode]);

  // Bloque 268: el lector de pistola o de mesa llega aquí aunque el foco esté en otro campo o en un botón; durante el
  // cobro lo recibe el diálogo de cobro (avisa en vez de agregar).
  useScanTarget((code) => void (camera ? cameraCode(code) : handleCode(code)), !paying);
  // Un código leído en otra pantalla con «Vender» (consulta de precio) entra a la venta al abrir la Caja.
  useEffect(() => {
    if (typeof sessionStorage === 'undefined') return;
    const code = takeScanIntent(sessionStorage);
    // Aviso de un solo uso al abrir la Caja (como el de la cámara): se agrega una vez.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    if (code) void handleCode(code);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  function openCamera() {
    setScans([]);
    setScanLog([]);
    setRepeat(null);
    setCamera(true);
  }

  function closeCamera() {
    setCamera(false);
    setRepeat(null);
    inputRef.current?.focus();
  }
  // Bloque 240: el botón «atrás» del celular cierra la cámara en vez de salir de Facturo.
  useBackClose(camera, closeCamera);

  /** «Desechar»: un código no registrado leído por casualidad se descarta sin registrarlo. */
  function discardCode(code: string) {
    haptic('toque');
    setScanLog((l) => l.filter((i) => !(i.code === code && i.status !== 'registrado')));
    setUnknown((u) => (u === code ? null : u));
    setPriceCode((c) => (c === code ? null : c));
    setRegistering(false);
    setPrefill(null);
    setMessage(null);
    inputRef.current?.focus();
  }

  function undoScan() {
    const r = undoLastScan(linesRef.current, scans);
    setScans(r.stack);
    setRepeat(null);
    if (!r.undone) return;
    dispatch({ type: 'replace', lines: r.lines });
    setMessage({ text: `Se quitó ${r.undone.quantity > 1 ? r.undone.quantity + ' × ' : ''}${r.undone.name}.`, kind: 'ok' });
  }

  /** Agrega al carrito lo que se eligió en «Sin código»; si ya hay de ese producto de otra forma, avisa y no mezcla. */
  function addBulk(product: Product, sale: BulkSale) {
    const problem = bulkConflict(linesRef.current, product, sale);
    if (problem) return setMessage({ text: problem, kind: 'error' });
    setLastSale(null);
    dispatch({ type: 'addBulk', product, sale });
    setBulking(false);
    setMessage({ text: sale.text, kind: 'ok' });
    inputRef.current?.focus();
  }

  /** Un toque en la ficha agrega el producto al carrito (a granel pide el peso). */
  function addFromCard(product: Product) {
    let qty = 1;
    if (product.unit === 'kg') {
      const answer = window.prompt(`Peso de ${productLabel(product)} en kg (ej. 0,750)`);
      if (answer == null) return;
      qty = parseQty(answer);
      if (!isValidQty(qty, 'kg')) return setMessage({ text: 'Peso inválido', kind: 'error' });
    }
    dispatch({ type: 'scan', product, quantity: qty });
    setCard(null);
    setMessage({ text: `${product.unit === 'kg' ? `${qty} kg de ` : ''}${productLabel(product)} agregado al carrito.`, kind: 'ok' });
    inputRef.current?.focus();
  }

  /** Bloque 259: elegido en la lista del campo (por nombre, categoría o tamaño). En Consultar muestra su ficha. */
  function pickProduct(product: Product, qty?: number) {
    setLastSale(null);
    if (consultingRef.current) return void showCard(product);
    if (product.unit === 'kg') return addFromCard(product);
    const quantity = qty ?? 1;
    dispatch({ type: 'scan', product, quantity });
    setUnknown(null);
    setPriceCode(null);
    setMessage({ text: `${quantity > 1 ? `${quantity} × ` : ''}${productLabel(product)} — ${formatPEN(product.priceCents)}`, kind: 'ok' });
  }

  // Atajos de teclado (PC). El diálogo de cobro maneja los suyos.
  useEffect(() => {
    if (paying) return;
    const onKey = (e: KeyboardEvent) => {
      const action = shortcutFor(keyContext(e, false));
      if (!action) return;
      const current = linesRef.current;
      const last = current[0]; // el último escaneado va arriba
      switch (action) {
        case 'pay':
          if (current.length && mayCharge) setPaying(true);
          break;
        case 'search':
          inputRef.current?.focus();
          inputRef.current?.select();
          break;
        case 'lastQty': {
          if (!last) break;
          const answer = window.prompt(`Cantidad de ${last.name}`, String(last.quantity));
          const q = answer == null ? NaN : Number(answer.replace(',', '.'));
          if (Number.isFinite(q) && q >= 0) dispatch({ type: 'setQty', productId: last.productId, quantity: q });
          inputRef.current?.focus();
          break;
        }
        case 'removeLast':
          if (last) dispatch({ type: 'remove', productId: last.productId });
          break;
        case 'hold':
          newCustomer();
          break;
        case 'close':
          setCard(null);
          setCamera(false);
          setRepeat(null);
          setDiscounting(null);
          inputRef.current?.focus();
          break;
        default:
          return;
      }
      e.preventDefault();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [paying, newCustomer, mayCharge]);

  // Bloque 222: en la cámara el carrito no se ve: ahí va la cantidad del último leído con ▲ ▼ (en la vista normal ya la
  // tiene la línea de arriba del carrito, con − y +; repetirla saturaría la pantalla).
  const lastLine = lastCountedLine(lines);
  /** «Completar ficha»: abre el alta rápida del código con lo encontrado y baja suave hasta ella. */
  const completeFicha = (code: string) => (p: FichaPrefill) => {
    if (camera) closeCamera();
    setUnknown(code);
    setPrefill(p);
    setRegistering(true);
    requestAnimationFrame(() => document.getElementById('quick-register')?.scrollIntoView({ behavior: 'smooth', block: 'start' }));
  };
  const livePanel = priceCode ? (
    <LivePrices key={priceCode} code={priceCode} lookup={scanLookup} online={settings.lookup.enabled} fetchPrices={fetchLivePrices} onComplete={mayRegister ? completeFicha(priceCode) : undefined} />
  ) : null;

  return (
    <section className={mayCharge ? 'checkout has-cash-bar' : 'checkout'}>
      {showOpenSales(held) && <OpenSalesBar chips={chips} onSwitch={(id) => void switchTo(id)} onRename={renameSale} onDiscard={discardHeld} />}
      <DailyGoal goalCents={settings.dailyGoalCents} refreshKey={lastSale?.id} />
      <div className="scan-bar">
        <CashSearch
          inputRef={inputRef}
          products={catalog}
          cameraOpen={camera}
          onCode={(c, q) => void (camera ? cameraCode(c, q) : handleCode(c, q))}
          onPick={pickProduct}
          onScan={() => (camera ? closeCamera() : openCamera())}
        />
        {mayCharge && (
          <button type="button" className="bulk-open" title="Vender por peso, monto o porción lo que no tiene código: verduras, queso, carnes, pan" onClick={() => setBulking(true)}>
            <Ico name="granel" /> Sin código
          </button>
        )}
        {mayConsult && (
          <button
            type="button"
            className={consulting ? 'primary' : ''}
            aria-pressed={consulting}
            title="Escanea o busca un producto para ver su precio y stock sin agregarlo al carrito"
            onClick={() => {
              setConsulting((v) => !v);
              setCard(null);
              inputRef.current?.focus();
            }}
          >
            <Ico name="etiqueta" /> Consultar
          </button>
        )}
      </div>
      {consulting && mayConsult && <p className="muted consult-hint">Modo Consultar: lo que escanees o busques muestra su precio y stock, sin agregarse al carrito.</p>}
      {bulking && <BulkCash onAdd={addBulk} onClose={() => { setBulking(false); inputRef.current?.focus(); }} />}
      {card && <PriceCardView card={card.view} onAdd={() => addFromCard(card.product)} onClose={() => setCard(null)} />}
      <QuickKeysBar keys={settings.quickKeys} onPick={(b) => void handleCode(b.barcode, undefined, { tap: true })} />
      {camera && (
        <StackCamera
          summary={cashBarSummary(lines, totals.totalCents)}
          stack={scans}
          message={message}
          extra={livePanel}
          repeat={repeat}
          onCode={(c) => void cameraCode(c)}
          onRepeat={(c) => {
            if (consultingRef.current) return; // en Consultar no se suma nada
            // Bloque 240: ya no se pregunta «¿sumar otro?»: la Caja avisa que ya está en la lista (con su +1).
            void cameraCode(c);
          }}
          onConfirmRepeat={() => {
            if (repeat) void cameraCode(repeat);
          }}
          onDismissRepeat={() => setRepeat(null)}
          onUndo={undoScan}
          lastLine={consultingRef.current ? null : lastLine}
          log={scanLog}
          mode={consultingRef.current ? 'consultar' : 'vender'}
          onMode={mayConsult ? (m) => setConsulting(m === 'consultar') : undefined}
          onDiscard={discardCode}
          onRegister={mayRegister ? (code) => {
            closeCamera();
            setUnknown(code);
            setRegistering(true);
          } : undefined}
          onSetQty={(productId, quantity) => dispatch({ type: 'setQty', productId, quantity })}
          onClose={closeCamera}
          onPay={mayCharge && lines.length ? () => {
            closeCamera();
            setPaying(true);
          } : undefined}
        />
      )}
      {message && (
        <p className={message.kind === 'error' ? 'error' : 'ok'}>
          {message.text}
          {unknown && message.kind === 'error' && !registering && mayRegister && (
            <button type="button" className="link" onClick={() => setRegistering(true)}>
              {draftForCode(readDrafts(deviceStorage()), unknown) ? 'Seguir registrándolo (tiene borrador)' : 'Registrarlo ahora'}
            </button>
          )}
          {(unknown ?? priceCode) && message.kind === 'error' && !registering && (
            <button type="button" className="discard" onClick={() => discardCode((unknown ?? priceCode)!)} title="No registrar este código: se leyó por casualidad">
              <Ico name="papelera" /> Desechar
            </button>
          )}
        </p>
      )}
      {!camera && livePanel}
      {unknown && registering && (
        <QuickRegister
          key={`${unknown}${prefill ? `-${prefill.name}-${prefill.priceCents ?? ''}` : ''}`}
          barcode={unknown}
          prefill={prefill ?? undefined}
          onSaved={(product) => {
            // En Consultar se registra sin sumarlo al carrito.
            const sell = !consultingRef.current;
            if (sell) dispatch({ type: 'scan', product });
            setMessage({ text: `${productLabel(product)} registrado${sell ? ' y agregado' : ''} — ${formatPEN(product.priceCents)}`, kind: 'ok' });
            setUnknown(null);
            setPriceCode(null);
            setPrefill(null);
            setRegistering(false);
            inputRef.current?.focus();
          }}
          onCancel={() => {
            setRegistering(false);
            setPrefill(null);
            inputRef.current?.focus();
          }}
        />
      )}

      {lastSale && (
        <div className="receipt">
          <strong>Venta #{lastSale.number} registrada — {formatPEN(lastSale.totalCents)}</strong>
          <span>
            {lastSale.payments.map((p) => (lastSale.payments.length > 1 ? `${paymentLabel(p.method)} ${formatPEN(p.amountCents)}` : paymentLabel(p.method))).join(' + ')}
            {lastSale.payments.some((p) => p.changeCents) ? ` · Vuelto ${formatPEN(lastSale.payments.reduce((a, p) => a + (p.changeCents ?? 0), 0))}` : ''}
            {lastSale.customer ? ` · ${lastSale.customer.docType} ${lastSale.customer.docNumber}` : ''}
          </span>
          <span className="row">
            <button type="button" onClick={() => setBoletaOpen(true)}><Ico name="recibo" /> Boleta</button>
            <button type="button" onClick={() => printTicket(lastSale, settings)}><Ico name="imprimir" /> Imprimir ticket</button>
          </span>
        </div>
      )}

      {lastSale && boletaOpen && (
        <Suspense fallback={null}>
          <BoletaView
            sale={lastSale}
            settings={settings}
            onClose={(scanned) => {
              setBoletaOpen(false);
              inputRef.current?.focus();
              if (scanned) void handleCode(scanned);
            }}
          />
        </Suspense>
      )}

      <ul
        className={cartIsCompact(lines.length, settings.style.cartList) ? 'cart compact' : 'cart'}
        onClick={(e) => {
          // Tras tocar +, −, ✕ o Desc. con mouse (salvo Desc., que abre su formulario), el foco vuelve al campo de escaneo: si se quedara en el botón,
          // el Enter del lector USB lo "presionaría" otra vez. En pantallas táctiles no, para no abrir el teclado.
          if ((e.target as HTMLElement).closest('button') && !(e.target as HTMLElement).closest('.discount-form, .line-total') && window.matchMedia('(pointer: fine)').matches) {
            inputRef.current?.focus();
          }
        }}
      >
        {lines.length === 0 && (
          // Bloque 209: la venta vacía dice qué hacer (lector, «Escanear» o el nombre), no solo que está vacía.
          <li className="empty-cart">
            <Ico name="escanear" size={34} />
            <strong>{cashGreetingOf(settings.texts)}</strong>
            <small>Pasa el producto por el lector, toca «Escanear» o escribe su nombre arriba.</small>
          </li>
        )}
        {shown.map((l, idx) => (
          <li key={l.productId} className={l.quantity > l.stock ? 'warn' : ''}>
            <div className="name">
              <ProductThumb productId={l.productId} name={l.name} />
              <div className="name-text">
              <span className="line-name" title={lineTitle(l)}>{cartShortName(l.name, l.barcode)}</span>
              <small>
                {formatPEN(l.unitPriceCents)} {l.unit === 'kg' ? 'por kg' : 'c/u'}{l.quantity > l.stock ? ` · stock registrado: ${l.stock}` : ''}
              </small>
              {l.bulk && <small className="bulk-line-text">Entregar: {l.bulk.text}</small>}
              {lowAfter.get(l.productId)?.map((w) => (
                <small key={w.productId} className="low-after" title={`Mínimo: ${w.minStock}`}>
                  <Ico name="alerta" /> {w.productId === l.productId ? 'Quedarán' : `${w.name}: quedarán`} {w.remaining}{w.remaining < 0 ? ' (menos de cero)' : ''}, mínimo {w.minStock}: reponer
                </small>
              ))}
              </div>
            </div>
            {l.unit === 'kg' ? (
              <div className="qty">
                <KgInput value={l.quantity} name={l.name} onChange={(q) => dispatch({ type: 'setQty', productId: l.productId, quantity: q })} />
                <small>kg</small>
              </div>
            ) : (
              <div className="qty">
                <button
                  type="button"
                  aria-label="Menos"
                  disabled={!canDecrease(l)}
                  title={canDecrease(l) ? undefined : 'Con 1 unidad, para quitarlo usa la papelera'}
                  onClick={() => {
                    if (!canDecrease(l)) return;
                    haptic('toque');
                    dispatch({ type: 'setQty', productId: l.productId, quantity: l.quantity - 1 });
                  }}
                >
                  −
                </button>
                <input
                  aria-label={`Cantidad de ${l.name}`}
                  inputMode="numeric"
                  value={l.quantity}
                  onChange={(e) => {
                    const q = Number(e.target.value);
                    if (Number.isFinite(q)) dispatch({ type: 'setQty', productId: l.productId, quantity: q });
                  }}
                />
                <button
                  type="button"
                  aria-label={`+1 ${l.name}`}
                  onClick={() => {
                    haptic('toque');
                    dispatch({ type: 'setQty', productId: l.productId, quantity: l.quantity + 1 });
                  }}
                >
                  +1
                </button>
              </div>
            )}
            <div className="line-total">
              {l.discount ? (
                <>
                  <s className="muted">{formatPEN(lineTotal(l))}</s> {formatPEN(lineTotal(l) - totals.lineDiscounts[idx])}
                  <small className="muted">−{discountLabel(l.discount)} · {l.discount.reason}</small>
                </>
              ) : (
                <>
                  {formatPEN(lineTotal(l))}
                  {l.wholesale?.length ? <small className="muted">Por mayor: {tiersSummary(l.wholesale, l.unit)}</small> : null}
                </>
              )}
              {mayDiscount && <button type="button" className="link" onClick={() => setDiscounting(l.productId)}>{l.discount && !isAutoDiscount(l.discount) ? 'Editar desc.' : 'Desc.'}</button>}
            </div>
            <button type="button" className="line-remove" aria-label={`Quitar ${lineTitle(l)} de la venta`} title="Quitar de la venta" onClick={() => setRemoving(l.productId)}>
              <Ico name="papelera" />
            </button>
            {discounting === l.productId && (
              <DiscountForm
                title={`Descuento en ${l.name}`}
                baseCents={lineTotal(l)}
                current={isAutoDiscount(l.discount) ? undefined : l.discount}
                onApply={(d) => {
                  dispatch({ type: 'setDiscount', productId: l.productId, discount: d });
                  setDiscounting(null);
                }}
                onRemove={() => {
                  dispatch({ type: 'setDiscount', productId: l.productId });
                  setDiscounting(null);
                }}
                onCancel={() => setDiscounting(null)}
              />
            )}
          </li>
        ))}
      </ul>
      {removing && (() => {
        const line = lines.find((x) => x.productId === removing);
        if (!line) return null;
        return (
          <ConfirmDialog
            question={removeQuestion(line)}
            confirmLabel="Quitar"
            danger
            onConfirm={() => {
              haptic('toque');
              dispatch({ type: 'remove', productId: line.productId });
              setRemoving(null);
              inputRef.current?.focus();
            }}
            onCancel={() => setRemoving(null)}
          />
        );
      })()}

      <footer className="totals">
        {totals.discountCents > 0 && (
          <>
            <div>
              <span>Subtotal</span>
              <span>{formatPEN(totals.grossCents)}</span>
            </div>
            <div>
              <span>Descuentos{saleDiscount ? ` (venta: ${discountLabel(saleDiscount)}, ${saleDiscount.reason})` : ''}</span>
              <span>−{formatPEN(totals.discountCents)}</span>
            </div>
          </>
        )}
        <div>
          <span>Op. gravada</span>
          <span>{formatPEN(totals.subtotalCents)}</span>
        </div>
        <div>
          <span>IGV 18%</span>
          <span>{formatPEN(totals.taxCents)}</span>
        </div>
        <div className="grand">
          <span>Total ({totals.items} {totals.items === 1 ? 'artículo' : 'artículos'})</span>
          <span>{formatPEN(totals.totalCents)}</span>
        </div>
        {over.length > 0 && <p className="warn-text">Hay {over.length} producto(s) con más unidades que el stock registrado. Se venderá y quedará marcado en el kardex.</p>}
        {discounting === 'sale' && (
          <DiscountForm
            title="Descuento a toda la venta"
            baseCents={totals.grossCents - totals.lineDiscountCents}
            current={saleDiscount}
            onApply={(d) => {
              setSaleDiscount(d);
              setDiscounting(null);
            }}
            onRemove={() => {
              setSaleDiscount(null);
              setDiscounting(null);
            }}
            onCancel={() => setDiscounting(null)}
          />
        )}
        {lines.length > 0 && <LiveCartQr link={live.link} problem={live.problem} visits={live.visits} />}
        <div className="row end">
          {lines.length > 0 && (
            <button type="button" onClick={() => setClearing(true)}>
              Cancelar venta
            </button>
          )}
          {/* Bloque 234: lo menos usado va en «Más opciones»; a la vista, Cobrar y Cancelar. */}
          <MoreOptions className="up">
            {mayDiscount && (
              <button type="button" disabled={!lines.length} onClick={() => setDiscounting('sale')}>
                {saleDiscount ? 'Editar descuento a la venta' : 'Descuento a la venta'}
              </button>
            )}
            <button type="button" disabled={!lines.length} onClick={newCustomer}>
              Atender a otro cliente
            </button>
            <p className="shortcuts muted">
              {SHORTCUT_HELP.map((h) => (
                <span key={h.keys}><kbd>{h.keys}</kbd> {h.label}</span>
              ))}
            </p>
          </MoreOptions>
          {mayCharge ? (
            <button type="button" className="primary big totals-pay" disabled={!lines.length} onClick={() => setPaying(true)}>
              Cobrar {formatPEN(totals.totalCents)}
            </button>
          ) : (
            <small className="muted">Solo consultas precios: no tienes permiso para vender.</small>
          )}
        </div>
        {clearing && (
          <ConfirmDialog
            question={`¿Cancelar la venta de ${lines.length} producto${lines.length === 1 ? '' : 's'} (${formatPEN(totals.totalCents)})?`}
            confirmLabel="Cancelar venta"
            danger
            onConfirm={() => {
              dispatch({ type: 'clear' });
              setClearing(false);
              inputRef.current?.focus();
            }}
            onCancel={() => setClearing(false)}
          />
        )}
      </footer>

      {/* Celular (bloque 119): Cobrar fijo abajo con cantidad y total, y Buscar a un toque. En pantallas anchas no se ve (styles.css). */}
      {mayCharge && (
        <div className="cash-bar" role="group" aria-label="Cobrar la venta">
          <button
            type="button"
            className="cash-bar-search"
            aria-label="Buscar producto por nombre"
            onClick={() => {
              window.scrollTo?.({ top: 0, behavior: 'smooth' });
              inputRef.current?.focus();
            }}
          >
            <Ico name="buscar" />
          </button>
          <button type="button" className="primary big cash-bar-pay" disabled={!lines.length} onClick={() => setPaying(true)}>
            <span>Cobrar</span>
            <small>{cashBarSummary(lines, totals.totalCents)}</small>
          </button>
        </div>
      )}

      {paying && (
        <CheckoutDialog
          totalCents={totals.totalCents}
          onCancel={() => {
            setPaying(false);
            inputRef.current?.focus();
          }}
          onConfirm={async (customer, payments) => {
            const sale = await repo.registerSale({
              cashier,
              customer,
              payments,
              lines: lines.map((l) => ({
                productId: l.productId,
                quantity: l.quantity,
                ...(l.discount ? { discount: l.discount } : {}),
                ...(l.bulk ? { bulk: { form: l.bulk.form, amountCents: l.bulk.amountCents, ...(l.bulk.portionId ? { portionId: l.bulk.portionId, count: l.bulk.count } : {}) } } : {}),
              })),
              saleDiscount,
            });
            setSaleDiscount(null);
            setPaying(false);
            setLastSale(sale);
            setBoletaOpen(true);
            // El carrito en vivo queda confirmado 7 días, con el enlace de la boleta para el cliente.
            live.confirm(
              boletaLink(boletaFromSale(sale, settings), window.location.origin)
                .catch(() => undefined)
                .then((link) => ({ saleNumber: sale.number, ...(link ? { boletaLink: link } : {}) })),
            );
            setMessage(null);
            dispatch({ type: 'clear' });
            inputRef.current?.focus();
          }}
        />
      )}
    </section>
  );
}

/** Ficha de consultar precio (bloque 118). */
export function PriceCardView({ card, onAdd, onClose }: { card: PriceCard; onAdd: () => void; onClose: () => void }) {
  return (
    <div className="price-card" role="region" aria-label={`Precio de ${card.name}`}>
      {card.photo ? <img src={card.photo} alt={card.name} loading="lazy" /> : <div className="price-card-nophoto" aria-hidden="true"><Ico name="etiqueta" /></div>}
      <div className="price-card-body">
        <strong className="price-card-name">{card.name}</strong>
        <small className="muted">{card.barcode}{card.category ? ` · ${card.category}` : ''}</small>
        <div className="price-card-price">{card.priceText}</div>
        {card.wholesale.length > 0 && (
          <ul className="price-card-list">
            {card.wholesale.map((w) => <li key={w}>Por mayor: {w}</li>)}
          </ul>
        )}
        {card.promotions.length > 0 && (
          <ul className="price-card-list">
            {card.promotions.map((p) => (
              <li key={p.id}><Ico name="regalo" /> Promo: {p.label} · {p.detail}{p.until ? ` · ${p.until}` : ''}</li>
            ))}
          </ul>
        )}
        {card.comboText && <small className="muted">Combo: {card.comboText}</small>}
        <span className={card.stockLevel === 'ok' ? 'ok' : card.stockLevel === 'bajo' ? 'warn-text' : 'error'}>{card.stockText}</span>
        <div className="row">
          <button type="button" className="primary" onClick={onAdd}>Agregar al carrito</button>
          <button type="button" onClick={onClose}>Cerrar</button>
        </div>
      </div>
    </div>
  );
}

function heldTime(h: HeldSale): string {
  return new Date(h.at).toLocaleTimeString('es-PE', { hour: '2-digit', minute: '2-digit' });
}

/** Peso editable con coma o punto; aplica al salir del campo o con Enter para no cortar lo que se escribe. */
function KgInput({ value, name, onChange }: { value: number; name: string; onChange: (q: number) => void }) {
  const [text, setText] = useState(String(value));
  useEffect(() => setText(String(value)), [value]);
  const apply = () => {
    const q = parseQty(text);
    if (q === 0 || isValidQty(q, 'kg')) onChange(q);
    else setText(String(value));
  };
  return (
    <input
      inputMode="decimal"
      aria-label={`Peso de ${name} en kg`}
      value={text}
      onChange={(e) => setText(e.target.value)}
      onBlur={apply}
      onKeyDown={(e) => e.key === 'Enter' && apply()}
    />
  );
}
