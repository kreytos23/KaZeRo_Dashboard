import { randomUUID } from 'node:crypto';
import { sql } from 'drizzle-orm';
import { beforeEach, describe, expect, it } from 'vitest';
import {
  aplicarVentasAnteriores,
  MOTIVO_VENTA_ANTERIOR,
  NOTA_DEFECTO,
  simularVentasAnteriores,
} from '../../scripts/importar-ventas-anteriores/bd';
import type { FilaVentaAnterior } from '../../scripts/importar-ventas-anteriores/leer';
import { textoMovimiento } from '@/app/panel/inventario/etiquetas';
import { conDbUrl, type Db } from '@/db/pool';
import { pgConstraint } from '@/db/errors';
import { EMAIL_ADMIN_MIGRACION } from '@/server/auth/admin-migracion';
import { construirIndice } from '@/server/busqueda/indice';
import { crearCliente } from '@/server/clientes/servicio';
import { crearExhibidor, enviarPiezas } from '@/server/exhibidores/servicio';
import { crearPedido } from '@/server/pedidos/servicio';
import { entregarAVendedora } from '@/server/piezas/custodia';
import {
  altaPieza,
  cambiarEstado,
  deshacerUltimoCambio,
  historial,
  obtenerPiezaPorCodigo,
} from '@/server/piezas/servicio';
import { crearVendedor } from '@/server/vendedores/servicio';
import { reiniciarConAdmin, urlApp, urlOwner } from './utilidades';

// Datos SINTÉTICOS: ningún código del Excel real.
const app = <T>(fn: Parameters<typeof conDbUrl<T>>[1]) => conDbUrl(urlApp(), fn);
const owner = <T>(fn: Parameters<typeof conDbUrl<T>>[1]) => conDbUrl(urlOwner(), fn);
const ficha = (codigo: string) => app((db) => obtenerPiezaPorCodigo(db, codigo)).then((f) => f!);
let n = 1;
const fila = (codigo: string, estado: string): FilaVentaAnterior => ({ fila: ++n, codigo, estado });

// VA01/VA02 en Kazero; VA03 en exhibidor, VA04 con asociado y VA05 apartada no se tocan; ZZ99 no existe.
const filas = () => [
  fila('VA01', 'Vendido'),
  fila('VA02', ' defecto '),
  fila('VA03', 'Vendido'),
  fila('VA04', 'Vendido'),
  fila('VA05', 'Defecto'),
  fila('ZZ99', 'Vendido'),
];

async function capturar(fn: () => Promise<unknown>) {
  try {
    await fn();
    return null;
  } catch (e) {
    return e;
  }
}
const estados = async () =>
  (
    await owner((db) =>
      db.execute<{ codigo: string; estado: string; precio: string; costo: string }>(
        sql`SELECT codigo, estado::text AS estado, precio::text AS precio, costo::text AS costo FROM pieza ORDER BY codigo`,
      ),
    )
  ).rows;
const contarMovimientos = async () =>
  Number(
    (await owner((db) => db.execute<{ n: string }>(sql`SELECT count(*)::text AS n FROM movimiento_pieza`)))
      .rows[0]!.n,
  );

let adminId = '';
beforeEach(async () => {
  adminId = await reiniciarConAdmin();
  for (const codigo of ['VA01', 'VA02', 'VA03', 'VA04', 'VA05'])
    await app((db) =>
      altaPieza(db, {
        codigo,
        categoria: 'Anillos',
        descripcion: `Anillo ${codigo}`,
        costoCentavos: 5000,
        precioCentavos: 14900,
      }),
    );
  const vendedorId = await app((db) =>
    crearVendedor(db, { nombre: 'Perla Ejemplo', tipo: 'revendedora', comisionPct: '10.00' }),
  );
  const exhibidorId = await app((db) =>
    crearExhibidor(db, { vendedorId, nombre: 'Exh Prueba', fechaEnvio: '2026-10-11' }),
  );
  await app((db) => enviarPiezas(db, { exhibidorId, codigos: ['VA03'] }));
  await app((db) => entregarAVendedora(db, { adminId, vendedorId, codigos: ['VA04'] }));
  const clienteId = await app((db) => crearCliente(db, { nombre: 'Clienta Sintética' }));
  await app((db) =>
    crearPedido(db, {
      key: randomUUID(),
      adminId,
      clienteId,
      vendedorId,
      codigos: ['VA05'],
      cuentaTarjeta: true,
      descuentoManualCentavos: 0,
    }),
  );
});

