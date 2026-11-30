import { describe, expect, it } from 'vitest';
import { palabrasDeBusqueda } from '@/domain/texto';

describe('palabrasDeBusqueda', () => {
  it.each([
    ['Ana María López', ['ana', 'maria', 'lopez']],
    ['  ana   LOPEZ ', ['ana', 'lopez']],
    ['María y José', ['maria', 'jose']],
    ['a', []],
    ['', []],
    ['x y z', []],
  ])('%j → %j', (entrada, salida) => expect(palabrasDeBusqueda(entrada)).toEqual(salida));
});
