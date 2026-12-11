import { randomUUID } from 'node:crypto';
import { sql } from 'drizzle-orm';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { conDbUrl } from '@/db/pool';
import { hoyMX } from '@/domain/fechas';
import { crearAdmin } from '@/server/auth/admin';
import { iniciarLogin, verificarSegundoFactor } from '@/server/auth/servicio';
import { generarCodigoTotp } from '@/server/auth/totp';
import { crearCliente } from '@/server/clientes/servicio';
import { crearPedido } from '@/server/pedidos/servicio';
import { registrarVentaExhibidor } from '@/server/exhibidores/dinero';
import { crearExhibidor, enviarPiezas } from '@/server/exhibidores/servicio';
import { altaPieza } from '@/server/piezas/servicio';
import { crearVendedor } from '@/server/vendedores/servicio';
import { adminDePrueba, llaveTotp, truncarTodo, urlApp, urlOwner } from './utilidades';

let cookieActual: string | undefined;
vi.mock('next/headers', () => ({
  cookies: async () => ({
    get: (n: string) => (cookieActual && n === '__Host-kz_sesion' ? { value: cookieActual } : undefined),
  }),
}));
vi.mock('server-only', () => ({}));

const app = <T>(fn: Parameters<typeof conDbUrl<T>>[1]) => conDbUrl(urlApp(), fn);
beforeEach(async () => {
  cookieActual = undefined;
  await truncarTodo();
});

async function sesionCompleta() {
  const a = await conDbUrl(urlOwner(), (db) =>
    crearAdmin(db, { email: 'a@kazero.mx', password: 'contraseña-de-prueba-123' }, llaveTotp()),
  );
  const red = { ip: '203.0.113.7', userAgent: 'vitest' };
  const t = new Date();
  const pre = await app((db) =>
    iniciarLogin(db, { email: 'a@kazero.mx', password: 'contraseña-de-prueba-123', ...red }, t),
  );
  if (!pre.ok) throw new Error('login falló');
  const fin = await app((db) =>
    verificarSegundoFactor(
      db,
      { preToken: pre.preToken, codigo: generarCodigoTotp(a.secretoTotp, t), ...red },
      llaveTotp(),
      t,
    ),
  );
  if (!fin.ok) throw new Error('mfa falló');
  return fin.token;
}

async function pedidoDePrueba() {
  await app((db) =>
    altaPieza(db, {
      codigo: 'PD01',
      categoria: 'Anillos',
      descripcion: 'Aro',
      costoCentavos: 0,
      precioCentavos: 50000,
    }),
  );
  const adminId = await adminDePrueba();
  const clienteId = await app((db) => crearCliente(db, { nombre: 'Clienta Sintética' }));
  const vendedorId = await app((db) =>
    crearVendedor(db, { nombre: 'Perla Ejemplo', tipo: 'revendedora', comisionPct: '18.00' }),
  );
  await app((db) =>
    crearPedido(db, {
      key: randomUUID(),
      adminId,
      clienteId,
      vendedorId,
      codigos: ['PD01'],
      cuentaTarjeta: true,
      descuentoManualCentavos: 0,
    }),
  );
  return vendedorId;
}

const bytes = async (r: Response) => new TextDecoder().decode((await r.arrayBuffer()).slice(0, 5));

