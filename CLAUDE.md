# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

## What this is
Product name: **Facturo** — the all-in-one system for a small business. Goals, modules (Caja, Vitrina, Cuentas,
Finanzas, Equipo), roles (OWNER/ADMIN/VENDEDOR with per-user permission checkboxes) and stages: `docs/ROADMAP.md`.

"Caja POS": an offline-first PWA point of sale for a Peruvian store (React 19 + Vite + TypeScript, local data by default; Supabase backend optional with `VITE_BACKEND=supabase`).
All UI text, code comments, docs, commit-style notes and the planning files are in **Spanish** — keep writing in Spanish.
The owner is referred to as **V45C0**. Spec and decisions: `docs/SPEC.md`.
**Resuming without the previous conversation (another account, Codex…): read `docs/RETOMAR.md` first** — current
state, next blocks, environment quirks. `AGENTS.md` points other agents here.

## Commands
```bash
npm install                 # first time only
npm run dev                 # http://localhost:5173
npm run dev:phone           # HTTPS on the LAN (phone camera needs HTTPS)
npm test                    # vitest run (all tests, node environment)
npx vitest run src/domain/csv.test.ts      # one file
npx vitest run -t "texto del it"           # by test name
npm run typecheck           # tsc
npm run build               # tsc + vite build (also emits dist/sw.js)
WRITE_SEED=1 npm test       # regenerate supabase/seed.sql from src/data/seed.ts
npm run smoke:supabase      # real-project test (block 174): needs 0023 applied + FACTURO_SMOKE_EMAIL/PASSWORD in .env.local; not part of npm test
bash scripts/sql-test.sh   # SQL tests on a throwaway Postgres 16 (port 5439, data in .cache/pgtest); prints 'TODAS LAS PRUEBAS SQL PASARON'
# (wraps supabase/tests/run_local.sh; the cluster must use a real UTF-8 locale such as ICU es-PE: with locale C test 13 fails)
bash scripts/db-apply.sh             # apply pending supabase/migrations to the REAL project (SUPABASE_DB_URL in .env.local)
bash scripts/db-apply.sh --estado    # applied / pending (public.schema_migrations); --revisar runs scripts/db-check.sql
```
`db-apply.sh` never prints the connection string or password and never loads `seed.sql`. A new migration must also add
its objects to the lists in `scripts/db-check.sql` (run_local.sh runs it strict and fails otherwise).
`npm test` and `npm run build` must both pass before a change is considered done.

## Work process (BACKLOG.md / PROGRESS.md)
Work is organised in numbered blocks in `BACKLOG.md`; the rules are at its top. In short:
- Take the **first** `[todo]` block (or an `[en curso desde …]` one stale for >50 min). Set it to
  `[en curso desde AAAA-MM-DD HH:MM UTC]` before starting, `[hecho AAAA-MM-DD]` when done.
- Every block has a "Terminado:" criterion, usually tests in `src/**/*.test.ts`.
- Add a new entry at the **top** of `PROGRESS.md` (date/time UTC, block, what was done, test count, tsc/build status).
- Git: GitHub repo `Vasco2510/Facturo` (public). Work on branch `desarrollo`, one commit per block
  (`Bloque N: título`), then `git push origin desarrollo`. Never commit to `main`, never force-push, never merge — the owner
  merges the PR `desarrollo → main`.
- Blocks are run by a scheduler (one background agent per block, checked every 10 min): do exactly one block, then stop.
- Never install new npm packages, create accounts, add keys, publish or push. Blocks needing that are marked
  `[necesita a V45C0: motivo]` and skipped.
- Each "tanda" (batch) of features ends with an **SQL block**: a new `supabase/migrations/NNNN_*.sql` that mirrors the
  new app logic in Postgres, a `supabase/tests/NN_*.sql` test file added to `run_local.sh` (and its final count
  message), and a row in the table of `supabase/README.md`.
- `scripts/cloud-session.sh` is only for the old cloud sessions on `/mnt/project-files/pos-app`; on a local PC it is not used.

## Architecture
- **`src/domain/`** — pure, framework-free business logic, one module per feature with a sibling `*.test.ts`.
  Reports and calculations (closing, reports, ABC, heatmap, CSV builders…) take arrays of `Sale`/`Product`/
  `StockMovement` and return plain data. Most new features are: a domain module + tests + a component that calls it.
  Core types are in `src/domain/types.ts`.
