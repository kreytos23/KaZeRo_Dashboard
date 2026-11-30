import { describe, expect, it } from 'vitest';
import { montoDevolucion, repartirDescuentoManual } from '@/domain/devolucion';

describe('repartirDescuentoManual (D-15)', () => {
  it('la suma de las partes es exactamente el descuento (residuo mayor)', () => {
    const partes = repartirDescuentoManual([10000, 10000, 10000], 10000);
    expect(partes.reduce((a, b) => a + b, 0)).toBe(10000);
    expect(partes).toEqual([3334, 3333, 3333]);
  });
  it('sin descuento, todo en 0', () => expect(repartirDescuentoManual([14900, 9900], 0)).toEqual([0, 0]));
  it('proporcional al precio', () =>
    expect(repartirDescuentoManual([30000, 10000], 4000)).toEqual([3000, 1000]));
  it('rechaza descuento mayor que la suma o entradas no enteras', () => {
    expect(() => repartirDescuentoManual([100], 101)).toThrow();
    expect(() => repartirDescuentoManual([100.5], 0)).toThrow();
  });
  it('el residuo se da a quien tiene el resto mayor, no a quien va primero', () => {
    // exactos 20, 12, 8 sobre base 10 → partes 2, 1, 0; sobra 1 centavo y el resto mayor es el de la tercera
    expect(repartirDescuentoManual([5, 3, 2], 4)).toEqual([2, 1, 1]);
  });
  it('varios centavos sobrantes van por orden de resto, de mayor a menor', () => {
    // base 100: restos 70, 10, 20 → sobra 1 y lo recibe la primera
    expect(repartirDescuentoManual([10, 30, 60], 7)).toEqual([1, 2, 4]);
    // base 7: partes 0, 0, 1; sobran 2 con restos 3, 6, 5 → los reciben la 2.ª y la 3.ª, no la 1.ª
    expect(repartirDescuentoManual([1, 2, 4], 3)).toEqual([0, 1, 2]);
  });
  it('en empate de resto, el de menor índice recibe primero', () => {
    expect(repartirDescuentoManual([1, 1, 1], 2)).toEqual([1, 1, 0]);
    expect(repartirDescuentoManual([1, 1, 1, 1, 1], 3)).toEqual([1, 1, 1, 0, 0]);
    // restos 6, 6, 3, 6 y sobran 3: la 3.ª (resto menor) se queda sin centavo
    expect(repartirDescuentoManual([2, 2, 1, 2], 3)).toEqual([1, 1, 0, 1]);
  });
  it('con muchas líneas empatadas, los centavos sobrantes van a las primeras', () => {
    const precios = Array.from({ length: 100 }, () => 1);
    const partes = repartirDescuentoManual(precios, 37);
    expect(partes).toEqual(precios.map((_, i) => (i < 37 ? 1 : 0)));
  });
  it('con muchas líneas y restos crecientes, el residuo va a los restos mayores', () => {
    // precio i+1 sobre base 1275 (50 líneas): descuento 25 → exacto (i+1)/51, resto (i+1)*25 mod 1275
    const precios = Array.from({ length: 50 }, (_, i) => i + 1);
    const partes = repartirDescuentoManual(precios, 25);
    expect(partes.reduce((a, b) => a + b, 0)).toBe(25);
    // restos = (i+1)*25 mod 1275 = (i+1)*25 (< 1275), así que ganan las 25 líneas de mayor precio
    expect(partes).toEqual(precios.map((_, i) => (i >= 25 ? 1 : 0)));
  });
  it('un descuento igual a la suma devuelve cada precio completo', () =>
    expect(repartirDescuentoManual([7, 11, 13], 31)).toEqual([7, 11, 13]));
  it('sin líneas o con líneas de 0 no reparte nada', () => {
    expect(repartirDescuentoManual([], 0)).toEqual([]);
    expect(repartirDescuentoManual([0, 0], 0)).toEqual([0, 0]);
  });
  it('los errores dicen qué falló', () => {
    expect(() => repartirDescuentoManual([100], 101)).toThrow('El descuento supera la suma de las líneas');
    expect(() => repartirDescuentoManual([100], -1)).toThrow('Montos inválidos');
    expect(() => repartirDescuentoManual([-5, 10], 3)).toThrow('Montos inválidos');
    expect(() => repartirDescuentoManual([100], 0.5)).toThrow('Montos inválidos');
  });
  it('nunca reparte más que el precio de una línea (no se devuelve más de lo cobrado)', () => {
    const precios = [1, 1, 1, 99997];
    const partes = repartirDescuentoManual(precios, 100000);
    expect(partes.every((p, i) => p <= precios[i]!)).toBe(true);
  });
});

describe('montoDevolucion', () => {
  const lineas = [
    { id: 'a', precioFinal: 30000 },
    { id: 'b', precioFinal: 10000 },
  ];
  it('sin descuento manual = precio_final', () => expect(montoDevolucion(lineas, 0, 'b')).toBe(10000));
  it('con descuento manual = precio_final − su parte', () =>
    expect(montoDevolucion(lineas, 4000, 'a')).toBe(27000));
  it('Σ devoluciones de todas las líneas = total del pedido', () => {
    const total = 40000 - 4000;
    expect(montoDevolucion(lineas, 4000, 'a') + montoDevolucion(lineas, 4000, 'b')).toBe(total);
  });
  it('línea inexistente → error', () =>
    expect(() => montoDevolucion(lineas, 0, 'z')).toThrow('La línea no es del pedido'));
});
