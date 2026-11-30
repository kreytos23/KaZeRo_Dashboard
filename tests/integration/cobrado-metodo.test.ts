import { randomUUID } from 'node:crypto';
import { eq, sql } from 'drizzle-orm';
import { beforeEach, describe, expect, it } from 'vitest';
import { conDbUrl } from '@/db/pool';
import { vPedido } from '@/db/schema';
import { asociadosSinComision } from '@/domain/cobrado-metodo';
import { hoyMX } from '@/domain/fechas';
import { crearCliente } from '@/server/clientes/servicio';
import { anularPago } from '@/server/pagos/anular';
import { registrarPagoAgrupado, type DatosPagoAgrupado } from '@/server/pagos/agrupado';
import { registrarPagoDePedido, type DatosPagoPedido } from '@/server/pagos/servicio';
import { cancelarPedido, crearPedido } from '@/server/pedidos/servicio';
import { altaPieza } from '@/server/piezas/servicio';
import { reporteComisiones } from '@/server/comisiones/lecturas';
import { cobradoConNombreEnPeriodo, cobradoPorAsociadoEnPeriodo } from '@/server/reportes/cobrado-metodo';
import { resumenDePeriodo } from '@/server/reportes/resumen';
import { crearVendedor } from '@/server/vendedores/servicio';
import { reiniciarConAdmin, urlApp } from './utilidades';

// Spec «cobros por método» (2026-11-29): lo cobrado por asociado y método, y el desglose de Cobros (M-2).
const app = <T>(fn: Parameters<typeof conDbUrl<T>>[1]) => conDbUrl(urlApp(), fn);
const hoy = hoyMX();
const DESDE = '2026-01-01';
const HASTA = '2026-01-31';
let adminId = '';
let clienteId = '';
let perlaId = '';
let rosaId = '';

async function nota(codigo: string, vendedorId: string) {
  await app((db) =>
    altaPieza(db, {
      codigo,
      categoria: 'Aretes',
      descripcion: `Arete ${codigo}`,
      costoCentavos: 0,
      precioCentavos: 10000,
    }),
  );
  return app((db) =>
    crearPedido(db, {
      key: randomUUID(),
      adminId,
      clienteId,
      vendedorId,
      codigos: [codigo],
      fecha: '2026-01-10',
      cuentaTarjeta: false,
      descuentoManualCentavos: 0,
    }),
  );
}
const pagar = (
  pedidoId: string,
  montoCentavos: number,
  metodo: DatosPagoPedido['metodo'],
  fecha: string,
  extra: Partial<DatosPagoPedido> = {},
) =>
  app((db) =>
    registrarPagoDePedido(db, {
      key: randomUUID(),
      adminId,
      pedidoId,
      montoCentavos,
      metodo,
      pagador: 'cliente',
      fecha,
      confirmarDuplicado: true,
      ...extra,
    }),
  );
const agrupado = (d: Pick<DatosPagoAgrupado, 'montoCentavos' | 'aplicaciones' | 'metodo' | 'fecha'>) =>
  app((db) =>
    registrarPagoAgrupado(db, {
      key: randomUUID(),
      adminId,
      vendedorId: perlaId,
      confirmarDuplicado: true,
      ...d,
    }),
  );
const cobrado = (vendedorId?: string) =>
  app((db) => cobradoPorAsociadoEnPeriodo(db, { desde: DESDE, hasta: HASTA, vendedorId }));
/** M-2 contado aparte, sin pasar por el código del Resumen: lo que el desglose debe igualar. */
const m2Independiente = async () =>
  Number(
    (
      await app((db) =>
        db.execute<{ c: string }>(sql`
          SELECT coalesce(round(sum(monto) * 100), 0)::text AS c FROM pago
           WHERE fecha BETWEEN ${DESDE}::date AND ${HASTA}::date
             AND anulado_at IS NULL AND metodo::text <> 'saldo_favor'`),
      )
    ).rows[0]!.c,
  );

beforeEach(async () => {
  adminId = await reiniciarConAdmin();
  clienteId = await app((db) => crearCliente(db, { nombre: 'Clienta Sintética' }));
  perlaId = await app((db) =>
    crearVendedor(db, { nombre: 'Perla Ejemplo', tipo: 'revendedora', comisionPct: '10.00' }),
  );
  rosaId = await app((db) =>
    crearVendedor(db, { nombre: 'Rosa Ejemplo', tipo: 'revendedora', comisionPct: '10.00' }),
  );
});

