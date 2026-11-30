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
  await sembrarPedidoConAbonos(clienta, vendedorId, `CQ${m}01`, dia, [
    { fecha: dia, centavos: 10000, metodo: 'efectivo' },
    { fecha: dia, centavos: 4900, metodo: 'transferencia' },
  ]);

  // Otro asociado que cobró en el mes pero con la nota todavía abierta: sin comisión.
  const otro = `Asociado Solo Cobro ${m}`;
  const otroId = await sembrarVendedora(otro);
  await sembrarPedidoConAbonos(clienta, otroId, `CQ${m}02`, dia, [
    { fecha: dia, centavos: 5000, metodo: 'efectivo' },
  ]);

  const mes = abierto.slice(0, 7);
  await irA(page, `/panel/reportes/comisiones?mes=${mes}&vendedor=${vendedorId}`);
  const tarjeta = page.locator('details', { hasText: asociado });
  await expect(
    tarjeta.getByText('Cobrado en el mes: Efectivo $100.00 · Transferencia $49.00 · Otros $0.00'),
  ).toBeVisible();
  // Con el filtro, el otro asociado no aparece ni en tarjetas ni en «Cobraron sin pedidos comisionables».
  await expect(page.locator('details', { hasText: otro })).toHaveCount(0);
  await expect(page.getByRole('listitem').filter({ hasText: otro })).toHaveCount(0);

  // Sin filtro, el que cobró sin pedidos comisionables sale en su sección y sin tarjeta de comisión.
  await irA(page, `/panel/reportes/comisiones?mes=${mes}`);
  const soloCobro = page.getByRole('region', { name: 'Cobraron sin pedidos comisionables' });
  const fila = soloCobro.getByRole('listitem').filter({ hasText: otro });
  await expect(
    fila.getByText('Cobrado en el mes: Efectivo $50.00 · Transferencia $0.00 · Otros $0.00'),
  ).toBeVisible();
  await expect(fila.getByText('Sin comisión')).toBeVisible();
  await expect(page.locator('details', { hasText: otro })).toHaveCount(0);
});

test('Resumen: el desglose de Cobros suma el total y Top asociados muestra lo cobrado', async ({
  page,
}, info) => {
  const m = marcaDe(info);
  // Periodo de un solo día en el pasado, propio de este test (por proyecto y reintento): ninguna otra spec vende
  // ni cobra ahí, así el top 5 y Cobros solo traen lo sembrado aquí.
  const dia = `2022-03-${String(11 + (info.project.name === 'movil' ? 1 : 0) + 2 * info.retry).padStart(2, '0')}`;
  const asociado = `Asociado Top ${m}`;
  const vendedorId = await sembrarVendedora(asociado);
  const clienta = await sembrarCliente(`Clienta Top ${m}`);
  await sembrarPedidoConAbonos(
    clienta,
    vendedorId,
    `CT${m}01`,
    dia,
    [
      { fecha: dia, centavos: 5_000_000, metodo: 'efectivo' },
      { fecha: dia, centavos: 4_000_000, metodo: 'transferencia' },
    ],
    9_000_000,
  );

  await irA(page, `/panel/reportes/resumen?periodo=rango&desde=${dia}&hasta=${dia}`);
  const cobros = page.getByRole('region', { name: 'Cobros', exact: true });
  const metodos = cobros.getByRole('group', { name: 'Cobros por método' });
  const desglose = metodos.getByRole('definition');
  await expect(metodos.getByRole('term')).toHaveText(['Efectivo', 'Transferencia', 'Otros']);
  await expect(desglose).toHaveCount(3);
  await expect(desglose).toHaveText(['$50,000.00', '$40,000.00', '$0.00']);
  const total = await centavosDe(cobros.locator('p').first());
  let suma = 0;
  for (const dd of await desglose.all()) suma += await centavosDe(dd);
  expect(suma).toBe(total);

  const top = page.getByRole('region', { name: 'Top asociados', exact: true });
  const fila = top.getByRole('listitem').filter({ hasText: asociado });
  await expect(fila.getByText('Cobrado: Efectivo $50,000.00 · Transferencia $40,000.00')).toBeVisible();
});
