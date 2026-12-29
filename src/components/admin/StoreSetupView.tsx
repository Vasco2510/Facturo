import { useEffect, useMemo, useState } from 'react';
import { backend, repo } from '../../data';
import { catalogBaseCount, syncCatalogBase } from '../../lookup';
import type { ModuleSection } from '../../domain/access';
import { productLabel } from '../../domain/productProfile';
import { activatedInput, ISSUE_TEXT, storeSetup, type SetupIssue, type SetupStepId } from '../../domain/storeSetup';
import type { Product } from '../../domain/types';
import { PageHeader } from '../facturo';
import { Ico } from '../Ico';

/** Adónde lleva cada paso (solo se muestran los botones de las pantallas que el usuario puede abrir). */
const STEP_LINKS: Record<SetupStepId, { section: ModuleSection; label: string }[]> = {
  plantilla: [{ section: 'plantilla', label: 'Ir a Plantilla' }],
  escanear: [{ section: 'registrar', label: 'Ir a Registrar' }],
  precios: [
    { section: 'importar', label: 'Importar lista de precios' },
    { section: 'comprobantes', label: 'Registrar facturas' },
    { section: 'productos', label: 'Precio sugerido (en Productos)' },
  ],
  activar: [],
};

const SHOW = 30;

/**
 * Vitrina › Cargar mi tienda (bloque 158): el paso a paso para dejar el catálogo listo sin teclear producto por
 * producto. La lógica (qué falta, qué se puede activar) está en `domain/storeSetup.ts`; aquí solo se muestra, se lleva
 * a la pantalla de cada paso y se activan los listos con `repo.saveProduct` (igual en los dos backends).
 */
export function StoreSetupView({
  user,
  onGo,
  allowed = [],
}: {
  user: string;
  onGo?: (section: ModuleSection) => void;
  /** Pantallas que el usuario puede abrir (para los botones de cada paso). */
  allowed?: readonly ModuleSection[];
}) {
  const [products, setProducts] = useState<Product[] | null>(null);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [open, setOpen] = useState<SetupIssue | null>(null);

  const [catalogCount, setCatalogCount] = useState(() => catalogBaseCount());

  const reload = () => repo.listProducts().then(setProducts, (e: Error) => setError(e.message));
  useEffect(() => {
    void reload();
    // El catálogo base (bloque 188) queda en el celular para que el paso «escanear» proponga la ficha sin internet.
    void syncCatalogBase().then(setCatalogCount);
  }, []);

  const setup = useMemo(() => (products ? storeSetup(products) : null), [products]);

  const activate = async () => {
    if (!setup?.toActivate.length) return;
    setBusy(true);
    setError(null);
    setNotice(null);
    let done = 0;
    try {
      for (const p of setup.toActivate) {
        await repo.saveProduct(activatedInput(p), user);
        done++;
      }
      setNotice(`${done} producto${done === 1 ? '' : 's'} activado${done === 1 ? '' : 's'}: ya se pueden vender en la Caja.`);
    } catch (e) {
      setError(`${done ? `Se activaron ${done}; ` : ''}no se pudo activar el resto: ${(e as Error).message}`);
    } finally {
      setBusy(false);
      await reload();
    }
  };

  if (!setup)
    return (
      <section className="store-setup">
        <PageHeader title="Cargar mi tienda" />
        <p className={error ? 'error' : 'muted'} role={error ? 'alert' : 'status'}>{error ?? 'Cargando…'}</p>
      </section>
    );

  const next = setup.steps.find((s) => !s.done)?.id;
  return (
    <section className="store-setup">
      <PageHeader title="Cargar mi tienda" description="Cuatro pasos para tener tu catálogo listo sin teclear producto por producto." />
      <div className="card setup-progress">
        <div className="setup-progress-text">
          <strong className="setup-pct">{setup.pct} %</strong>
          <span>{setup.ready} de {setup.total} productos listos para vender</span>
        </div>
        <meter min={0} max={100} low={50} high={90} optimum={100} value={setup.pct} aria-label="Avance del catálogo" />
      </div>
      {backend.kind === 'supabase' && (
        <p className="muted">
          {catalogCount > 0
            ? `Catálogo base en este celular: ${catalogCount} productos de referencia. Al escanear un código que no tienes, se propone su ficha (también sin internet).`
            : 'El catálogo base todavía no está en este celular: se baja solo con internet.'}
        </p>
      )}

      <ol className="setup-steps">
        {setup.steps.map((step, i) => (
          <li key={step.id} className={`card setup-step${step.done ? ' done' : ''}${step.id === next ? ' next' : ''}`} aria-current={step.id === next ? 'step' : undefined}>
            <span className="setup-num" aria-hidden="true">{step.done ? <Ico name="check" /> : i + 1}</span>
            <div className="setup-body">
            <strong>{step.title}{step.done && <span className="sr-only"> (hecho)</span>}</strong>
            <p className="muted">{step.help}</p>
            <p>{step.status}</p>
            <div className="setup-actions">
              {onGo &&
                STEP_LINKS[step.id]
                  .filter((l) => allowed.includes(l.section))
                  .map((l) => (
                    <button key={l.section} type="button" className={step.id === next && !step.done ? 'primary' : ''} onClick={() => onGo(l.section)}>
                      {l.label} <Ico name="siguiente" />
                    </button>
                  ))}
              {step.id === 'activar' && setup.toActivate.length > 0 && (
                <button type="button" className="primary" disabled={busy} onClick={() => void activate()}>
                  {busy ? 'Activando…' : `Activar ${setup.toActivate.length} listo${setup.toActivate.length === 1 ? '' : 's'}`}
                </button>
              )}
            </div>
            </div>
          </li>
        ))}
      </ol>

      {error && <p className="error" role="alert">{error}</p>}
      {notice && !error && <p className="ok" role="status">{notice}</p>}

      <h3>Lo que falta</h3>
      {(Object.keys(ISSUE_TEXT) as SetupIssue[]).map((issue) => {
        const list = setup.pending[issue];
        if (!list.length) return null;
        return (
          <details key={issue} open={open === issue} onToggle={(e) => setOpen((e.target as HTMLDetailsElement).open ? issue : null)}>
            <summary>{ISSUE_TEXT[issue]}: {list.length}</summary>
            <ul>
              {list.slice(0, SHOW).map((p) => (
                <li key={p.id}>
                  {productLabel(p)} <small className="muted">({p.active ? 'activo' : 'inactivo'}, código {p.barcode})</small>
                </li>
              ))}
            </ul>
            {list.length > SHOW && <p className="muted">y {list.length - SHOW} más.</p>}
          </details>
        );
      })}
      {!setup.pending.sin_codigo.length && !setup.pending.sin_precio.length && !setup.pending.sin_costo.length && setup.total > 0 && (
        <p className="ok">No falta nada: tu catálogo está completo.</p>
      )}
    </section>
  );
}
