import { useId, useState, type ReactNode } from 'react';
import { ArrowDown, ArrowUp, ArrowUpDown } from 'lucide-react';
import { cn } from '@/lib/utils';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Dialog, DialogClose, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Table, TableBody, TableCaption, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { ariaSort, fieldIds, moneyText, nextSort, readMoney, sortRows, statusOf, typingMoney, type MoneyRules, type SortDir, type SortValue, type StatusTone } from '../../domain/uiKit';
import type { Cents } from '../../domain/types';

/**
 * Componentes de Facturo (bloque 202) sobre las primitivas shadcn. Textos en español, colores del tema del dueño
 * (puente `--sh-*`) y la lógica en `domain/uiKit.ts`. Catálogo con cada estado: `diseno.html` (solo desarrollo).
 */

/** Título de pantalla con su descripción y acciones a la derecha. */
export function PageHeader({ title, description, actions }: { title: string; description?: ReactNode; actions?: ReactNode }) {
  return (
    <header data-slot="page-header" className="flex flex-wrap items-end justify-between gap-3 border-b border-border pb-3">
      <div className="flex min-w-0 flex-col gap-1">
        <h1 className="text-2xl font-bold text-foreground">{title}</h1>
        {description && <p className="text-muted-foreground">{description}</p>}
      </div>
      {actions && <div className="flex flex-wrap gap-2">{actions}</div>}
    </header>
  );
}

/** Bloque de una pantalla con su título (h2), enlazado para el lector de pantalla. */
export function Section({ title, description, actions, children, className }: { title: string; description?: ReactNode; actions?: ReactNode; children: ReactNode; className?: string }) {
  const id = useId();
  return (
    <section data-slot="section" aria-labelledby={id} className={cn('flex flex-col gap-3', className)}>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-col gap-0.5">
          <h2 id={id} className="text-lg font-semibold text-foreground">{title}</h2>
          {description && <p className="text-sm text-muted-foreground">{description}</p>}
        </div>
        {actions}
      </div>
      {children}
    </section>
  );
}

export interface FieldControlProps {
  id: string;
  'aria-describedby': string | undefined;
  'aria-invalid': boolean | undefined;
}

/** Etiqueta + control + ayuda + error, enlazados (`fieldIds`). El control llega como función de sus props. */
export function Field({ label, help, error, children, id: given }: { label: string; help?: ReactNode; error?: string | null; children: (p: FieldControlProps) => ReactNode; id?: string }) {
  const auto = useId();
  const f = fieldIds(given ?? auto, { help: !!help, error });
  return (
    <div data-slot="field" className="flex flex-col gap-1.5">
      <Label htmlFor={f.inputId}>{label}</Label>
      {children({ id: f.inputId, 'aria-describedby': f.describedBy, 'aria-invalid': f.invalid || undefined })}
      {error && (
        <p id={f.errorId} className="text-sm font-medium text-destructive">
          {error}
        </p>
      )}
      {help && (
        <p id={f.helpId} className="text-sm text-muted-foreground">
          {help}
        </p>
      )}
    </div>
  );
}

/**
 * Monto en soles (con IGV) que se guarda en céntimos. Se escribe libre («12,5», «S/ 3.10»); al salir de la casilla
 * se ordena («12.50») y avisa si no es válido. `onChange` recibe céntimos o null.
 */
export function MoneyInput({ label, value, onChange, help, rules, id }: { label: string; value: Cents | null; onChange: (cents: Cents | null) => void; help?: ReactNode; rules?: MoneyRules; id?: string }) {
  const [text, setText] = useState(moneyText(value));
  const [touched, setTouched] = useState(false);
  const read = readMoney(text, rules);
  return (
    <Field label={label} help={help} error={touched ? read.error : null} id={id}>
      {(p) => (
        <div className="relative">
          <span aria-hidden className="pointer-events-none absolute top-1/2 left-3 -translate-y-1/2 text-muted-foreground">S/</span>
          <Input
            {...p}
            inputMode="decimal"
            autoComplete="off"
            className="pl-9 text-right tabular-nums"
            value={text}
            onChange={(e) => {
              const t = typingMoney(e.target.value);
              setText(t);
              const r = readMoney(t, rules);
              if (!r.error) onChange(r.cents);
            }}
            onBlur={() => {
              setTouched(true);
              if (!read.error) setText(moneyText(read.cents));
            }}
          />
        </div>
      )}
    </Field>
  );
}

/** Cuando no hay nada que mostrar: qué pasa y qué hacer. */
export function EmptyState({ icon, title, text, action }: { icon?: ReactNode; title: string; text?: ReactNode; action?: ReactNode }) {
  return (
    <div data-slot="empty-state" className="flex flex-col items-center gap-2 rounded-lg border border-dashed border-border p-8 text-center">
      {icon && <div className="text-muted-foreground [&_svg]:size-8" aria-hidden>{icon}</div>}
      <p className="text-base font-semibold text-foreground">{title}</p>
      {text && <p className="max-w-md text-sm text-muted-foreground">{text}</p>}
      {action}
    </div>
  );
}