- **`src/data/repository.ts`** — `PosRepository`, the data contract. Implementations: `LocalRepository`
  (`localRepository.ts`) and, since block 174, `SupabaseRepository` (`supabaseRepository.ts`: settings/appearance with
  the logo in Storage, products with codes/photos/combos/wholesale/scheduled prices/price history, suppliers,
  customers, promotions; 175 the cash desk; 176 the rest — the contract is complete, nothing is «no disponible»).
  It talks to the small `CloudDb` interface (`cloudDb.ts`; real adapter `asCloudDb` in `supabaseClient.ts`,
  fake `testing/fakeCloudDb.ts` + `fakeCloudCash.ts` + `fakeCloudStock.ts`), maps rows in `cloudRows.ts` /
  `cloudCashRows.ts` / `cloudStockRows.ts`, reads the view `catalog_products` and writes with the
  RPCs `save_products` / `save_settings` (migration 0023). Product validation is shared: `domain/productSave.ts`
  (`resolveProductSave`). `catalogContract`, `cashContract` and `stockContract.test.ts` run the same suites against
  both backends — extend them when adding cloud methods. `src/data/index.ts` (block 176): `repo` = `cloudRepo` with
  `VITE_BACKEND=supabase`, else `localRepo` (backup/restore screens keep using `localRepo`). Components always go
  through `repo`, never storage directly.
- **Block 178 (review of Stage S)** — migration `0028`: cloud inventory functions now follow the permission checkboxes like
  `domain/access.ts` (`register_receipt`/`return_to_supplier` = `registrar_compras`; `register_waste`/`apply_category_count` =
  `ajustar_stock`; `bulk_change_prices`/`schedule_price`/`cancel_scheduled_price` = `cambiar_precios`; `set_combo` = `productos`)
  instead of `is_admin()`. Security: test-cleanup functions (`delete_test_product`, `purge_test_product`,
  `purge_test_purchase_doc`) are OWNER only (`pos_is_owner()`), `ai_release_query` needs the same permission as
  `ai_consume_query`, and EXECUTE is revoked from PUBLIC/anon on every `public` function (`db-check.sql` flags any function
  anon can run: **every new migration must `revoke execute … from public, anon`** on what it creates). Full walk-through
  tests: `src/data/stageSJourney.test.ts` (both backends) and `supabase/tests/27_stage_s_review.sql` (owner + vendedor/admin
  roles, RLS). `creditStatement` breaks timestamp ties by kind (venta, abono, devolucion) so it is deterministic.
- **Block 176 (team, PIN and authorization in the cloud)** — the contract gained `checkPin(userId, pin)` (login PIN,
  5 wrong → 1 min lock) and `authorizeStep({ currentId, authorizerId, permission, pin })` (used by `useAuthorizer`);
  `setUserPin` now takes the plain PIN (local stores its SHA-256 hash; the cloud sends it to `set_user_pin`, bcrypt in
  `user_pins`, never returned); `saveProduct(p, user, { authorized: true })` is QuickRegister. Cloud: `listUsers` uses
  `team_members()` (pinHash is the marker `CLOUD_PIN_MARK`, never a hash; `email`/`invited` optional `User` fields);
  creating a user = an invitation (`save_team_invite`, id `invitacion:<uuid>`; the person signs up with that email,
  `claim_business_owner` applies it, profile stays inactive until activated in Equipo); `authorize_action` with
  another user's PIN leaves a single-use grant (`action_grants`, 10 min) consumed by `pos_authorize` /
  `quick_register_product` (migration 0026). `main.tsx` with supabase: `CloudGate` children is a function of the
  profile → `SettingsProvider` + `components/CloudApp.tsx` (reads the team, `App onlyUserId` = only the session's person
  can enter with PIN; «Bloquear» instead of «Cambiar de usuario»).
