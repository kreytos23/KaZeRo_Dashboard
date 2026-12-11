import { randomUUID } from 'node:crypto';
import { eq, sql } from 'drizzle-orm';
import { beforeEach, describe, expect, it } from 'vitest';
import { conDbUrl } from '@/db/pool';
import { comisionLinea, vPedidoItem } from '@/db/schema';
import { comisionCentavos } from '@/domain/comisiones';
import { numericACentavos } from '@/domain/dinero';
import { crearCliente } from '@/server/clientes/servicio';
import {
  anularPagoComision,
  cerrarCorteComisiones,
  registrarPagoComision,
} from '@/server/comisiones/servicio';
import { comisionesPendientes, cortesComisiones, reporteComisiones } from '@/server/comisiones/lecturas';
import { registrarPagoDePedido } from '@/server/pagos/servicio';
import { devolverPiezaDefectuosa } from '@/server/pedidos/devolucion';
import { crearPedido } from '@/server/pedidos/servicio';
import { altaPieza } from '@/server/piezas/servicio';
import { actualizarVendedor, crearVendedor } from '@/server/vendedores/servicio';
import { reiniciarConAdmin, urlApp, urlOwner } from './utilidades';

const app = <T>(fn: Parameters<typeof conDbUrl<T>>[1]) => conDbUrl(urlApp(), fn);
let adminId = '';
let perlaId = '';
let rosaId = '';
let clienteId = '';
let n = 0;

const datosPedido = (vendedorId: string) => ({
  key: randomUUID(),
  adminId,
  clienteId,
  vendedorId,
  cuentaTarjeta: false,
  descuentoManualCentavos: 0,
});

/** Pedido de una pieza liquidado con un solo cobro; `fecha` reescribe la fecha de cobro (el servicio no admite futuras). */
async function liquidado(precioCentavos: number, fecha: string, vendedorId = perlaId) {
  const codigo = `CM${String(++n).padStart(3, '0')}`;
  await app((db) =>
    altaPieza(db, {
      codigo,
      categoria: 'Aretes',
      descripcion: `Arete ${codigo}`,
      costoCentavos: 0,
      precioCentavos,
    }),
  );
  const p = await app((db) => crearPedido(db, { ...datosPedido(vendedorId), codigos: [codigo] }));
  await cobrar(p.id, precioCentavos, fecha);
  return { id: p.id, codigo };
}
async function cobrar(pedidoId: string, montoCentavos: number, fecha: string) {
  await app((db) =>
    registrarPagoDePedido(db, {
      key: randomUUID(),
      adminId,
      pedidoId,
      montoCentavos,
      metodo: 'efectivo',
      pagador: 'cliente',
    }),
  );
  // Solo con triggers apagados (rol dueño) se puede fechar un cobro en el futuro.
  await conDbUrl(urlOwner(), (db) =>
    db.transaction(async (tx) => {
      await tx.execute(sql`ALTER TABLE aplicacion_pago DISABLE TRIGGER USER`);
      await tx.execute(
        sql`UPDATE aplicacion_pago SET fecha = ${fecha}::date WHERE id = (SELECT id FROM aplicacion_pago WHERE pedido_id = ${pedidoId} ORDER BY created_at DESC LIMIT 1)`,
      );
      await tx.execute(sql`ALTER TABLE aplicacion_pago ENABLE TRIGGER USER`);
    }),
  );
}
const cerrar = (hasta: string, hoy: string, key = randomUUID()) =>
  app((db) => cerrarCorteComisiones(db, { key, adminId, hasta, hoy }));
/** `corteId` null = periodo en curso. */
const reporte = (corteId: string | null, hoy: string, vendedorId?: string) =>
  app((db) => reporteComisiones(db, corteId, { hoy, vendedorId }));
const pagar = (corteId: string, vendedorId: string, key = randomUUID()) =>
  app((db) => registrarPagoComision(db, { key, adminId, corteId, vendedorId, metodo: 'efectivo' }));
