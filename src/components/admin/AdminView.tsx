import { useMemo, useState } from 'react';
import { dataUsage, localRepo } from '../../data';
import { backupReminder, readLastBackup, reminderText } from '../../data/backupReminder';
import { storageUsage, usageText } from '../../data/storageUsage';
import { ChangePinForm } from '../LoginView';
import type { User } from '../../domain/users';
import { ActivityView } from './ActivityView';
import { BackupView } from './BackupView';
import { CustomersView } from './CustomersView';
import { InventoryView } from './InventoryView';
import { ProductsView } from './ProductsView';
import { LabelsView } from './LabelsView';
import { PromotionsView } from './PromotionsView';
import { ReportsView } from './ReportsView';
import { SettingsView } from './SettingsView';
import { TeamView } from './TeamView';
import { visibleAdminSections, type AdminSection } from '../../domain/access';
import { SessionProvider, useSession } from '../../session/SessionContext';

type Section = AdminSection;

/**
 * Sección Admin: productos, inventario, reportes, configuración y respaldo.
 * Cada sección aparece solo si el usuario tiene alguno de sus permisos (bloque 109, ver access.ts).
 * Desde el bloque 107 ya no pide el PIN de Admin: entra quien inició sesión con permisos de Admin (ver canEnterAdmin).
 */
export function AdminView({ user: current, onExit, onTeamChanged }: { user: User; onExit: () => void; onTeamChanged?: () => void }) {
  const user = current.name;
  const sections = visibleAdminSections(current);
  const [chosen, setSection] = useState<Section>(sections[0]?.id ?? 'pin');
  // Si la elegida ya no le corresponde (le quitaron el permiso), la primera que tenga.
  const section: Section = sections.some((s) => s.id === chosen) ? chosen : sections[0]?.id ?? 'pin';
  const first: Section = sections[0]?.id ?? 'pin';
  // Si se dibuja sin proveedor (pruebas), las pantallas internas ven a este usuario.
  const session = useSession();
  const sessionValue = session.user ? session : { user: current, users: [current] };
  // Se vuelve a calcular al cambiar de sección (por ejemplo, al volver de Respaldo).
  const reminder = useMemo(() => {
    const sales = localRepo.exportState().sales.length;
    const used = dataUsage();
    const space = usageText(storageUsage(used.total, used.stateChars, sales, used.limit));
    return space ?? reminderText(backupReminder(readLastBackup(), sales));
  }, [section]);

  return (
    <SessionProvider value={sessionValue}>
    <section className="admin">
      <div className="row">
        <nav className="tabs small">
          {sections.map((s) => (
            <button key={s.id} className={section === s.id ? 'selected' : ''} onClick={() => setSection(s.id)}>
              {s.label}
            </button>
          ))}
        </nav>
        <button type="button" onClick={onExit}>🔒 Salir de Admin</button>
      </div>
      {reminder && section !== 'respaldo' && (
        <div className="row backup-reminder" role="status">
          <span>⚠ {reminder}</span>
          {sections.some((s) => s.id === 'respaldo') && <button type="button" onClick={() => setSection('respaldo')}>Ir a Respaldo</button>}
        </div>
      )}
      {section === 'productos' && <ProductsView user={user} />}
      {section === 'inventario' && <InventoryView user={user} />}
      {section === 'promociones' && <PromotionsView user={user} />}
      {section === 'reportes' && <ReportsView />}
      {section === 'clientes' && <CustomersView user={user} />}
      {section === 'etiquetas' && <LabelsView />}
      {section === 'actividad' && <ActivityView />}
      {section === 'configuracion' && <SettingsView />}
      {section === 'respaldo' && <BackupView />}
      {section === 'equipo' && <TeamView actorId={current.id} onChanged={onTeamChanged} />}
      {section === 'pin' && <ChangePinForm title={`Cambiar el PIN de ${current.name}`} userId={current.id} onDone={() => setSection(first)} onCancel={() => setSection(first)} />}
    </section>
    </SessionProvider>
  );
}
