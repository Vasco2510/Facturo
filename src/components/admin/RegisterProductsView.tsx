import { productLabel } from '../../domain/productProfile';
import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { catalogCanReceive, catalogRepo, cloudRepo, productPhotos } from '../../data';
import { createAssistant, transcribeAudio } from '../../data/aiClient';
import type { PosRepository } from '../../data/repository';
import { formatPEN } from '../../domain/money';
import {
  afterSave,
  appendDictation,
  applyDictation,
  backToDictation,
  duplicateHints,
  editField,
  initialRegisterState,
  planSave,
  resetItem,
  scanCode,
  sessionCountText,
  setTranscript,
  skipDictation,
  withoutCode,
  type FieldMark,
  type RegisterField,
  type RegisterState,
} from '../../domain/productRegister';
import type { Supplier } from '../../domain/suppliers';
import type { Product, Unit } from '../../domain/types';
import { CameraScanner } from '../../scanner/CameraScanner';
import { ScanInput } from '../../scanner/ScanInput';
import { PageHeader } from '../facturo';
import { scanFeedback } from '../../scanner/feedback';
import { DictationGuide } from './DictationGuide';
import { dictationGuide } from '../../domain/dictationGuide';
import { parseProductDictation } from '../../domain/productDictation';
import { useCan } from '../../session/SessionContext';
import { speechSupported, startDictation } from '../../speech/recognition';
import { recordingSupported, startRecording } from '../../speech/recorder';
import { appendTranscript, voiceMode } from '../../domain/voiceInput';
import { ProductPhotoField, type PhotoDraft } from './ProductPhotoField';
import { ScanProposal, TemplateMatchList } from '../ScanProposal';
import { useSettings } from '../../settings/SettingsContext';
import { applyNameCandidate, candidateText, searchNames, type NameCandidate } from '../../domain/nameSuggest';
import { foldText } from '../../domain/search';
import { downloadLookupPhoto, nameIndex, scanLookup, syncCatalogBase } from '../../lookup';
import { applyLookupInfo, associateProduct, fromTemplateItem, MODE_TEXT, queryFromForm, templateMatches } from '../../domain/registerProposal';
import type { LookupInfo } from '../../domain/productLookup';
import type { PantryItem } from '../../domain/pantryTemplate';
import { Ico } from '../Ico';
import { safeStorage } from '../../data/aiClient';
import { draftDetail, draftForCode, draftOf, draftTitle, draftWorthKeeping, readDrafts, recoveredText, removeDraft, restoreDraft, upsertDraft, writeDrafts, type RegisterDraft } from '../../domain/registerDrafts';

const MARK_LABEL: Record<FieldMark, string> = { alta: 'seguro', media: 'revisa', baja: 'dudoso', editado: 'corregido' };

/**
 * Vitrina › Registrar (bloque 183): alta rápida desde el celular con una mano. Escanear (o «Sin código») → dictar (o
 * escribir) → revisar la plantilla con colores por confianza → «Guardar y siguiente». La lógica del paso a paso está
 * en domain/productRegister.ts. Con backend supabase guarda directo en la nube (`catalogRepo`).
 */
