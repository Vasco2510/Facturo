import { useState } from 'react';
import { Inbox, Save, Trash2 } from 'lucide-react';
import { toast } from 'sonner';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardFooter, CardHeader, CardTitle } from '@/components/ui/card';
import { Checkbox } from '@/components/ui/checkbox';
import { Dialog, DialogClose, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle, DialogTrigger } from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Sheet, SheetContent, SheetDescription, SheetHeader, SheetTitle, SheetTrigger } from '@/components/ui/sheet';
import { Skeleton } from '@/components/ui/skeleton';
import { Toaster } from '@/components/ui/sonner';
import { Switch } from '@/components/ui/switch';
import { Table, TableBody, TableCaption, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { Textarea } from '@/components/ui/textarea';
import { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } from '@/components/ui/tooltip';

/**
 * Muestra de las primitivas shadcn/ui (bloque 201), en español y con el tema del dueño. La usan la prueba de humo SSR
 * (`ui.test.tsx`) y la página de desarrollo `ui-muestra.html` (axe en `e2e/primitivas.e2e.ts`). El catálogo de
 * componentes propios de Facturo llega en el bloque 202.
 */
export function UiShowcase({ dark = false }: { dark?: boolean }) {
  const [avisos, setAvisos] = useState(true);
  return (
    <TooltipProvider>
      <main className="mx-auto flex max-w-3xl flex-col gap-6 p-4 text-foreground">
        <h1 className="text-2xl font-bold">Primitivas de Facturo</h1>

        <section aria-labelledby="botones" className="flex flex-wrap items-center gap-2">
          <h2 id="botones" className="w-full text-lg font-semibold">Botones e insignias</h2>
          <Button>
            <Save /> Guardar
          </Button>
          <Button variant="secondary">Cancelar</Button>
          <Button variant="outline">Ver detalle</Button>
          <Button variant="destructive">
            <Trash2 /> Eliminar
          </Button>
          <Button variant="ghost">Más tarde</Button>
          <Button variant="link">Ayuda</Button>
          <Badge>Nuevo</Badge>
          <Badge variant="secondary">Borrador</Badge>
          <Badge variant="destructive">Vencido</Badge>
          <Badge variant="outline">Sin stock</Badge>
        </section>

        <Card>
          <CardHeader>
            <CardTitle>Producto</CardTitle>
            <CardDescription>Datos que ve el vendedor en la Caja.</CardDescription>
          </CardHeader>
          <CardContent className="flex flex-col gap-4">
            <div className="flex flex-col gap-2">
              <Label htmlFor="m-nombre">Nombre</Label>
              <Input id="m-nombre" placeholder="Leche evaporada 400 g" />
            </div>
            <div className="flex flex-col gap-2">
              <Label htmlFor="m-nota">Nota</Label>
              <Textarea id="m-nota" placeholder="Se vende por caja de 24" />
            </div>
            <div className="flex flex-col gap-2">
              <Label htmlFor="m-categoria">Categoría</Label>
              <Select defaultValue="abarrotes">
                <SelectTrigger id="m-categoria" className="w-56">
                  <SelectValue placeholder="Elige una categoría" />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="abarrotes">Abarrotes</SelectItem>
                  <SelectItem value="bebidas">Bebidas</SelectItem>
                  <SelectItem value="limpieza">Limpieza</SelectItem>
                </SelectContent>
              </Select>
            </div>
            <div className="flex items-center gap-2">
              <Checkbox id="m-perecible" defaultChecked />
              <Label htmlFor="m-perecible">Perecible</Label>
            </div>
            <div className="flex items-center gap-2">
              <Switch id="m-avisos" checked={avisos} onCheckedChange={setAvisos} />
              <Label htmlFor="m-avisos">Avisarme cuando quede poco</Label>
            </div>
          </CardContent>
          <CardFooter className="gap-2">
            <Button onClick={() => toast.success('Producto guardado')}>Guardar</Button>
            <Tooltip>
              <TooltipTrigger asChild>
                <Button variant="outline" size="icon" aria-label="Bandeja de entrada">
                  <Inbox />
                </Button>
              </TooltipTrigger>
              <TooltipContent>Bandeja de entrada</TooltipContent>
            </Tooltip>
          </CardFooter>
        </Card>

        <Tabs defaultValue="ventas">
          <TabsList>
            <TabsTrigger value="ventas">Ventas</TabsTrigger>
            <TabsTrigger value="compras">Compras</TabsTrigger>
          </TabsList>
          <TabsContent value="ventas">
            <Table>
              <TableCaption>Ventas de hoy</TableCaption>
              <TableHeader>
                <TableRow>
                  <TableHead>Producto</TableHead>
                  <TableHead className="text-right">Total</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                <TableRow>
                  <TableCell>Arroz 1 kg</TableCell>
                  <TableCell className="text-right">S/ 4.50</TableCell>
                </TableRow>
                <TableRow>
                  <TableCell>Aceite 1 L</TableCell>
                  <TableCell className="text-right">S/ 9.90</TableCell>
                </TableRow>
              </TableBody>
            </Table>
          </TabsContent>
          <TabsContent value="compras">Sin compras hoy.</TabsContent>
        </Tabs>

        <section aria-labelledby="cargando" className="flex flex-col gap-2">
          <h2 id="cargando" className="text-lg font-semibold">Cargando</h2>
          <Skeleton className="h-4 w-48" />
          <Skeleton className="h-4 w-32" />
        </section>

        <div className="flex gap-2">
          <Dialog>
            <DialogTrigger asChild>
              <Button variant="outline">Abrir diálogo</Button>
            </DialogTrigger>
            <DialogContent>
              <DialogHeader>
                <DialogTitle>¿Anular la venta?</DialogTitle>
                <DialogDescription>El stock vuelve al inventario.</DialogDescription>
              </DialogHeader>
              <DialogFooter>
                <DialogClose asChild>
                  <Button variant="outline">Volver</Button>
                </DialogClose>
                <Button variant="destructive">Anular</Button>
              </DialogFooter>
            </DialogContent>
          </Dialog>
          <Sheet>
            <SheetTrigger asChild>
              <Button variant="outline">Abrir panel</Button>
            </SheetTrigger>
            <SheetContent>
              <SheetHeader>
                <SheetTitle>Filtros</SheetTitle>
                <SheetDescription>Elige qué productos ver.</SheetDescription>
              </SheetHeader>
            </SheetContent>
          </Sheet>
        </div>
      </main>
      <Toaster theme={dark ? 'dark' : 'light'} />
    </TooltipProvider>
  );
}
