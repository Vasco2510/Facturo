# Estrategia de precios: qué hacen las cadenas y qué imitamos en Facturo

Escrito para V45C0 (bloque 247, 2026-12-25). Resume cómo fijan y actualizan precios los supermercados y grandes cadenas,
qué tiene sentido copiar en una bodega y cómo queda la fórmula de **Vitrina › Precios y ofertas › Precio sugerido**.

## 1. Cómo lo hacen las cadenas

### 1.1 No todos los productos se precian igual: roles
Las cadenas primero le dan un **rol a cada categoría**: categorías que atraen clientes (*traffic driver*), categorías
«destino», categorías que dejan ganancia y categorías de conveniencia. Dentro de cada categoría, cada producto tiene un
**rol de precio**. El más importante es el **KVI** (*key value item*, producto de valor conocido): leche, huevos, pan,
arroz, azúcar, aceite, gaseosas. Son los que el cliente **se sabe de memoria y compara**. Con ellos se forma la imagen de
«esta tienda es cara o barata».

- En los KVI se acepta **margen fino** y se cuida el precio frente a la competencia.
- El margen se gana en lo que **no se compara**: complementos, impulso, nicho, marcas propias.
- Para elegir los KVI se mira la frecuencia de compra, a cuántos clientes llega y si es comparable. McKinsey sugiere que
  los KVI pesen al menos ~15 % de las ventas de su categoría.

### 1.2 Mirar a la competencia, con un índice
Las cadenas leen los precios de la competencia todo el tiempo y fijan un **índice de precio** por rol: por ejemplo, KVI
igual o apenas por debajo del rival, el resto con más libertad. Facturo ya lee Plaza Vea, Metro, Wong, Tottus y Makro
(bloques 227–239): ese es nuestro «índice de mercado».

### 1.3 Cada cuánto cambian los precios
Los estudios con datos de cajas registradoras (*scanner data*) dicen:
- **Con ofertas incluidas, los precios cambian mucho**: en el Reino Unido, cerca del 40 % de los precios cambia cada
  semana; en EE. UU., alrededor del 21–31 % por semana.
- **El precio regular (sin ofertas) cambia poco**: cada 4–7 meses en promedio. Una oferta dura unas 3 semanas y el precio
  vuelve al de antes.
- En Perú, las **bodegas suben precios cada ~15 días** cuando sube el costo del proveedor (Gestión), y según Nielsen son
  más baratas que el supermercado en básicos, pero ~5 % más caras en lo que no es básico.

Es decir: **precio regular estable + ofertas cortas y frecuentes**, y el precio regular se mueve cuando cambia el costo.

### 1.4 Terminaciones y precios «psicológicos»
Los precios terminados en 9 (o en .90) se leen como más baratos (sesgo del dígito de la izquierda: S/ 2.90 «suena» a 2).
También hacen menos notorias las subidas. Ojo: un estudio en una cadena de EE. UU. encontró que los precios regulares
terminados en 9 eran **más altos**, no más bajos. Funciona como señal; no hay que abusar.

### 1.5 Herramientas
Las grandes cadenas usan software de optimización (elasticidad por producto con miles de semanas de datos). Una bodega
no tiene esos datos: copiamos **las reglas**, no el modelo.

## 2. Qué imitamos y qué no

| Práctica de cadena | ¿En Facturo? | Por qué |
|---|---|---|
| Roles por producto (KVI / base / conveniencia) | **Sí** (bloque 247) | Es lo que más mejora la imagen de precio con poco dato. |
| Índice frente a la competencia | **Sí**, con la mediana de supermercados | Ya la tenemos. Al KVI se le pega al mercado; al resto, con un recargo de bodega. |
| Margen fino en KVI, más margen en lo no comparado | **Sí** | Bodega: +1 % y tope +3 % en clave; +5 puntos de margen en conveniencia. |
| Precio regular estable, cambios espaciados | **Sí** | No mover una etiqueta cambiada hace < 14 días (salvo pérdida). |
| Revisar cuando sube el costo | **Sí** | El piso de margen mínimo siempre manda; la factura actualiza el costo (bloque 241). |
| Ofertas cortas para rotar | **Sí** (bloque 243) | Plan de ofertas: combos, mayoreo, «2 por», N×M. |
| Terminaciones .10 / .50 / .90 | **Sí** (ya estaba) | Redondeo hacia arriba, nunca hacia abajo del piso. |
| Optimización por elasticidad | **No** (por ahora) | Hace falta historia de ventas con cambios de precio; se puede medir más adelante. |
| Precios distintos por zona/tienda | **No** | Es una sola tienda. |
| Guerra de precios en todo | **No** | Una bodega gana por cercanía y horario, no por ser la más barata en todo. |