export function RegisterProductsView({
  user,
  initial,
  speech,
  target = catalogRepo,
  canReceive = catalogCanReceive,
  inCloud = cloudRepo != null,
}: {
  user: string;
  /** Estado inicial (pruebas de humo). */
  initial?: RegisterState;
  /** ¿Hay reconocimiento de voz? Por defecto se detecta en el navegador. */
  speech?: boolean;
  target?: PosRepository;
  canReceive?: boolean;
  inCloud?: boolean;
}) {
  const can = useCan();
  const { settings } = useSettings();
  const canChangePrice = can('cambiar_precios');
  const [state, setState] = useState<RegisterState>(() => initial ?? initialRegisterState());
  const [products, setProducts] = useState<Product[]>([]);
  const [suppliers, setSuppliers] = useState<Supplier[]>([]);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  // Bloque 208: en el celular la cámara se abre sola; en la PC (puntero fino, con lector de pistola o de mesa) espera
  // a que la pidan, para no ocupar media pantalla con un recuadro negro.
  const [camera, setCamera] = useState(() => typeof matchMedia !== 'function' || matchMedia('(pointer: coarse)').matches);
  const [photo, setPhoto] = useState<PhotoDraft>({ value: null, changed: false });
  const [busy, setBusy] = useState(false);
  const [lastSaved, setLastSaved] = useState<{ text: string; notices: string[] } | null>(null);
  const hasSpeech = useMemo(() => speech ?? speechSupported(), [speech]);
  const [listening, setListening] = useState(false);
  const [interim, setInterim] = useState('');
  const [speechError, setSpeechError] = useState<string | null>(null);
  // Asistente de IA elegido en Equipo › Configuración › Asistente (por defecto «Sin IA»: las reglas del dictado).
  const assistant = useMemo(() => createAssistant(), []);
  const [filling, setFilling] = useState(false);
  const [aiNotice, setAiNotice] = useState<string | null>(null);
  const dictation = useRef<{ stop: () => void } | null>(null);
  // Bloque 225: con IA en la nube el 🎤 graba y la función transcribe; si eso falla, el dictado del navegador.
  const [recordFailed, setRecordFailed] = useState(false);
  const [transcribing, setTranscribing] = useState(false);
  const canRecord = useMemo(() => recordingSupported(), []);
  const mode = voiceMode({ usesAi: assistant.usesAi, canRecord, hasSpeech, recordFailed });
  const discard = useRef(false);
  // Bloque 271: lo que se está llenando queda como borrador en el equipo mientras se escribe (salir no lo pierde).
  const [drafts, setDrafts] = useState<RegisterDraft[]>(() => readDrafts(safeStorage()));
  const pending = useRef<RegisterDraft | null>(null);
  const flushDraft = () => {
    const d = pending.current;
    if (!d) return;
    pending.current = null;
    const next = upsertDraft(readDrafts(safeStorage()), d);
    writeDrafts(safeStorage(), next);
    setDrafts(next);
  };
  const dropDraft = (id: string | null) => {
    pending.current = null;
    if (!id) return;
    const next = removeDraft(readDrafts(safeStorage()), id);
    writeDrafts(safeStorage(), next);
    setDrafts(next);
  };
  // Bloque 272: un borrador por código (su id es el código); volver a escanearlo recupera lo avanzado.
  useEffect(() => {
    if (!draftWorthKeeping(state)) return;
    pending.current = draftOf(state, { at: new Date().toISOString(), user });
    const t = setTimeout(flushDraft, 400);
    return () => clearTimeout(t);
  }, [state]);
  // Al salir de la pantalla se guarda lo último escrito (sin esperar la pausa).
  useEffect(() => () => flushDraft(), []);
  function discardItem() {
    dropDraft(state.barcode);
    setState(resetItem);
  }
  function resume(d: RegisterDraft) {
    stopListening();
    setLastSaved(null);
    setState((s) => restoreDraft(s, d));
  }

  async function load() {
    setLoading(true);
    try {
      const [p, s] = await Promise.all([target.listProducts(), target.listSuppliers()]);
      setProducts(p);
      setSuppliers(s);
      setLoadError(null);
    } catch (e) {
      setLoadError((e as Error).message);
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    load();
    return () => dictation.current?.stop();
  }, [target]);

  // El catálogo base queda en el celular para escanear sin internet (bloque 188): se pone al día al abrir.
  useEffect(() => {
    void syncCatalogBase();
  }, []);

  // Al abrir un producto existente se trae su foto.
  useEffect(() => {
    const id = state.editingId;
    setPhoto({ value: null, changed: false, forId: id });
    if (!id) return;
    let alive = true;
    target.getProductPhoto(id).then(
      (value) => alive && setPhoto((d) => (d.forId === id && !d.changed ? { ...d, value } : d)),
      () => {},
    );
    return () => {
      alive = false;
    };
  }, [state.editingId, target]);

  const categories = useMemo(() => [...new Set(products.map((p) => p.category?.trim()).filter((c): c is string => !!c))].sort((a, b) => a.localeCompare(b, 'es')), [products]);
  // Bloque 192: la guía se marca en vivo con lo que el lector del dictado ya entendió.
  const liveGuide = useMemo(() => dictationGuide(state.transcript.trim() ? parseProductDictation(state.transcript, { categories, suppliers }) : null), [state.transcript, categories, suppliers]);
  const hints = useMemo(() => (state.step === 'revisar' ? duplicateHints(state, products) : []), [state, products]);
  // Bloque 157: ¿es de la plantilla? Por lo escrito en la ficha (lo de afuera se busca en el paso de dictar).
  const templateHints = useMemo(
    () => (state.step === 'revisar' && !state.editingId && state.codeSource === 'escaneo' && state.form.name.trim() ? templateMatches(queryFromForm(state.form), products) : []),
    [state.step, state.editingId, state.codeSource, state.form, products],
  );
  const editing = state.editingId ? products.find((p) => p.id === state.editingId) : undefined;

  function stopListening() {
    dictation.current?.stop();
    dictation.current = null;
    setListening(false);
    setInterim('');
  }

  function onCode(code: string) {
    stopListening();
    setLastSaved(null);
    setAiNotice(null);
    const next = scanCode(state, code, products, suppliers);
    scanFeedback(!next.error);
    // Bloque 272: si ese código quedó a medio registrar (aquí o en la Caja), se sigue desde donde quedó.
    const d = next.error ? undefined : draftForCode(readDrafts(safeStorage()), next.barcode);
    if (d) {
      setLastSaved({ text: recoveredText(d, new Date()), notices: [] });
      return setState(restoreDraft(next, d));
    }
    setState(next);
  }

  function onAssociate(p: Product, mode: 'replace' | 'extra') {
    setState((s) => associateProduct(s, p, mode, suppliers));
  }

  function onTemplateItem(item: PantryItem) {
    setState((s) => fromTemplateItem(s, item));
  }

  async function onUseInfo(info: LookupInfo, withPhoto: boolean) {
    setState((s) => applyLookupInfo(s, info, withPhoto && !!info.imageUrl));
    if (!withPhoto || !info.imageUrl) return;
    try {
      const value = await downloadLookupPhoto(info.imageUrl);
      setPhoto({ value, changed: true });
    } catch (e) {
      setLastSaved({ text: 'La ficha se llenó, pero la foto no se pudo traer', notices: [(e as Error).message] });
    }
  }

  async function record() {
    setSpeechError(null);
    const handle = await startRecording({
      onDone: (audio) => {
        dictation.current = null;
        setListening(false);
        if (discard.current) return void (discard.current = false);
        setTranscribing(true);
        void transcribeAudio(audio)
          .then((r) => {
            if (r.ok) return setState((s) => setTranscript(s, appendTranscript(s.transcript, r.text)));
            setRecordFailed(true);
            setSpeechError(`${r.message}. Vuelve a tocar «Dictar»: ahora dicta el navegador.`);
          })
          .finally(() => setTranscribing(false));
      },
      onError: (msg) => {
        setRecordFailed(true);
        setSpeechError(`${msg}. Vuelve a tocar «Dictar»: ahora dicta el navegador.`);
      },
    });
    if (handle) {
      dictation.current = handle;
      setListening(true);
    }
  }

  function listen() {
    if (listening) return stopListening();
    if (mode === 'grabar') return void record();
    setSpeechError(null);
    const base = state.transcript;
    const handle = startDictation({
      onText: (final, partial) => {
        setState((s) => setTranscript(s, appendDictation(base, final)));
        setInterim(partial);
      },
      onError: (msg) => setSpeechError(msg),
      onEnd: () => {
        dictation.current = null;
        setListening(false);
        setInterim('');
      },
    });
    if (handle) {
      dictation.current = handle;
      setListening(true);
    }
  }

  async function fill() {
    stopListening();
    setAiNotice(null);
    const dictationCtx = { categories, suppliers };
    if (!assistant.usesAi) return setState((s) => applyDictation(s, dictationCtx));
    // Con IA: solo viaja el dictado, el código escaneado y los nombres de categorías y proveedores. Si la IA falla,
    // el asistente devuelve el borrador de «Sin IA» con un aviso, así que aquí siempre hay ficha.
    setFilling(true);
    try {
      const r = await assistant.completeProduct(state.transcript, {
        ...dictationCtx,
        ...(state.codeSource === 'escaneo' && state.barcode ? { code: state.barcode } : {}),
      });
      setAiNotice(r.notice ?? null);
      setState((s) => applyDictation(s, dictationCtx, r.draft));
    } finally {
      setFilling(false);
    }
  }

  function field<K extends RegisterField>(name: K, value: RegisterState['form'][K]) {
    setState((s) => editField(s, name, value));
  }

  async function save() {
    const ctx = { products, suppliers, canReceive, canChangePrice };
    let plan = planSave(state, ctx);
    if ('error' in plan) return setState((s) => ({ ...s, error: (plan as { error: string }).error }));
    setBusy(true);
    try {
      let sups = suppliers;
      if (plan.newSupplier) {
        await target.saveSupplier({ name: plan.newSupplier }, user);
        sups = await target.listSuppliers();
        setSuppliers(sups);
        plan = planSave(state, { ...ctx, suppliers: sups });
        if ('error' in plan) throw new Error(plan.error);
      }
      // Bloque 193: si se dictó, el alta queda «por voz»; si se escribió a mano, «formulario».
      const saved = await target.saveProduct(plan.input, user, { via: state.transcript.trim() ? 'voz' : 'formulario' });
      if (plan.kind === 'create' && plan.receipt) {
        await target.registerReceipt({
          lines: [{ productId: saved.id, quantity: plan.receipt.quantity, expiresOn: plan.receipt.expiresOn }],
          ...(state.form.supplier.trim() ? { supplier: state.form.supplier.trim() } : {}),
          document: 'Alta en Registrar productos',
          user,
        });
      }
      const notices = [...plan.notices];
      if (photo.changed) {
        try {
          await target.setProductPhoto(saved.id, photo.value, user);
          productPhotos.forget(saved.id);
        } catch (e) {
          notices.push(`El producto se guardó, pero la foto no: ${(e as Error).message}`);
        }
      }
      setLastSaved({ text: `${plan.kind === 'create' ? 'Guardado' : 'Actualizado'}: ${productLabel(saved)} · ${formatPEN(saved.priceCents)}`, notices });
      dropDraft(state.barcode);
      setState((s) => afterSave(s, { id: saved.id, name: productLabel(saved) }));
      setProducts(await target.listProducts());
    } catch (e) {
      setState((s) => ({ ...s, error: (e as Error).message }));
    } finally {
      setBusy(false);
    }
  }

  const where = inCloud ? 'Se guarda en la nube' : 'Se guarda en este equipo';
  const markOf = (f: RegisterField) => state.marks[f];
  const Mark = ({ f }: { f: RegisterField }) => {
    const m = markOf(f);
    return m ? <small className={`reg-mark mark-${m}`}>{MARK_LABEL[m]}</small> : null;
  };
  const cls = (f: RegisterField) => `field reg-field${markOf(f) ? ` mark-${markOf(f)}` : ''}`;

  return (
    <section className="register">
      <PageHeader
        title="Registrar productos"
        description={<><strong className="reg-count">{sessionCountText(state.saved)}</strong> · {where}</>}
      />
      {loadError && (
        <div className="row warn-text">
          <span>No se pudo leer el catálogo: {loadError}</span>
          <button type="button" onClick={load}>Reintentar</button>
        </div>
      )}
      {lastSaved && (
        <div className="reg-saved" role="status">
          <p className="ok">✓ {lastSaved.text}</p>
          {lastSaved.notices.map((n) => <p key={n} className="warn-text">{n}</p>)}
        </div>
      )}

      {state.step === 'escanear' && (
        <div className="reg-step">
          <h2>1. Escanea el código</h2>
          <p className="muted">Con el lector, la cámara o escribiéndolo. Si el código ya está en el catálogo, se abre ese producto para completarlo.</p>
          {camera && <CameraScanner onCode={onCode} />}
          <ScanInput onCode={onCode} />
          {state.error && <p className="error">{state.error}</p>}
          {loading && <small className="muted">Cargando el catálogo…</small>}
          <RegisterDraftList drafts={drafts} onResume={resume} onDiscard={(d) => dropDraft(d.id)} />
          <div className="reg-actions">
            <button type="button" className="big" onClick={() => setCamera((c) => !c)}>{camera ? 'Cerrar cámara' : <><Ico name="camara" /> Abrir cámara</>}</button>
            <button type="button" className="big primary" onClick={() => setState((s) => withoutCode(s, products))} disabled={loading}>
              Sin código
            </button>
          </div>
        </div>
      )}

      {state.step === 'dictar' && (
        <div className="reg-step">
          <h2>2. Dicta cómo es</h2>
          <p className="reg-code">
            Código <strong>{state.barcode}</strong>
            {state.codeSource === 'interno' && <small className="muted"> (interno, para imprimir su etiqueta)</small>}
          </p>
          {state.scanWarning && <p className="warn-text">{state.scanWarning}</p>}
          <DictationGuide guide={liveGuide} />
          {state.codeSource === 'escaneo' && !state.editingId && (
            <ScanProposal
              code={state.barcode}
              products={products}
              settings={settings.lookup}
              lookup={scanLookup}
              onProduct={onAssociate}
              onItem={onTemplateItem}
              onUseInfo={(info, withPhoto) => void onUseInfo(info, withPhoto)}
            />
          )}
          <small className="muted">Asistente: {assistant.label} (se cambia en Equipo › Configuración › Asistente)</small>
          {!hasSpeech && (
            <p className="warn-text">Este navegador no reconoce voz. Toca el cuadro y usa el micrófono del teclado para dictar, o escribe.</p>
          )}
          <label className="field">
            Lo dictado (puedes corregirlo)
            <textarea
              className="reg-transcript"
              rows={4}
              value={state.transcript}
              onChange={(e) => setState((s) => setTranscript(s, e.target.value))}
              placeholder="Dicta o escribe aquí"
              aria-label="Lo dictado"
            />
          </label>
          {listening && <p className="reg-interim" aria-live="polite"><Ico name="microfono" /> {interim || (mode === 'grabar' ? 'Grabando… toca ■ al terminar' : 'Escuchando…')}</p>}
          {transcribing && <p className="reg-interim" aria-live="polite">Pasando la voz a texto…</p>}
          {speechError && <p className="error">{speechError}</p>}
          {state.error && <p className="error">{state.error}</p>}
          <div className="reg-actions">
            <button type="button" className="big" onClick={() => { discard.current = listening; stopListening(); discardItem(); }}>Descartar</button>
            <button type="button" className="big" onClick={() => { stopListening(); setState(skipDictation); }}>Escribir a mano</button>
            {mode !== 'ninguno' && (
              <button type="button" className={`big reg-mic${listening ? ' listening' : ''}`} onClick={listen} disabled={transcribing}>
                {listening ? '■ Parar' : <><Ico name="microfono" /> Dictar</>}
              </button>
            )}
            <button type="button" className="big primary" onClick={fill} disabled={!state.transcript.trim() || filling}>
              {filling ? 'Pensando…' : assistant.usesAi ? <><Ico name="ia" /> Llenar con IA</> : 'Llenar la ficha'}
            </button>
          </div>
        </div>
      )}

      {state.step === 'revisar' && (
        <div className="reg-step">
          <h2>3. Revisa y guarda</h2>
          <p className="reg-code">
            Código <strong>{state.barcode}</strong>
            {editing && <span className="muted"> · ya existe: completa lo que falte</span>}
          </p>
          {state.scanWarning && <p className="warn-text">{state.scanWarning}</p>}
          <p className="reg-legend">
            <small className="reg-mark mark-alta">seguro</small> <small className="reg-mark mark-media">revisa</small>{' '}
            <small className="reg-mark mark-baja">dudoso</small> <small className="reg-mark mark-editado">corregido</small>
          </p>
          {state.codeChange && editing && (
            <p className="reg-dupes warn-text" role="status">
              El código <strong>{state.barcode}</strong> se asociará a «{productLabel(editing)}»: {MODE_TEXT[state.codeChange.mode].title.toLowerCase()}. Se aplica al guardar.
            </p>
          )}
          {state.fromLookup && <p className="muted">Ficha propuesta por Open Food Facts (licencia ODbL): revísala y corrígela antes de guardar.</p>}
          <TemplateMatchList matches={templateHints} onProduct={onAssociate} onItem={onTemplateItem} />
          {hints.length > 0 && (
            <div className="warn-text reg-dupes">
              <strong>¿Ya lo tienes? Posible duplicado:</strong>
              <ul>{hints.map((h) => <li key={h.product.id}>{h.text}</li>)}</ul>
            </div>
          )}
          {aiNotice && <p className="muted" role="status">{aiNotice}</p>}
          {state.warnings.map((w) => <p key={w} className="warn-text">{w}</p>)}
          {state.leftover.length > 0 && <p className="muted">No entendí: «{state.leftover.join(' · ')}»</p>}
          <NameField
            className={cls('name')}
            mark={<Mark f="name" />}
            value={state.form.name}
            products={products}
            onChange={(v) => field('name', v)}
            onPick={(c) => setState((st) => applyNameCandidate(st, c))}
          />
          <div className="reg-grid">
            <label className={cls('brand')}>
              <span>Marca <Mark f="brand" /></span>
              <input value={state.form.brand} maxLength={40} placeholder="opcional" onChange={(e) => field('brand', e.target.value)} />
            </label>
            <label className={cls('content')}>
              <span>Contenido <Mark f="content" /></span>
              <input value={state.form.content} maxLength={30} placeholder="500 ml, 1 kg…" onChange={(e) => field('content', e.target.value)} />
            </label>
          </div>
          <label className={cls('note')}>
            <span>Nota <Mark f="note" /></span>
            <input value={state.form.note} maxLength={200} placeholder="opcional: lo trae el de los lunes…" onChange={(e) => field('note', e.target.value)} />
          </label>
          <div className="reg-grid">
            <div className="reg-price-row">
              <label className={cls('price')}>
                <span>Precio de venta S/ <Mark f="price" /></span>
                <input inputMode="decimal" value={state.form.price} placeholder="0.00" disabled={!!editing && !canChangePrice} onChange={(e) => field('price', e.target.value)} />
              </label>
              <button type="button" className="primary reg-save" onClick={save} disabled={busy || loading}>
                {busy ? 'Guardando…' : 'Guardar producto'}
              </button>
            </div>
            <label className={cls('cost')}>
              <span>Costo S/ <Mark f="cost" /></span>
              <input inputMode="decimal" value={state.form.cost} placeholder="opcional" onChange={(e) => field('cost', e.target.value)} />
            </label>
            {!editing && (
              <label className={cls('stock')}>
                <span>Stock inicial <Mark f="stock" /></span>
                <input inputMode="decimal" value={state.form.stock} placeholder="0" onChange={(e) => field('stock', e.target.value)} />
              </label>
            )}
            <label className={cls('minStock')}>
              <span>Avisar con <Mark f="minStock" /></span>
              <input inputMode="numeric" value={state.form.minStock} placeholder="0" onChange={(e) => field('minStock', e.target.value)} />
            </label>
            {!editing && (
              <label className={cls('unit')}>
                <span>Se vende por <Mark f="unit" /></span>
                <select value={state.form.unit} onChange={(e) => field('unit', e.target.value as Unit)}>
                  <option value="und">Unidad</option>
                  <option value="kg">Kilo (granel)</option>
                </select>
              </label>
            )}
            {!editing && (
              <label className={cls('expiry')}>
                <span>Vence <Mark f="expiry" /></span>
                <input type="date" value={state.form.expiry} onChange={(e) => field('expiry', e.target.value)} />
              </label>
            )}
          </div>
          <label className={cls('category')}>
            <span>Categoría <Mark f="category" /></span>
            <input list="reg-categories" value={state.form.category} onChange={(e) => field('category', e.target.value)} />
            <datalist id="reg-categories">{categories.map((c) => <option key={c} value={c} />)}</datalist>
          </label>
          <label className={cls('supplier')}>
            <span>Proveedor <Mark f="supplier" /></span>
            <input list="reg-suppliers" value={state.form.supplier} placeholder="opcional (uno nuevo se crea al guardar)" onChange={(e) => field('supplier', e.target.value)} />
            <datalist id="reg-suppliers">{suppliers.map((s) => <option key={s.id} value={s.name} />)}</datalist>
          </label>
          <ProductPhotoField draft={photo} onChange={setPhoto} />
          {state.error && <p className="error">{state.error}</p>}
          <div className="reg-actions">
            <button type="button" className="big" onClick={discardItem} disabled={busy}>Descartar</button>
            <button type="button" className="big" onClick={() => setState(backToDictation)} disabled={busy}><Ico name="microfono" /> Volver a dictar</button>
            <button type="button" className="big" onClick={() => { flushDraft(); setState(resetItem); }} disabled={busy}>Dejar en borrador</button>
          </div>
        </div>
      )}

      {state.saved.length > 0 && (
        <details className="reg-list">
          <summary>Registrados en esta sesión ({state.saved.length})</summary>
          <ul>{[...state.saved].reverse().map((s) => <li key={s.id}>{s.name}{s.isNew ? '' : ' (completado)'}</li>)}</ul>
        </details>
      )}
    </section>
  );
}

