/**
 * Íconos de la app (bloque 230): de línea, de un solo color, sin emojis. Toman el color del texto (`currentColor`), así
 * nunca se pierden contra el fondo (claro u oscuro) y siguen el contraste ya revisado del tema. Van dentro de la app
 * (lucide-react, ISC), no de una CDN: la caja funciona sin internet. Siempre decorativos (`aria-hidden`): el botón
 * lleva su texto o su `aria-label`.
 */
import {
  ArrowLeft,
  Plus,
  BookOpen,
  Check,
  ChevronLeft,
  ChevronRight,
  Pencil,
  ShoppingCart,
  Users,
  Wallet,
  Camera,
  ClipboardPaste,
  Cloud,
  Download,
  Ellipsis,
  Gift,
  House,
  KeyRound,
  Lock,
  LogOut,
  Menu,
  Settings,
  X,
  Mic,
  Package,
  Printer,
  QrCode,
  Receipt,
  Scale,
  ScanBarcode,
  ScanSearch,
  Search,
  Sparkles,
  Square,
  Tag,
  Trash2,
  TriangleAlert,
  UserRound,
  type LucideIcon,
} from 'lucide-react';

const ICONS = {
  alerta: TriangleAlert,
  camara: Camera,
  descargar: Download,
  granel: Scale,
  nube: Cloud,
  regalo: Gift,
  inicio: House,
  llave: KeyRound,
  candado: Lock,
  salir: LogOut,
  menu: Menu,
  ajustes: Settings,
  cerrar: X,
  pegar: ClipboardPaste,
  microfono: Mic,
  paquete: Package,
  imprimir: Printer,
  qr: QrCode,
  recibo: Receipt,
  leer: ScanSearch,
  escanear: ScanBarcode,
  buscar: Search,
  ia: Sparkles,
  parar: Square,
  etiqueta: Tag,
  usuario: UserRound,
  papelera: Trash2,
  atras: ArrowLeft,
  // Bloque 256: íconos de los módulos (barra lateral y barra inferior).
  caja: ShoppingCart,
  cuaderno: BookOpen,
  dinero: Wallet,
  equipo: Users,
  // Bloque 258: revisar lo que propone la IA campo por campo.
  lapiz: Pencil,
  check: Check,
  anterior: ChevronLeft,
  siguiente: ChevronRight,
  mas: Ellipsis,
  // Bloque 207: «Nuevo producto».
  agregar: Plus,
} satisfies Record<string, LucideIcon>;

export type IcoName = keyof typeof ICONS;

export function Ico({ name, size }: { name: IcoName; size?: number }) {
  const C = ICONS[name];
  return <C className="ico" aria-hidden focusable={false} strokeWidth={1.9} {...(size ? { size } : {})} />;
}