- **Backend selector and cloud login (block 173)** — `VITE_BACKEND=local|supabase` (`.env.local`, names in
  `.env.example`; default/absent = `local`, app identical to before). `data/backend.ts` `resolveBackend(env)` → local /
  supabase `{url, anonKey}` / error text (missing or placeholder values, non-https URL, a `sb_secret_`/service_role key
  is rejected); exported as `backend` from `data/index.ts`. `data/supabaseClient.ts`: `getSupabase(config)` loads
  `@supabase/supabase-js` by dynamic import (own chunk, the local app never downloads it; session in localStorage key
  `pos-app/supabase-auth`), `asCloudClient` adapts it to `CloudClient` (auth + rpc subset defined in
  `data/cloudAuth.ts`). `cloudAuth.ts`: `startCloud`/`signInToCloud`/`signUpToCloud`/`signOutOfCloud`/
  `stateOnAuthEvent` return a `CloudState` (`cargando`/`fuera`/`error`/`dentro`) with Spanish texts (`cloudErrorText`:
  offline, expired session, wrong password…); after login it calls rpc `claim_business_owner()` (migration 0022: creates
  the profile if missing; first user of an empty business → owner; inactive → signed out with a message). `main.tsx`
  wraps `App` in `components/CloudGate.tsx` only with backend supabase (or a config error screen): email + password
  first, then the PIN (since block 176 the data live in the cloud). Tests use `data/testing/fakeSupabase.ts` (no network). `SUPABASE_DB_URL` is never read in `src/`
  (checked by `backend.test.ts`).
- **Storage** — `LocalRepository` writes to a key-value store: `SwitchableStore` starts on `localStorage` and
  `initData()` switches to IndexedDB (`idbStore.ts`, no packages) with automatic migration and fallback. Sales and
  movements are partitioned by month (`pos-app/state/v1/sales/AAAA-MM`) so a checkout only rewrites the current
  month. Adding a field to persisted data requires a migration of old saved data (with a test), as earlier blocks did.
  Backup/restore/merge (`backup.ts`, `merge.ts`) work on the full state.
  Block 175 (cash in the cloud): `SupabaseRepository` also does sales (`rpc('register_sale')`: discounts, promos and wholesale are recalculated by the DB; the cashier and who authorizes come from the Supabase session, so the `user`/`cashier` arguments are ignored), `voidSale`/`returnItems` (`void_sale`/`return_items`), shifts (`open_shift`/`close_shift`, count by bills), cash moves, credit accounts/statement/payments/limit (views `credit_accounts`/`credit_statement`) and `listSales` (last N, newest first). Rows ↔ types: `data/cloudCashRows.ts`; fake DB cash side: `data/testing/fakeCloudCash.ts` (reuses domain rules); contract tests `data/cashContract.test.ts` run on `LocalRepository` and `SupabaseRepository`. Held sales are device-local UI (`domain/heldSales.ts`), not in the repository; `listMovements` (kardex) stays for block 176. Migration `0025_cash_cloud.sql` only adds `purge_test_product` (cleanup of the smoke test). Tests use `src/data/testing/fakeIndexedDb.ts`.
