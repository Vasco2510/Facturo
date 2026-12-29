# Sistema de diseño de Facturo: tokens

Es para quien programa una pantalla nueva o rediseña una vieja (Etapa W, bloques 207–213). Cuenta qué valores usar
para letra, espacio, radio, sombra y estados, de dónde salen y cómo se escriben con Tailwind. Las reglas de uso están
en `docs/UX.md`; los componentes armados están en `src/components/facturo/` (catálogo vivo: `npm run dev` y abrir
`/diseno.html`, en oscuro `/diseno.html?modo=oscuro`).

**Una regla por encima de todas:** nada de colores, tamaños ni sombras escritos a mano. Todo sale del tema del dueño
(Vitrina › Apariencia) por medio de variables CSS. Así un cambio de tema llega a todas partes y cada combinación sigue
legible.

| Qué | Código | Lo pone | Tailwind |
|---|---|---|---|
| Letra | `TYPE_SCALE` en `domain/designTokens.ts` | `--font-size` de `applyTypography` | `text-xs` … `text-3xl` |
| Espacio | `SPACE_PX` (múltiplos de 4) | la unidad `--spacing` de Tailwind | `gap-2`, `p-4`, `mt-6`… |
| Radios | `RADII` | `styleToCssVars` / `styleSurfaceVars` (Apariencia › Estilo) | `rounded-md`, `rounded-lg`, `rounded-xl` |
| Elevación | `ELEVATION` | `themeSurfaceVars` (`--shadow-1/2/3`) | `shadow-[var(--shadow-1)]` |
| Colores base | `shadcnColors` en `domain/shadcnBridge.ts` | `applyTheme` (`--sh-*`) | `bg-primary`, `text-muted-foreground`, `border-border`… |
| Estados | `stateColors` en `domain/designTokens.ts` | `applyTheme` (`--st-*`) | `bg-st-error-bg`, `text-st-error-text`, `border-st-foco-border`… |

## 1. Letra

La escala sigue al tamaño que eligió el dueño: 14, 16 o 18 px. Con 16 px da exactamente los tamaños de siempre de
Tailwind, así que nada cambia hoy; con «Grande» todo crece junto. Ningún paso baja de 12 px.

| Paso | Factor | Con 16 px | Para qué |
|---|---|---|---|
| `text-xs` | 0.75 | 12 px | ayuda bajo un campo, notas, insignias |
| `text-sm` | 0.875 | 14 px | etiquetas, celdas de tabla, botones secundarios |
| `text-base` | 1 | 16 px | texto de trabajo |
| `text-lg` | 1.125 | 18 px | título de tarjeta |
| `text-xl` | 1.25 | 20 px | título de sección (`Section`) |
| `text-2xl` | 1.5 | 24 px | título de pantalla (`PageHeader`) y cifras (`StatCard`) |
| `text-3xl` | 1.875 | 30 px | el total de la Caja (o `--total-size`, que elige el dueño) |

- **Jerarquía con peso y color antes que con tamaño:** lo secundario va en `text-muted-foreground`, no más chico que `text-sm`.
- **Cifras alineadas:** `tabular-nums` en montos y cantidades.
- **Títulos:** heredan la fuente y el grosor de títulos del dueño (`--font-heading`, `--heading-weight`).

## 2. Espacio

Solo múltiplos de 4 px. En Tailwind, 1 unidad = 4 px.

| Espacio | Tailwind | Uso |
|---|---|---|
| 4 px | `gap-1` | entre ícono y texto |
| 8 px | `gap-2` | entre etiqueta, campo y ayuda (`Field`) |
| 12 px | `gap-3` | entre botones de una fila |
| 16 px | `p-4`, `gap-4` | relleno de tarjetas y entre campos |
| 24 px | `gap-6` | entre secciones de una pantalla |
| 32 px | `gap-8` | entre la cabecera de la pantalla y su contenido |

Nada de `mt-[13px]`. Si un espacio no está en la tabla, el diseño está mal o falta un componente.

## 3. Radios y elevación

- **Radios:** `RADII` nombra qué usa cada cosa: control → `--radius`, botón → `--radius-btn`, tarjeta → `--radius-card`,
  diálogo → `--radius-dialog`, panel → `--radius-sheet`, insignia → píldora. El valor lo decide el dueño en
  Apariencia › Estilo (rectas, suaves, redondas).
- **Elevación:**
  - 0, plano: listas largas y la Caja, para no cansar la vista.
  - 1: tarjeta.
  - 2: menú abierto o tarjeta al pasar.
  - 3: diálogo.

  Con una sombra basta; nunca se apilan bordes, sombra y fondo distinto a la vez.

## 4. Estados

Cada estado tiene fondo, texto y borde, calculados para cada tema. Las pruebas (`domain/designTokens.test.ts`) los
comprueban en todos los temas de `THEME_PRESETS`, claro y oscuro:
- **texto ≥ 4.5:1** sobre su fondo;
- **borde ≥ 3:1** contra la tarjeta y contra la página.

Si el color que eligió el dueño ya alcanza, se usa tal cual. Si no, se acerca al color del texto lo justo
(`ensureContrast`).

