import { and, eq, isNull, sql } from 'drizzle-orm';
import { pgConstraint } from '@/db/errors';
import type { Ejecutor } from '@/db/pool';
import { comisionLinea, corteComision, metodoPagoComision, pagoComision, vendedor } from '@/db/schema';
import { comisionCentavos, motivoNoCerrable, nombrePeriodo } from '@/domain/comisiones';
import { centavosANumeric, numericACentavos } from '@/domain/dinero';
import { fechaCorta, hoyMX, parsearFechaISO } from '@/domain/fechas';
import { ErrorNegocio, conErroresDeNegocio } from '@/server/errores';
import { conIdempotencia } from '@/server/idempotencia';
import { validarFecha } from '@/server/pedidos/servicio';
import { calcularPeriodoAbierto, consultaElegibles } from './lecturas';

/** Periodo del corte y nombre de la vendedora en una sola lectura (`nombre` nulo si la vendedora no existe). */
async function corteYVendedora(db: Ejecutor, corteId: string, vendedorId: string) {
  const [r] = await db
    .select({ desde: corteComision.desde, hasta: corteComision.hasta, nombre: vendedor.nombre })
    .from(corteComision)
    .leftJoin(vendedor, eq(vendedor.id, vendedorId))
    .where(eq(corteComision.id, corteId));
  return r;
}

const yaPagado = (nombre: string, c: { desde: string; hasta: string }) =>
  new ErrorNegocio(
    'ya_pagado',
    `La comisión de ${nombre} del corte ${nombrePeriodo(c.desde, c.hasta)} ya está pagada.`,
  );

/**
 * Cierra un corte «hasta» la fecha `hasta` (D-2, D-3): empieza el día siguiente al corte anterior y congela en
 * `comision_linea` los pedidos liquidados sin comisionar con fecha de liquidación ≤ `hasta` (los atrasados, de
 * antes del periodo, también). Un candado consultivo serializa los cierres; los pedidos van FOR UPDATE y
 * `comision_linea_pedido_uq` impide comisionar dos veces. `hoy` solo se pasa en pruebas.
 */
export async function cerrarCorteComisiones(
  db: Ejecutor,
  d: { key: string; adminId: string; hasta: string; hoy?: string },
): Promise<{ corteId: string; desde: string; hasta: string; numPedidos: number; totalCentavos: number }> {
  if (!parsearFechaISO(d.hasta)) throw new ErrorNegocio('dato_invalido', 'Elige una fecha válida.', 'hasta');
  return conErroresDeNegocio(() =>
    db.transaction((tx) =>
      conIdempotencia(
        tx,
        { key: d.key, adminId: d.adminId, operacion: 'cerrarCorteComisiones', payload: { hasta: d.hasta } },
        async () => {
          await tx.execute(sql`SELECT pg_advisory_xact_lock(hashtext('kz_cierre_comisiones'))`);
          const hoy = d.hoy ?? hoyMX();
          const { desde } = await calcularPeriodoAbierto(tx, hoy);
          const motivo = motivoNoCerrable({ desde, hasta: d.hasta, hoy });
          if (motivo) throw new ErrorNegocio('fecha_invalida', motivo, 'hasta');
          const filas = await consultaElegibles(tx, d.hasta, { bloquear: true });
          if (!filas.length)
            throw new ErrorNegocio(
              'sin_pedidos',
              `No hay pedidos liquidados por comisionar hasta el ${fechaCorta(d.hasta)}.`,
              'hasta',
            );
          const [corte] = await tx
            .insert(corteComision)
            .values({ desde, hasta: d.hasta, adminId: d.adminId })
            .returning({ id: corteComision.id });
          const lineas = filas.map((f) => ({
            corteId: corte!.id,
            vendedorId: f.vendedorId,
            pedidoId: f.pedidoId,
            fechaLiquidacion: f.fechaLiquidacion,
            base: f.total,
            pct: f.comisionPct,
            monto: centavosANumeric(comisionCentavos(numericACentavos(f.total), f.comisionPct)),
          }));
          await tx.insert(comisionLinea).values(lineas);
          return {
            corteId: corte!.id,
            desde,
            hasta: d.hasta,
            numPedidos: lineas.length,
            totalCentavos: lineas.reduce((s, l) => s + numericACentavos(l.monto), 0),
          };
        },
      ),
    ),
  );
}