describe('cobrado por método', () => {
  it('efectivo y transferencia por asociado; «otro» va a Otros', async () => {
    const a = await nota('CM01', perlaId);
    const b = await nota('CM02', perlaId);
    const c = await nota('CM03', rosaId);
    await pagar(a.id, 10000, 'efectivo', '2026-01-11');
    await pagar(b.id, 4000, 'transferencia', '2026-01-12');
    await pagar(c.id, 2500, 'otro', '2026-01-14');
    const m = await cobrado();
    expect(m.get(perlaId)).toEqual({
      efectivoCentavos: 10000,
      transferenciaCentavos: 4000,
      otrosCentavos: 0,
    });
    expect(m.get(rosaId)).toEqual({ efectivoCentavos: 0, transferenciaCentavos: 0, otrosCentavos: 2500 });
  });

  it('un pago agrupado repartido entre dos notas cuenta lo aplicado a cada una, no el pago dos veces', async () => {
    const a = await nota('CM04', perlaId);
    const b = await nota('CM05', perlaId);
    // 16000 repartidos 10000 + 5000: los 1000 que sobran van al saldo a favor de Perla, no a una nota.
    await agrupado({
      metodo: 'transferencia',
      fecha: '2026-01-13',
      montoCentavos: 16000,
      aplicaciones: [
        { pedidoId: a.id, montoCentavos: 10000 },
        { pedidoId: b.id, montoCentavos: 5000 },
      ],
    });
    expect((await cobrado()).get(perlaId)).toEqual({
      efectivoCentavos: 0,
      transferenciaCentavos: 15000,
      otrosCentavos: 0,
    });
    // Cobros (M-2) sí cuenta el pago entero: es dinero que entró.
    expect(
      (await app((db) => resumenDePeriodo(db, { desde: DESDE, hasta: HASTA, hoy }))).cobrosCentavos,
    ).toBe(16000);
  });

  it('excluye el pago anulado, el saldo a favor y lo cobrado fuera del mes', async () => {
    const a = await nota('CM06', perlaId);
    const b = await nota('CM07', perlaId);
    const c = await nota('CM08', rosaId);
    const d = await nota('CM09', rosaId);
    // Sobrante de 2000 para que Perla tenga saldo a favor con qué pagar.
    await agrupado({
      metodo: 'efectivo',
      fecha: '2026-01-11',
      montoCentavos: 7000,
      aplicaciones: [{ pedidoId: a.id, montoCentavos: 5000 }],
    });
    await pagar(b.id, 2000, 'saldo_favor', '2026-01-12', { pagador: 'vendedor' });
    const anulado = await pagar(c.id, 3000, 'efectivo', '2026-01-12');
    await app((db) =>
      anularPago(db, { key: randomUUID(), adminId, pagoId: anulado.pagoId, motivo: 'Capturado de más' }),
    );
    await pagar(d.id, 4000, 'transferencia', '2026-02-05');
    const m = await cobrado();
    expect(m.get(perlaId)).toEqual({ efectivoCentavos: 5000, transferenciaCentavos: 0, otrosCentavos: 0 });
    expect(m.has(rosaId)).toBe(false);
    // Febrero sí ve la transferencia de Rosa.
    const feb = await app((db) =>
      cobradoPorAsociadoEnPeriodo(db, { desde: '2026-02-01', hasta: '2026-02-28' }),
    );
    expect(feb.get(rosaId)).toEqual({ efectivoCentavos: 0, transferenciaCentavos: 4000, otrosCentavos: 0 });
  });

  it('un pago en efectivo aplicado a una nota que luego se cancela ya no cuenta para el asociado', async () => {
    const a = await nota('CM19', perlaId);
    // Abono parcial: una nota liquidada ya no se puede cancelar.
    await pagar(a.id, 6000, 'efectivo', '2026-01-11');
    expect((await cobrado()).get(perlaId)?.efectivoCentavos).toBe(6000);
    // Cancelar anula la aplicación (el dinero pasa a saldo a favor de la clienta): ya no es cobrado del asociado.
    const { version } = await app(
      async (db) => (await db.select().from(vPedido).where(eq(vPedido.id, a.id)))[0]!,
    );
    await app((db) =>
      cancelarPedido(db, { key: randomUUID(), adminId, pedidoId: a.id, version, motivo: 'Se arrepintió' }),
    );
    expect((await cobrado()).has(perlaId)).toBe(false);
    // El pago sigue siendo dinero que entró: Cobros (M-2) lo cuenta.
    expect(
      (await app((db) => resumenDePeriodo(db, { desde: DESDE, hasta: HASTA, hoy }))).cobrosCentavos,
    ).toBe(6000);
  });

  it('respeta el filtro de asociado', async () => {
    const a = await nota('CM10', perlaId);
    const b = await nota('CM11', rosaId);
    await pagar(a.id, 1000, 'efectivo', '2026-01-11');
    await pagar(b.id, 2000, 'efectivo', '2026-01-11');
    const m = await cobrado(rosaId);
    expect([...m.keys()]).toEqual([rosaId]);
    expect(m.get(rosaId)!.efectivoCentavos).toBe(2000);
  });
});

