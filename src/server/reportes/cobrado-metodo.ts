import { and, eq, gte, isNull, lte, ne, sql } from 'drizzle-orm';
import type { Ejecutor } from '@/db/pool';
import { aplicacionPago, pago, pedido } from '@/db/schema';
import { cobradoPorAsociado, type CobradoPorMetodo } from '@/domain/cobrado-metodo';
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
  const filas = await db
    .select({
      vendedorId: pedido.vendedorId,
      metodo: pago.metodo,
      total: sql<string>`sum(${aplicacionPago.monto})`,
    })
    .from(aplicacionPago)
    .innerJoin(pago, eq(pago.id, aplicacionPago.pagoId))
    .innerJoin(pedido, eq(pedido.id, aplicacionPago.pedidoId))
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
    .groupBy(pedido.vendedorId, pago.metodo);
  return cobradoPorAsociado(
    filas.map((f) => ({ vendedorId: f.vendedorId, metodo: f.metodo, centavos: numericACentavos(f.total) })),
  );
}
