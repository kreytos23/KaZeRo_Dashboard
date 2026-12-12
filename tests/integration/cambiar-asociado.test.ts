import { randomUUID } from 'node:crypto';
import { eq, sql } from 'drizzle-orm';
import { beforeEach, describe, expect, it } from 'vitest';
import { conDbUrl } from '@/db/pool';
import { vPedido } from '@/db/schema';
import { historialDeCambios } from '@/server/auditoria/servicio';
import { crearCliente } from '@/server/clientes/servicio';
import { reporteComisiones } from '@/server/comisiones/lecturas';
import { cerrarCorteComisiones } from '@/server/comisiones/servicio';
import { traducirErrorPg } from '@/server/errores';
import { registrarPagoAgrupado } from '@/server/pagos/agrupado';
import { registrarPagoDePedido } from '@/server/pagos/servicio';
import { cambiarAsociadoPedido, type DatosCambioAsociado } from '@/server/pedidos/cambiar-asociado';
import { cancelarPedido, crearPedido } from '@/server/pedidos/servicio';
import { entregarAVendedora } from '@/server/piezas/custodia';
import { altaPieza } from '@/server/piezas/servicio';
import { actualizarVendedor, crearVendedor, listarVendedores } from '@/server/vendedores/servicio';
import { reiniciarConAdmin, urlApp } from './utilidades';

// «Cambiar asociado» de una nota abierta o liquidada (0035: no si ya está en un corte de comisiones cerrado).
const app = <T>(fn: Parameters<typeof conDbUrl<T>>[1]) => conDbUrl(urlApp(), fn);
let adminId = '';
let clienteId = '';
let perlaId = '';
let rosaId = '';
let n = 0;

const ficha = (id: string) =>
  app(async (db) => (await db.select().from(vPedido).where(eq(vPedido.id, id)))[0]!);

/** Nota de una pieza ($100) de Perla con fecha pasada; `pagar` la liquida con un cobro de la clienta. */
async function nota(o: { pagar?: boolean } = {}) {
  const codigo = `CA${String(++n).padStart(3, '0')}`;
  await app((db) =>
    altaPieza(db, {
      codigo,
      categoria: 'Aretes',
      descripcion: `Arete ${codigo}`,
      costoCentavos: 0,
      precioCentavos: 10000,
    }),
  );
  const p = await app((db) =>
    crearPedido(db, {
      key: randomUUID(),
      adminId,
      clienteId,
      vendedorId: perlaId,
      fecha: '2026-01-10',
      codigos: [codigo],
      cuentaTarjeta: false,
      descuentoManualCentavos: 0,
    }),
  );
  if (o.pagar) await pagar(p.id, 10000, { fecha: '2026-01-10' });
  return { ...p, codigo };
}
const pagar = (
  pedidoId: string,
  montoCentavos: number,
  extra: Partial<Parameters<typeof registrarPagoDePedido>[1]> = {},
) =>
  app((db) =>
    registrarPagoDePedido(db, {
      key: randomUUID(),
      adminId,
      pedidoId,
      montoCentavos,
      metodo: 'efectivo',
      pagador: 'cliente',
      ...extra,
    }),
  );
async function cambiar(pedidoId: string, vendedorId: string, extra: Partial<DatosCambioAsociado> = {}) {
  const f = await ficha(pedidoId);
  return app((db) =>
    cambiarAsociadoPedido(db, {
      key: randomUUID(),
      adminId,
      pedidoId,
      version: f.version,
      vendedorId,
      motivo: 'Era de otra asociada',
      ...extra,
    }),
  );
}
const cerrarCorte = () =>
  app((db) =>
    cerrarCorteComisiones(db, { key: randomUUID(), adminId, hasta: '2026-01-31', hoy: '2026-10-28' }),
  );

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

