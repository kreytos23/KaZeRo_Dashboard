import { and, asc, desc, eq, isNull, sql } from 'drizzle-orm';
import type { Ejecutor } from '@/db/pool';
import { cliente, comisionLinea, corteComision, pagoComision, pedido, vendedor } from '@/db/schema';
import {
  comisionCentavos,
  motivoNoCerrable,
  nombrePeriodo,
  periodoAbierto,
  resumenPorVendedora,
  type EstadoPagoComision,
  type ResumenVendedora,
} from '@/domain/comisiones';
import { numericACentavos } from '@/domain/dinero';
import { fechaCorta, hoyMX } from '@/domain/fechas';
import { ErrorNegocio } from '@/server/errores';

/** Una línea de comisión solo nace al cerrar un corte y no se borra. */
export async function tieneComisionCerrada(db: Ejecutor, pedidoId: string) {
  const [l] = await db
    .select({ id: comisionLinea.id })
    .from(comisionLinea)
    .where(eq(comisionLinea.pedidoId, pedidoId))
    .limit(1);
  return Boolean(l);
}

export interface PedidoComisionable {
  pedidoId: string;
  folio: number;
  clienteNombre: string;
  vendedorId: string;
  vendedorNombre: string;
  fechaLiquidacion: string;
  baseCentavos: number;
  pct: string;
  montoCentavos: number;
}

export interface PagoComisionVista {
  id: string;
  fecha: string;
  metodo: (typeof pagoComision.$inferSelect)['metodo'];
  nota: string | null;
  montoCentavos: number;
}

export interface VendedoraComision extends ResumenVendedora {
  pct: string | null;
  pedidosDetalle: PedidoComisionable[];
  pago: PagoComisionVista | null;
  estadoPago: EstadoPagoComision;
}

export interface ReporteComisiones {
  /** Periodo del reporte, ambos días incluidos (el en curso llega hasta hoy). */
  desde: string;
  hasta: string;
  nombre: string;
  /** Id del corte (solo corte cerrado): lo necesita el formulario de pago. */
  corteId: string | null;
  cerrado: boolean;
  cerradoAt: string | null;
  cerrable: boolean;
  motivoNoCerrable: string | null;
  vendedoras: VendedoraComision[];
  totalCentavos: number;
  numPedidos: number;
}

/** Nombre de un periodo en curso: si ya se cortó hoy (`desde` > `hasta`) solo se sabe desde cuándo empieza. */
const nombreEnCurso = (p: { desde: string; hasta: string }) =>
  p.desde > p.hasta ? `Desde el ${fechaCorta(p.desde)}` : nombrePeriodo(p.desde, p.hasta);

interface Elegible {
  pedidoId: string;
  folio: number;
  vendedorId: string;
  vendedorNombre: string;
  comisionPct: string;
  clienteNombre: string;
  total: string;
  fechaLiquidacion: string;
}

/** Pedidos liquidados sin comisionar cuya fecha de liquidación (D-3) es `hasta` o anterior (los atrasados también). */
export async function consultaElegibles(
  tx: Ejecutor,
  hasta: string,
  o: { bloquear: boolean; vendedorId?: string },
): Promise<Elegible[]> {
  const r = await tx.execute<{
    id: string;
    folio: number;
    vendedor_id: string;
    vendedor_nombre: string;
    comision_pct: string;
    cliente_nombre: string;
    total: string;
    fl: string;
  }>(sql`
    SELECT p.id, p.folio, p.vendedor_id, v.nombre AS vendedor_nombre, v.comision_pct, c.nombre AS cliente_nombre,
           p.total, liq.f::text AS fl
      FROM pedido p
      JOIN vendedor v ON v.id = p.vendedor_id
      JOIN cliente c ON c.id = p.cliente_id
      CROSS JOIN LATERAL (SELECT kz_fecha_liquidacion(p.id) AS f) liq
     WHERE p.estado = 'liquidado'
       AND NOT EXISTS (SELECT 1 FROM comision_linea l WHERE l.pedido_id = p.id)
       AND liq.f <= ${hasta}::date
       ${o.vendedorId ? sql`AND p.vendedor_id = ${o.vendedorId}` : sql``}
     ORDER BY p.id
     ${o.bloquear ? sql`FOR UPDATE OF p` : sql``}`);
  return r.rows.map((f) => ({
    pedidoId: f.id,
    folio: f.folio,
    vendedorId: f.vendedor_id,
    vendedorNombre: f.vendedor_nombre,
    comisionPct: f.comision_pct,
    clienteNombre: f.cliente_nombre,
    total: f.total,
    fechaLiquidacion: f.fl,
  }));
}

