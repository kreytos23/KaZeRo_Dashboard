import { expect, test, type Page } from '@playwright/test';
import { hoyMX } from '../../src/domain/fechas';
import { formatoFolio } from '../../src/domain/pedidos';
import {
  elegirOpcion,
  irA,
  marcaDe,
  RUTA_ESTADO,
  sembrarCliente,
  sembrarPedidoConAbonos,
  sembrarVendedora,
} from './utilidades';

// Cambiar asociado: una nota liquidada con el asociado equivocado se corrige desde la ficha.
test.use({ storageState: RUTA_ESTADO });

const estadoCon = (page: Page, texto: string) => page.getByRole('status').filter({ hasText: texto });

test('en un pedido liquidado, «Cambiar asociado» pide confirmación y muestra al nuevo asociado', async ({
  page,
}, info) => {
  const m = marcaDe(info);
  const hoy = hoyMX();
  const actual = `Asociada Equivocada ${m}`;
  const nueva = `Asociada Correcta ${m}`;
  const vendedorId = await sembrarVendedora(actual);
  await sembrarVendedora(nueva);
  const clienta = await sembrarCliente(`Clienta Asociado ${m}`);
  const { folio } = await sembrarPedidoConAbonos(clienta, vendedorId, `CA${m}01`, hoy, [
    { fecha: hoy, centavos: 14900, metodo: 'efectivo' },
  ]);

  await irA(page, `/panel/pedidos/${folio}`);
  const asociado = page.locator('dt:has-text("Asociado") + dd');
  await expect(asociado).toContainText(actual);
  await asociado.locator('summary', { hasText: 'Cambiar asociado' }).click();
  const form = page.getByRole('form', { name: 'Cambiar asociado' });
  await elegirOpcion(form, 'Nuevo asociado', nueva);
  await form.getByLabel('Motivo del cambio').fill('Era de otra asociada');
  await form.getByRole('button', { name: 'Cambiar asociado' }).click();

  const dialogo = page.getByRole('dialog');
  await expect(dialogo).toContainText(`La nota ${formatoFolio(folio)} pasará de ${actual} a ${nueva}.`);
  await dialogo.getByRole('button', { name: 'Cambiar asociado' }).click();

  await expect(estadoCon(page, 'Asociado cambiado.')).toBeVisible();
  await expect(asociado).toContainText(nueva);
  await expect(asociado).not.toContainText(actual);
  await expect(page.getByRole('region', { name: 'Historial de cambios' })).toContainText(
    'Era de otra asociada',
  );
});