/** Paga a la vendedora lo comisionado en el corte (monto calculado, no tecleado). Un pago vigente por vendedora y corte. */
export async function registrarPagoComision(
  db: Ejecutor,
  d: {
    key: string;
    adminId: string;
    corteId: string;
    vendedorId: string;
    fecha?: string;
    metodo: string;
    nota?: string;
  },
): Promise<{ pagoId: string; montoCentavos: number }> {
  const metodo = metodoPagoComision.enumValues.find((m) => m === d.metodo);
  if (!metodo) throw new ErrorNegocio('metodo_invalido', 'Elige un método de pago válido.', 'metodo');
  const nota = d.nota?.trim() || null;
  if (nota && nota.length > 200)
    throw new ErrorNegocio('nota_invalida', 'La nota admite hasta 200 caracteres.', 'nota');
  // Una fecha omitida se resuelve dentro de la transacción (hoy de esa llamada).
  const fechaPago = d.fecha?.trim() ? validarFecha(d.fecha) : null;
  const payload = { corteId: d.corteId, vendedorId: d.vendedorId, fecha: fechaPago, metodo, nota };
  return conErroresDeNegocio(() =>
    db.transaction((tx) =>
      conIdempotencia(
        tx,
        { key: d.key, adminId: d.adminId, operacion: 'registrarPagoComision', payload },
        async () => {
          const fecha = fechaPago ?? hoyMX();
          const corte = await corteYVendedora(tx, d.corteId, d.vendedorId);
          if (!corte) throw new ErrorNegocio('no_encontrado', 'Ese corte no existe.');
          if (!corte.nombre) throw new ErrorNegocio('no_encontrado', 'El asociado no existe.');
          const [suma] = await tx
            .select({ total: sql<string>`coalesce(sum(${comisionLinea.monto}), 0)::text` })
            .from(comisionLinea)
            .where(and(eq(comisionLinea.corteId, d.corteId), eq(comisionLinea.vendedorId, d.vendedorId)));
          const monto = numericACentavos(suma!.total);
          if (monto === 0)
            throw new ErrorNegocio(
              'sin_comision',
              `${corte.nombre} no tiene comisión en el corte ${nombrePeriodo(corte.desde, corte.hasta)}.`,
            );
          const [vigente] = await tx
            .select({ id: pagoComision.id })
            .from(pagoComision)
            .where(
              and(
                eq(pagoComision.corteId, d.corteId),
                eq(pagoComision.vendedorId, d.vendedorId),
                isNull(pagoComision.anuladoAt),
              ),
            );
          if (vigente) throw yaPagado(corte.nombre, corte);
          const [pago] = await tx
            .insert(pagoComision)
            .values({
              corteId: d.corteId,
              vendedorId: d.vendedorId,
              fecha,
              monto: centavosANumeric(monto),
              metodo,
              nota,
              adminId: d.adminId,
            })
            .returning({ id: pagoComision.id });
          return { pagoId: pago!.id, montoCentavos: monto };
        },
      ),
    ),
  ).catch(async (e: unknown) => {
    // Carrera de dos pagos simultáneos: el índice único vigente rechaza al segundo.
    if (pgConstraint(e) !== 'pago_comision_vigente_uq') throw e;
    const r = await corteYVendedora(db, d.corteId, d.vendedorId);
    if (!r?.nombre) throw e;
    throw yaPagado(r.nombre, r);
  });
}

/** Deshace un pago (solo cambia las columnas de anulación). Después se puede registrar otro. */
export async function anularPagoComision(
  db: Ejecutor,
  d: { key: string; adminId: string; pagoId: string; motivo: string },
): Promise<{ ok: true }> {
  const motivo = d.motivo?.trim() ?? '';
  if (!motivo || motivo.length > 200)
    throw new ErrorNegocio(
      'motivo_invalido',
      'Escribe por qué se deshace el pago (hasta 200 caracteres).',
      'motivo',
    );
  return conErroresDeNegocio(() =>
    db.transaction((tx) =>
      conIdempotencia(
        tx,
        {
          key: d.key,
          adminId: d.adminId,
          operacion: 'anularPagoComision',
          payload: { pagoId: d.pagoId, motivo },
        },
        async (): Promise<{ ok: true }> => {
          const [p] = await tx
            .select({ anuladoAt: pagoComision.anuladoAt })
            .from(pagoComision)
            .where(eq(pagoComision.id, d.pagoId))
            .for('update');
          if (!p) throw new ErrorNegocio('no_encontrado', 'El pago no existe.');
          if (p.anuladoAt) throw new ErrorNegocio('pago_anulado', 'Ese pago ya estaba deshecho.');
          await tx
            .update(pagoComision)
            .set({ anuladoAt: sql`now()`, anulacionMotivo: motivo, anuladoPor: d.adminId })
            .where(eq(pagoComision.id, d.pagoId));
          return { ok: true };
        },
      ),
    ),
  );
}
