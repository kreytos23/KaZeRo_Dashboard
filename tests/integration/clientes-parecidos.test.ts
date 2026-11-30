import { beforeEach, describe, expect, it } from 'vitest';
import { conDbUrl } from '@/db/pool';
import { clientesParecidos, crearCliente } from '@/server/clientes/servicio';
import { reiniciarConAdmin, urlApp } from './utilidades';

const app = <T>(fn: Parameters<typeof conDbUrl<T>>[1]) => conDbUrl(urlApp(), fn);
const nombres = async (q: string, limite?: number) =>
  (await app((db) => clientesParecidos(db, q, limite))).map((c) => c.nombre);

beforeEach(async () => {
  await reiniciarConAdmin();
});

describe('clientesParecidos', () => {
  it('encuentra por todas las palabras, sin acentos ni mayúsculas ni orden', async () => {
    await app((db) => crearCliente(db, { nombre: 'Ana María López', referencia: '5to norte' }));
    await app((db) => crearCliente(db, { nombre: 'Beatriz Soto' }));
    expect(await nombres('ana lopez')).toEqual(['Ana María López']);
    expect(await nombres('LOPEZ  Ana')).toEqual(['Ana María López']);
    // La referencia también cuenta.
    expect(await nombres('ana norte')).toEqual(['Ana María López']);
    expect(await app((db) => clientesParecidos(db, 'ana lopez'))).toEqual([
      { id: expect.any(String), nombre: 'Ana María López', referencia: '5to norte' },
    ]);
  });

  it('encuentra por similitud cuando hay una falta de ortografía', async () => {
    await app((db) => crearCliente(db, { nombre: 'Ana María López' }));
    await app((db) => crearCliente(db, { nombre: 'Beatriz Soto' }));
    // «lopes» no está contenida en «lopez»: solo la similitud la encuentra.
    expect(await nombres('Ana Lopes')).toEqual(['Ana María López']);
  });

  it('no devuelve «Venta de mostrador»', async () => {
    expect(await nombres('venta de mostrador')).toEqual([]);
  });

  it('respeta el límite y ordena por parecido y luego por nombre', async () => {
    for (const n of ['Ana López B', 'Ana López A', 'Ana López', 'Ana López C'])
      await app((db) => crearCliente(db, { nombre: n }));
    expect(await nombres('Ana López', 3)).toEqual(['Ana López', 'Ana López A', 'Ana López B']);
    expect(await nombres('Ana López')).toHaveLength(4);
  });

  it('con menos de 2 letras devuelve []', async () => {
    await app((db) => crearCliente(db, { nombre: 'Ana López' }));
    expect(await nombres('a')).toEqual([]);
    expect(await nombres('  ')).toEqual([]);
    expect(await nombres('an')).toEqual(['Ana López']);
  });
});