/** D-2: el periodo en curso empieza el día siguiente al último corte y llega hasta hoy. */
export async function calcularPeriodoAbierto(
  tx: Ejecutor,
  hoy: string,
): Promise<{ desde: string; hasta: string }> {
  const [c] = (await tx.execute<{ h: string | null }>(sql`SELECT max(hasta)::text AS h FROM corte_comision`))
    .rows;
  const ultimoHasta = c?.h ?? null;
  let liquidacionMasAntigua: string | null = null;
  if (!ultimoHasta) {
    const [l] = (
      await tx.execute<{ f: string | null }>(sql`
        SELECT min(kz_fecha_liquidacion(p.id))::text AS f FROM pedido p WHERE p.estado = 'liquidado'`)
    ).rows;
    liquidacionMasAntigua = l?.f ?? null;
  }
  return periodoAbierto({ ultimoHasta, liquidacionMasAntigua, hoy });
}

export async function cortesComisiones(
  db: Ejecutor,
  hoy: string = hoyMX(),
): Promise<{
  abierto: { desde: string; hasta: string };
  cerrados: { id: string; desde: string; hasta: string; cerradoAt: string }[];
}> {
  const cortes = await db
    .select({
      id: corteComision.id,
      desde: corteComision.desde,
      hasta: corteComision.hasta,
      cerradoAt: corteComision.cerradoAt,
    })
    .from(corteComision)
    .orderBy(desc(corteComision.hasta));
  return {
    abierto: await calcularPeriodoAbierto(db, hoy),
    cerrados: cortes.map((c) => ({ ...c, cerradoAt: c.cerradoAt.toISOString() })),
  };
}

function armar(
  detalle: PedidoComisionable[],
  pagos: Map<string, PagoComisionVista>,
  cerrado: boolean,
): VendedoraComision[] {
  const porVendedora = new Map<string, PedidoComisionable[]>();
  for (const d of detalle) porVendedora.set(d.vendedorId, [...(porVendedora.get(d.vendedorId) ?? []), d]);
  return resumenPorVendedora(detalle).map((r) => {
    const pago = pagos.get(r.vendedorId) ?? null;
    const pedidosDetalle = porVendedora.get(r.vendedorId)!;
    return {
      ...r,
      pct: pedidosDetalle[0]!.pct,
      pedidosDetalle,
      pago,
      estadoPago: !cerrado
        ? 'estimado'
        : r.comisionCentavos === 0
          ? 'sin_comision'
          : pago
            ? 'pagado'
            : 'pendiente',
    };
  });
}

/**
 * `corteId` null = periodo en curso: en vivo con el % actual (estimado). Con id: ese corte cerrado, con sus líneas
 * congeladas y el pago vigente. `abierto` evita recalcular el periodo en curso si quien llama ya lo tiene.
 */
