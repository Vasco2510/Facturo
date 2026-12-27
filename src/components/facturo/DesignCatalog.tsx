import { useState } from 'react';
import { PackageOpen, Plus } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { ConfirmDialog, DataTable, EmptyState, Field, MoneyInput, PageHeader, Section, StatCard, StatusBadge, type Column } from './index';
import { FacturoLogo, MadeWithFacturo } from '../FacturoLogo';
import { formatPEN } from '../../domain/money';
import { STATE_HELP, STATE_NAMES, type StateName } from '../../domain/designTokens';

/** Catálogo de los componentes de Facturo con cada estado (bloque 202). Solo desarrollo: `diseno.html`. */

interface Row { id: string; name: string; stock: number; price: number; status: string }
const ROWS: Row[] = [
  { id: '1', name: 'Arroz Costeño 1 kg', stock: 24, price: 520, status: 'activo' },
  { id: '2', name: 'Aceite Primor 1 L', stock: 3, price: 1190, status: 'stock_bajo' },
  { id: '3', name: 'Leche Gloria 400 g', stock: 0, price: 450, status: 'agotado' },
  { id: '4', name: 'Fideos Don Vittorio 500 g', stock: 12, price: 380, status: 'inactivo' },
];
// Clases escritas completas para que Tailwind las encuentre (no se arman con plantillas).
const STATE_CLASS: Record<StateName, string> = {
  hover: 'bg-st-hover-bg text-st-hover-text border-st-hover-border',
  activo: 'bg-st-activo-bg text-st-activo-text border-st-activo-border',
  foco: 'bg-st-foco-bg text-st-foco-text border-st-foco-border',
  deshabilitado: 'bg-st-deshabilitado-bg text-st-deshabilitado-text border-st-deshabilitado-border border-dashed',
  cargando: 'bg-st-cargando-bg text-st-cargando-text border-st-cargando-border',
  error: 'bg-st-error-bg text-st-error-text border-st-error-border',
  exito: 'bg-st-exito-bg text-st-exito-text border-st-exito-border',
  aviso: 'bg-st-aviso-bg text-st-aviso-text border-st-aviso-border',
  vacio: 'bg-st-vacio-bg text-st-vacio-text border-st-vacio-border border-dashed',
};
const STATE_LABEL: Record<StateName, string> = { hover: 'Encima', activo: 'Activo', foco: 'Foco', deshabilitado: 'Deshabilitado', cargando: 'Cargando', error: 'Error', exito: 'Éxito', aviso: 'Aviso', vacio: 'Vacío' };

const COLUMNS: Column<Row>[] = [
  { key: 'name', header: 'Producto', cell: (r) => r.name, sortValue: (r) => r.name },
  { key: 'stock', header: 'Stock', cell: (r) => r.stock, sortValue: (r) => r.stock, align: 'right' },
  { key: 'price', header: 'Precio', cell: (r) => formatPEN(r.price), sortValue: (r) => r.price, align: 'right' },
  { key: 'status', header: 'Estado', cell: (r) => <StatusBadge status={r.status} /> },
];

