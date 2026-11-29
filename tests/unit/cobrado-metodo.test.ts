import { describe, expect, it } from 'vitest';
import { textoCobrado } from '@/app/panel/pedidos/etiquetas';
import { agruparPorMetodo, cobradoPorAsociado, COBRADO_VACIO, totalCobrado } from '@/domain/cobrado-metodo';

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
