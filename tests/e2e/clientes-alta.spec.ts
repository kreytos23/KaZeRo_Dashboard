import { expect, test } from '@playwright/test';
import { irA, marcaDe, RUTA_ESTADO, sembrarCliente } from './utilidades';

test.use({ storageState: RUTA_ESTADO });

test('al agregar un cliente con nombre parecido se avisa y se puede cancelar o seguir', async ({
  page,
}, info) => {
  const m = marcaDe(info);
  const existente = `Alta${m}x María López`;
  const nuevo = `Alta${m}x Maria Lopes`;
  await sembrarCliente(existente);

  await irA(page, '/panel/clientes');
  const dialogo = page.getByRole('dialog');
  await page.getByLabel('Nombre', { exact: true }).fill(nuevo);
  await page.getByRole('button', { name: 'Agregar cliente' }).click();
  await expect(dialogo.getByRole('heading', { name: `¿Agregar a «${nuevo}»?` })).toBeVisible();
  await expect(dialogo.getByRole('link', { name: existente })).toHaveAttribute(
    'href',
    /\/panel\/clientes\/[0-9a-f-]{36}$/,
  );

  // Cancelar no crea nada.
  await dialogo.getByRole('button', { name: 'Cancelar' }).click();
  await expect(dialogo).toBeHidden();
  await page.getByLabel('Buscar clientes').fill(nuevo);
  await expect(page.getByText(`No hay clientes que coincidan con «${nuevo}».`)).toBeVisible();
  await expect(page.getByRole('link', { name: nuevo, exact: true })).toHaveCount(0);

  // Repetir y «Agregar» la crea.
  await page.getByRole('button', { name: 'Agregar cliente' }).click();
  await dialogo.getByRole('button', { name: 'Agregar', exact: true }).click();
  await expect(page.getByRole('status').filter({ hasText: 'Cliente agregado.' })).toBeVisible();
  await page.reload();
  await page.getByLabel('Buscar clientes').fill(nuevo);
  await expect(page.getByRole('link', { name: nuevo, exact: true })).toHaveCount(1);
});