const TONE_CLASS: Record<StatusTone, string> = {
  ok: 'bg-success text-success-foreground border-transparent',
  aviso: 'bg-warning text-warning-foreground border-transparent',
  error: 'bg-destructive text-destructive-foreground border-transparent',
  info: 'bg-secondary text-secondary-foreground border-border',
  neutro: 'bg-muted text-muted-foreground border-border',
};

/** Una cifra importante con su etiqueta y una ayuda corta. */
export function StatCard({ label, value, hint, tone }: { label: string; value: ReactNode; hint?: ReactNode; tone?: StatusTone }) {
  return (
    <Card data-slot="stat-card" className="gap-1 py-4">
      <CardHeader className="px-4">
        <CardDescription>{label}</CardDescription>
        <CardTitle className={cn('text-2xl tabular-nums', tone === 'error' && 'text-destructive')}>{value}</CardTitle>
      </CardHeader>
      {hint && <CardContent className="px-4 text-sm text-muted-foreground">{hint}</CardContent>}
    </Card>
  );
}

/** Estado con color y TEXTO (el color nunca va solo). */
export function StatusBadge({ status }: { status: string }) {
  const s = statusOf(status);
  return (
    <Badge data-tone={s.tone} className={TONE_CLASS[s.tone]}>
      {s.label}
    </Badge>
  );
}

/**
 * Confirmar antes de algo que no se deshace fácil. Reemplazará a `components/ConfirmDialog.tsx` en la Etapa W.
 * `danger` pinta el botón de rojo; el botón seguro («Volver») va primero y Radix le da el foco al abrir.
 */
export function ConfirmDialog({
  open,
  title,
  text,
  confirmLabel,
  danger,
  onConfirm,
  onClose,
}: {
  open: boolean;
  title: string;
  text?: ReactNode;
  confirmLabel: string;
  danger?: boolean;
  onConfirm: () => void;
  onClose: () => void;
}) {
  return (
    <Dialog open={open} onOpenChange={(o) => !o && onClose()}>
      <DialogContent showCloseButton={false}>
        <DialogHeader>
          <DialogTitle>{title}</DialogTitle>
          {text ? <DialogDescription>{text}</DialogDescription> : <DialogDescription className="sr-only">Confirma o vuelve</DialogDescription>}
        </DialogHeader>
        <DialogFooter>
          <DialogClose asChild>
            <Button variant="outline">Volver</Button>
          </DialogClose>
          <Button
            variant={danger ? 'destructive' : 'default'}
            onClick={() => {
              onConfirm();
              onClose();
            }}
          >
            {confirmLabel}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

export interface Column<T> {
  key: string;
  header: string;
  cell: (row: T) => ReactNode;
  /** Valor para ordenar; sin él, la columna no se ordena. */
  sortValue?: (row: T) => SortValue;
  align?: 'left' | 'right';
}

/** Tabla sencilla: cabeceras que ordenan (con `aria-sort`), estado vacío y título para el lector de pantalla. */
export function DataTable<T>({ rows, columns, rowKey, caption, empty }: { rows: readonly T[]; columns: Column<T>[]; rowKey: (row: T) => string; caption: string; empty?: ReactNode }) {
  const [sort, setSort] = useState<{ key: string; dir: SortDir } | null>(null);
  const col = sort ? columns.find((c) => c.key === sort.key) : undefined;
  const shown = col?.sortValue && sort ? sortRows(rows, col.sortValue, sort.dir) : rows;
  if (rows.length === 0) return <>{empty ?? <EmptyState title="Sin datos" />}</>;
  return (
    <Table>
      <TableCaption>{caption}</TableCaption>
      <TableHeader>
        <TableRow>
          {columns.map((c) => (
            <TableHead key={c.key} aria-sort={c.sortValue ? ariaSort(sort, c.key) : undefined} className={c.align === 'right' ? 'text-right' : undefined}>
              {c.sortValue ? (
                <Button variant="ghost" size="sm" className="-mx-2" onClick={() => setSort(nextSort(sort, c.key))}>
                  {c.header}
                  {sort?.key === c.key ? sort.dir === 'asc' ? <ArrowUp aria-hidden /> : <ArrowDown aria-hidden /> : <ArrowUpDown aria-hidden />}
                </Button>
              ) : (
                c.header
              )}
            </TableHead>
          ))}
        </TableRow>
      </TableHeader>
      <TableBody>
        {shown.map((r) => (
          <TableRow key={rowKey(r)}>
            {columns.map((c) => (
              <TableCell key={c.key} className={c.align === 'right' ? 'text-right tabular-nums' : undefined}>
                {c.cell(r)}
              </TableCell>
            ))}
          </TableRow>
        ))}
      </TableBody>
    </Table>
  );
}
