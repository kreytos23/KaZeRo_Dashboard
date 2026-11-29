import { expect, test, type Locator } from '@playwright/test';
import { hoyMX } from '../../src/domain/fechas';
import {
  irA,
  marcaDe,
  mesAbiertoComisiones,
  RUTA_ESTADO,
  sembrarCliente,
  sembrarPedidoConAbonos,
  sembrarVendedora,
} from './utilidades';

// Spec «cobros por método» (2026-11-29): el desglose Efectivo / Transferencia / Otros en Comisiones y Resumen.
test.use({ storageState: RUTA_ESTADO });

const centavosDe = async (l: Locator) =>
  Math.round(Number((await l.innerText()).replace(/[$,\s]/g, '')) * 100);

test('Comisiones muestra lo cobrado en el mes por método en la tarjeta del asociado', async ({
  page,
}, info) => {
  const m = marcaDe(info);
  const hoy = hoyMX();
  // El mes abierto se pregunta antes de sembrar: una liquidación dentro de ese mes no lo cambia.
  const abierto = await mesAbiertoComisiones();
  const dia10 = `${abierto.slice(0, 7)}-10`;
  const dia = dia10 < hoy ? dia10 : hoy;
  const asociado = `Asociado Cobro ${m}`;
  const vendedorId = await sembrarVendedora(asociado);
  const clienta = await sembrarCliente(`Clienta Cobro ${m}`);
  // $149 liquidados en el mes: $100 en efectivo y $49 por transferencia.
  await sembrarPedidoConAbonos(clienta, vendedorId, `CB${m}01`, dia, [
    { fecha: dia, centavos: 10000, metodo: 'efectivo' },
    { fecha: dia, centavos: 4900, metodo: 'transferencia' },
  ]);

  await irA(page, `/panel/reportes/comisiones?mes=${abierto.slice(0, 7)}&vendedor=${vendedorId}`);
  const tarjeta = page.locator('details', { hasText: asociado });
  await expect(
    tarjeta.getByText('Cobrado en el mes: Efectivo $100.00 · Transferencia $49.00 · Otros $0.00'),
  ).toBeVisible();
});

test('Resumen: el desglose de Cobros suma el total y Top asociados muestra lo cobrado', async ({
  page,
}, info) => {
  const m = marcaDe(info);
  const hoy = hoyMX();
  const asociado = `Asociado Top ${m}`;
  const vendedorId = await sembrarVendedora(asociado);
  const clienta = await sembrarCliente(`Clienta Top ${m}`);
  // Una venta grande ($90,000) para entrar al top 5 del mes aunque la base traiga otras ventas.
  await sembrarPedidoConAbonos(
    clienta,
    vendedorId,
    `CT${m}01`,
    hoy,
    [
      { fecha: hoy, centavos: 5_000_000, metodo: 'efectivo' },
      { fecha: hoy, centavos: 4_000_000, metodo: 'transferencia' },
    ],
    9_000_000,
  );

  await irA(page, '/panel/reportes/resumen');
  const cobros = page.getByRole('region', { name: 'Cobros', exact: true });
  const metodos = cobros.getByRole('group', { name: 'Cobros por método' });
  const desglose = metodos.getByRole('definition');
  await expect(metodos.getByRole('term')).toHaveText(['Efectivo', 'Transferencia', 'Otros']);
  await expect(desglose).toHaveCount(3);
  const total = await centavosDe(cobros.locator('p').first());
  let suma = 0;
  for (const dd of await desglose.all()) suma += await centavosDe(dd);
  expect(suma).toBe(total);

  const top = page.getByRole('region', { name: 'Top asociados', exact: true });
  const fila = top.getByRole('listitem').filter({ hasText: asociado });
  await expect(fila.getByText('Cobrado: Efectivo $50,000.00 · Transferencia $40,000.00')).toBeVisible();
});