- **`src/components/`** — screens. Navigation (block 110): the header shows the modules Caja · Vitrina · Cuentas ·
  Finanzas · Equipo from `APP_MODULES`/`visibleModules`/`resolveNav` in `domain/access.ts`; `ModuleView.tsx` draws a
  module's sub-tabs and the chosen screen (new screens: add them to `APP_MODULES` and to `ModuleView`). Back-office
  screens live in `components/admin/` (the old Admin section no longer exists). Login: `LoginView` + `domain/login.ts` (user + PIN,
  session in `sessionStorage`, 1-minute lock after 5 wrong PINs); the PIN is only a local barrier until Supabase Auth.
  Permissions in the UI: `domain/access.ts` (modules and their screens, inventory modes, product actions) and
  `session/SessionContext.tsx` (`useSession`/`useSubject`/`useCan`; no provider = can everything, only in tests).
  Sensitive cashier steps (discount, void, return, quick register) use `useAuthorizer` (`components/Authorizer.tsx`,
  `domain/authorize.ts`): a user with the permission authorizes (self without PIN, or another with their PIN). Branding is edited in Vitrina › Apariencia (`admin/AppearanceEditor.tsx` → `AppearanceView`, draft logic in
  `domain/appearance.ts`). Settings/branding flow through
  `src/settings/SettingsContext.tsx` and are applied as CSS variables (`applyTheme.ts`); `settings.theme` is the light palette, `settings.themeDark` the dark one and `settings.colorMode` (claro/oscuro/auto) picks via `activeTheme` in `domain/theme.ts` (presets in `THEME_PRESETS`). Block 142: `Theme` adds header/button/warning/error (missing ones derived by `deriveTheme`, so old data looks the same; `--on-*` text via `readableOn`, always ≥ 4.5:1) and `settings.style` (`domain/style.ts`: corners, density, Caja buttons → `styleToCssVars`, applied by `applyStyle`). Block 143: `settings.typography` (`domain/typography.ts`) has body font + size, heading font + weight and Caja total size → `--font`, `--font-size`, `--font-heading`, `--heading-weight`, `--total-size`; old data gets heading font = body font. Each `FontOption` has a `source` (`local` today; `google` + `family` ready for block 32, `googleFontsHref` builds the link). Block 144: `settings.texts` (`domain/texts.ts`: headerName, cashGreeting, ticketHeader, ticketSocial, ticketNote, moduleNames; `TEXT_LIMITS`, `textsProblem`, empty = default via `headerNameOf` / `cashGreetingOf` / `moduleLabel`); `visibleModules(user, texts)` labels modules; `ticketFooter` stays the thank-you line and is edited only in Apariencia › Textos. Block 145: app icon — pure parts in `domain/appIcon.ts` (`buildAppManifest` with absolute URLs because the manifest is a blob, `letterIconSpec`, `logoPlacement`, `iconInitial`); canvas in `settings/appIcon.ts` (`renderAppIcons`, `applyAppIcon` swaps `link[rel=manifest]` for a blob and sets `apple-touch-icon`; on failure the static `public/manifest.webmanifest`, precached by the SW, stays). No new settings fields. Block 146: appearance versions — `domain/appearanceVersions.ts` (`AppearanceData` = appearance without businessName; `addAppearanceVersion` keeps the last 15, newest first, plus an «inicial» one on the first save; `readAppearanceFile` is strict: unknown keys / unrecognized values rejected, missing parts filled like `normalizeSettings`, then `settingsProblem`; `withAppearanceData` never touches business data). `State.appearanceVersions` (SCHEMA_VERSION 14); `repo.saveSettings(settings, user, { reason: 'restaurada' | 'importada', from })` records the version and the activity note; `repo.listAppearanceVersions()`. Block 150: bulk selling model — `domain/bulk.ts` (`Product.bulk`: by weight / by amount / portions with name, price, grams and approx pieces, minimum amount, stock control exact|approx|none; `bulkOf` treats a kg product without data as «por peso, exacto»; `sellByWeight`/`sellByAmount`/`sellByPortion` return quantity in kg, exact total and a text for the seller; `stockToDeduct`). SCHEMA_VERSION 17; `resolveProductSave` validates it (kg only); cloud: `bulkFromRow`/`bulkToRow`, migration 0029 (`products.bulk`, `pos_valid_bulk`, `catalog_products`, `save_products`). Block 151: bulk in the till — `domain/bulkCash.ts` (grid of kg products, forms ordered with the last used first, keypad, preview «S/ 2.00 de queso = 167 g», last-used in `pos-app/bulk-last`), `domain/bulkDraft.ts` (product form → `BulkSelling`), `components/BulkCash.tsx` («Sin código» button) and `admin/BulkEditor.tsx`. `CartLine.bulk` carries the exact charge (`lineTotal` uses it for amount/portion); `NewSaleInput.lines[].bulk` makes `registerSale` (both backends, `sellFromRef`) recompute quantity and total from the catalog; `SaleLine.noStock` = stock control «none» (sell/void/return don't move stock). SQL 0030: `pos_bulk_line`, `register_sale` with `bulk`, `sale_items.no_stock`. Block 152: portion guide — `domain/portionGuide.ts` (`productGuide` equivalences table by amount + fixed portions, `buildGuides`), screen Vitrina › Porciones (`admin/PortionGuideView.tsx`, printable sheet `print/PortionGuideSheet.tsx`); `bulkPreview` adds `weighHint` with the scale on. Block 123: purchase documents — `domain/purchaseDocs.ts` (`PurchaseDoc` factura/boleta/nota_venta/guia, status borrador/aplicado/anulado; `cleanPurchaseDoc` checks only shape so drafts can be incomplete; `purchaseDocChecks` lists every check with level `error` (blocks applying) or `aviso`; `linesIncludeIgv` says whether line sums compare to base or total; line `amountCents` overrides qty × unit cost). `State.purchaseDocs` (SCHEMA_VERSION 15); repo `listPurchaseDocs`/`getPurchaseDoc`/`savePurchaseDraft`/`deletePurchaseDraft`/`get|setPurchaseDocPhoto` (photo under `pos-app/purchase-photos/<id>`, outside the state, up to 1600 px). Block 124: Cuentas › Comprobantes (`components/PurchaseDocsView.tsx`, permission `registrar_compras`): photo with zoom beside the template; form state lives as text in `domain/purchaseDraft.ts` (`PurchaseForm`, `buildPurchaseDraft` → `PurchaseDocInput`, `addProductLine` stacks the same product, `completeAmounts`, `formFromDoc`; a unit cost with > 2 decimals fills `amountCents`). `resizePurchasePhoto` in `settings/resizeLogo.ts`. Backups carry `purchasePhotos` (`exportPurchasePhotos`/`importPurchasePhotos`, `cleanBackupPurchasePhotos`). Block 125: `repo.applyPurchaseDoc({ id, updateCosts, user })` requires no `error` checks, reuses the receipt logic (private `receive`, shared with `registerReceipt`; movements carry `receipt.purchaseDocId`, document «Factura F001-7»), sets chosen product costs from `costUpdateOffers` (cost with IGV, activity note via `costChangeText`) and stores `applied.movementIds`, all in one save; `repo.voidPurchaseDoc({ id, reason, user })` reverses each receipt movement with an adjustment (`purchaseVoidNote`), costs stay. `dayFigures` counts applied docs (by `applied.at` day, total with IGV) and skips receipts from docs with amounts or voided (a guía's receipt counts as a loose one). Review screen `PurchaseDocReview` in PurchaseDocsView. Block 156: suggested price from cost — `domain/suggestedPrice.ts` (`PricingConfig` = general margin %, per-category margins keyed by lower-case category, endings in cents (default .10 .50 .90); price = cost × (1 + margin) rounded UP to the next ending, never lowered; `suggestedPlan` includes INACTIVE products (the template ones with price 0), lists those without cost in `noCost`, reuses `margin.ts` (`productCost`, `marginAlert`, `marginPct`) and the wholesale-tier warning of `bulkPrice.ts`). `Settings.pricing` (SCHEMA_VERSION 19, `normalizeSettings` fills old data); `repo.applySuggestedPrices(input, user)` in both backends (cloud: `apply_suggested_prices` + `settings.pricing`, migration 0033), history in price changes + activity note, never activates a product. UI: `admin/SuggestedPrices.tsx` in Vitrina › Productos (permission `cambiar_precios`). Block 155: pantry template — `domain/pantryTemplate.ts` (`PANTRY_TEMPLATE` > 300 items: generic name, brand text from `KNOWN_BRANDS`, content, category from `KNOWN_CATEGORIES`, IGV, perishable; **no barcodes or prices**; `pantryProductInputs` skips existing ones by `productLabel` and creates inactive products, price 0, internal 200… code, via `repo.importProducts`); screen Vitrina › Plantilla (`admin/PantryTemplateView.tsx`, permission `productos`). Block 153: bulk shrink and margin — `domain/bulkShrink.ts` (`bulkShrinkReport` over sales/movements/products; reuses `wasteReport` and `marginPct`; no new persisted data, no SQL), shown by `admin/BulkShrinkReport.tsx` under the waste report in Inventario › Mermas. Block 183: Vitrina › Registrar (`admin/RegisterProductsView.tsx`, permission `productos`): step-by-step logic in `domain/productRegister.ts` (scan → dictar → revisar, `scanCode` opens an existing product to complete it, `withoutCode` gives the next internal EAN-13 200…, `applyDictation` only replaces dictated fields, `editField` marks «editado», `duplicateHints`, `planSave` → create via `productFromDraft` / update via `resolveProductSave`, with expiry as a receipt; `catalogCanReceive` is always true since block 176). Web Speech API glue in `src/speech/recognition.ts` with minimal types in `src/speech/webSpeech.d.ts`; it saves through `catalogRepo` (`data/index.ts`: = `repo` since block 176). Block 184: AI that completes the sheet — `domain/aiAssistant.ts` (`AiAssistant` with swappable providers: none = «Sin IA» = `parseProductDictation`; `draftFromAi` validates the AI sheet with `checkFicha` and fills gaps from the rules; any failure — offline, monthly cap, invalid answer — falls back to «Sin IA» with a notice), `domain/aiAnthropic.ts` (provider over an `invoke` function), `domain/aiSettings.ts` (per-device choice in localStorage `pos-app/ai-settings`, edited in Equipo › Configuración › Asistente, `admin/AssistantSettings.tsx`), `data/aiClient.ts` (`supabase.functions.invoke('ai-proxy')`, only with backend supabase). Server side: Deno function `supabase/functions/ai-proxy/` — all logic in `logic.ts` (pure, tested with a fake fetch in `src/data/aiProxyLogic.test.ts`; `index.ts` only reads env), key from the `ANTHROPIC_API_KEY` Supabase secret (never in the browser or the repo), model `claude-haiku-4-5`, structured output, monthly cap per business via migration 0024 (`ai_usage`, `ai_consume_query`/`ai_release_query`). Only the dictation, the scanned code and category/supplier names are sent (no customers). Block 182: dictation → product, no AI — `domain/productDictation.ts`
  (`normalizeDictation` turns number words into digits and marks money with «¤»; `parseProductDictation(text, { categories, suppliers, brands?, today? })`
  → `ProductDraft` with each field + confidence alta/media/baja, `leftover`, `warnings`; `KNOWN_BRANDS`, `guessCategory`;
  `productFromDraft` builds the name «name brand content» via `draftProductName` and validates with `resolveProductSave`;
  `codeFromScan` for EAN/UPC, GS1 Digital Link and other QR). Fields are matched on a folded copy of the text with the
  same length, consuming what they understand (hard `|` / soft spaces); the name is the first remaining piece. Block 128: list filters/totals/accountant CSV in `domain/purchaseList.ts` (`filterPurchaseDocs` by text/issuedOn range/status/type, `purchaseListTotals` applied vs drafts vs voided, `purchaseDocsToCsv` one row per doc with SUNAT code, serie, número, base, IGV); UI `PurchaseDocsList` in PurchaseDocsView. No new persisted data. Block 127: accounts payable — `domain/payables.ts` (`isPayable` = aplicado + crédito + with amounts; `payableDocs`, `supplierBalances` grouped by `supplierKeyOf`, `payablesSummary` with overdue / due within `DEFAULT_SOON_DAYS` = 7 alerts, `supplierPaymentProblem`). `State.supplierPayments` (SCHEMA_VERSION 16); repo `listSupplierPayments`/`registerSupplierPayment` (cash requires an open shift with enough money and adds a `CashMove` out with `supplierPaymentId`, which `dayFigures` does not count as an expense). Screen Cuentas › Por pagar (`components/PayablesView.tsx`, section `porpagar`). Block 126: `domain/invoiceText.ts` — `parseInvoiceText(text, { ownRuc })` returns each field as `{ value, confidence: alta|media|baja }` plus probable `lines` and `warnings`; `fillFormFromInvoice(form, parsed, products, suppliers)` fills the `PurchaseForm` (lines matched by code/name via `matchInvoiceLine`, the rest in `unmatched`); `InvoicePhotoReader` (`readText(photo)` → text) + `readInvoicePhoto` is the socket for block 139 (`PurchaseDocEditor` prop `photoReader`, none today). Editor button «Pegar texto». No new persisted fields.