describe('PDF de deudores', () => {
  it('sin cookie → 401 JSON', async () => {
    const { GET } = await import('@/app/panel/reportes/deudores/pdf/route');
    const res = await GET(new Request('http://localhost/panel/reportes/deudores/pdf'));
    expect(res.status).toBe(401);
    expect(await res.json()).toEqual({ error: 'no_autenticado' });
    expect(res.headers.get('cache-control')).toContain('no-store');
  });

  it('con sesión → 200, application/pdf, adjunto y no-store', async () => {
    cookieActual = await sesionCompleta();
    await pedidoDePrueba();
    const { GET } = await import('@/app/panel/reportes/deudores/pdf/route');
    const res = await GET(new Request('http://localhost/panel/reportes/deudores/pdf'));
    expect(res.status).toBe(200);
    expect(res.headers.get('content-type')).toBe('application/pdf');
    expect(res.headers.get('content-disposition')).toBe(`attachment; filename="deudores-${hoyMX()}.pdf"`);
    expect(res.headers.get('cache-control')).toContain('no-store');
    expect(await bytes(res)).toBe('%PDF-');
  });

  it('con filtro de vendedora el nombre del archivo la incluye; un uuid inválido se ignora', async () => {
    cookieActual = await sesionCompleta();
    const vid = await pedidoDePrueba();
    const { GET } = await import('@/app/panel/reportes/deudores/pdf/route');
    const f = await GET(new Request(`http://localhost/panel/reportes/deudores/pdf?vendedor=${vid}`));
    expect(f.headers.get('content-disposition')).toBe(
      `attachment; filename="deudores-${hoyMX()}-perla-ejemplo.pdf"`,
    );
    const x = await GET(new Request('http://localhost/panel/reportes/deudores/pdf?vendedor=nada'));
    expect(x.headers.get('content-disposition')).toBe(`attachment; filename="deudores-${hoyMX()}.pdf"`);
  });
});

describe('PDF de comisiones', () => {
  const ruta = 'http://localhost/panel/reportes/comisiones/pdf';
  const importar = async () => (await import('@/app/panel/reportes/comisiones/pdf/route')).GET;

  it('sin cookie → 401 JSON', async () => {
    const res = await (await importar())(new Request(ruta));
    expect(res.status).toBe(401);
  });

  it('con sesión y sin corte → 200 del periodo en curso, con las fechas en el nombre', async () => {
    cookieActual = await sesionCompleta();
    const hoy = hoyMX();
    const res = await (await importar())(new Request(ruta));
    expect(res.status).toBe(200);
    expect(res.headers.get('content-type')).toBe('application/pdf');
    expect(res.headers.get('content-disposition')).toBe(
      `attachment; filename="comisiones-${hoy}_${hoy}.pdf"`,
    );
    expect(res.headers.get('cache-control')).toContain('no-store');
    expect(await bytes(res)).toBe('%PDF-');
  });

  it('con un corte cerrado → 200 con el periodo del corte; el filtro de asociado va en el nombre', async () => {
    cookieActual = await sesionCompleta();
    const vid = await pedidoDePrueba();
    const corteId = await app(async (db) => {
      const r = await db.execute<{ id: string }>(
        sql`INSERT INTO corte_comision (desde, hasta, admin_id)
            VALUES ('2026-10-01', '2026-12-10', (SELECT id FROM admin LIMIT 1)) RETURNING id`,
      );
      return r.rows[0]!.id;
    });
    const GET = await importar();
    const res = await GET(new Request(`${ruta}?corte=${corteId}`));
    expect(res.status).toBe(200);
    expect(res.headers.get('content-disposition')).toBe(
      'attachment; filename="comisiones-2026-10-01_2026-12-10.pdf"',
    );
    const f = await GET(new Request(`${ruta}?corte=${corteId}&vendedor=${vid}`));
    expect(f.headers.get('content-disposition')).toBe(
      'attachment; filename="comisiones-2026-10-01_2026-12-10-perla-ejemplo.pdf"',
    );
  });

  it('corte mal formado → 400; corte que no existe → 404', async () => {
    cookieActual = await sesionCompleta();
    const GET = await importar();
    expect((await GET(new Request(`${ruta}?corte=nada`))).status).toBe(400);
    expect((await GET(new Request(`${ruta}?corte=${randomUUID()}`))).status).toBe(404);
  });
});

