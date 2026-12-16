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

type Section = 'productos' | 'inventario' | 'promociones' | 'reportes' | 'clientes' | 'etiquetas' | 'actividad' | 'configuracion' | 'respaldo' | 'pin';

/**
 * Sección Admin: productos, inventario, reportes, configuración y respaldo.
 * Desde el bloque 107 ya no pide el PIN de Admin: entra quien inició sesión con permisos de Admin (ver canEnterAdmin).
 */
export function AdminView({ user: current, onExit }: { user: User; onExit: () => void }) {
  const user = current.name;
  const [section, setSection] = useState<Section>('productos');
  // Se vuelve a calcular al cambiar de sección (por ejemplo, al volver de Respaldo).
  const reminder = useMemo(() => {
    const sales = localRepo.exportState().sales.length;
    const used = dataUsage();
    const space = usageText(storageUsage(used.total, used.stateChars, sales, used.limit));
    return space ?? reminderText(backupReminder(readLastBackup(), sales));
  }, [section]);

  const sections: { id: Section; label: string }[] = [
    { id: 'productos', label: 'Productos' },
    { id: 'inventario', label: 'Inventario' },
    { id: 'promociones', label: 'Promociones' },
    { id: 'reportes', label: 'Reportes' },
    { id: 'clientes', label: 'Clientes' },
    { id: 'etiquetas', label: 'Etiquetas' },
    { id: 'actividad', label: 'Actividad' },
    { id: 'configuracion', label: 'Configuración' },
    { id: 'respaldo', label: 'Respaldo' },
    { id: 'pin', label: 'Cambiar mi PIN' },
  ];

  return (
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
          <button type="button" onClick={() => setSection('respaldo')}>Ir a Respaldo</button>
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
      {section === 'pin' && <ChangePinForm title={`Cambiar el PIN de ${current.name}`} userId={current.id} onDone={() => setSection('productos')} onCancel={() => setSection('productos')} />}
    </section>
  );
}
