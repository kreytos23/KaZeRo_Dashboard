import { randomUUID } from 'node:crypto';
import { eq } from 'drizzle-orm';
import { beforeEach, describe, expect, it } from 'vitest';
import { conDbUrl } from '@/db/pool';
import { vPedido } from '@/db/schema';
import { historialDeCambios } from '@/server/auditoria/servicio';
import { crearCliente } from '@/server/clientes/servicio';
import { registrarPagoDePedido } from '@/server/pagos/servicio';
import { actualizarNotasPedido, cancelarPedido, crearPedido } from '@/server/pedidos/servicio';
import { altaPieza } from '@/server/piezas/servicio';
import { crearVendedor } from '@/server/vendedores/servicio';
import { reiniciarConAdmin, urlApp } from './utilidades';

// Notas extras (2026-11-29): solo cambian `notas`, en cualquier estado, con versión y en el historial.
const app = <T>(fn: Parameters<typeof conDbUrl<T>>[1]) => conDbUrl(urlApp(), fn);
let adminId = '';
let ctx: { clienteId: string; vendedorId: string };

async function nota(codigo: string) {
  await app((db) =>
    altaPieza(db, {
      codigo,
      categoria: 'Pulseras',
      descripcion: `Pulsera ${codigo}`,
      costoCentavos: 0,
      precioCentavos: 10000,
    }),
  );
  return app((db) =>
    crearPedido(db, {
      key: randomUUID(),
      adminId,
      ...ctx,
      codigos: [codigo],
      cuentaTarjeta: false,
      descuentoManualCentavos: 0,
      notas: 'Original',
    }),
  );
}
const ficha = (id: string) =>
  app(async (db) => (await db.select().from(vPedido).where(eq(vPedido.id, id)))[0]!);
const notas = (pedidoId: string, version: number, texto: string) =>
  app((db) => actualizarNotasPedido(db, { key: randomUUID(), adminId, pedidoId, version, notas: texto }));

async function liquidada(codigo: string) {
  const p = await nota(codigo);
  await app((db) =>
    registrarPagoDePedido(db, {
      key: randomUUID(),
      adminId,
      pedidoId: p.id,
      montoCentavos: 10000,
      metodo: 'efectivo',
      pagador: 'cliente',
    }),
  );
  return p;
}

beforeEach(async () => {
  adminId = await reiniciarConAdmin();
  ctx = {
    vendedorId: await app((db) =>
      crearVendedor(db, { nombre: 'Asociado Notas', tipo: 'casa', comisionPct: '0.00' }),
    ),
    clienteId: await app((db) => crearCliente(db, { nombre: 'Clienta Notas' })),
  };
});

describe('actualizarNotasPedido', () => {
  it('en una nota liquidada cambia las notas y nada más; queda en el historial sin motivo', async () => {
    const p = await liquidada('NP01');
    const antes = await ficha(p.id);
    expect(antes.estado).toBe('liquidado');
    expect(await notas(p.id, antes.version, '  Entregar en caja de regalo  ')).toEqual({
      notas: 'Entregar en caja de regalo',
    });
    const despues = await ficha(p.id);
    expect(despues).toMatchObject({
      estado: 'liquidado',
      notas: 'Entregar en caja de regalo',
      total: antes.total,
      pagado: antes.pagado,
      saldo: antes.saldo,
      piezas: antes.piezas,
      version: antes.version + 1,
    });
    const h = await app((db) => historialDeCambios(db, 'pedido', p.id));
    expect(h[0]).toMatchObject({
      motivo: null,
      campos: [{ campo: 'notas', antes: 'Original', despues: 'Entregar en caja de regalo' }],
    });
  });

  it('en una nota abierta cambia las notas; el estado, el saldo y el total no cambian y la versión sube', async () => {
    const p = await nota('NP04');
    const antes = await ficha(p.id);
    expect(antes.estado).toBe('abierto');
    await notas(p.id, antes.version, 'Prefiere envoltura sencilla');
    const despues = await ficha(p.id);
    expect(despues).toMatchObject({
      estado: 'abierto',
      notas: 'Prefiere envoltura sencilla',
      total: antes.total,
      saldo: antes.saldo,
      pagado: antes.pagado,
      version: antes.version + 1,
    });
  });

  it('en una nota cancelada también; el estado y los montos no cambian', async () => {
    const p = await nota('NP02');
    const v = (await ficha(p.id)).version;
    await app((db) =>
      cancelarPedido(db, { key: randomUUID(), adminId, pedidoId: p.id, version: v, motivo: 'Se arrepintió' }),
    );
    const antes = await ficha(p.id);
    expect(antes.estado).toBe('cancelado');
    await notas(p.id, antes.version, 'Volverá en diciembre');
    expect(await ficha(p.id)).toMatchObject({
      estado: 'cancelado',
      notas: 'Volverá en diciembre',
      total: antes.total,
      pagado: antes.pagado,
      saldo: antes.saldo,
      cancelacionMotivo: 'Se arrepintió',
    });
    const h = await app((db) => historialDeCambios(db, 'pedido', p.id));
    expect(JSON.stringify(h[0])).toContain('Volverá en diciembre');
  });

  it('rechaza la versión vieja, más de 500 caracteres y un guardado sin cambios', async () => {
    const p = await liquidada('NP03');
    const { version } = await ficha(p.id);
    await notas(p.id, version, 'Primera');
    await expect(notas(p.id, version, 'Segunda')).rejects.toMatchObject({ codigo: 'conflicto' });
    await expect(notas(p.id, version + 1, 'x'.repeat(501))).rejects.toMatchObject({
      codigo: 'notas_invalidas',
      campo: 'notas',
    });
    await expect(notas(p.id, version + 1, 'Primera')).rejects.toMatchObject({ codigo: 'sin_cambios' });
    expect(await ficha(p.id)).toMatchObject({ notas: 'Primera', version: version + 1 });
  });
});
