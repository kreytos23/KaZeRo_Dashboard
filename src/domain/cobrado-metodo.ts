// Lo cobrado, separado por método de pago (spec «cobros por método», 2026-11-29). Vista adicional: no cambia los
// totales ni la comisión. Las consultas (`server/reportes/cobrado-metodo.ts`) traen filas ya sumadas por método;
// aquí solo se reparten en las tres columnas. El saldo a favor no es dinero nuevo (como M-2): se excluye.

export interface CobradoPorMetodo {
  efectivoCentavos: number;
  transferenciaCentavos: number;
  /** Los demás métodos («otro» y cualquiera nuevo), salvo el saldo a favor. */
  otrosCentavos: number;
}

export interface FilaMetodo {
  metodo: string;
  centavos: number;
}

export const COBRADO_VACIO: Readonly<CobradoPorMetodo> = Object.freeze({
  efectivoCentavos: 0,
  transferenciaCentavos: 0,
  otrosCentavos: 0,
});

function sumar(c: CobradoPorMetodo, f: FilaMetodo) {
  if (f.metodo === 'saldo_favor') return;
  if (f.metodo === 'efectivo') c.efectivoCentavos += f.centavos;
  else if (f.metodo === 'transferencia') c.transferenciaCentavos += f.centavos;
  else c.otrosCentavos += f.centavos;
}

export function agruparPorMetodo(filas: readonly FilaMetodo[]): CobradoPorMetodo {
  const c = { ...COBRADO_VACIO };
  for (const f of filas) sumar(c, f);
  return c;
}

/** Por asociado (`pedido.vendedor_id`). Las filas son lo aplicado a cada nota: un pago agrupado llega repartido. */
export function cobradoPorAsociado(
  filas: readonly (FilaMetodo & { vendedorId: string })[],
): Map<string, CobradoPorMetodo> {
  const m = new Map<string, CobradoPorMetodo>();
  for (const f of filas) {
    if (f.metodo === 'saldo_favor') continue;
    let c = m.get(f.vendedorId);
    if (!c) m.set(f.vendedorId, (c = { ...COBRADO_VACIO }));
    sumar(c, f);
  }
  return m;
}

export const totalCobrado = (c: CobradoPorMetodo) =>
  c.efectivoCentavos + c.transferenciaCentavos + c.otrosCentavos;

/** Lo cobrado de un asociado, con su nombre (para listarlo aunque no tenga comisión). */
export interface AsociadoCobro {
  vendedorId: string;
  vendedorNombre: string;
  cobrado: CobradoPorMetodo;
}

/** Filas por asociado y método → una entrada por asociado, en orden alfabético. */
export function cobradoConNombre(
  filas: readonly (FilaMetodo & { vendedorId: string; vendedorNombre: string })[],
): AsociadoCobro[] {
  const porAsociado = cobradoPorAsociado(filas);
  const nombres = new Map(filas.map((f) => [f.vendedorId, f.vendedorNombre]));
  return [...porAsociado]
    .map(([vendedorId, cobrado]) => ({ vendedorId, vendedorNombre: nombres.get(vendedorId)!, cobrado }))
    .sort((a, b) => a.vendedorNombre.localeCompare(b.vendedorNombre, 'es'));
}

/**
 * Los que cobraron en el periodo pero no tienen pedidos comisionables (no salen entre las tarjetas de comisión):
 * Kazero quiere saber cuánto efectivo trae cada asociado. Un asociado con todo en cero no se lista.
 */
export function asociadosSinComision(
  lista: readonly AsociadoCobro[],
  conComision: Iterable<string>,
): AsociadoCobro[] {
  const ids = new Set(conComision);
  return lista.filter((a) => !ids.has(a.vendedorId) && totalCobrado(a.cobrado) > 0);
}

/**
 * Lo cobrado por nota (hoja del exhibidor). A diferencia del resto, aquí SÍ entra el saldo a favor: es lo aplicado
 * a la nota y forma parte de su `pagado`, así que va en «Otros» y efectivo + transferencia + otros = pagado.
 */
export function cobradoPorNota(
  filas: readonly (FilaMetodo & { pedidoId: string })[],
): Map<string, CobradoPorMetodo> {
  const m = new Map<string, CobradoPorMetodo>();
  for (const f of filas) {
    let c = m.get(f.pedidoId);
    if (!c) m.set(f.pedidoId, (c = { ...COBRADO_VACIO }));
    sumar(c, f.metodo === 'saldo_favor' ? { ...f, metodo: 'otro' } : f);
  }
  return m;
}

/** Un pedido comisionable: lo que vale la nota y lo que deja de comisión. */
export interface PedidoComisionable {
  pedidoId: string;
  baseCentavos: number;
  montoCentavos: number;
}

/** Fila de totales de un conjunto de pedidos comisionables, con lo cobrado de cada nota por método. */
export interface TotalesComision extends CobradoPorMetodo {
  baseCentavos: number;
  comisionCentavos: number;
  /** «Otros» solo se muestra si algún pedido lo tiene (como `hayOtros` de la hoja del exhibidor). */
  hayOtros: boolean;
}

/** Una nota sin aplicaciones en el mapa cuenta en ceros. Vale para un asociado o para el total general. */
export function totalesComision(
  pedidos: readonly PedidoComisionable[],
  porNota: ReadonlyMap<string, CobradoPorMetodo>,
): TotalesComision {
  const t = { ...COBRADO_VACIO, baseCentavos: 0, comisionCentavos: 0 };
  for (const p of pedidos) {
    const c = porNota.get(p.pedidoId) ?? COBRADO_VACIO;
    t.baseCentavos += p.baseCentavos;
    t.comisionCentavos += p.montoCentavos;
    t.efectivoCentavos += c.efectivoCentavos;
    t.transferenciaCentavos += c.transferenciaCentavos;
    t.otrosCentavos += c.otrosCentavos;
  }
  return { ...t, hayOtros: pedidos.some((p) => (porNota.get(p.pedidoId)?.otrosCentavos ?? 0) > 0) };
}