- **Upload to the cloud (block 177)** — `data/cloudUpload.ts` is pure: `runUpload(source, port, opts)` builds the rows of each type from a `State` (or a `.json` backup read with `readBackup`) and sends them in chunks, in dependency order (settings → suppliers → customers → products → combos → price changes → promotions → quick keys → shifts → cash moves → sales → purchase docs → movements → supplier payments → credit payments → photos), calling `UploadPort.importRows`; idempotent by id (`cloudUuid` turns a non-uuid local id such as the seed `p1` into a stable uuid), ids already in the cloud under another id (supplier by name, product by barcode) come back in `mapped` and `IdMaps` repoints later rows; returns a per-type summary (uploaded / skipped / failed) and never throws. The real port is `cloudUploadPort.ts` (`import_history` of migration 0027, owner only, copies history as it was without `register_sale`: no repricing, no stock movement); `cloudUploader()` in `data/index.ts`; screen `components/admin/CloudUploadView.tsx` inside Respaldo (supabase backend only). Fake: `testing/fakeCloudImport.ts` (hooked in `FakeCloudDb.imports`). SQL tests `supabase/tests/26_import_history.sql`; real-project check is the 4th test of `scripts/supabase-smoke.ts`.
- **Base visual (block 179, Etapa T)** — `domain/surface.ts` (pure, tested for every `THEME_PRESETS` theme, light and dark): `themeSurfaceVars(theme)` → `--surface-1/2/3`, `--shadow-1/2/3` (layered soft shadows), `--glass-header`/`--on-glass`/`--glass-card`/`--glass-scrim`/`--glass-blur` (alpha 0.9, text checked ≥ 4.5:1 in the worst case), `--grad-btn`/`--grad-header`/`--grad-page` (gradients that never lower text contrast), `--focus`/`--focus-ring` (≥ 3:1), `--dur-fast/--dur/--dur-slow` (150–250 ms) and `--ease`; `styleSurfaceVars(style)` → `--radius-lg/-dialog/-sheet`, `--curve-height`. `applyTheme`/`applyStyle` set them. The block at the end of `styles.css` uses them: blur (`backdrop-filter`, with `@supports` fallback) ONLY in the sticky header and dialogs (never Caja/`.dialog-full`/lists), shadows only on cards, `.curve-divider` (clip-path) section separators, `:focus-visible` ring, and `prefers-reduced-motion` turns transitions off. New CSS must use these tokens, no fixed colors.
- **Product profile (block 154)** — optional fields on `Product` (brand, content «500 ml», note, `caseUnits`, `igv` gravado/exonerado/inafecto, perishable + `shelfLifeDays`, `location`, `maxStock`, `aliases`, `sunatUnit`) and `Supplier.leadDays`, all in `domain/productProfile.ts` (`cleanProfile` validates, `parseProfileText`/`profileToText` read form fields and CSV/Excel cells with the same rules, `productLabel` = name + brand + content). Defaults (gravado, not perishable, NIU/KGM) are never stored. `resolveProductSave` cleans it for both backends; the dictation/AI draft no longer folds brand/content into the name (`draftProductName` = name only, `draftFullName` for display) and `productFromDraft` stores brand, content and note in their fields. `SCHEMA_VERSION` 18; cloud: `profileFromRow`/`profileToRow` in `cloudRows.ts`, migration `0031_ficha_de_producto.sql`. The catalog CSV export and the import read the extra columns (marca, contenido, unidades_caja, igv, perecible, vida_util_dias, ubicacion, stock_maximo, alias with `|`, unidad_sunat, nota).
- **Other dirs** — `src/scanner/` (USB scanner input + camera via `@zxing`), `src/print/` (80 mm ticket, labels,
  receipts via `window.print()`), `src/export/download.ts` (browser download), `src/pwa/` (own service worker; the
  file list is generated by the Vite plugin in `vite.config.ts`, registered only in production).
- **`supabase/`** — draft schema, RLS, SQL functions and views that reimplement the app rules server-side
  (never run against a real project yet). `supabase/seed.sql` is generated and checked by `src/data/seedSql.test.ts`.

## Conventions that matter
- Money is integer **cents** (`Cents`); prices include **IGV** (18 %). Format with `formatPEN`, parse with `parsePEN`.
- Days are Lima local days via `localDayKey`; domain functions accept `dayOf`/`parts` params so tests stay deterministic.
- CSV: `;` separator, UTF-8 with BOM, built with `csvRow`/`csvCell` from `src/domain/csv.ts` (escapes formula injection).
- Voided sales (`status: 'voided'`) and returns are excluded/subtracted in reports; combos move stock of their parts.
- Tests run in the `node` environment (no DOM). UI is covered only by `src/smoke.test.tsx` (server-side render of every
  screen); when adding a screen, add it there.
- TS is strict with `noUnusedLocals`/`noUnusedParameters`; there is no `@types/node` (see how `seedSql.test.ts` loads `fs`).