/** Bloque 271: los productos a medio llenar que quedaron en este equipo (separado para la prueba de humo). */
export function RegisterDraftList({ drafts, onResume, onDiscard, now = new Date() }: { drafts: readonly RegisterDraft[]; onResume: (d: RegisterDraft) => void; onDiscard: (d: RegisterDraft) => void; now?: Date }) {
  const [confirm, setConfirm] = useState<string | null>(null);
  if (!drafts.length) return null;
  return (
    <section className="card reg-drafts" aria-label="Borradores">
      <h2>Borradores ({drafts.length})</h2>
      <p className="muted">Productos que quedaron a medio llenar en este equipo. Se guardan solos mientras escribes.</p>
      <ul>
        {drafts.map((d) => (
          <li key={d.id}>
            <div>
              <strong>{draftTitle(d)}</strong>
              <small className="muted">{draftDetail(d, now)}</small>
            </div>
            <div className="row">
              {confirm === d.id ? (
                <>
                  <button type="button" className="danger" onClick={() => { setConfirm(null); onDiscard(d); }}>Sí, borrar</button>
                  <button type="button" onClick={() => setConfirm(null)}>No</button>
                </>
              ) : (
                <>
                  <button type="button" className="primary" onClick={() => onResume(d)}>Seguir</button>
                  <button type="button" onClick={() => setConfirm(d.id)} aria-label={`Borrar el borrador ${draftTitle(d)}`}>Borrar</button>
                </>
              )}
            </div>
          </li>
        ))}
      </ul>
    </section>
  );
}

