import { expect, test, type Locator, type Page } from '@playwright/test';
import { readFileSync } from 'node:fs';
import { nombrePeriodo } from '../../src/domain/comisiones';
import { fechaCorta, hoyMX } from '../../src/domain/fechas';
import {
  abrirAccion,
  elegirOpcion,
  fijarFecha,
  irA,
  periodoAbiertoComisiones,
  RUTA_ESTADO,
  sembrarCliente,
  sembrarPedidoConAbonos,
  sembrarVendedora,
} from './utilidades';

// Reportes del Plan 5a: deudores, comisiones (corte por fecha, pago y anulación) y resumen en la ficha de la vendedora.
test.use({ storageState: RUTA_ESTADO });

const marca = (proyecto: string) => (proyecto === 'movil' ? 'M' : 'E');
const slug = (t: string) =>
  t
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');
const tarjeta = (page: Page, nombre: string): Locator => page.locator('details', { hasText: nombre });

/** Mes terminado, `atras` meses antes del actual (1 = el pasado), con su día 10. */
function mesPasado(atras: number) {
  const [a, m] = hoyMX().split('-').map(Number) as [number, number];
  const d = new Date(Date.UTC(a, m - 1 - atras, 1));
  const mes = `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, '0')}`;
  return { mes, dia: `${mes}-10` };
}

/** Pulsa «Descargar PDF», espera la descarga y devuelve el nombre y los primeros bytes del archivo. */
async function descargarPdf(page: Page, enlace: Locator) {
  const [descarga] = await Promise.all([page.waitForEvent('download'), enlace.click()]);
  const bytes = readFileSync((await descarga.path())!);
  return { nombre: descarga.suggestedFilename(), cabecera: bytes.subarray(0, 5).toString('latin1') };
}