describe('PDF de exhibidores', () => {
  const ruta = 'http://localhost/panel/reportes/exhibidores/pdf';

  it('sin cookie → 401 JSON', async () => {
    const { GET } = await import('@/app/panel/reportes/exhibidores/pdf/route');
    const res = await GET(new Request(`${ruta}?mes=2026-10`));
    expect(res.status).toBe(401);
    expect(await res.json()).toEqual({ error: 'no_autenticado' });
    expect(res.headers.get('cache-control')).toContain('no-store');
  });

  it('con sesión → 200 y nombre con el mes', async () => {
    cookieActual = await sesionCompleta();
    const { GET } = await import('@/app/panel/reportes/exhibidores/pdf/route');
    const res = await GET(new Request(`${ruta}?mes=2026-10`));
    expect(res.status).toBe(200);
    expect(res.headers.get('content-type')).toBe('application/pdf');
    expect(res.headers.get('content-disposition')).toBe('attachment; filename="exhibidores-2026-10.pdf"');
    expect(await bytes(res)).toBe('%PDF-');
  });

  it('con ?exhibidor= el nombre del archivo lleva el exhibidor con slug', async () => {
    cookieActual = await sesionCompleta();
    const vendedorId = await app((db) =>
      crearVendedor(db, { nombre: 'Perla Ejemplo', tipo: 'revendedora', comisionPct: '10.00' }),
    );
    const exhibidorId = await app((db) =>
      crearExhibidor(db, { vendedorId, nombre: 'Salón Prueba', fechaEnvio: '2026-10-01' }),
    );
    // La hoja solo existe si el exhibidor tiene piezas al cierre (o ventas, si se piden): se le envía una pieza hoy.
    await app((db) =>
      altaPieza(db, {
        codigo: 'EX01',
        categoria: 'Aretes',
        descripcion: 'Arete',
        costoCentavos: 0,
        precioCentavos: 10000,
      }),
    );
    await app((db) => enviarPiezas(db, { exhibidorId, codigos: ['EX01'] }));
    const mesActual = hoyMX().slice(0, 7);
    const { GET } = await import('@/app/panel/reportes/exhibidores/pdf/route');
    const res = await GET(new Request(`${ruta}?mes=${mesActual}&exhibidor=${exhibidorId}`));
    expect(res.status).toBe(200);
    expect(res.headers.get('content-disposition')).toBe(
      `attachment; filename="exhibidores-${mesActual}-salon-prueba.pdf"`,
    );
  });

  it('?ventas=1 incluye las ventas del mes y cualquier otro valor cuenta como apagado', async () => {
    cookieActual = await sesionCompleta();
    const adminId = await adminDePrueba();
    const vendedorId = await app((db) =>
      crearVendedor(db, { nombre: 'Perla Ejemplo', tipo: 'revendedora', comisionPct: '10.00' }),
    );
    const exhibidorId = await app((db) =>
      crearExhibidor(db, { vendedorId, nombre: 'Salón Prueba', fechaEnvio: '2026-10-01' }),
    );
    for (const codigo of ['EV01', 'EV02'])
      await app((db) =>
        altaPieza(db, {
          codigo,
          categoria: 'Aretes',
          descripcion: 'Arete',
          costoCentavos: 0,
          precioCentavos: 10000,
        }),
      );
    await app((db) => enviarPiezas(db, { exhibidorId, codigos: ['EV01', 'EV02'] }));
    // Se vende una y queda la otra: la hoja sale con y sin ventas, y solo cambia la sección «Ventas del mes».
    await app((db) =>
      registrarVentaExhibidor(db, {
        key: randomUUID(),
        adminId,
        exhibidorId,
        codigos: ['EV01'],
        clienteId: null,
        cobradoCentavos: 0,
        metodo: 'efectivo',
      }),
    );
    const mesActual = hoyMX().slice(0, 7);
    const { GET } = await import('@/app/panel/reportes/exhibidores/pdf/route');
    // Mismo contenido → mismo tamaño: la fecha de creación del PDF tiene longitud fija.
    const tamano = async (v: string) => {
      const res = await GET(new Request(`${ruta}?mes=${mesActual}&ventas=${v}`));
      expect(res.status).toBe(200);
      const b = new Uint8Array(await res.arrayBuffer());
      expect(new TextDecoder().decode(b.slice(0, 5))).toBe('%PDF-');
      return b.byteLength;
    };
    const apagado = await tamano('0');
    expect(await tamano('1')).toBeGreaterThan(apagado);
    expect(await tamano('si')).toBe(apagado);
    expect(await tamano('')).toBe(apagado);
  });

  it('un mes inválido → 400, sin llegar a la consulta', async () => {
    cookieActual = await sesionCompleta();
    const { GET } = await import('@/app/panel/reportes/exhibidores/pdf/route');
    const res = await GET(new Request(`${ruta}?mes=2026-13`));
    expect(res.status).toBe(400);
  });
});