/**
 * Bloque 264: el nombre busca mientras se escribe en el catálogo base del celular (bebidas del mercado incluidas) y
 * en la plantilla de bodega; tocar una sugerencia llena la ficha (`applyNameCandidate`). Lo ya registrado no se
 * propone. Escape o elegir cierra la lista.
 */
function NameField({ className, mark, value, products, onChange, onPick }: {
  className: string;
  mark: ReactNode;
  value: string;
  products: Product[];
  onChange: (v: string) => void;
  onPick: (c: NameCandidate) => void;
}) {
  const [open, setOpen] = useState(false);
  useEffect(() => {
    void syncCatalogBase();
  }, []);
  const registered = useMemo(() => new Set(products.map((p) => foldText(productLabel(p)))), [products]);
  const found = useMemo(() => (open ? searchNames(nameIndex(), value, { exclude: registered }) : []), [open, value, registered]);
  return (
    <div className="reg-name">
      <label className={className}>
        <span>Nombre {mark}</span>
        <input
          value={value}
          maxLength={80}
          autoComplete="off"
          onChange={(e) => {
            onChange(e.target.value);
            setOpen(true);
          }}
          onKeyDown={(e) => {
            if (e.key === 'Escape') setOpen(false);
          }}
        />
      </label>
      {found.length > 0 && (
        <div className="reg-name-suggest">
          <p className="muted" role="status">{found.length === 1 ? '1 ficha parecida' : `${found.length} fichas parecidas`}: toca una para llenar la ficha</p>
          <ul aria-label="Fichas sugeridas">
            {found.map((c) => (
              <li key={c.key}>
                <button
                  type="button"
                  onClick={() => {
                    onPick(c);
                    setOpen(false);
                  }}
                >
                  <strong>{candidateText(c)}</strong>
                  <span className="muted"> · {c.from}{c.barcode ? ` · ${c.barcode}` : ''}</span>
                </button>
              </li>
            ))}
          </ul>
          <button type="button" className="link" onClick={() => setOpen(false)}>No es ninguna</button>
        </div>
      )}
    </div>
  );
}
