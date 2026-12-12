import { describe, expect, it } from 'vitest';
import { textoCobrado } from '@/app/panel/pedidos/etiquetas';
import {
  agruparPorMetodo,
  asociadosSinComision,
  cobradoConNombre,
  cobradoPorAsociado,
  cobradoPorNota,
  COBRADO_VACIO,
  totalCobrado,
  totalesComision,
} from '@/domain/cobrado-metodo';

describe('agruparPorMetodo', () => {
  it('sin filas, todo en cero', () => {
    expect(agruparPorMetodo([])).toEqual({ efectivoCentavos: 0, transferenciaCentavos: 0, otrosCentavos: 0 });
    expect(agruparPorMetodo([])).toEqual(COBRADO_VACIO);
  });

  it('suma efectivo y transferencia por separado y el resto va a «Otros»', () => {
    expect(
      agruparPorMetodo([
        { metodo: 'efectivo', centavos: 10000 },
        { metodo: 'transferencia', centavos: 2550 },
        { metodo: 'efectivo', centavos: 1 },
        { metodo: 'otro', centavos: 700 },
      ]),
    ).toEqual({ efectivoCentavos: 10001, transferenciaCentavos: 2550, otrosCentavos: 700 });
  });

  it('el saldo a favor no es dinero nuevo: se excluye', () => {
    const c = agruparPorMetodo([
      { metodo: 'saldo_favor', centavos: 5000 },
      { metodo: 'efectivo', centavos: 300 },
    ]);
    expect(c).toEqual({ efectivoCentavos: 300, transferenciaCentavos: 0, otrosCentavos: 0 });
    expect(totalCobrado(c)).toBe(300);
  });

  it('un método nuevo que no conoce cae en «Otros»', () => {
    expect(agruparPorMetodo([{ metodo: 'tarjeta', centavos: 900 }]).otrosCentavos).toBe(900);
  });

  it('no muta el valor vacío compartido', () => {
    agruparPorMetodo([{ metodo: 'efectivo', centavos: 5 }]);
    expect(COBRADO_VACIO.efectivoCentavos).toBe(0);
  });
});

describe('cobradoPorAsociado', () => {
  it('agrupa por asociado; un pago repartido entre dos notas llega como dos filas y suma lo aplicado', () => {
    const m = cobradoPorAsociado([
      { vendedorId: 'perla', metodo: 'efectivo', centavos: 6000 },
      { vendedorId: 'perla', metodo: 'efectivo', centavos: 4000 },
      { vendedorId: 'rosa', metodo: 'transferencia', centavos: 2500 },
      { vendedorId: 'rosa', metodo: 'saldo_favor', centavos: 1000 },
    ]);
    expect(m.get('perla')).toEqual({ efectivoCentavos: 10000, transferenciaCentavos: 0, otrosCentavos: 0 });
    expect(m.get('rosa')).toEqual({ efectivoCentavos: 0, transferenciaCentavos: 2500, otrosCentavos: 0 });
    expect(m.size).toBe(2);
  });
});

describe('textoCobrado', () => {
  it('usa las etiquetas de método y el formato de pesos', () => {
    expect(textoCobrado({ efectivoCentavos: 150000, transferenciaCentavos: 2550, otrosCentavos: 0 })).toBe(
      'Efectivo $1,500.00 · Transferencia $25.50 · Otros $0.00',
    );
  });
  it('sin «Otros» cuando se pide corto', () => {
    expect(
      textoCobrado(
        { efectivoCentavos: 100, transferenciaCentavos: 0, otrosCentavos: 900 },
        { sinOtros: true },
      ),
    ).toBe('Efectivo $1.00 · Transferencia $0.00');
  });
});