| Estado | Cómo se ve | Clases |
|---|---|---|
| Encima (hover) | fondo un poco más marcado; en el celular no existe, nunca es la única señal | `hover:bg-st-hover-bg` |
| Activo / elegido | fondo del color principal | `bg-st-activo-bg text-st-activo-text` |
| Foco (teclado) | anillo por fuera, nunca se quita | `focus-visible:ring-2 ring-st-foco-border` (las primitivas ya lo traen) |
| Deshabilitado | fondo apagado y borde punteado; el texto sigue legible y cerca dice por qué | `bg-st-deshabilitado-bg text-st-deshabilitado-text border-dashed border-st-deshabilitado-border` |
| Cargando | «Guardando…» y una barra; no se puede tocar dos veces | `text-st-cargando-text` + barra `bg-st-cargando-border` |
| Error | borde y texto de error, con qué hacer | `border-st-error-border text-st-error-text`, fondo `bg-st-error-bg` |
| Éxito | texto que dice qué pasó | `text-st-exito-text`, `bg-st-exito-bg` |
| Aviso | atención sin ser error | `text-st-aviso-text`, `bg-st-aviso-bg` |
| Vacío | borde punteado, qué pasa y qué hacer | `EmptyState` (bloque 202) |

**Nunca** se baja la opacidad para apagar algo (`opacity-50`, `text-foreground/60`): el contraste deja de estar
garantizado. Fue la causa del hallazgo de la pestaña inactiva en el bloque 202.

## 5. Ejemplos

Un mensaje de error bajo un campo. Ya lo hace `Field`; esto es lo que pasa por dentro:

```tsx
<p id={errorId} className="text-sm font-medium text-st-error-text">El código debe tener 8, 12 o 13 dígitos</p>
```

Un aviso de stock bajo dentro de una tarjeta:

```tsx
<div role="status" className="flex items-center gap-2 rounded-md border border-st-aviso-border bg-st-aviso-bg p-3 text-sm text-st-aviso-text">
  <Ico name="alerta" /> Quedan 2 de Aceite Primor 1 L
</div>
```

Un botón deshabilitado que dice por qué:

```tsx
<Button disabled aria-describedby="porque">Cobrar</Button>
<p id="porque" className="text-xs text-muted-foreground">Agrega un producto para cobrar.</p>
```

Una pantalla con su estructura de siempre:

```tsx
<main className="flex flex-col gap-8 p-4">
  <PageHeader title="Comprobantes" description="Facturas y boletas de compra." actions={<Button>Nuevo comprobante</Button>} />
  <Section title="Pendientes">
    <DataTable rows={docs} columns={cols} rowKey={(d) => d.id} caption="Comprobantes pendientes"
      empty={<EmptyState title="Todo al día" text="No hay comprobantes por revisar." />} />
  </Section>
</main>
```

## 6. Cómo se agrega un token
1. Se agrega en `domain/designTokens.ts`, con una prueba que verifique el contraste en cada tema.
2. Si Tailwind lo necesita, va en el `@theme inline` de `src/tailwind.css`. La prueba compara las dos partes.
3. Se muestra en el catálogo (`components/facturo/DesignCatalog.tsx`), que pasa axe sin hallazgos.
4. Se documenta en este archivo.

## 7. Marca de Facturo (bloque 206)
Facturo tiene marca propia, pero **solo aparece en tres lugares**: la puerta de la nube (entrar o crear la cuenta),
el pie de «¿Quién entra?» y la firma «Hecho con Facturo». El resto de la app usa los colores y el logo del negocio
(Vitrina › Apariencia), que no cambian.

- **Isotipo:** un comprobante blanco con el borde dentado sobre un cuadrado vino, con una «F» azul marino
  (`FACTURO_MARK` en `domain/brand.ts`; `public/icon.svg` es el mismo dibujo, lo comprueba `brand.test.ts`).
  Se lee igual a 16 px (pestaña, firma) y a 512 px (ícono de la app).
- **Paleta fija de marca:** vino `#6d1a36`, azul marino `#16213e`, plomo `#4b5563`, plomo claro `#e5e7eb`, blanco.
  Solo el isotipo usa estos colores fijos; los textos del logotipo y de la firma usan `--text` y `--muted` para
  leerse en claro y en oscuro.
- **Letra del nombre:** Manrope 800, servida por la app con `@fontsource/manrope` (solo `latin-800`, 13 KB): funciona
  sin internet. El resto de textos sigue la letra elegida por el negocio.
- **Componentes:** `FacturoLogo` (isotipo + nombre, `tagline` agrega «Todo tu negocio en un solo lugar»),
  `FacturoMark` (solo el isotipo, decorativo) y `MadeWithFacturo` (la firma), en `components/FacturoLogo.tsx`.
- **Íconos:** los de la app siguen siendo lucide (`components/Ico.tsx`); el isotipo no se usa como ícono de acción.
- **Capturas:** el catálogo `diseno.html` muestra la marca y `e2e/diseno.e2e.ts` comprueba que Manrope cargó y deja
  `.cache/capturas/<proyecto>/9-diseno-marca.png`.
