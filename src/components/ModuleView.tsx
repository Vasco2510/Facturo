import { lazy, Suspense, useEffect, useMemo, useRef, useState } from 'react';
import { dataUsage, demoMode, localRepo, repo } from '../data';
import { DATA_ALERT_HIDDEN_KEY, reviewAlert, showsDataAlert } from '../domain/catalogReview';
import { localDayKey } from '../domain/closing';
import { OPEN_REVIEW_KEY } from './admin/CatalogReview';
import { backupReminder, readLastBackup, reminderText } from '../data/backupReminder';
import { storageUsage, usageText } from '../data/storageUsage';
import { moduleOf, visibleModules, type AppModule, type ModuleSection, type VisibleModule } from '../domain/access';
import { can } from '../domain/permissions';
import type { User } from '../domain/users';
import { CheckoutView } from './CheckoutView';
import { ClosingView } from './ClosingView';
import { DayMovementView } from './DayMovementView';
import { HistoryView } from './HistoryView';
import { PurchaseDocsView } from './PurchaseDocsView';
import { OrdersView } from './almacen/OrdersView';
import { PayablesView } from './PayablesView';
import { AccountingReport } from './admin/AccountingReport';
import { AppearanceView } from './admin/AppearanceEditor';
import { ActivityView } from './admin/ActivityView';
import { BackupView } from './admin/BackupView';
import { CustomersView } from './admin/CustomersView';
import { ImportView } from './admin/ImportView';
import { InventoryView } from './admin/InventoryView';
import { LabelsView } from './admin/LabelsView';
import { ProductsView } from './admin/ProductsView';
import { PromotionsView } from './admin/PromotionsView';
import { RegisterProductsView } from './admin/RegisterProductsView';
import { PantryTemplateView } from './admin/PantryTemplateView';
import { StoreSetupView } from './admin/StoreSetupView';
// Bloques 162–165: las pantallas de análisis del Almacén se cargan al abrirlas (la carga inicial está cerca del tope).
const ProductStatsView = lazy(() => import('./almacen/ProductStatsView').then((m) => ({ default: m.ProductStatsView })));
const WeeklyOrderView = lazy(() => import('./almacen/WeeklyOrderView').then((m) => ({ default: m.WeeklyOrderView })));
const WarehouseSummaryView = lazy(() => import('./almacen/WarehouseSummaryView').then((m) => ({ default: m.WarehouseSummaryView })));
const OffersView = lazy(() => import('./almacen/OffersView').then((m) => ({ default: m.OffersView })));
const CatalogTidyView = lazy(() => import('./admin/CatalogTidyView').then((m) => ({ default: m.CatalogTidyView })));
const FinanceView = lazy(() => import('./admin/FinanceView').then((m) => ({ default: m.FinanceView })));
const lazyFallback = <p className="muted" role="status">Cargando…</p>;
import { ProductRegistryView } from './admin/ProductRegistryView';
import { CatalogBaseView } from './admin/CatalogBaseView';
import { MarketView } from './admin/MarketView';
import { PricingStudio } from './admin/PricingStudio';
import { PortionGuideView } from './admin/PortionGuideView';
import { ReportsView } from './admin/ReportsView';
import { AnalyticsView } from './admin/AnalyticsView';
import { SettingsView } from './admin/SettingsView';
import { ShiftsReport } from './admin/ShiftsReport';
import { TeamView } from './admin/TeamView';
import { Ico } from './Ico';


/**
 * Un módulo de la cabecera (bloque 110): sus pantallas en pestañas (solo las que el usuario puede ver, según
 * access.ts) y la pantalla elegida. Reemplaza la antigua sección Admin.
 */
