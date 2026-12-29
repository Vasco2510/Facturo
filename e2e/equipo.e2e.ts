// Bloque 213: Equipo › Usuarios, Actividad, Configuración (secciones plegables, «En este equipo» aparte) y Respaldo, y
// Vitrina › Apariencia. Capturas con 3 temas distintos (Vino y azul marino, Verde fresco, Azul océano): cada pantalla
// debe leerse igual de bien con cualquiera. Axe sin hallazgos nuevos.
import { expect, test } from '@playwright/test';
import { axeScreen, type AxeFindings } from './axe';
import { collectPageErrors, enterAsOwner, goTo } from './helpers';

const THEMES = ['Vino y azul marino', 'Verde fresco', 'Azul océano'] as const;

test('Equipo y Apariencia con 3 temas', async ({ page }, info) => {
  test.setTimeout(240_000);
  const errors = collectPageErrors(page);
  const found: AxeFindings = {};
  const shot = (n: string) => page.screenshot({ path: `.cache/capturas/${info.project.name}/5-equipo-${n}.png`, fullPage: true, animations: 'disabled' });
  await enterAsOwner(page);

  // Configuración: «Datos del negocio» abierta, las demás plegadas; lo del equipo bajo su propio título.
  await goTo(page, 'Equipo', 'Configuración');
  await expect(page.getByRole('heading', { name: 'Configuración', level: 1 })).toBeVisible();
  await expect(page.getByLabel('Nombre del negocio')).toBeVisible();
  await expect(page.getByLabel('Celular de Yape')).toBeHidden();
  await page.locator('summary', { hasText: 'Cobro con Yape' }).click();
  await expect(page.getByLabel('Celular de Yape')).toBeVisible();
  await expect(page.getByText('Elegir foto del QR')).toBeVisible();
  await expect(page.getByRole('heading', { name: 'En este equipo', exact: true })).toBeVisible();
  await axeScreen(page, 'Configuración', found);

  for (const section of ['Usuarios', 'Actividad', 'Respaldo']) {
    await goTo(page, 'Equipo', section);
    await expect(page.locator('main h1').first()).toBeVisible();
    await axeScreen(page, section, found);
  }

  for (const theme of THEMES) {
    await goTo(page, 'Vitrina', 'Apariencia');
    await page.getByRole('navigation', { name: 'Secciones de Apariencia' }).getByRole('button', { name: 'Colores' }).click();
    const preset = page.getByRole('button', { name: theme });
    await preset.click();
    await expect(preset).toHaveAttribute('aria-pressed', 'true');
    const save = page.getByRole('button', { name: 'Guardar', exact: true });
    if (await save.isEnabled()) await save.click();
    await expect(save).toBeDisabled();
    const tag = theme.split(' ')[0].toLowerCase();
    await shot(`apariencia-${tag}`);
    await goTo(page, 'Equipo', 'Configuración');
    await expect(page.getByRole('heading', { name: 'Configuración', level: 1 })).toBeVisible();
    await axeScreen(page, `Configuración (${theme})`, found);
    await shot(`configuracion-${tag}`);
    await goTo(page, 'Equipo', 'Usuarios');
    await shot(`usuarios-${tag}`);
  }

  expect(found).toEqual({});
  expect(errors).toEqual([]);
});