describe('Comisiones: asociados que cobraron sin pedidos comisionables', () => {
  it('aparecen aparte con su cobrado por método y sin tocar la comisión; respetan el filtro', async () => {
    // Perla liquida su nota en enero: tiene comisión. Rosa solo abona (su nota sigue abierta): no la tiene.
    const a = await nota('CM20', perlaId);
    const b = await nota('CM21', rosaId);
    await pagar(a.id, 10000, 'efectivo', '2026-01-11');
    await pagar(b.id, 3000, 'efectivo', '2026-01-12');
    await pagar(b.id, 2000, 'transferencia', '2026-01-13');
    const rep = await app((db) => reporteComisiones(db, DESDE, { hoy }));
    expect(rep.vendedoras.map((v) => v.vendedorId)).toEqual([perlaId]);
    expect(rep.vendedoras[0]!.comisionCentavos).toBe(1000);
    const lista = await app((db) => cobradoConNombreEnPeriodo(db, { desde: DESDE, hasta: HASTA }));
    const ids = rep.vendedoras.map((v) => v.vendedorId);
    expect(asociadosSinComision(lista, ids)).toEqual([
      {
        vendedorId: rosaId,
        vendedorNombre: 'Rosa Ejemplo',
        cobrado: { efectivoCentavos: 3000, transferenciaCentavos: 2000, otrosCentavos: 0 },
      },
    ]);
    // Filtro de asociado: con Perla no sale Rosa; con Rosa, solo ella.
    const soloPerla = await app((db) =>
      cobradoConNombreEnPeriodo(db, { desde: DESDE, hasta: HASTA, vendedorId: perlaId }),
    );
    expect(asociadosSinComision(soloPerla, ids)).toEqual([]);
    const soloRosa = await app((db) =>
      cobradoConNombreEnPeriodo(db, { desde: DESDE, hasta: HASTA, vendedorId: rosaId }),
    );
    expect(asociadosSinComision(soloRosa, ids).map((x) => x.vendedorId)).toEqual([rosaId]);
    // La comisión no cambia por mostrarla.
    expect((await app((db) => reporteComisiones(db, DESDE, { hoy }))).totalCentavos).toBe(rep.totalCentavos);
  });
});

describe('Resumen: desglose de Cobros', () => {
  it('Efectivo + Transferencia + Otros = Cobros (M-2), y Top asociados trae lo cobrado de cada uno', async () => {
    const a = await nota('CM12', perlaId);
    const b = await nota('CM13', perlaId);
    const c = await nota('CM14', perlaId);
    const d = await nota('CM15', rosaId);
    const e = await nota('CM16', rosaId);
    const f = await nota('CM17', rosaId);
    await nota('CM18', perlaId); // sin cobro: Perla vende más que Rosa y el orden del top no empata
    await pagar(a.id, 10000, 'efectivo', '2026-01-11');
    await agrupado({
      metodo: 'transferencia',
      fecha: '2026-01-13',
      montoCentavos: 13000, // 1000 de sobrante: Cobros lo cuenta, ninguna nota sí
      aplicaciones: [
        { pedidoId: b.id, montoCentavos: 7000 },
        { pedidoId: c.id, montoCentavos: 5000 },
      ],
    });
    await pagar(b.id, 1000, 'saldo_favor', '2026-01-14', { pagador: 'vendedor' });
    await pagar(d.id, 2500, 'otro', '2026-01-14');
    const anulado = await pagar(e.id, 3000, 'efectivo', '2026-01-15');
    await app((db) =>
      anularPago(db, { key: randomUUID(), adminId, pagoId: anulado.pagoId, motivo: 'Rechazado' }),
    );
    await pagar(f.id, 6000, 'efectivo', '2026-02-02');

    const r = await app((db) => resumenDePeriodo(db, { desde: DESDE, hasta: HASTA, hoy }));
    expect(r.cobrosPorMetodo).toEqual({
      efectivoCentavos: 10000,
      transferenciaCentavos: 13000,
      otrosCentavos: 2500,
    });
    const suma =
      r.cobrosPorMetodo.efectivoCentavos +
      r.cobrosPorMetodo.transferenciaCentavos +
      r.cobrosPorMetodo.otrosCentavos;
    expect(suma).toBe(r.cobrosCentavos);
    expect(r.cobrosCentavos).toBe(await m2Independiente());
    expect(r.cobrosCentavos).toBe(25500);

    // Top asociados sigue ordenado por ventas; lo cobrado va aparte, por id.
    expect(r.topVendedoras.map((v) => v.id)).toEqual([perlaId, rosaId]);
    expect(r.cobradoAsociados.get(perlaId)).toEqual({
      efectivoCentavos: 10000,
      transferenciaCentavos: 12000,
      otrosCentavos: 0,
    });
    expect(r.cobradoAsociados.get(rosaId)).toEqual({
      efectivoCentavos: 0,
      transferenciaCentavos: 0,
      otrosCentavos: 2500,
    });
  });
});