export function ModuleView({
  module: mod,
  section,
  onGo,
  user,
  onTeamChanged,
}: {
  module: VisibleModule;
  section: ModuleSection;
  /** Ir a una pantalla (de este u otro módulo). */
  onGo: (module: AppModule, section: ModuleSection) => void;
  user: User;
  onTeamChanged?: () => void;
}) {
  const name = user.name;
  // Aviso de respaldo o de espacio fuera de la Caja (que queda limpia para vender); se recalcula al cambiar de pantalla.
  const reminder = useMemo(() => {
    if (mod.id === 'caja' || demoMode) return null; // la demo vive en memoria: respaldarla no tiene sentido (bloque 218)
    const sales = localRepo.exportState().sales.length;
    const used = dataUsage();
    const space = usageText(storageUsage(used.total, used.stateChars, sales, used.limit));
    return space ?? reminderText(backupReminder(readLastBackup(), sales));
  }, [mod.id, section]);
  const canBackup = can(user, 'respaldo');
  // Bloque 194: aviso de datos incompletos para quien maneja productos (fuera de la Caja). Se lee al cambiar de módulo.
  const canProducts = can(user, 'productos');
  const [dataAlert, setDataAlert] = useState<{ count: number; text: string } | null>(null);
  const today = localDayKey(new Date().toISOString());
  const [alertHiddenOn, setAlertHiddenOn] = useState<string | null>(() => {
    try { return localStorage.getItem(DATA_ALERT_HIDDEN_KEY); } catch { return null; }
  });
  useEffect(() => {
    if (mod.id === 'caja' || !canProducts) return setDataAlert(null);
    let live = true;
    repo.listProducts().then((p) => live && setDataAlert(reviewAlert(p))).catch(() => live && setDataAlert(null));
    return () => { live = false; };
  }, [mod.id, canProducts]);

  // En el celular las pestañas van en una fila que se desliza (bloque 244): la elegida se trae a la vista.
  const tabsRef = useRef<HTMLElement>(null);
  useEffect(() => {
    const el = tabsRef.current?.querySelector<HTMLElement>('button.selected');
    // Bloque 210: al centro, para que se vean también la anterior y la siguiente (antes quedaba pegada al borde).
    el?.scrollIntoView?.({ block: 'nearest', inline: 'center' });
  }, [section]);

  return (
    <section className={`module module-${mod.id}`}>
      {mod.sections.length > 1 && (
        <nav ref={tabsRef} className="tabs small" aria-label={`Pantallas de ${mod.label}`}>
          {mod.sections.map((s) => (
            <button key={s.id} type="button" className={section === s.id ? 'selected' : ''} aria-current={section === s.id ? 'page' : undefined} onClick={() => onGo(mod.id, s.id)}>
              {s.label}
            </button>
          ))}
        </nav>
      )}
      {reminder && section !== 'respaldo' && (
        <div className="row backup-reminder" role="status">
          <span><Ico name="alerta" /> {reminder}</span>
          {canBackup && <button type="button" onClick={() => onGo(moduleOf('respaldo'), 'respaldo')}>Ir a Respaldo</button>}
        </div>
      )}
      {dataAlert && showsDataAlert(section, alertHiddenOn, today) && (
        <div className="row backup-reminder data-alert" role="status">
          <span><Ico name="alerta" /> {dataAlert.text}</span>
          <button
            type="button"
            className="link"
            onClick={() => {
              try { localStorage.setItem(DATA_ALERT_HIDDEN_KEY, today); } catch { /* sin localStorage: solo en esta vista */ }
              setAlertHiddenOn(today);
            }}
          >
            Ocultar hoy
          </button>
          <button
            type="button"
            onClick={() => {
              try { sessionStorage.setItem(OPEN_REVIEW_KEY, '1'); } catch { /* sin sessionStorage: se abre a mano */ }
              onGo(moduleOf('productos'), 'productos');
            }}
          >
            Revisar ahora
          </button>
        </div>
      )}
      {section === 'vender' && <CheckoutView cashier={name} />}
      {section === 'productos' && (
        <ProductsView
          user={name}
          onGo={(s) => onGo(moduleOf(s), s)}
          allowed={visibleModules(user).flatMap((m) => m.sections.map((s) => s.id))}
        />
      )}
      {section === 'registrar' && <RegisterProductsView user={name} />}
      {section === 'promociones' && <PromotionsView user={name} />}
      {section === 'estrategia' && <PricingStudio user={name} />}
      {section === 'etiquetas' && <LabelsView />}
      {section === 'porciones' && <PortionGuideView />}
      {section === 'importar' && <ImportView user={name} />}
      {section === 'plantilla' && <PantryTemplateView user={name} />}
      {section === 'cargar' && (
        <StoreSetupView
          user={name}
          onGo={(s) => onGo(moduleOf(s), s)}
          allowed={visibleModules(user).flatMap((m) => m.sections.map((s) => s.id))}
        />
      )}
      {section === 'catalogo' && <CatalogBaseView user={name} />}
      {section === 'ordenar' && <Suspense fallback={lazyFallback}><CatalogTidyView user={name} /></Suspense>}
      {section === 'registros' && <ProductRegistryView />}
      {section === 'mercado' && <MarketView />}
      {section === 'apariencia' && <AppearanceView />}
      {section === 'movimiento' && <DayMovementView />}
      {section === 'historial' && <HistoryView />}
      {section === 'cierre' && <ClosingView cashier={name} showDay={can(user, 'ver_movimiento_dia')} />}
      {section === 'turnos' && <ShiftsReport />}
      {section === 'inventario' && (
        <InventoryView
          user={name}
          onOffer={visibleModules(user).some((m) => m.sections.some((s) => s.id === 'estrategia')) ? () => onGo(moduleOf('estrategia'), 'estrategia') : undefined}
        />
      )}
      {section === 'comprobantes' && <PurchaseDocsView user={name} />}
      {section === 'pedidos' && <OrdersView user={name} />}
      {section === 'resumen' && (
        <Suspense fallback={lazyFallback}>
          <WarehouseSummaryView onGo={(s) => onGo(moduleOf(s), s)} allowed={visibleModules(user).flatMap((m) => m.sections.map((s) => s.id))} />
        </Suspense>
      )}
      {section === 'estadisticas' && <Suspense fallback={lazyFallback}><ProductStatsView /></Suspense>}
      {section === 'semana' && <Suspense fallback={lazyFallback}><WeeklyOrderView /></Suspense>}
      {section === 'ofertas' && (
        <Suspense fallback={lazyFallback}>
          <OffersView onOffer={visibleModules(user).some((m) => m.sections.some((s) => s.id === 'estrategia')) ? () => onGo(moduleOf('estrategia'), 'estrategia') : undefined} />
        </Suspense>
      )}
      {section === 'porpagar' && <PayablesView user={name} />}
      {section === 'clientes' && <CustomersView user={name} />}
      {section === 'analisis' && <AnalyticsView />}
      {section === 'libro' && <Suspense fallback={lazyFallback}><FinanceView user={name} /></Suspense>}
      {section === 'reportes' && <ReportsView />}
      {section === 'contador' && <AccountingReport />}
      {section === 'usuarios' && <TeamView actorId={user.id} onChanged={onTeamChanged} />}
      {section === 'actividad' && <ActivityView />}
      {section === 'configuracion' && <SettingsView />}
      {section === 'respaldo' && <BackupView />}
    </section>
  );
}
