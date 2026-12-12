import { describe, expect, it, vi } from 'vitest';
import { fechaCorta } from '@/domain/fechas';
import { cacheControlPara, decidirAcceso } from '@/server/seguridad/acceso';
import type { ReporteComisiones } from '@/server/comisiones/lecturas';

vi.mock('server-only', () => ({}));

const { nombreArchivoComisiones, nombreArchivoDeudores, nombreArchivoExhibidores } =
  await import('@/server/pdf/nombres');
const { textoCierre } = await import('@/server/pdf/ComisionesPdf');
const { pdfComisiones, pdfDeudores, pdfExhibidores } = await import('@/server/pdf/generar');

describe('texto de cierre', () => {
  it('muestra el día en hora de México: un cierre a las 02:00 UTC cae el día anterior', () => {
    expect(textoCierre('2026-12-02T02:00:00.000Z')).toBe(`Corte cerrado el ${fechaCorta('2026-12-01')}`);
    expect(textoCierre('2026-12-02T10:00:00.000Z')).toBe(`Corte cerrado el ${fechaCorta('2026-12-02')}`);
    expect(textoCierre(null)).toBe('Corte cerrado');
  });
});

describe('nombres de archivo', () => {
  it('sin vendedora', () => {
    expect(nombreArchivoDeudores('2026-11-12')).toBe('deudores-2026-11-12.pdf');
    expect(nombreArchivoComisiones('2026-10-01', '2026-12-10')).toBe('comisiones-2026-10-01_2026-12-10.pdf');
    expect(nombreArchivoDeudores('2026-11-12', null)).toBe('deudores-2026-11-12.pdf');
  });
  it('con vendedora: minúsculas, sin acentos ni ñ, solo [a-z0-9-]', () => {
    expect(nombreArchivoDeudores('2026-11-12', 'Perla Ejemplo')).toBe(
      'deudores-2026-11-12-perla-ejemplo.pdf',
    );
    expect(nombreArchivoComisiones('2026-10-01', '2026-12-10', 'María Ñandú  Pérez!')).toBe(
      'comisiones-2026-10-01_2026-12-10-maria-nandu-perez.pdf',
    );
  });
  it('el slug se corta a 40 caracteres', () => {
    const n = nombreArchivoDeudores('2026-11-12', 'a'.repeat(100));
    expect(n).toBe(`deudores-2026-11-12-${'a'.repeat(40)}.pdf`);
  });
  it('una vendedora sin letras ni números no deja un guion colgado', () => {
    expect(nombreArchivoDeudores('2026-11-12', '!!!')).toBe('deudores-2026-11-12.pdf');
  });
});

const cabecera = (b: Uint8Array) => new TextDecoder().decode(b.slice(0, 5));

describe('PDF', () => {
  it('deudores: bytes de un PDF', async () => {
    const bytes = await pdfDeudores(
      {
        fecha: '2026-11-12',
        totalCentavos: 150000,
        numPedidos: 2,
        grupos: [
          {
            vendedorId: 'v1',
            vendedorNombre: 'Vendedora Ñandú',
            saldoCentavos: 150000,
            pedidos: [
              {
                pedidoId: 'p1',
                folio: 7,
                vendedorId: 'v1',
                vendedorNombre: 'Vendedora Ñandú',
                clienteNombre: 'Clienta Prueba',
                telefono: '5550000000',
                fecha: '2026-09-01',
                totalCentavos: 100000,
                pagadoCentavos: 0,
                saldoCentavos: 100000,
                dias: 72,
                atrasado: true,
              },
              {
                pedidoId: 'p2',
                folio: 8,
                vendedorId: 'v1',
                vendedorNombre: 'Vendedora Ñandú',
                clienteNombre: 'Otra Clienta',
                telefono: null,
                fecha: '2026-11-10',
                totalCentavos: 80000,
                pagadoCentavos: 30000,
                saldoCentavos: 50000,
                dias: 2,
                atrasado: false,
              },
            ],
          },
        ],
      },
      null,
    );
    expect(cabecera(bytes)).toBe('%PDF-');
  });

  it('comisiones: bytes de un PDF (corte cerrado y pagado)', async () => {
    const r: ReporteComisiones = {
      desde: '2026-11-01',
      hasta: '2026-12-10',
      corteId: 'corte-1',
      nombre: '1 nov – 10 dic 2026',
      cerrado: true,
      cerradoAt: '2026-12-02T10:00:00.000Z',
      cerrable: false,
      motivoNoCerrable: null,
      totalCentavos: 18000,
      numPedidos: 1,
      vendedoras: [
        {
          vendedorId: 'v1',
          vendedorNombre: 'Vendedora Prueba',
          pedidos: 1,
          baseCentavos: 100000,
          comisionCentavos: 18000,
          pct: '18.00',
          estadoPago: 'pagado',
          pago: { id: 'x', fecha: '2026-12-05', metodo: 'transferencia', nota: null, montoCentavos: 18000 },
          pedidosDetalle: [
            {
              pedidoId: 'p1',
              folio: 7,
              clienteNombre: 'Clienta Prueba',
              vendedorId: 'v1',
              vendedorNombre: 'Vendedora Prueba',
              fechaLiquidacion: '2026-11-20',
              baseCentavos: 100000,
              pct: '18.00',
              montoCentavos: 18000,
            },
          ],
        },
      ],
    };
    expect(cabecera(await pdfComisiones(r))).toBe('%PDF-');
    const cobrado = new Map([
      ['v1', { efectivoCentavos: 50000, transferenciaCentavos: 2550, otrosCentavos: 0 }],
    ]);
    expect(cabecera(await pdfComisiones(r, cobrado))).toBe('%PDF-');
    // Desglose por pedido: sin «Otros» (tabla de 7 columnas) y con «Otros» (8 columnas).
    const sinOtros = new Map([
      ['p1', { efectivoCentavos: 90000, transferenciaCentavos: 10000, otrosCentavos: 0 }],
    ]);
    const conOtros = new Map([
      ['p1', { efectivoCentavos: 90000, transferenciaCentavos: 9000, otrosCentavos: 1000 }],
    ]);
    expect(cabecera(await pdfComisiones(r, cobrado, [], sinOtros))).toBe('%PDF-');
    expect(cabecera(await pdfComisiones(r, cobrado, [], conOtros))).toBe('%PDF-');
    expect(cabecera(await pdfComisiones({ ...r, cerrado: false, vendedoras: [] }))).toBe('%PDF-');
    // Asociados que cobraron sin pedidos comisionables: van aparte, también con el reporte vacío.
    const soloCobro = [
      {
        vendedorId: 'v2',
        vendedorNombre: 'Asociado Sin Comisión',
        cobrado: { efectivoCentavos: 30000, transferenciaCentavos: 0, otrosCentavos: 500 },
      },
    ];
    expect(cabecera(await pdfComisiones(r, cobrado, soloCobro))).toBe('%PDF-');
    expect(
      cabecera(await pdfComisiones({ ...r, cerrado: false, vendedoras: [] }, new Map(), soloCobro)),
    ).toBe('%PDF-');
  });
});

