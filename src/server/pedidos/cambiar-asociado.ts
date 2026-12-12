import { and, eq, sql } from 'drizzle-orm';
import type { Ejecutor } from '@/db/pool';
import { pedido } from '@/db/schema';
import { fijarContextoAuditoria } from '@/server/auditoria/servicio';
import { tieneComisionCerrada } from '@/server/comisiones/lecturas';
import { ErrorNegocio, conErroresDeNegocio, conflictoVersion } from '@/server/errores';
import { conIdempotencia } from '@/server/idempotencia';
import { MSG_VENDEDOR_COMISIONADO } from '@/server/pagos/mensajes';
import { exigirCustodiaDe } from '@/server/piezas/custodia';
import { exigirVendedorActivo } from '@/server/vendedores/servicio';
import { bloquearPedido, bloquearPiezasDelPedido, exigirSinPagosDeOtroAsociado } from './comun';

export const MAX_MOTIVO_ASOCIADO = 200;

/** El motivo es obligatorio (queda en la bitácora): 1 a 200 caracteres, sin espacios en los extremos. */
export function validarMotivoAsociado(motivo: string | undefined): string {
  const m = (motivo ?? '').trim();
  if (!m) throw new ErrorNegocio('motivo_requerido', 'Escribe el motivo del cambio.', 'motivo');
  if (m.length > MAX_MOTIVO_ASOCIADO)
    throw new ErrorNegocio(
      'motivo_invalido',
      `El motivo admite hasta ${MAX_MOTIVO_ASOCIADO} caracteres.`,
      'motivo',
    );
  return m;
}

export interface DatosCambioAsociado {
  key: string;
  adminId: string;
  pedidoId: string;
  version: number;
  vendedorId: string;
  motivo?: string;
}

/**
 * Corrige el asociado de una nota abierta o liquidada. Orden de bloqueo (D-10): candado del cierre de comisiones →
 * cliente → pedido → exhibidores →
 * piezas (solo si está abierta; una liquidada ya vendió las suyas). No se mueve si la nota ya está en un corte de
 * comisiones cerrado (el trigger 0035 es la última barrera) ni si tiene pagos de su asociado o de su exhibidor.
 */
export async function cambiarAsociadoPedido(
  db: Ejecutor,
  d: DatosCambioAsociado,
): Promise<{ vendedorId: string }> {
  const v = {
    pedidoId: d.pedidoId,
    version: d.version,
    vendedorId: d.vendedorId,
    motivo: validarMotivoAsociado(d.motivo),
  };
  return conErroresDeNegocio(() =>
    db.transaction((tx) =>
      conIdempotencia(
        tx,
        { key: d.key, adminId: d.adminId, operacion: 'cambiarAsociadoPedido', payload: v },
        async () => {
          await fijarContextoAuditoria(tx, { adminId: d.adminId, motivo: v.motivo });
          // El candado del cierre de comisiones va ANTES del pedido, en el mismo orden que cerrarCorteComisiones
          // (candado → FOR UPDATE de los pedidos elegibles); si no, un cierre simultáneo se traba con este cambio.
          // El trigger 0035 lo vuelve a pedir (reentrante en la transacción).
          await tx.execute(sql`SELECT pg_advisory_xact_lock(hashtext('kz_cierre_comisiones'))`);
          const p = await bloquearPedido(tx, v.pedidoId);
          if (p.estado === 'cancelado')
            throw new ErrorNegocio('pedido_cancelado', 'Un pedido cancelado no cambia de asociado.');
          if (p.version !== v.version) throw conflictoVersion();
          if (p.vendedorId === v.vendedorId)
            throw new ErrorNegocio('sin_cambios', 'Ya es de ese asociado.', 'vendedorId');
          await exigirVendedorActivo(tx, v.vendedorId);
          if (await tieneComisionCerrada(tx, p.id))
            throw new ErrorNegocio('pedido_vendedor_comisionado', MSG_VENDEDOR_COMISIONADO, 'vendedorId');
          await exigirSinPagosDeOtroAsociado(tx, p.id, v.vendedorId);
          if (p.estado === 'abierto') {
            const { piezas } = await bloquearPiezasDelPedido(tx, p.id);
            // El formulario no tiene campo `codigos`: el error de custodia se muestra en `vendedorId`.
            await exigirCustodiaDe(tx, piezas, v.vendedorId).catch((e: unknown) => {
              if (e instanceof ErrorNegocio && e.campo === 'codigos')
                throw new ErrorNegocio(e.codigo, e.message, 'vendedorId');
              throw e;
            });
          }
          const filas = await tx
            .update(pedido)
            .set({ vendedorId: v.vendedorId, version: sql`${pedido.version} + 1` })
            .where(and(eq(pedido.id, p.id), eq(pedido.version, v.version)))
            .returning({ id: pedido.id });
          if (!filas.length) throw conflictoVersion();
          return { vendedorId: v.vendedorId };
        },
      ),
    ),
  );
}
