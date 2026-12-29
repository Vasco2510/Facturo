# Paquetes npm: cuándo y cómo se instalan

Desde el 2026-12-21 (autorizado por V45C0) un bloque **puede instalar paquetes** si ayudan a mejorar la app o el proceso
(herramientas de pruebas, diseño, lint, automatización). Antes estaba prohibido; ahora se permite con estas condiciones.

## Antes de instalar
1. **Para qué.** Una línea en PROGRESS: qué problema resuelve y por qué no basta lo que ya hay.
2. **Licencia permitida.** La prueba `src/tooling/depsPolicy.test.ts` revisa **todo** `package-lock.json`:
   - Permitidas: MIT, ISC, BSD-2-Clause, BSD-3-Clause, 0BSD, Apache-2.0, Unlicense, CC0-1.0, BlueOak-1.0.0, Python-2.0.
   - Con condición: MPL-2.0 (se usa sin modificar sus archivos), CC-BY-4.0 / CC-BY-3.0 (datos, por ejemplo caniuse-lite), OFL-1.1 (fuentes incrustadas, sin
     venderlas solas: `@fontsource/manrope`, bloque 206).
   - Prohibidas: GPL, AGPL, LGPL, SSPL, BUSL, licencias comerciales y paquetes **sin licencia**.
   Una excepción se agrega a `LICENSE_EXCEPTIONS` en `src/tooling/depsPolicy.ts` con el motivo.
   Hoy (bloque 238): los binarios `@img/sharp-*` (libvips, LGPL-3.0) que trae wrangler → miniflare. Solo de
   desarrollo, no se distribuyen ni se modifican; `depsPolicy.test.ts` falla si alguno deja de ser `dev`.
3. **Mantenido y conocido.** Última versión de menos de un año, autor u organización reconocible, sin avisos de
   seguridad altos (`npm audit --omit=dev` sin «high» ni «critical»).
4. **Desarrollo antes que app.** Si solo se usa para probar, compilar o revisar va en `devDependencies`. Lo que llega al
   celular del vendedor se anota con su costo en KB (gzip) en PROGRESS, porque la Caja corre en equipos baratos.

## Al instalar
- `npm install <paquete>` (o `-D`), y se commitean `package.json` **y** `package-lock.json` en el mismo bloque.
- Nada de `--force` ni `--legacy-peer-deps` sin anotar el motivo.
- Herramientas que descargan binarios (por ejemplo los navegadores de Playwright) guardan todo fuera del repo.

## Lint (bloque 199)
`eslint` 9, `@eslint/js`, `eslint-plugin-react-hooks`, `eslint-plugin-jsx-a11y`, `globals` y `@babel/eslint-parser` +
`@babel/core` (todos MIT, `devDependencies`). **No se usa typescript-eslint**: pide TypeScript < 6.1 y TypeScript 7 ya no
trae la API de JavaScript que necesita; Babel lee TS/JSX sin tipos y `tsc` sigue revisando los tipos. eslint queda en 9
porque `@babel/eslint-parser` aún no acepta eslint 10. Al pasar a typescript-eslint cuando soporte TS 7, cambiar el
analizador en `eslint.config.js`.

## Tailwind (bloque 200)
`tailwindcss` 4 y `@tailwindcss/vite` (MIT, `devDependencies`: solo generan CSS al compilar). `clsx` y `tailwind-merge`
(MIT, `dependencies`: van al celular dentro de `cn()`; hoy 0 KB porque nada lo usa aún, unos 8 KB gzip cuando la
Etapa V lo use). El CSS sube unos 0.3 KB gzip.

## Fuente de la marca (bloque 206)
`@fontsource/manrope` (OFL-1.1, `dependencies`): solo el subconjunto latino en peso 800 (`latin-800.css`, un
`woff2` de 13 KB) para el nombre «Facturo» en el login, la primera configuración y «Hecho con Facturo». Se sirve
desde la app (funciona sin internet); el navegador lo baja solo donde aparece la marca. La marca del negocio no cambia.

## Lo único prohibido (V45C0, 2026-12-25)
**Pagar servicios**: nada que cueste dinero (método de pago, subir de plan, pasar de una cuota gratis, extras de pago).
Todo lo demás se puede (ver CLAUDE.md › Permissions). Como protección sigue sin ir ninguna clave al repo, que es público.