describe('acceso a las rutas de PDF', () => {
  it.each([
    '/panel/reportes/deudores/pdf',
    '/panel/reportes/comisiones/pdf',
    '/panel/reportes/exhibidores/pdf',
  ])('%s exige sesión y no se cachea', (ruta) => {
    expect(decidirAcceso(ruta, false)).toBe('redirigir_login');
    expect(decidirAcceso(ruta, true)).toBe('pasar');
    expect(cacheControlPara(ruta)).toBe('private, no-store');
  });
});

describe('PDF de exhibidores', () => {
  const hoja = {
    exhibidorId: '00000000-0000-4000-8000-000000000001',
    nombre: 'Salón Prueba',
    vendedorNombre: 'Perla Ejemplo',
    piezasAlCierre: [
      { codigo: 'ZZ01', descripcion: 'Arete sintético', precioCentavos: 10000 },
      {
        codigo: 'ZZ02',
        descripcion:
          'Collar sintético con una descripción larga que debe pasar a una segunda línea en la tabla',
        precioCentavos: 22500,
      },
    ],
    ventas: [
      {
        pedidoId: '00000000-0000-4000-8000-000000000002',
        folio: 12,
        fecha: '2026-10-05',
        piezas: 1,
        totalCentavos: 10000,
        cobradoCentavos: 500,
        efectivoCentavos: 300,
        transferenciaCentavos: 200,
        otrosCentavos: 0,
        saldoCentavos: 9500,
        estado: 'abierto' as const,
      },
    ],
  };
  const r = { mes: '2026-10-01', enCurso: false, hoy: '2026-11-24', hojas: [hoja] };
  it('una hoja, con y sin ventas del mes: bytes de un PDF', async () => {
    expect(cabecera(await pdfExhibidores(r, [hoja]))).toBe('%PDF-');
    expect(cabecera(await pdfExhibidores(r, [hoja], { ventas: true }))).toBe('%PDF-');
  });
  it('con «Otros» en alguna nota también se genera (columna extra y totales)', async () => {
    const con = {
      ...hoja,
      ventas: [{ ...hoja.ventas[0]!, efectivoCentavos: 0, transferenciaCentavos: 0, otrosCentavos: 500 }],
    };
    expect(cabecera(await pdfExhibidores(r, [con], { ventas: true }))).toBe('%PDF-');
  });
  it('una hoja sin piezas al cierre también se genera', async () => {
    const vacia = { ...hoja, piezasAlCierre: [], ventas: [] };
    expect(cabecera(await pdfExhibidores(r, [vacia], { ventas: true }))).toBe('%PDF-');
  });
  it('sin hojas: también genera el PDF', async () => {
    const bytes = await pdfExhibidores(
      { mes: '2026-11-01', enCurso: true, hoy: '2026-11-24', hojas: [] },
      [],
    );
    expect(cabecera(bytes)).toBe('%PDF-');
  });
  it('nombre con y sin exhibidor', () => {
    expect(nombreArchivoExhibidores('2026-10')).toBe('exhibidores-2026-10.pdf');
    expect(nombreArchivoExhibidores('2026-10', 'Salón Prueba')).toBe('exhibidores-2026-10-salon-prueba.pdf');
  });
});