test.describe('reportes', () => {
  // La vendedora, la clienta y los pedidos sembrados en la primera prueba los usan las siguientes.
  test.describe.configure({ mode: 'serial' });

  let vendedora = '';
  let vendedoraId = '';
  let otra = '';
  let corteId = '';
  let corteNombre = '';

  test('deudores: el pedido con abono aparece con su saldo, se filtra por vendedora y se descarga el PDF', async ({
    page,
  }, info) => {
    const m = marca(info.project.name);
    const sufijo = `${m}${info.retry ? ` r${info.retry}` : ''}`;
    vendedora = `Vendedora Rep ${sufijo}`;
    otra = `Otra Rep ${sufijo}`;
    vendedoraId = await sembrarVendedora(vendedora);
    const otraId = await sembrarVendedora(otra);
    const clienta = await sembrarCliente(`Clienta Rep ${sufijo}`);
    const clientaOtra = await sembrarCliente(`Clienta Otra ${sufijo}`);
    const hoy = hoyMX();
    // $149 con abono de $50: debe $99.
    await sembrarPedidoConAbonos(clienta, vendedoraId, `R${m}D1`, hoy, [{ fecha: hoy, centavos: 5000 }]);
    await sembrarPedidoConAbonos(clientaOtra, otraId, `R${m}D2`, hoy, []);

    await irA(page, '/panel/reportes/deudores');
    await expect(tarjeta(page, vendedora)).toContainText(`Clienta Rep ${sufijo}`);
    await expect(tarjeta(page, vendedora)).toContainText('$99.00');
    await expect(tarjeta(page, otra)).toBeVisible();

    // El filtro se aplica al elegir, sin «Filtrar».
    await elegirOpcion(page, 'Asociado', vendedora, true);
    await expect(page).toHaveURL(new RegExp(`vendedor=${vendedoraId}`));
    await expect(page.getByText(`Clienta Rep ${sufijo}`)).toBeVisible();
    await expect(page.getByText(`Clienta Otra ${sufijo}`)).toHaveCount(0);
    await expect(page.getByText('Por cobrar: $99.00', { exact: true })).toBeVisible();

    const pdf = await descargarPdf(page, page.getByRole('link', { name: 'Descargar PDF' }));
    expect(pdf.nombre).toBe(`deudores-${hoy}-${slug(vendedora)}.pdf`);
    expect(pdf.cabecera).toBe('%PDF-');
  });

  test('comisiones: estimado → cerrar corte → pago pendiente → pagado → deshacer pago → PDF', async ({
    page,
  }, info) => {
    const m = marca(info.project.name);
    const sufijo = `${m}${info.retry ? ` r${info.retry}` : ''}`;
    // Un corte cerrado no se reabre y la BD sobrevive al reintento (y al otro proyecto): cada intento corta hasta
    // el primer día posible que incluya el pedido liquidado hace 2 meses (si ya hubo cortes, entra como atrasado).
    const { dia } = mesPasado(2);
    const clienta = await sembrarCliente(`Clienta Com ${sufijo}`);
    // Liquidado el día 10 de hace 2 meses: $149 al 10 % = $14.90.
    await sembrarPedidoConAbonos(clienta, vendedoraId, `R${m}C1`, dia, [{ fecha: dia, centavos: 14900 }]);

    // Con el pedido ya sembrado, la BD dice desde cuándo empieza el periodo en curso.
    const abierto = await periodoAbiertoComisiones();
    const hasta = abierto.desde > dia ? abierto.desde : dia;
    corteNombre = nombrePeriodo(abierto.desde, hasta);

    // Por defecto se ve el periodo en curso (hasta hoy), y ya se puede cerrar.
    await irA(page, '/panel/reportes/comisiones');
    await expect(
      page.getByRole('heading', { name: `${nombrePeriodo(abierto.desde, hoyMX())}: `, exact: false }),
    ).toBeVisible();
    const card = tarjeta(page, vendedora);
    await expect(card).toContainText('$14.90');
    await expect(card).toContainText('Estimado');
    // Desglose por método: el abono sembrado es por transferencia, así que la fila de Totales de la tarjeta y la
    // línea general muestran el desglose (efectivo + transferencia = total del pedido).
    await expect(card.getByText('Totales', { exact: true })).toBeVisible();
    await expect(card).toContainText('Transferencia $149.00');
    await expect(card).toContainText('Efectivo');
    await expect(card).toContainText('Transferencia');
    await expect(page.getByText(/Total pedidos \$[\d,.]+ · Efectivo/)).toBeVisible();

    await fijarFecha(page, 'Cerrar hasta', hasta);
    await page
      .getByRole('checkbox', { name: new RegExp(`Confirmo cerrar el corte hasta el ${fechaCorta(hasta)}`) })
      .check();
    await page.getByRole('button', { name: 'Cerrar corte' }).click();
    // Al cerrar vuelve al corte recién cerrado, con su aviso (el formulario ya no está).
    await expect(page).toHaveURL(/corte=[0-9a-f-]{36}/);
    corteId = new URL(page.url()).searchParams.get('corte')!;
    await expect(page.getByRole('status').filter({ hasText: 'Corte cerrado' })).toBeVisible();
    await expect(page.getByRole('heading', { name: `${corteNombre}: `, exact: false })).toBeVisible();
    await expect(page.getByRole('checkbox', { name: /Confirmo cerrar/ })).toHaveCount(0);
    await expect(tarjeta(page, vendedora)).toContainText('Pago pendiente');

    await page.getByRole('button', { name: 'Registrar pago' }).click();
    await expect(page.getByRole('status').filter({ hasText: 'Pago registrado.' })).toBeVisible();
    await expect(tarjeta(page, vendedora)).toContainText('Pagado');

    await abrirAccion(page, 'Deshacer pago');
    const panel = page.getByRole('region', { name: 'Deshacer pago', exact: true });
    await panel.getByLabel('Motivo').fill('Prueba E2E: pago duplicado');
    await panel.getByRole('button', { name: 'Deshacer pago' }).click();
    await expect(page.getByRole('status').filter({ hasText: 'Pago deshecho.' })).toBeVisible();
    await expect(page).toHaveURL(new RegExp(`corte=${corteId}`));
    await expect(tarjeta(page, vendedora)).toContainText('Pago pendiente');

    const pdf = await descargarPdf(page, page.getByRole('link', { name: 'Descargar PDF', exact: true }));
    expect(pdf.nombre).toBe(`comisiones-${abierto.desde}_${hasta}.pdf`);
    expect(pdf.cabecera).toBe('%PDF-');
  });

  test('ficha de la vendedora: por cobrar y el corte con pago pendiente, con enlaces a los reportes', async ({
    page,
  }) => {
    await irA(page, `/panel/vendedores/${vendedoraId}`);
    const bloque = page.getByRole('region', { name: 'Cobranza y comisiones' });
    const cobrar = bloque.getByRole('link', { name: /^Por cobrar: \$99\.00 en 1 pedido$/ });
    await expect(cobrar).toBeVisible();
    await expect(bloque.getByText('Pagos de comisión pendientes')).toBeVisible();
    const pendiente = bloque.getByRole('link', { name: `${corteNombre}: $14.90` });
    await expect(pendiente).toHaveAttribute('href', new RegExp(`corte=${corteId}&vendedor=${vendedoraId}`));

    await cobrar.click();
    await expect(page).toHaveURL(new RegExp(`/panel/reportes/deudores\\?vendedor=${vendedoraId}`));
  });
});
