# Plan de rediseño, herramientas y proceso replicable

Pedido de V45C0 (2026-12-21): mejorar la interfaz de todo el sitio con 7 criterios (jerarquía visual, consistencia,
espaciado, tipografía, contraste, estados de interacción, identidad de marca), usar herramientas del mercado (shadcn/ui,
referencias tipo Mobbin), automatizar lo automatizable, registrar el proceso para replicarlo con otros negocios y
armar un portafolio. Desde esta fecha **se pueden instalar paquetes** si cumplen [PAQUETES.md](PAQUETES.md).

Los bloques están en [BACKLOG.md](../BACKLOG.md) › «Etapas U a Y» y van **antes del Almacén**.

## Principio de orden
1. **Medir antes de cambiar.** Primero las herramientas que ven la app como el usuario: navegador real, capturas,
   accesibilidad y lint. Sin eso, un rediseño solo se juzga a ojo.
2. **Una base, muchas pantallas.** Los componentes se construyen una vez (shadcn/ui + los de Facturo) y las pantallas
   solo los usan. Así la consistencia sale gratis.
3. **La marca del negocio manda.** Los colores, fuentes y estilos que el dueño elige en Vitrina › Apariencia siguen
   funcionando: los tokens de shadcn se **conectan** a las variables que ya pone `applyTheme`, no las reemplazan.
4. **Pantalla por pantalla, por uso.** Primero lo que más se usa y lo que el dueño ya señaló (Nuevo producto).
5. **Nada se rompe.** Cada bloque deja `npm test`, `npm run build` y las capturas en verde. Los datos no se tocan.

## Marca de Facturo y marca del negocio
- **Marca del negocio** (la de cada tienda): cabecera, Caja, ticket, ícono de la app. La edita el dueño.
- **Marca de Facturo** (el producto que se vende): login de la nube, primera configuración, página de portafolio y
  la firma «Hecho con Facturo». La define el bloque 206 y no la cambia el cliente.

## Etapa U — Herramientas (fundaciones)
| Fase | Bloques | Resultado |
|---|---|---|
| U1 Gobierno | 196 | Regla nueva de paquetes; la prueba falla si entra una licencia no permitida. |
| U2 Verificación real | 197 · 198 · 199 | Playwright con capturas de cada pantalla (celular y PC, claro y oscuro); axe sin errores nuevos; ESLint con reglas de accesibilidad y hooks. |
| U3 Base de componentes | 200 · 201 · 202 | Tailwind v4 sin «preflight» conectado al tema; primitivas shadcn/ui en español; componentes propios de Facturo y su catálogo. |

## Etapa V — Sistema de diseño (los 7 criterios)
| Fase | Bloques | Resultado |
|---|---|---|
| V1 Referencias | 203 | `docs/REFERENCIAS.md` (Mobbin y alternativas gratuitas, patrones de POS y back office) y `docs/LIBROS.md` (libro → regla → dónde se aplica). |
| V2 Auditoría | 204 | `docs/AUDITORIA-UI.md`: cada pantalla calificada en los 7 criterios con su captura, hallazgos priorizados. |
| V2b Arreglos transversales | 248 | Lo que la auditoría encontró en muchas pantallas a la vez (radios y casillas, desbordes en el celular, aviso repetido); va antes del 205. |
| V3 Tokens | 205 | Escala tipográfica, de espacios (múltiplos de 4), radios, elevación y **estados** (normal, hover, activo, foco, deshabilitado, cargando, error, éxito, vacío). `docs/DISENO.md`. |
| V4 Identidad | 206 | Marca de Facturo: logotipo, paleta, fuente autoalojada (funciona sin internet), íconos lucide. |

## Etapa W — Rediseño pantalla por pantalla
| Bloque | Pantallas |
|---|---|
| 207 | Vitrina › Productos y Nuevo producto (la captura del dueño). |
| 208 | Registrar, Plantilla, Cargar mi tienda, Catálogo base, Registros. |
| 209 | Caja (celular primero; sin perder velocidad en equipos baratos). |
| 210 | Login, cabecera y navegación de módulos. |
| 211 | Cuentas: Comprobantes, Por pagar, fiado, movimiento del día. |
| 212 | Inventario, reportes y Finanzas. |
| 213 | Equipo, Configuración y Apariencia. |
| 214 | Limpieza del CSS viejo y presupuesto de tamaño del bundle. |

Cada bloque W: lista de `docs/UX.md` + criterios de la auditoría, captura antes/después, axe sin errores, prueba de humo.

## Etapa X — Automatización
| Bloque | Resultado |
|---|---|
| 215 | GitHub Actions en cada push y PR: pruebas, compilación, pruebas SQL, Playwright + axe; capturas como artefacto. |
| 216 | Dependabot, `npm audit` en CI y Lighthouse CI con presupuestos (rendimiento, accesibilidad, PWA). |

## Etapa Y — Proceso replicable y portafolio
| Bloque | Resultado |
|---|---|
| 217 | Playbook en `docs/playbook/`: cómo se construye una plataforma así (etapas, plantillas de CLAUDE.md, BACKLOG y PROGRESS, scheduler, reglas de datos) y la lista para poner Facturo en un negocio nuevo. |
| 218 | Portafolio: caso de estudio, capturas automáticas y demo con datos de ejemplo (publicarla necesita a V45C0). |
| 219 | Investigación del «turno de noche»: cómo trabajar de noche sin quedarse sin tokens. Solo documento. |

## Qué sigue necesitando a V45C0
Crear cuentas (Mobbin es de pago), claves, publicar (Cloudflare), pagar servicios y aprobar migraciones que borren datos.
