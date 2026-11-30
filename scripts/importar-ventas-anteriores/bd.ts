/**
 * Lectura y escritura de las ventas anteriores. Todo en una transacción; ensayo = ROLLBACK.
 * - Vendido: UPDATE a vendida + movimiento 'venta_anterior', con la marca kazero.venta_anterior y el motivo que
 *   exige el trigger (0032). Precio y costo no se tocan.
 * - Defecto: el camino del panel (cambiarEstado), con su nota.
 */
import { sql } from 'drizzle-orm';
import { conDbUrl, type Ejecutor } from '../../src/db/pool';
import { movimientoPieza } from '../../src/db/schema';
import { fijarContextoAuditoria } from '../../src/server/auditoria/servicio';
import { cambiarEstado } from '../../src/server/piezas/servicio';
import { asegurarAdminMigracion } from '../migrar-excel/aplicar';
import type { FilaVentaAnterior } from './leer';
import { codigosDelExcel, planificarVentasAnteriores, type PiezaBd, type PlanVentas } from './planificar';

export const MOTIVO_VENTA_ANTERIOR = 'Venta anterior al sistema (Excel de piezas vendidas, 2026-11)';
export const NOTA_DEFECTO = 'Defecto reportado al cargar el inventario anterior';

export interface ResultadoVentas {
  plan: PlanVentas;
  vendidas: number;
  defectos: number;
}

export class ErrorPlanVentas extends Error {
  override name = 'ErrorPlanVentas';
  constructor(
    mensaje: string,
    readonly plan: PlanVentas,
  ) {
    super(mensaje);
  }
}
class Ensayo extends Error {
  constructor(readonly resultado: ResultadoVentas) {
    super('ensayo');
  }
}

/** Una consulta para todas las piezas del Excel (sin N+1). */
async function leerPiezas(tx: Ejecutor, codigos: readonly string[], bloquear: boolean): Promise<PiezaBd[]> {
  if (!codigos.length) return [];
  const r = await tx.execute(sql`
    SELECT id::text AS id, codigo, estado::text AS estado, exhibidor_id IS NOT NULL AS "enExhibidor",
           vendedor_custodia_id IS NOT NULL AS "conAsociado", version
    FROM pieza WHERE codigo IN (${sql.join(
      codigos.map((c) => sql`${c}`),
      sql`, `,
    )})
    ORDER BY codigo ${bloquear ? sql`FOR UPDATE` : sql``}`);
  return r.rows as unknown as PiezaBd[];
}

async function planDesdeBd(tx: Ejecutor, filas: readonly FilaVentaAnterior[], bloquear: boolean) {
  return planificarVentasAnteriores(filas, await leerPiezas(tx, codigosDelExcel(filas), bloquear));
}

export function simularVentasAnteriores(
  url: string,
  filas: readonly FilaVentaAnterior[],
): Promise<PlanVentas> {
  return conDbUrl(url, (db) =>
    db.transaction(async (tx) => {
      await tx.execute(sql`SET TRANSACTION READ ONLY`);
      return planDesdeBd(tx, filas, false);
    }),
  );
}

async function marcarVendidas(tx: Ejecutor, plan: PlanVentas, adminId: string) {
  if (!plan.aVendida.length) return;
  const ids = plan.aVendida.map((v) => v.piezaId);
  // La marca vale solo para estos dos enunciados: se fija justo antes y se borra justo después.
  await tx.execute(sql`SELECT set_config('kazero.venta_anterior', 'si', true)`);
  const r = await tx.execute(sql`
    UPDATE pieza SET estado = 'vendida', version = version + 1
    WHERE id IN (${sql.join(
      ids.map((id) => sql`${id}::uuid`),
      sql`, `,
    )})
      AND estado = 'disponible' AND exhibidor_id IS NULL AND vendedor_custodia_id IS NULL
    RETURNING id`);
  if (r.rows.length !== ids.length) throw new Error('No se pudieron marcar todas las vendidas: ROLLBACK.');
  await tx.insert(movimientoPieza).values(
    ids.map((piezaId) => ({
      piezaId,
      tipo: 'venta_anterior' as const,
      deEstado: 'disponible' as const,
      aEstado: 'vendida' as const,
      nota: MOTIVO_VENTA_ANTERIOR,
      adminId,
    })),
  );
  await tx.execute(sql`SELECT set_config('kazero.venta_anterior', '', true)`);
}

export async function aplicarVentasAnteriores(
  url: string,
  filas: readonly FilaVentaAnterior[],
  o: { modo: 'ensayo' | 'aplicar'; hashEsperado?: string },
): Promise<ResultadoVentas> {
  try {
    return await conDbUrl(url, (db) =>
      db.transaction(async (tx) => {
        await tx.execute(sql`SET LOCAL lock_timeout = '5s'`);
        await tx.execute(sql`SET LOCAL statement_timeout = '120s'`);
        // Bloquea las piezas del Excel: nadie las aparta, envía ni entrega mientras se importa.
        const plan = await planDesdeBd(tx, filas, true);
        if (plan.errores.length)
          throw new ErrorPlanVentas(`El plan tiene ${plan.errores.length} errores.`, plan);
        if (o.hashEsperado !== undefined && plan.hash !== o.hashEsperado)
          throw new ErrorPlanVentas(
            `El plan cambió (esperado ${o.hashEsperado}, calculado ${plan.hash}).`,
            plan,
          );
        const adminId = await asegurarAdminMigracion(tx);
        await fijarContextoAuditoria(tx, { adminId, motivo: MOTIVO_VENTA_ANTERIOR });
        await marcarVendidas(tx, plan, adminId);
        for (const d of plan.aDefecto)
          await cambiarEstado(tx, {
            piezaId: d.piezaId,
            version: d.version,
            aEstado: 'defecto',
            nota: NOTA_DEFECTO,
            adminId,
          });
        // Verificación dentro de la transacción: tras escribir, no queda nada por hacer y lo hecho pasó a «ya estaba».
        const despues = await planDesdeBd(tx, filas, false);
        const hechas = plan.aVendida.length + plan.aDefecto.length;
        if (
          despues.aVendida.length ||
          despues.aDefecto.length ||
          despues.yaEstaba.length !== plan.yaEstaba.length + hechas
        )
          throw new Error('La verificación no cuadró: ROLLBACK, no quedó nada.');
        const r = { plan, vendidas: plan.aVendida.length, defectos: plan.aDefecto.length };
        if (o.modo === 'ensayo') throw new Ensayo(r);
        return r;
      }),
    );
  } catch (e) {
    if (e instanceof Ensayo) return e.resultado;
    throw e;
  }
}