describe('cambiarAsociadoPedido', () => {
  it('liquidada sin corte: cambia de asociado, queda en la bitácora con el motivo y el corte en curso la atribuye al nuevo', async () => {
    const p = await nota({ pagar: true });
    const antes = await ficha(p.id);
    expect(antes).toMatchObject({ estado: 'liquidado', vendedorId: perlaId });
    expect(await cambiar(p.id, rosaId, { motivo: '  Era de Rosa  ' })).toEqual({ vendedorId: rosaId });

    const despues = await ficha(p.id);
    expect(despues).toMatchObject({ estado: 'liquidado', vendedorId: rosaId, version: antes.version + 1 });
    const h = await app((db) => historialDeCambios(db, 'pedido', p.id));
    expect(h[0]).toMatchObject({ motivo: 'Era de Rosa' });
    expect(h[0]!.campos).toEqual([{ campo: 'vendedor', antes: 'Perla', despues: 'Rosa' }]);

    const curso = await app((db) => reporteComisiones(db, null, { hoy: '2026-10-28' }));
    const de = (id: string) => curso.vendedoras.find((v) => v.vendedorId === id);
    expect(de(rosaId)?.pedidosDetalle.map((d) => d.pedidoId)).toEqual([p.id]);
    expect(de(perlaId)).toBeUndefined();
  });

  it('abierta: cambia de asociado y sigue abierta con sus piezas apartadas', async () => {
    const p = await nota();
    await cambiar(p.id, rosaId);
    expect(await ficha(p.id)).toMatchObject({ estado: 'abierto', vendedorId: rosaId });
  });

  it('abierta con una pieza en custodia de otra asociada: rechaza en vendedorId; con custodia del nuevo, pasa', async () => {
    const codigo = 'CAC01';
    await app((db) =>
      altaPieza(db, {
        codigo,
        categoria: 'Aretes',
        descripcion: 'Arete',
        costoCentavos: 0,
        precioCentavos: 10000,
      }),
    );
    await app((db) => entregarAVendedora(db, { adminId, vendedorId: perlaId, codigos: [codigo] }));
    const p = await app((db) =>
      crearPedido(db, {
        key: randomUUID(),
        adminId,
        clienteId,
        vendedorId: perlaId,
        codigos: [codigo],
        cuentaTarjeta: false,
        descuentoManualCentavos: 0,
      }),
    );
    await expect(cambiar(p.id, rosaId)).rejects.toMatchObject({
      codigo: 'pieza_de_otra_vendedora',
      campo: 'vendedorId',
    });
    expect(await ficha(p.id)).toMatchObject({ vendedorId: perlaId });
  });

  it('en un corte de comisiones cerrado: error claro y la BD también lo rechaza', async () => {
    const p = await nota({ pagar: true });
    await cerrarCorte();
    await expect(cambiar(p.id, rosaId)).rejects.toMatchObject({
      codigo: 'pedido_vendedor_comisionado',
      campo: 'vendedorId',
    });
    expect(await ficha(p.id)).toMatchObject({ vendedorId: perlaId });
    const e = await app((db) =>
      db.execute(sql`UPDATE pedido SET vendedor_id = ${rosaId} WHERE id = ${p.id}`),
    ).then(
      () => null,
      (err: unknown) => err,
    );
    expect(traducirErrorPg(e)?.codigo).toBe('pedido_vendedor_comisionado');
  });

  it('con un pago agrupado del asociado actual: pedido_vendedor_con_pagos', async () => {
    const p = await nota();
    await app((db) =>
      registrarPagoAgrupado(db, {
        key: randomUUID(),
        adminId,
        vendedorId: perlaId,
        metodo: 'transferencia',
        confirmarDuplicado: true,
        montoCentavos: 5000,
        aplicaciones: [{ pedidoId: p.id, montoCentavos: 5000 }],
      }),
    );
    await expect(cambiar(p.id, rosaId)).rejects.toMatchObject({
      codigo: 'pedido_vendedor_con_pagos',
      campo: 'vendedorId',
    });
    expect(await ficha(p.id)).toMatchObject({ vendedorId: perlaId });
  });

  it('cancelada: error', async () => {
    const p = await nota();
    const f = await ficha(p.id);
    await app((db) =>
      cancelarPedido(db, {
        key: randomUUID(),
        adminId,
        pedidoId: p.id,
        version: f.version,
        motivo: 'No lo quiso',
      }),
    );
    await expect(cambiar(p.id, rosaId)).rejects.toMatchObject({ codigo: 'pedido_cancelado' });
  });

  it('idempotente: la misma llave dos veces es un solo cambio', async () => {
    const p = await nota({ pagar: true });
    const f = await ficha(p.id);
    const key = randomUUID();
    const datos = {
      key,
      adminId,
      pedidoId: p.id,
      version: f.version,
      vendedorId: rosaId,
      motivo: 'Era de Rosa',
    };
    const a = await app((db) => cambiarAsociadoPedido(db, datos));
    const b = await app((db) => cambiarAsociadoPedido(db, datos));
    expect(b).toEqual(a);
    expect((await ficha(p.id)).version).toBe(f.version + 1);
    const h = await app((db) => historialDeCambios(db, 'pedido', p.id));
    expect(h.filter((x) => x.motivo === 'Era de Rosa')).toHaveLength(1);
  });

  it('versión vieja: conflicto', async () => {
    const p = await nota();
    const f = await ficha(p.id);
    await cambiar(p.id, rosaId);
    await expect(cambiar(p.id, perlaId, { version: f.version })).rejects.toMatchObject({
      codigo: 'conflicto',
    });
  });

  it('mismo asociado, asociado inactivo y motivo vacío o largo: error en su campo', async () => {
    const p = await nota();
    await expect(cambiar(p.id, perlaId)).rejects.toMatchObject({
      message: 'Ya es de ese asociado.',
      campo: 'vendedorId',
    });
    await expect(cambiar(p.id, rosaId, { motivo: '   ' })).rejects.toMatchObject({ campo: 'motivo' });
    await expect(cambiar(p.id, rosaId, { motivo: 'x'.repeat(201) })).rejects.toMatchObject({
      campo: 'motivo',
    });
    const [rosa] = (await app((db) => listarVendedores(db))).filter((v) => v.id === rosaId);
    await app((db) =>
      actualizarVendedor(db, {
        id: rosaId,
        version: rosa!.version,
        adminId,
        nombre: rosa!.nombre,
        tipo: rosa!.tipo,
        comisionPct: rosa!.comisionPct,
        activo: false,
        motivo: 'Ya no trabaja',
      }),
    );
    await expect(cambiar(p.id, rosaId)).rejects.toMatchObject({
      codigo: 'vendedor_inactivo',
      campo: 'vendedorId',
    });
    expect(await ficha(p.id)).toMatchObject({ vendedorId: perlaId });
  });
});