## 3. La fórmula de Facturo (después del bloque 247)

1. **Rol del producto** (cada vez que se calcula):
   - **Clave**: tiene precio de supermercado **y** está entre el 20 % que más se vende (o rota rápido).
   - **Conveniencia**: no tiene precio de supermercado **y** no está entre los más vendidos.
   - **Base**: el resto.
2. **Tres referencias con pesos**: costo × (1 + margen de la categoría), mediana del mercado × (1 + recargo), precio
   actual. Pesos por defecto 0.45 / 0.40 / 0.15. En los **clave** el mercado pesa el doble y el recargo es 1 % (en el
   resto, 5 %). En **conveniencia** el margen objetivo sube 5 puntos.
3. **Rotación**: lento −4 %, rápido +3 %.
4. **Límites**: tope sobre el mercado (+3 % en clave, +15 % en el resto), tope por vez (±15 %), piso de margen
   mínimo (siempre gana) y terminación de la tienda.
5. **Ritmo**: si el precio cambió hace menos de 14 días se mantiene, salvo que esté a pérdida.
6. **Cada cuánto revisar**: clave cada semana, base cada 2 semanas, conveniencia cada mes. La tarjeta lo dice.

Los pesos y límites de siempre se cambian en «Precios y ofertas › Pesos y límites» (se guardan en este equipo); los
números de los roles (1 %, +3 %, +5 puntos, 14 días, 20 %) por ahora son fijos en `DEFAULT_ADVISOR`.

## 4. Pendiente

- Leer la fecha del último cambio de precio de cada producto para frenar los cambios seguidos en la pantalla (la regla
  ya está en el cálculo; hoy la pantalla no le pasa esas fechas).
- Medir la elasticidad cuando haya meses de ventas con cambios de precio.
- Etiquetar a mano un producto como «clave» aunque no tenga precio de supermercado (por ejemplo, el pan del día).

## Fuentes

- McKinsey, *How retailers can improve price perception—profitably*: https://www.mckinsey.com/~/media/McKinsey/Industries/Retail/Our%20Insights/How%20retailers%20can%20improve%20price%20perception%20profitably/How-retailers-can-improve-price-perception-profitably.pdf
- Umbrex, *KVI Strategy and Item Role Assignment*: https://umbrex.com/resources/retail-industry-playbooks/retail-pricing-architecture-playbook/kvi-strategy-and-item-role-assignment/
- Impact Analytics, *Retail Pricing Strategy Framework by Category*: https://www.impactanalytics.ai/blog/retail-pricing-strategy-by-category
- Bank of England, *Do supermarket prices change from week to week?* (2009): https://www.bankofengland.co.uk/-/media/boe/files/working-paper/2009/do-supermarket-prices-change-from-week-to-week.pdf
- Klenow y Malin, *Microeconomic Evidence on Price-Setting*: http://klenow.com/Klenow_Malin_HME.pdf
- Campbell, *Rigid Prices: Evidence from U.S. Scanner Data*: https://www.mnb.hu/letoltes/campbell.pdf
- Gestión, *Precios de alimentos en bodegas suben cada 15 días*: https://gestion.pe/economia/empresas/precios-de-alimentos-en-bodegas-suben-cada-15-dias-economia-noticia/
- Gestión, *Precios de las bodegas suben más que de los supermercados*: https://gestion.pe/impresa/precios-bodegas-suben-supermercados-7582-noticia/
- Gestión, *Fundes: ¿Cuán rentable es tener una bodega en Perú?*: https://gestion.pe/economia/fundes-rentable-bodega-peru-236930-noticia/
- Psychological pricing (resumen y referencias: Stiving y Winer 1997; Thomas y Morwitz 2005): https://en.wikipedia.org/wiki/Psychological_pricing
- Levy et al., *Price points and price rigidity*: https://www.mnb.hu/letoltes/levy-daniel-pricepoints20091028.pdf