describe('importación de ventas anteriores', () => {
  it('simular no escribe y clasifica cada código', async () => {
    const antes = await estados();
    const p = await simularVentasAnteriores(urlOwner(), filas());
    expect(p.aVendida.map((x) => x.codigo)).toEqual(['VA01']);
    expect(p.aDefecto.map((x) => x.codigo)).toEqual(['VA02']);
    expect(p.noDisponible).toEqual([
      { codigo: 'VA03', detalle: 'en_exhibidor' },
      { codigo: 'VA04', detalle: 'disponible, con asociado' },
      { codigo: 'VA05', detalle: 'apartada' },
    ]);
    expect(p.noExiste).toEqual(['ZZ99']);
    expect(p.errores).toEqual([]);
    expect(await estados()).toEqual(antes);
  });

  it('aplicar: disponible → vendida con su movimiento y motivo, sin tocar precio ni costo; defecto por cambiarEstado', async () => {
    const plan = await simularVentasAnteriores(urlOwner(), filas());
    const v1 = (await ficha('VA01')).version;
    const r = await aplicarVentasAnteriores(urlOwner(), filas(), {
      modo: 'aplicar',
      hashEsperado: plan.hash,
    });
    expect(r).toMatchObject({ vendidas: 1, defectos: 1 });
    expect(await estados()).toEqual([
      { codigo: 'VA01', estado: 'vendida', precio: '149.00', costo: '50.00' },
      { codigo: 'VA02', estado: 'defecto', precio: '149.00', costo: '50.00' },
      { codigo: 'VA03', estado: 'en_exhibidor', precio: '149.00', costo: '50.00' },
      { codigo: 'VA04', estado: 'disponible', precio: '149.00', costo: '50.00' },
      { codigo: 'VA05', estado: 'apartada', precio: '149.00', costo: '50.00' },
    ]);
    const va01 = await ficha('VA01');
    expect(va01.version).toBe(v1 + 1);
    expect(va01.ubicacion).toBe('fuera');
    const [venta] = await app((db) => historial(db, va01.id));
    expect(venta).toMatchObject({
      tipo: 'venta_anterior',
      deEstado: 'disponible',
      aEstado: 'vendida',
      nota: MOTIVO_VENTA_ANTERIOR,
      pedidoFolio: null,
      exhibidorId: null,
      adminEmail: EMAIL_ADMIN_MIGRACION,
    });
    expect(textoMovimiento(venta!)).toBe('Venta anterior al sistema (antes de KZR-100)');
    const [defecto] = await app(async (db) => historial(db, (await ficha('VA02')).id));
    expect(defecto).toMatchObject({
      tipo: 'cambio_estado',
      deEstado: 'disponible',
      aEstado: 'defecto',
      nota: NOTA_DEFECTO,
    });
    // El buscador la sigue encontrando, ya como vendida.
    const indice = await app((db) => construirIndice(db));
    expect(indice.piezas.find((p) => p[1] === 'VA01')?.[3]).toBe('vendida');
  });

  it('la marca y el motivo no quedan en la conexión tras el commit', async () => {
    // Un solo pool: las consultas en serie reutilizan la misma conexión (se comprueba con el pid).
    const r = await owner(async (db) => {
      const pid = () => db.execute<{ pid: number }>(sql`SELECT pg_backend_pid() AS pid`);
      let pidTx = 0;
      await db.transaction(async (tx) => {
        await tx.execute(
          sql`SELECT set_config('kazero.venta_anterior', 'si', true), set_config('kazero.motivo', 'Venta anterior', true)`,
        );
        pidTx = (await tx.execute<{ pid: number }>(sql`SELECT pg_backend_pid() AS pid`)).rows[0]!.pid;
      });
      const despues = await db.execute<{ m: string | null; t: string | null }>(
        sql`SELECT current_setting('kazero.venta_anterior', true) AS m, current_setting('kazero.motivo', true) AS t`,
      );
      return { pidTx, pidDespues: (await pid()).rows[0]!.pid, fila: despues.rows[0]! };
    });
    expect(r.pidDespues).toBe(r.pidTx);
    expect(r.fila.m ?? '').toBe('');
    expect(r.fila.t ?? '').toBe('');
  });

  it('una segunda corrida no cambia nada: lo hecho queda como «ya estaba»', async () => {
    const plan = await simularVentasAnteriores(urlOwner(), filas());
    await aplicarVentasAnteriores(urlOwner(), filas(), { modo: 'aplicar', hashEsperado: plan.hash });
    const movs = await contarMovimientos();
    const antes = await estados();
    const otra = await simularVentasAnteriores(urlOwner(), filas());
    expect(otra).toMatchObject({ aVendida: [], aDefecto: [] });
    expect(otra.yaEstaba).toEqual([
      { codigo: 'VA01', estado: 'vendida' },
      { codigo: 'VA02', estado: 'defecto' },
    ]);
    const r = await aplicarVentasAnteriores(urlOwner(), filas(), {
      modo: 'aplicar',
      hashEsperado: otra.hash,
    });
    expect(r).toMatchObject({ vendidas: 0, defectos: 0 });
    expect(await contarMovimientos()).toBe(movs);
    expect(await estados()).toEqual(antes);
  });

  it('el ensayo no deja cambios', async () => {
    const antes = await estados();
    const movs = await contarMovimientos();
    const r = await aplicarVentasAnteriores(urlOwner(), filas(), { modo: 'ensayo' });
    expect(r).toMatchObject({ vendidas: 1, defectos: 1 });
    expect(await estados()).toEqual(antes);
    expect(await contarMovimientos()).toBe(movs);
  });

  it('con otro hash o con errores no escribe', async () => {
    const antes = await estados();
    await expect(
      aplicarVentasAnteriores(urlOwner(), filas(), { modo: 'aplicar', hashEsperado: 'otro' }),
    ).rejects.toThrow(/plan cambió/);
    await expect(
      aplicarVentasAnteriores(urlOwner(), [...filas(), fila('VA09', 'Regalo')], { modo: 'aplicar' }),
    ).rejects.toThrow(/errores/);
    expect(await estados()).toEqual(antes);
  });

  it('una pieza vendida antes del sistema no se deshace ni se «devuelve» desde el panel', async () => {
    const plan = await simularVentasAnteriores(urlOwner(), filas());
    await aplicarVentasAnteriores(urlOwner(), filas(), { modo: 'aplicar', hashEsperado: plan.hash });
    const p = await ficha('VA01');
    await expect(
      app((db) => deshacerUltimoCambio(db, { piezaId: p.id, version: p.version, adminId, motivo: 'Error' })),
    ).rejects.toMatchObject({ codigo: 'correccion_no_disponible' });
    await expect(
      app((db) => cambiarEstado(db, { piezaId: p.id, version: p.version, aEstado: 'defecto', adminId })),
    ).rejects.toMatchObject({ codigo: 'pieza_transicion' });
    // La regla de devolución (vendida → defecto) pide que el último movimiento sea una venta con nota KZR.
    const e = await capturar(() =>
      owner((db) => db.execute(sql`UPDATE pieza SET estado = 'defecto' WHERE codigo = 'VA01'`)),
    );
    expect(pgConstraint(e)).toBe('pieza_transicion');
  });
});