const anular = (pagoId: string, motivo = 'Se pagó dos veces', key = randomUUID()) =>
  app((db) => anularPagoComision(db, { key, adminId, pagoId, motivo }));
const perla = (rep: Awaited<ReturnType<typeof reporte>>) =>
  rep.vendedoras.find((v) => v.vendedorId === perlaId)!;
const lineasDe = (corteId: string) =>
  app((db) => db.select().from(comisionLinea).where(eq(comisionLinea.corteId, corteId)));

beforeEach(async () => {
  adminId = await reiniciarConAdmin();
  n = 0;
  perlaId = await app((db) =>
    crearVendedor(db, { nombre: 'Perla', tipo: 'revendedora', comisionPct: '18.00' }),
  );
  rosaId = await app((db) =>
    crearVendedor(db, { nombre: 'Rosa', tipo: 'revendedora', comisionPct: '10.00' }),
  );
  clienteId = await app((db) => crearCliente(db, { nombre: 'Clienta' }));
});

describe('comisiones por corte de fechas', () => {
  it('en curso: un pedido con abono parcial no aparece; al liquidarse entra con base, monto y % actual', async () => {
    await app((db) =>
      altaPieza(db, {
        codigo: 'CMX1',
        categoria: 'Aretes',
        descripcion: 'Arete',
        costoCentavos: 0,
        precioCentavos: 100000,
      }),
    );
    const p = await app((db) => crearPedido(db, { ...datosPedido(perlaId), codigos: ['CMX1'] }));
    await cobrar(p.id, 40000, '2026-10-10');
    expect((await reporte(null, '2026-11-20')).numPedidos).toBe(0);
    await cobrar(p.id, 60000, '2026-11-05');
    const r = await reporte(null, '2026-11-20');
    const v = perla(r);
    expect(v.pedidosDetalle).toMatchObject([
      {
        pedidoId: p.id,
        baseCentavos: 100000,
        montoCentavos: 18000,
        pct: '18.00',
        fechaLiquidacion: '2026-11-05',
        vendedorNombre: 'Perla',
        clienteNombre: 'Clienta',
      },
    ]);
    expect(v.estadoPago).toBe('estimado');
    // Sin cortes, el periodo en curso empieza en la liquidación más antigua y llega hasta hoy.
    expect(r).toMatchObject({
      cerrado: false,
      corteId: null,
      desde: '2026-11-05',
      hasta: '2026-11-20',
      nombre: '5 nov – 20 nov 2026',
      cerrable: true,
      motivoNoCerrable: null,
    });
  });

  it('un corte junta pedidos de octubre y noviembre; el monto de cada línea es base × % y el reporte lo repite', async () => {
    const oct = await liquidado(100000, '2026-10-20');
    const nov = await liquidado(50000, '2026-11-05');
    const rosa = await liquidado(80000, '2026-11-15', rosaId);
    const c = await cerrar('2026-11-30', '2026-12-01');
    expect(c).toMatchObject({
      desde: '2026-10-20',
      hasta: '2026-11-30',
      numPedidos: 3,
      totalCentavos: 35000,
    });
    const lineas = await lineasDe(c.corteId);
    expect(lineas.map((l) => l.pedidoId).sort()).toEqual([oct.id, nov.id, rosa.id].sort());
    for (const l of lineas)
      expect(numericACentavos(l.monto)).toBe(comisionCentavos(numericACentavos(l.base), l.pct));
    const r = await reporte(c.corteId, '2026-12-01');
    expect(r).toMatchObject({
      cerrado: true,
      corteId: c.corteId,
      desde: '2026-10-20',
      hasta: '2026-11-30',
      nombre: '20 oct – 30 nov 2026',
      totalCentavos: 35000,
      numPedidos: 3,
      cerrable: false,
    });
    expect(r.cerradoAt).toBeTruthy();
    expect(perla(r)).toMatchObject({
      comisionCentavos: 27000,
      pct: '18.00',
      estadoPago: 'pendiente',
      pedidos: 2,
    });
    expect(r.vendedoras.find((v) => v.vendedorId === rosaId)).toMatchObject({ comisionCentavos: 8000 });
  });

  it('«hasta» incluye ese día y deja fuera lo posterior, que queda para el periodo en curso', async () => {
    const a = await liquidado(100000, '2026-11-10');
    const b = await liquidado(60000, '2026-11-11');
    const c = await cerrar('2026-11-10', '2026-11-20');
    expect(c).toMatchObject({ numPedidos: 1, totalCentavos: 18000 });
    expect((await lineasDe(c.corteId)).map((l) => l.pedidoId)).toEqual([a.id]);
    const curso = await reporte(null, '2026-11-20');
    expect(curso).toMatchObject({ desde: '2026-11-11', hasta: '2026-11-20' });
    expect(perla(curso).pedidosDetalle.map((d) => d.pedidoId)).toEqual([b.id]);
  });

  it('el segundo corte empieza el día siguiente al primero', async () => {
    await liquidado(100000, '2026-10-20');
    const c1 = await cerrar('2026-11-30', '2026-12-01');
    expect((await reporte(null, '2026-12-08')).desde).toBe('2026-12-01');
    await liquidado(30000, '2026-12-03');
    const c2 = await cerrar('2026-12-05', '2026-12-08');
    expect(c2).toMatchObject({
      desde: '2026-12-01',
      hasta: '2026-12-05',
      numPedidos: 1,
      totalCentavos: 5400,
    });
    const filas = await app((db) =>
      db.execute<{ desde: string; hasta: string }>(
        sql`SELECT desde::text, hasta::text FROM corte_comision ORDER BY hasta`,
      ),
    );
    expect(filas.rows).toEqual([
      { desde: '2026-10-20', hasta: '2026-11-30' },
      { desde: '2026-12-01', hasta: '2026-12-05' },
    ]);
    expect(c1.corteId).not.toBe(c2.corteId);
  });

  it('% congelado: cambiar el % después del cierre no toca el corte cerrado; el periodo en curso estima con el nuevo', async () => {
    await liquidado(100000, '2026-11-05');
    const c = await cerrar('2026-11-30', '2026-12-01');
    await liquidado(120000, '2026-12-03'); // otro monto: el mismo día no parece un pago duplicado
    await app((db) =>
      actualizarVendedor(db, {
        id: perlaId,
        version: 1,
        adminId,
        motivo: 'Prueba',
        nombre: 'Perla',
        tipo: 'revendedora',
        comisionPct: '20.00',
        activo: true,
      }),
    );
    expect(perla(await reporte(c.corteId, '2026-12-05')).comisionCentavos).toBe(18000);
    expect(perla(await reporte(null, '2026-12-05')).comisionCentavos).toBe(24000);
  });

  it('C-4: un pedido atrasado (liquidado antes del periodo, después del corte) entra en el corte siguiente', async () => {
    await liquidado(100000, '2026-11-05');
    await cerrar('2026-11-30', '2026-12-01');
    const tarde = await liquidado(50000, '2026-11-29');
    const curso = await reporte(null, '2026-12-10');
    expect(curso.desde).toBe('2026-12-01');
    expect(perla(curso).pedidosDetalle.map((d) => d.pedidoId)).toEqual([tarde.id]);
    const c = await cerrar('2026-12-05', '2026-12-10');
    expect(c).toMatchObject({ desde: '2026-12-01', numPedidos: 1, totalCentavos: 9000 });
    expect((await lineasDe(c.corteId))[0]).toMatchObject({
      pedidoId: tarde.id,
      fechaLiquidacion: '2026-11-29',
    });
  });

  it('C-6: una devolución posterior no toca las líneas del corte ni reaparece en curso', async () => {
    const p = await liquidado(100000, '2026-11-05');
    const c = await cerrar('2026-11-30', '2026-12-01');
    const item = (await app((db) => db.select().from(vPedidoItem).where(eq(vPedidoItem.pedidoId, p.id))))[0]!;
    await app((db) =>
      devolverPiezaDefectuosa(db, {
        key: randomUUID(),
        adminId,
        pedidoId: p.id,
        itemId: item.id,
        motivo: 'Roto',
      }),
    );
    const dev = await app((db) =>
      db.execute(sql`SELECT count(*)::int AS n FROM devolucion WHERE pedido_item_id = ${item.id}`),
    );
    expect(dev.rows[0]!['n']).toBe(1);
    const cerrado = await reporte(c.corteId, '2026-12-05');
    expect(cerrado.totalCentavos).toBe(18000);
    expect(c.totalCentavos).toBe(18000);
    expect((await reporte(null, '2026-12-05')).numPedidos).toBe(0);
  });

  it('fechas: futura, anterior al inicio, inexistente, hoy permitido y sin pedidos (con la misma key repite el resultado)', async () => {
    await liquidado(100000, '2026-11-05');
    // Hasta una fecha futura: el servicio la rechaza con su mensaje (hoy simulado 1 dic).
    await expect(cerrar('2026-12-02', '2026-12-01')).rejects.toMatchObject({
      codigo: 'fecha_invalida',
      campo: 'hasta',
      message: 'El corte no puede terminar en el futuro.',
    });
    // El primer periodo empieza en la liquidación más antigua: antes de eso no se puede cortar.
    await expect(cerrar('2026-11-04', '2026-12-01')).rejects.toMatchObject({
      codigo: 'fecha_invalida',
      message: 'El corte no puede terminar antes del 05/11/2026.',
    });
    await expect(cerrar('2026-02-30', '2026-12-01')).rejects.toMatchObject({
      codigo: 'dato_invalido',
      campo: 'hasta',
    });
    expect(await app((db) => db.execute(sql`SELECT 1 FROM corte_comision`)).then((r) => r.rows)).toEqual([]);
    // Hoy sí se puede, y con la misma key se repite el resultado.
    const key = randomUUID();
    const a = await cerrar('2026-12-01', '2026-12-01', key);
    expect(a).toMatchObject({ desde: '2026-11-05', hasta: '2026-12-01', numPedidos: 1 });
    expect(await cerrar('2026-12-01', '2026-12-01', key)).toEqual(a);
    // Ya se cortó hoy: el siguiente periodo empieza mañana.
    await expect(cerrar('2026-12-01', '2026-12-01')).rejects.toMatchObject({
      codigo: 'fecha_invalida',
      message: 'Ya se cortó hasta hoy; el siguiente periodo empieza el 02/12/2026.',
    });
  });

  it('hasta anterior al inicio del periodo → mensaje con la fecha de inicio', async () => {
    await liquidado(100000, '2026-11-05');
    await cerrar('2026-11-30', '2026-12-05');
    await liquidado(50000, '2026-12-02');
    await expect(cerrar('2026-11-30', '2026-12-05')).rejects.toMatchObject({
      codigo: 'fecha_invalida',
      campo: 'hasta',
      message: 'El corte no puede terminar antes del 01/12/2026.',
    });
    await expect(cerrar('2026-12-01', '2026-12-05')).rejects.toMatchObject({
      codigo: 'sin_pedidos',
      message: 'No hay pedidos liquidados por comisionar hasta el 01/12/2026.',
    });
    expect(await cerrar('2026-12-02', '2026-12-05')).toMatchObject({ desde: '2026-12-01', numPedidos: 1 });
  });

  it('concurrencia: dos cierres a la vez hasta la misma fecha → uno gana y el otro choca, sin líneas duplicadas', async () => {
    await liquidado(100000, '2026-11-05');
    const r = await Promise.allSettled([
      cerrar('2026-11-30', '2026-12-01'),
      cerrar('2026-11-30', '2026-12-01'),
    ]);
    expect(r.filter((x) => x.status === 'fulfilled')).toHaveLength(1);
    const rechazo = r.find((x) => x.status === 'rejected') as PromiseRejectedResult;
    expect(rechazo.reason).toMatchObject({
      codigo: 'fecha_invalida',
      message: 'El corte no puede terminar antes del 01/12/2026.',
    });
    const cuenta = await app((db) =>
      db.execute(
        sql`SELECT (SELECT count(*) FROM comision_linea)::int AS lineas, (SELECT count(*) FROM corte_comision)::int AS cortes`,
      ),
    );
    expect(cuenta.rows[0]).toEqual({ lineas: 1, cortes: 1 });
  });

  it('carrera: dos pagos a la vez de la misma vendedora y corte (keys distintas) → uno OK y el otro ya_pagado', async () => {
    await liquidado(100000, '2026-11-05');
    const c = await cerrar('2026-11-30', '2026-12-01');
    const r = await Promise.allSettled([pagar(c.corteId, perlaId), pagar(c.corteId, perlaId)]);
    expect(r.filter((x) => x.status === 'fulfilled')).toHaveLength(1);
    const rechazo = r.find((x) => x.status === 'rejected') as PromiseRejectedResult;
    expect(rechazo.reason).toMatchObject({
      codigo: 'ya_pagado',
      message: 'La comisión de Perla del corte 5 nov – 30 nov 2026 ya está pagada.',
    });
    const cuenta = await app((db) =>
      db.execute(sql`SELECT count(*)::int AS n FROM pago_comision WHERE anulado_at IS NULL`),
    );
    expect(cuenta.rows[0]!['n']).toBe(1);
  });

  it('una vendedora sin pedidos en el corte queda sin comisión y no se le puede pagar', async () => {
    await liquidado(100000, '2026-10-05');
    const c = await cerrar('2026-10-31', '2026-11-01');
    const r = await reporte(c.corteId, '2026-11-01', rosaId);
    expect(r.vendedoras).toMatchObject([{ vendedorId: rosaId, estadoPago: 'sin_comision', pedidos: 0 }]);
    await expect(pagar(c.corteId, rosaId)).rejects.toMatchObject({
      codigo: 'sin_comision',
      message: 'Rosa no tiene comisión en el corte 5 oct – 31 oct 2026.',
    });
  });

  it('pago: registrar, doble envío, ya pagado, anular, anular otra vez y volver a pagar', async () => {
    await liquidado(100000, '2026-11-05');
    // El periodo en curso no tiene corte: no hay a qué pagar.
    await expect(pagar(randomUUID(), perlaId)).rejects.toMatchObject({
      codigo: 'no_encontrado',
      message: 'Ese corte no existe.',
    });
    const c = await cerrar('2026-11-30', '2026-12-01');
    const key = randomUUID();
    const p1 = await pagar(c.corteId, perlaId, key);
    expect(p1.montoCentavos).toBe(18000);
    expect(await pagar(c.corteId, perlaId, key)).toEqual(p1);
    await expect(pagar(c.corteId, perlaId)).rejects.toMatchObject({
      codigo: 'ya_pagado',
      message: 'La comisión de Perla del corte 5 nov – 30 nov 2026 ya está pagada.',
    });
    let v = perla(await reporte(c.corteId, '2026-12-01'));
    expect(v.estadoPago).toBe('pagado');
    expect(v.pago).toMatchObject({ id: p1.pagoId, metodo: 'efectivo', montoCentavos: 18000, nota: null });
    expect(await app((db) => comisionesPendientes(db, perlaId))).toEqual([]);
    await expect(anular(p1.pagoId, '   ')).rejects.toMatchObject({
      codigo: 'motivo_invalido',
      campo: 'motivo',
      message: 'Escribe por qué se deshace el pago (hasta 200 caracteres).',
    });
    expect(await anular(p1.pagoId)).toEqual({ ok: true });
    await expect(anular(p1.pagoId)).rejects.toMatchObject({
      codigo: 'pago_anulado',
      message: 'Ese pago ya estaba deshecho.',
    });
    v = perla(await reporte(c.corteId, '2026-12-01'));
    expect(v.estadoPago).toBe('pendiente');
    expect((await pagar(c.corteId, perlaId)).montoCentavos).toBe(18000);
    expect(perla(await reporte(c.corteId, '2026-12-01')).estadoPago).toBe('pagado');
  });

  it('pago: valida método, nota y fecha', async () => {
    await liquidado(100000, '2026-11-05');
    const c = await cerrar('2026-11-30', '2026-12-01');
    const base = { key: randomUUID(), adminId, corteId: c.corteId, vendedorId: perlaId };
    await expect(app((db) => registrarPagoComision(db, { ...base, metodo: 'cheque' }))).rejects.toMatchObject(
      { codigo: 'metodo_invalido', campo: 'metodo' },
    );
    await expect(
      app((db) => registrarPagoComision(db, { ...base, metodo: 'efectivo', nota: 'x'.repeat(201) })),
    ).rejects.toMatchObject({ campo: 'nota' });
    await expect(
      app((db) => registrarPagoComision(db, { ...base, metodo: 'efectivo', fecha: '2999-01-01' })),
    ).rejects.toMatchObject({ campo: 'fecha', message: 'La fecha no puede ser futura.' });
  });

  it('pedido de total 0 liquidado sin cobros entra con base 0 y monto 0', async () => {
    await app((db) =>
      altaPieza(db, {
        codigo: 'CMZ1',
        categoria: 'Aretes',
        descripcion: 'Arete',
        costoCentavos: 0,
        precioCentavos: 5000,
      }),
    );
    const p = await app((db) =>
      crearPedido(db, {
        ...datosPedido(perlaId),
        codigos: ['CMZ1'],
        descuentoManualCentavos: 5000,
        descuentoManualMotivo: 'Regalo',
      }),
    );
    expect(
      (await app((db) => db.execute(sql`SELECT estado FROM pedido WHERE id = ${p.id}`))).rows[0],
    ).toMatchObject({
      estado: 'liquidado',
    });
    const r = await reporte(null, '2999-01-01');
    expect(perla(r).pedidosDetalle).toMatchObject([{ pedidoId: p.id, baseCentavos: 0, montoCentavos: 0 }]);
  });

  it('comisionesPendientes lista el corte cerrado mientras no se pague y lo quita al pagar', async () => {
    await liquidado(100000, '2026-11-05');
    const c = await cerrar('2026-11-30', '2026-12-01');
    const esperado = [
      {
        corteId: c.corteId,
        desde: '2026-11-05',
        hasta: '2026-11-30',
        nombre: '5 nov – 30 nov 2026',
        vendedorId: perlaId,
        vendedorNombre: 'Perla',
        montoCentavos: 18000,
      },
    ];
    expect(await app((db) => comisionesPendientes(db, perlaId))).toEqual(esperado);
    expect(await app((db) => comisionesPendientes(db, rosaId))).toEqual([]);
    expect(await app((db) => comisionesPendientes(db))).toEqual(esperado);
    await pagar(c.corteId, perlaId);
    expect(await app((db) => comisionesPendientes(db, perlaId))).toEqual([]);
    expect(await app((db) => comisionesPendientes(db))).toEqual([]);
  });

  it('cortesComisiones: el periodo abierto y los cerrados del más nuevo al más viejo', async () => {
    await liquidado(100000, '2026-10-20');
    const c1 = await cerrar('2026-10-31', '2026-11-05');
    await liquidado(50000, '2026-11-08');
    const c2 = await cerrar('2026-11-10', '2026-11-12');
    const r = await app((db) => cortesComisiones(db, '2026-11-12'));
    expect(r.abierto).toEqual({ desde: '2026-11-11', hasta: '2026-11-12' });
    expect(r.cerrados.map(({ id, desde, hasta }) => ({ id, desde, hasta }))).toEqual([
      { id: c2.corteId, desde: '2026-11-01', hasta: '2026-11-10' },
      { id: c1.corteId, desde: '2026-10-20', hasta: '2026-10-31' },
    ]);
  });

  it('un corte que no existe → no_encontrado', async () => {
    await expect(reporte(randomUUID(), '2026-12-01')).rejects.toMatchObject({
      codigo: 'no_encontrado',
      message: 'Ese corte no existe.',
    });
  });
});