export function DesignCatalog() {
  const [price, setPrice] = useState<number | null>(350);
  const [confirm, setConfirm] = useState<null | 'normal' | 'peligro'>(null);
  const [last, setLast] = useState('ninguna');
  return (
    <main className="mx-auto flex max-w-4xl flex-col gap-8 p-4">
      <PageHeader title="Catálogo de componentes" description="Componentes de Facturo con cada estado, en los colores del tema." actions={<Button><Plus aria-hidden />Nuevo producto</Button>} />

      <Section title="Marca de Facturo" description="Solo en la puerta de la nube y en la firma; la marca del negocio no cambia.">
        <div className="flex flex-col items-start gap-4">
          <FacturoLogo tagline />
          <MadeWithFacturo />
        </div>
      </Section>
      <Section title="Campos" description="Etiqueta, ayuda y error enlazados.">
        <div className="grid gap-4 sm:grid-cols-2">
          <Field label="Nombre" help="Como lo verá el cliente en el ticket.">{(p) => <Input {...p} defaultValue="Arroz Costeño 1 kg" />}</Field>
          <Field label="Código de barras" error="El código debe tener 8, 12 o 13 dígitos">{(p) => <Input {...p} defaultValue="77512" />}</Field>
          <MoneyInput label="Precio de venta" value={price} onChange={setPrice} help={`Guardado: ${price === null ? 'vacío' : `${price} céntimos`}`} rules={{ required: true }} id="precio" />
          <MoneyInput label="Costo (opcional)" value={null} onChange={() => {}} help="Con IGV." id="costo" />
        </div>
      </Section>

      <Section title="Cifras">
        <div className="grid gap-3 sm:grid-cols-3">
          <StatCard label="Ventas de hoy" value={formatPEN(48750)} hint="32 tickets" />
          <StatCard label="Margen" value="24 %" tone="ok" hint="Meta 22 %" />
          <StatCard label="Por cobrar" value={formatPEN(12000)} tone="error" hint="3 clientes vencidos" />
        </div>
      </Section>

      <Section title="Tokens de estado" description="Cada estado en el tema elegido: texto ≥ 4.5:1 y borde ≥ 3:1 (docs/DISENO.md).">
        <ul className="grid gap-3 sm:grid-cols-3">
          {STATE_NAMES.map((n) => (
            <li key={n} data-state={n} className={`flex flex-col gap-1 rounded-lg border-2 p-3 ${STATE_CLASS[n]}`}>
              <span className="text-sm font-semibold">{STATE_LABEL[n]}</span>
              <span className="text-xs">{STATE_HELP[n]}</span>
            </li>
          ))}
        </ul>
      </Section>

      <Section title="Escala de letra">
        <div className="flex flex-col gap-1 text-foreground">
          <span className="text-xs">xs · Ayuda y notas</span>
          <span className="text-sm">sm · Etiquetas y tablas</span>
          <span className="text-base">base · Texto de trabajo</span>
          <span className="text-lg">lg · Título de tarjeta</span>
          <span className="text-xl">xl · Título de sección</span>
          <span className="text-2xl font-bold">2xl · Título de pantalla y cifras</span>
          <span className="text-3xl font-bold tabular-nums">3xl · Total de la Caja</span>
        </div>
      </Section>

      <Section title="Estados">
        <div className="flex flex-wrap gap-2">
          {['activo', 'pagado', 'borrador', 'stock_bajo', 'vencido', 'agotado', 'anulado', 'inactivo', 'algo_nuevo'].map((s) => <StatusBadge key={s} status={s} />)}
        </div>
      </Section>

      <Section title="Tabla" description="Toca una cabecera para ordenar.">
        <DataTable rows={ROWS} columns={COLUMNS} rowKey={(r) => r.id} caption="Productos de muestra" />
      </Section>

      <Section title="Vacío">
        <EmptyState icon={<PackageOpen />} title="Aún no hay productos" text="Registra el primero con la cámara o carga la plantilla de bodega." action={<Button variant="outline">Cargar plantilla</Button>} />
        <DataTable rows={[]} columns={COLUMNS} rowKey={(r) => r.id} caption="Sin filas" />
      </Section>

      <Section title="Confirmar" description={`Última confirmación: ${last}`}>
        <div className="flex flex-wrap gap-2">
          <Button variant="outline" onClick={() => setConfirm('normal')}>Cerrar caja</Button>
          <Button variant="destructive" onClick={() => setConfirm('peligro')}>Anular venta</Button>
        </div>
        <ConfirmDialog open={confirm === 'normal'} title="¿Cerrar la caja?" text="Se guardará el arqueo de este turno." confirmLabel="Cerrar caja" onConfirm={() => setLast('cerrar caja')} onClose={() => setConfirm(null)} />
        <ConfirmDialog open={confirm === 'peligro'} danger title="¿Anular la venta B001-120?" text="El stock vuelve al inventario. No se puede deshacer." confirmLabel="Anular" onConfirm={() => setLast('anular')} onClose={() => setConfirm(null)} />
      </Section>
    </main>
  );
}