describe('trigger: disponible → vendida solo con la marca, el motivo y el rol dueño', () => {
  const vender =
    (marca: boolean, motivo: string, codigo = 'VA01') =>
    (db: Db) =>
      db.transaction(async (tx) => {
        await tx.execute(
          sql`SELECT set_config('kazero.venta_anterior', ${marca ? 'si' : ''}, true), set_config('kazero.motivo', ${motivo}, true)`,
        );
        await tx.execute(sql`UPDATE pieza SET estado = 'vendida' WHERE codigo = ${codigo}`);
      });

  it('la app no puede, ni fijando la marca y el motivo', async () => {
    expect(pgConstraint(await capturar(() => app(vender(false, ''))))).toBe('pieza_transicion');
    expect(pgConstraint(await capturar(() => app(vender(true, 'Venta anterior'))))).toBe('pieza_transicion');
    expect((await ficha('VA01')).estado).toBe('disponible');
  });

  it('el dueño sin marca, o con marca y sin motivo, tampoco', async () => {
    expect(pgConstraint(await capturar(() => owner(vender(false, 'Venta anterior'))))).toBe(
      'pieza_transicion',
    );
    expect(pgConstraint(await capturar(() => owner(vender(true, '  '))))).toBe('pieza_transicion');
    expect((await ficha('VA01')).estado).toBe('disponible');
  });

  it('con custodia de un asociado no pasa aunque haya marca', async () => {
    const e = await capturar(() =>
      owner((db) =>
        db.transaction(async (tx) => {
          await tx.execute(
            sql`SELECT set_config('kazero.venta_anterior', 'si', true), set_config('kazero.motivo', 'Venta anterior', true)`,
          );
          await tx.execute(
            sql`UPDATE pieza SET estado = 'vendida', vendedor_custodia_id = NULL WHERE codigo = 'VA04'`,
          );
        }),
      ),
    );
    expect(pgConstraint(e)).toBe('pieza_transicion');
  });

  it('el movimiento venta_anterior también pide la autorización y una nota', async () => {
    const intento = (nota: string | null, quitarMarca: boolean) =>
      capturar(() =>
        owner((db) =>
          db.transaction(async (tx) => {
            const r = await tx.execute<{ id: string }>(
              sql`SELECT id::text AS id FROM pieza WHERE codigo = 'VA01'`,
            );
            const id = r.rows[0]!.id;
            await tx.execute(
              sql`SELECT set_config('kazero.venta_anterior', 'si', true), set_config('kazero.motivo', 'Venta anterior', true)`,
            );
            await tx.execute(sql`UPDATE pieza SET estado = 'vendida' WHERE id = ${id}::uuid`);
            if (quitarMarca) await tx.execute(sql`SELECT set_config('kazero.venta_anterior', '', true)`);
            await tx.execute(sql`
              INSERT INTO movimiento_pieza (pieza_id, tipo, de_estado, a_estado, nota)
              VALUES (${id}::uuid, 'venta_anterior', 'disponible', 'vendida', ${nota})`);
          }),
        ),
      );
    expect(pgConstraint(await intento('Venta anterior', true))).toBe('movimiento_coherente');
    expect(pgConstraint(await intento(null, false))).toBe('movimiento_coherente');
    expect(await intento('Venta anterior', false)).toBeNull();
  });
  it('la app no fabrica un movimiento venta_anterior: pieza vendida a mano, con marca y motivo', async () => {
    // disponible → apartada → vendida con UPDATE directo y sin movimientos (kz_transicion_pieza_permitida lo permite);
    // la marca y el motivo no bastan: kazero_app no tiene los privilegios del dueño (kz_venta_anterior_autorizada).
    const e = await capturar(() =>
      app((db) =>
        db.transaction(async (tx) => {
          const r = await tx.execute<{ id: string }>(
            sql`SELECT id::text AS id FROM pieza WHERE codigo = 'VA01'`,
          );
          const id = r.rows[0]!.id;
          await tx.execute(sql`UPDATE pieza SET estado = 'apartada' WHERE id = ${id}::uuid`);
          await tx.execute(sql`UPDATE pieza SET estado = 'vendida' WHERE id = ${id}::uuid`);
          await tx.execute(
            sql`SELECT set_config('kazero.venta_anterior', 'si', true), set_config('kazero.motivo', 'Venta anterior', true)`,
          );
          await tx.execute(sql`
            INSERT INTO movimiento_pieza (pieza_id, tipo, de_estado, a_estado, nota)
            VALUES (${id}::uuid, 'venta_anterior', 'disponible', 'vendida', 'Venta anterior')`);
        }),
      ),
    );
    expect(pgConstraint(e)).toBe('movimiento_coherente');
    expect((await ficha('VA01')).estado).toBe('disponible');
  });
});