export async function reporteComisiones(
  db: Ejecutor,
  corteId: string | null,
  o: { vendedorId?: string; hoy?: string; abierto?: { desde: string; hasta: string } } = {},
): Promise<ReporteComisiones> {
  const hoy = o.hoy ?? hoyMX();
  const [corte] = corteId ? await db.select().from(corteComision).where(eq(corteComision.id, corteId)) : [];
  if (corteId && !corte) throw new ErrorNegocio('no_encontrado', 'Ese corte no existe.');
  let detalle: PedidoComisionable[];
  const pagos = new Map<string, PagoComisionVista>();
  const abierto = corte ? null : (o.abierto ?? (await calcularPeriodoAbierto(db, hoy)));
  if (corte) {
    const lineas = await db
      .select({
        pedidoId: comisionLinea.pedidoId,
        folio: pedido.folio,
        clienteNombre: cliente.nombre,
        vendedorId: comisionLinea.vendedorId,
        vendedorNombre: vendedor.nombre,
        fechaLiquidacion: comisionLinea.fechaLiquidacion,
        base: comisionLinea.base,
        pct: comisionLinea.pct,
        monto: comisionLinea.monto,
      })
      .from(comisionLinea)
      .innerJoin(pedido, eq(pedido.id, comisionLinea.pedidoId))
      .innerJoin(cliente, eq(cliente.id, pedido.clienteId))
      .innerJoin(vendedor, eq(vendedor.id, comisionLinea.vendedorId))
      .where(
        and(
          eq(comisionLinea.corteId, corte.id),
          o.vendedorId ? eq(comisionLinea.vendedorId, o.vendedorId) : undefined,
        ),
      )
      .orderBy(asc(pedido.folio));
    detalle = lineas.map((l) => ({
      pedidoId: l.pedidoId,
      folio: l.folio,
      clienteNombre: l.clienteNombre,
      vendedorId: l.vendedorId,
      vendedorNombre: l.vendedorNombre,
      fechaLiquidacion: l.fechaLiquidacion,
      baseCentavos: numericACentavos(l.base),
      pct: l.pct,
      montoCentavos: numericACentavos(l.monto),
    }));
    const vigentes = await db
      .select()
      .from(pagoComision)
      .where(and(eq(pagoComision.corteId, corte.id), isNull(pagoComision.anuladoAt)));
    for (const p of vigentes)
      pagos.set(p.vendedorId, {
        id: p.id,
        fecha: p.fecha,
        metodo: p.metodo,
        nota: p.nota,
        montoCentavos: numericACentavos(p.monto),
      });
  } else {
    const filas = await consultaElegibles(db, abierto!.hasta, { bloquear: false, vendedorId: o.vendedorId });
    detalle = filas.map((f) => ({
      pedidoId: f.pedidoId,
      folio: f.folio,
      clienteNombre: f.clienteNombre,
      vendedorId: f.vendedorId,
      vendedorNombre: f.vendedorNombre,
      fechaLiquidacion: f.fechaLiquidacion,
      baseCentavos: numericACentavos(f.total),
      pct: f.comisionPct,
      montoCentavos: comisionCentavos(numericACentavos(f.total), f.comisionPct),
    }));
  }
  const vendedoras = armar(detalle, pagos, !!corte);
  if (o.vendedorId && !vendedoras.length) {
    const [v] = await db
      .select({ nombre: vendedor.nombre })
      .from(vendedor)
      .where(eq(vendedor.id, o.vendedorId));
    if (!v) throw new ErrorNegocio('no_encontrado', 'El asociado no existe.');
    vendedoras.push({
      vendedorId: o.vendedorId,
      vendedorNombre: v.nombre,
      pedidos: 0,
      baseCentavos: 0,
      comisionCentavos: 0,
      pct: null,
      pedidosDetalle: [],
      pago: null,
      estadoPago: corte ? 'sin_comision' : 'estimado',
    });
  }
  const periodo = corte ?? abierto!;
  const motivo = corte ? null : motivoNoCerrable({ desde: periodo.desde, hasta: periodo.hasta, hoy });
  return {
    desde: periodo.desde,
    hasta: periodo.hasta,
    nombre: corte ? nombrePeriodo(corte.desde, corte.hasta) : nombreEnCurso(periodo),
    corteId: corte?.id ?? null,
    cerrado: !!corte,
    cerradoAt: corte ? corte.cerradoAt.toISOString() : null,
    cerrable: !corte && !motivo,
    motivoNoCerrable: motivo,
    vendedoras,
    totalCentavos: vendedoras.reduce((s, v) => s + v.comisionCentavos, 0),
    numPedidos: vendedoras.reduce((s, v) => s + v.pedidos, 0),
  };
}

/** Cortes cerrados donde cada vendedora (o la indicada) tiene comisión > 0 y ningún pago vigente. */
export async function comisionesPendientes(
  db: Ejecutor,
  vendedorId?: string,
): Promise<
  {
    corteId: string;
    desde: string;
    hasta: string;
    nombre: string;
    vendedorId: string;
    vendedorNombre: string;
    montoCentavos: number;
  }[]
> {
  const r = await db.execute<{
    corte_id: string;
    desde: string;
    hasta: string;
    vendedor_id: string;
    vendedor_nombre: string;
    monto: string;
  }>(sql`
    SELECT c.id AS corte_id, c.desde::text AS desde, c.hasta::text AS hasta, l.vendedor_id,
           v.nombre AS vendedor_nombre, sum(l.monto)::text AS monto
      FROM corte_comision c
      JOIN comision_linea l ON l.corte_id = c.id
      JOIN vendedor v ON v.id = l.vendedor_id
     WHERE (${vendedorId ?? null}::uuid IS NULL OR l.vendedor_id = ${vendedorId ?? null}::uuid)
       AND NOT EXISTS (SELECT 1 FROM pago_comision p
                        WHERE p.corte_id = c.id AND p.vendedor_id = l.vendedor_id AND p.anulado_at IS NULL)
     GROUP BY c.id, c.desde, c.hasta, l.vendedor_id, v.nombre
    HAVING sum(l.monto) > 0
     ORDER BY c.hasta, v.nombre`);
  return r.rows.map((x) => ({
    corteId: x.corte_id,
    desde: x.desde,
    hasta: x.hasta,
    nombre: nombrePeriodo(x.desde, x.hasta),
    vendedorId: x.vendedor_id,
    vendedorNombre: x.vendedor_nombre,
    montoCentavos: numericACentavos(x.monto),
  }));
}
