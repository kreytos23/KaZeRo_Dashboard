import { expect, test, type Page } from '@playwright/test';
import { hoyMX } from '../../src/domain/fechas';
import { formatoFolio } from '../../src/domain/pedidos';
import {
  irA,
  marcaDe,
  RUTA_ESTADO,
  sembrarCliente,
  sembrarPedidoConAbonos,
  sembrarVendedora,
} from './utilidades';

// Notas extras (2026-11-29): las notas de una nota KZR se editan también si ya está liquidada.
test.use({ storageState: RUTA_ESTADO });

const estadoCon = (page: Page, texto: string) => page.getByRole('status').filter({ hasText: texto });

test('en un pedido liquidado, «Editar notas» guarda el texto nuevo sin tocar el estado', async ({
  page,
}, info) => {
  const m = marcaDe(info);
  const hoy = hoyMX();
  const vendedorId = await sembrarVendedora(`Asociado Notas ${m}`);
  const clienta = await sembrarCliente(`Clienta Notas ${m}`);
  // $149 pagados completos: la nota queda liquidada.
  const { folio } = await sembrarPedidoConAbonos(clienta, vendedorId, `NT${m}01`, hoy, [
    { fecha: hoy, centavos: 14900, metodo: 'efectivo' },
  ]);

  await irA(page, `/panel/pedidos/${folio}`);
  // El estado de la ficha vive junto al h1 con el folio; «Liquidado» también sale en otras partes de la página.
  const encabezado = page.locator('div:has(> h1)', { hasText: formatoFolio(folio) });
  await expect(encabezado.getByText('Liquidado', { exact: true })).toBeVisible();
  const notas = page.locator('dt:has-text("Notas") + dd');
  await notas.getByText('Editar notas', { exact: true }).click();
  const form = page.getByRole('form', { name: 'Editar notas' });
  const texto = `Entregar en caja de regalo ${m}`;
  await form.getByLabel('Notas', { exact: true }).fill(texto);
  await form.getByRole('button', { name: 'Guardar notas' }).click();
  await expect(estadoCon(page, 'Notas guardadas.')).toBeVisible();
  await expect(notas.locator('> p')).toHaveText(texto);
  await expect(encabezado.getByText('Liquidado', { exact: true })).toBeVisible();
  await expect(page.getByRole('region', { name: 'Historial de cambios' })).toContainText(texto);
});
