import { and, eq, gte, inArray, isNull, lte, ne, sql } from 'drizzle-orm';
import type { Ejecutor } from '@/db/pool';
import { aplicacionPago, pago, pedido, vendedor } from '@/db/schema';
import {
  cobradoConNombre,
  cobradoPorNota,
  type AsociadoCobro,
  type CobradoPorMetodo,
} from '@/domain/cobrado-metodo';
import { numericACentavos } from '@/domain/dinero';

/**
 * Cobrado por método de cada asociado en [desde, hasta] (fechas de negocio, columnas `date`): Σ de lo APLICADO a
 * las notas del asociado (`pedido.vendedor_id`), de pagos no anulados con `pago.fecha` en el periodo, por
 * `pago.metodo`. Un pago agrupado cuenta lo aplicado a cada nota (una fila de `aplicacion_pago` por nota), nunca el
 * pago entero dos veces; el sobrante que fue a saldo a favor no es de ninguna nota y no entra. Las aplicaciones
 * anuladas (nota cancelada, pago deshecho) no cuentan. Sin saldo a favor (no es dinero nuevo, como M-2). Una sola
 * consulta agregada.
 */
export async function cobradoPorAsociadoEnPeriodo(
  db: Ejecutor,
  p: { desde: string; hasta: string; vendedorId?: string },
): Promise<Map<string, CobradoPorMetodo>> {
  const lista = await cobradoConNombreEnPeriodo(db, p);
  return new Map(lista.map((a) => [a.vendedorId, a.cobrado]));
}

/** Lo mismo, una entrada por asociado con su nombre (orden alfabético). La misma consulta agregada. */
export async function cobradoConNombreEnPeriodo(
  db: Ejecutor,
  p: { desde: string; hasta: string; vendedorId?: string },
): Promise<AsociadoCobro[]> {
  const filas = await db
    .select({
      vendedorId: pedido.vendedorId,
      vendedorNombre: vendedor.nombre,
      metodo: pago.metodo,
      total: sql<string>`sum(${aplicacionPago.monto})`,
    })
    .from(aplicacionPago)
    .innerJoin(pago, eq(pago.id, aplicacionPago.pagoId))
    .innerJoin(pedido, eq(pedido.id, aplicacionPago.pedidoId))
    .innerJoin(vendedor, eq(vendedor.id, pedido.vendedorId))
    .where(
      and(
        gte(pago.fecha, p.desde),
        lte(pago.fecha, p.hasta),
        isNull(pago.anuladoAt),
        isNull(aplicacionPago.anuladaAt),
        ne(pago.metodo, 'saldo_favor'),
        p.vendedorId ? eq(pedido.vendedorId, p.vendedorId) : undefined,
      ),
    )
    .groupBy(pedido.vendedorId, vendedor.nombre, pago.metodo);
  return cobradoConNombre(
    filas.map((f) => ({
      vendedorId: f.vendedorId,
      vendedorNombre: f.vendedorNombre,
      metodo: f.metodo,
      centavos: numericACentavos(f.total),
    })),
  );
}

/**
 * Cobrado a hoy de cada nota por método: Σ de lo aplicado vigente (aplicación y pago sin anular), sin filtrar por la
 * fecha del pago, igual que `v_pedido.pagado`. El saldo a favor cuenta en «Otros». Una sola consulta para el lote.
 */
export async function cobradoPorNotas(
  db: Ejecutor,
  pedidoIds: readonly string[],
): Promise<Map<string, CobradoPorMetodo>> {
  if (pedidoIds.length === 0) return new Map();
  const filas = await db
    .select({
      pedidoId: aplicacionPago.pedidoId,
      metodo: pago.metodo,
      total: sql<string>`sum(${aplicacionPago.monto})`,
    })
    .from(aplicacionPago)
    .innerJoin(pago, eq(pago.id, aplicacionPago.pagoId))
    .where(
      and(
        inArray(aplicacionPago.pedidoId, [...pedidoIds]),
        isNull(pago.anuladoAt),
        isNull(aplicacionPago.anuladaAt),
      ),
    )
    .groupBy(aplicacionPago.pedidoId, pago.metodo);
  return cobradoPorNota(
    filas.map((f) => ({ pedidoId: f.pedidoId, metodo: f.metodo, centavos: numericACentavos(f.total) })),
  );
}
