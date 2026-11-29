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
