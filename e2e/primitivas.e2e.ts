// Primitivas shadcn/ui (bloque 201): la página de desarrollo `ui-muestra.html` pasa axe SIN hallazgos (no hay línea
// base: lo nuevo nace accesible), en claro y oscuro, con diálogo, panel, lista, ayuda y aviso abiertos.
import { expect, test } from '@playwright/test';
import { axeScreen, type AxeFindings } from './axe';
import { collectPageErrors } from './helpers';

test('las primitivas pasan axe sin hallazgos', async ({ page }, info) => {
  const errors = collectPageErrors(page);
  const modo = info.project.name.includes('oscuro') ? 'oscuro' : 'claro';
  await page.goto(`/ui-muestra.html?modo=${modo}`);
  await expect(page.getByRole('heading', { name: 'Primitivas de Facturo' })).toBeVisible();
  const found: AxeFindings = {};
  await axeScreen(page, 'Muestra', found);

  await page.getByRole('combobox', { name: 'Categoría' }).click();
  await expect(page.getByRole('option', { name: 'Bebidas' })).toBeVisible();
  // Con la lista abierta Radix pone `aria-hidden` al resto de la página y atrapa el foco en la lista: el teclado no
  // puede llegar a lo oculto, pero axe igual lo marca (aria-hidden-focus). Es el único hallazgo que se perdona, solo aquí.
  const lista: AxeFindings = {};
  await axeScreen(page, 'Lista abierta', lista);
  delete lista['Lista abierta › aria-hidden-focus'];
  Object.assign(found, lista);
  await page.keyboard.press('Escape');

  // El tooltip de Radix abre con el foco del teclado; en una máquina lenta el primer foco puede llegar antes de que
  // el componente escuche (falló una vez en CI): se reintenta quitar y poner el foco.
  const inbox = page.getByRole('button', { name: 'Bandeja de entrada' });
  await expect(async () => {
    await inbox.blur();
    await inbox.focus();
    await expect(page.getByRole('tooltip')).toBeVisible({ timeout: 2000 });
  }).toPass({ timeout: 15_000 });
  await axeScreen(page, 'Ayuda', found);

  await page.getByRole('button', { name: 'Abrir diálogo' }).click();
  await expect(page.getByRole('dialog', { name: '¿Anular la venta?' })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Cerrar' })).toBeVisible();
  await axeScreen(page, 'Diálogo', found);
  await page.keyboard.press('Escape');
  await expect(page.getByRole('dialog')).toHaveCount(0);

  await page.getByRole('button', { name: 'Abrir panel' }).click();
  await expect(page.getByRole('dialog', { name: 'Filtros' })).toBeVisible();
  await axeScreen(page, 'Panel', found);
  await page.screenshot({ path: `.cache/capturas/${info.project.name}/9-primitivas-panel.png`, animations: 'disabled' });
  await page.keyboard.press('Escape');
  await expect(page.getByRole('dialog')).toHaveCount(0);

  await page.getByRole('button', { name: 'Guardar', exact: true }).last().click();
  await expect(page.getByText('Producto guardado')).toBeVisible();
  await axeScreen(page, 'Aviso', found);

  expect(Object.entries(found).map(([k, v]) => `${k} (${v.impact}, ${v.nodes}): ${v.help}`)).toEqual([]);
  expect(errors).toEqual([]);
});