describe('asociados que cobraron sin comisión', () => {
  const lista = cobradoConNombre([
    { vendedorId: 'v2', vendedorNombre: 'Úrsula Ejemplo', metodo: 'efectivo', centavos: 500 },
    { vendedorId: 'v1', vendedorNombre: 'Ana Ejemplo', metodo: 'transferencia', centavos: 300 },
    { vendedorId: 'v2', vendedorNombre: 'Úrsula Ejemplo', metodo: 'otro', centavos: 100 },
    { vendedorId: 'v3', vendedorNombre: 'Berta Ejemplo', metodo: 'saldo_favor', centavos: 900 },
  ]);

  it('una entrada por asociado, en orden alfabético y sin saldo a favor', () => {
    expect(lista).toEqual([
      {
        vendedorId: 'v1',
        vendedorNombre: 'Ana Ejemplo',
        cobrado: { efectivoCentavos: 0, transferenciaCentavos: 300, otrosCentavos: 0 },
      },
      {
        vendedorId: 'v2',
        vendedorNombre: 'Úrsula Ejemplo',
        cobrado: { efectivoCentavos: 500, transferenciaCentavos: 0, otrosCentavos: 100 },
      },
    ]);
  });

  it('deja fuera a quien ya tiene tarjeta de comisión', () => {
    expect(asociadosSinComision(lista, ['v1']).map((a) => a.vendedorId)).toEqual(['v2']);
    expect(asociadosSinComision(lista, ['v1', 'v2'])).toEqual([]);
    expect(asociadosSinComision(lista, [])).toHaveLength(2);
  });
});

describe('cobradoPorNota', () => {
  it('reparte lo aplicado a cada nota por método y el saldo a favor va en «Otros»', () => {
    const m = cobradoPorNota([
      { pedidoId: 'a', metodo: 'efectivo', centavos: 5000 },
      { pedidoId: 'a', metodo: 'transferencia', centavos: 2000 },
      { pedidoId: 'b', metodo: 'saldo_favor', centavos: 3000 },
      { pedidoId: 'b', metodo: 'otro', centavos: 100 },
    ]);
    expect(m.get('a')).toEqual({ efectivoCentavos: 5000, transferenciaCentavos: 2000, otrosCentavos: 0 });
    expect(m.get('b')).toEqual({ efectivoCentavos: 0, transferenciaCentavos: 0, otrosCentavos: 3100 });
    expect(m.get('c')).toBeUndefined();
  });
});

describe('totalesComision', () => {
  const ped = (pedidoId: string, base: number, monto: number) => ({
    pedidoId,
    baseCentavos: base,
    montoCentavos: monto,
  });

  it('sin pedidos, todo en cero y sin «Otros»', () => {
    expect(totalesComision([], new Map())).toEqual({
      baseCentavos: 0,
      comisionCentavos: 0,
      efectivoCentavos: 0,
      transferenciaCentavos: 0,
      otrosCentavos: 0,
      hayOtros: false,
    });
  });

  it('suma base, comisión y lo cobrado de varias notas; «Otros» oculto si todos son 0', () => {
    const m = new Map([
      ['a', { efectivoCentavos: 10000, transferenciaCentavos: 0, otrosCentavos: 0 }],
      ['b', { efectivoCentavos: 500, transferenciaCentavos: 4500, otrosCentavos: 0 }],
    ]);
    expect(totalesComision([ped('a', 10000, 1000), ped('b', 5000, 500)], m)).toEqual({
      baseCentavos: 15000,
      comisionCentavos: 1500,
      efectivoCentavos: 10500,
      transferenciaCentavos: 4500,
      otrosCentavos: 0,
      hayOtros: false,
    });
  });

  it('«Otros» visible si algún pedido lo tiene', () => {
    const m = new Map([['b', { efectivoCentavos: 0, transferenciaCentavos: 0, otrosCentavos: 700 }]]);
    const t = totalesComision([ped('a', 100, 10), ped('b', 700, 70)], m);
    expect(t.hayOtros).toBe(true);
    expect(t.otrosCentavos).toBe(700);
  });

  it('un pedido sin aplicaciones en el mapa cuenta en ceros pero sí suma base y comisión', () => {
    const t = totalesComision([ped('x', 2500, 250)], new Map());
    expect(t).toMatchObject({
      baseCentavos: 2500,
      comisionCentavos: 250,
      efectivoCentavos: 0,
      hayOtros: false,
    });
  });
});
