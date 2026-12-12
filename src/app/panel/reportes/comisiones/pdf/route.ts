import { conDbLectura } from '@/db/client';
import { asociadosSinComision } from '@/domain/cobrado-metodo';
import { uuidOpcional } from '@/server/acciones';
import { sesionDeApi } from '@/server/auth/sesion-actual';
import { reporteComisiones } from '@/server/comisiones/lecturas';
import { ErrorNegocio } from '@/server/errores';
import { cobradoConNombreEnPeriodo, cobradoPorNotas } from '@/server/reportes/cobrado-metodo';
import { pdfComisiones } from '@/server/pdf/generar';
import { nombreArchivoComisiones } from '@/server/pdf/nombres';
import { respuestaPdf } from '@/server/pdf/respuesta';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';
const SIN_CACHE = { 'Cache-Control': 'private, no-store' };

export async function GET(req: Request) {
  const s = await sesionDeApi();
  if (!s) return Response.json({ error: 'no_autenticado' }, { status: 401, headers: SIN_CACHE });
  const q = new URL(req.url).searchParams;
  const vendedorId = uuidOpcional(q.get('vendedor')); // inválido → sin filtro
  const corteRaw = q.get('corte');
  // Sin `corte`: el periodo en curso. Un `corte` que no es uuid es un error del enlace, no «en curso».
  const corteId = corteRaw ? uuidOpcional(corteRaw) : null;
  if (corteRaw && !corteId)
    return Response.json({ error: 'corte_invalido' }, { status: 400, headers: SIN_CACHE });
  try {
    const filtro = vendedorId ?? undefined;
    const [r, lista, cobradoNotas] = await conDbLectura(async (db) => {
      const r = await reporteComisiones(db, corteId, { vendedorId: filtro });
      const lista = await cobradoConNombreEnPeriodo(db, {
        desde: r.desde,
        hasta: r.hasta,
        vendedorId: filtro,
      });
      const cobradoNotas = await cobradoPorNotas(
        db,
        r.vendedoras.flatMap((v) => v.pedidosDetalle.map((p) => p.pedidoId)),
      );
      return [r, lista, cobradoNotas] as const;
    });
    const cobrado = new Map(lista.map((a) => [a.vendedorId, a.cobrado]));
    // Cobraron sin pedidos comisionables: van aparte, sin comisión (la consulta ya respeta el filtro).
    const soloCobro = asociadosSinComision(
      lista,
      r.vendedoras.map((v) => v.vendedorId),
    );
    const nombre = vendedorId
      ? (r.vendedoras[0]?.vendedorNombre ?? soloCobro[0]?.vendedorNombre ?? null)
      : null;
    const bytes = await pdfComisiones(r, cobrado, soloCobro, cobradoNotas);
    return respuestaPdf(bytes, nombreArchivoComisiones(r.desde, r.hasta, nombre));
  } catch (e) {
    if (e instanceof ErrorNegocio && e.codigo === 'no_encontrado')
      return Response.json({ error: 'no_encontrado' }, { status: 404, headers: SIN_CACHE });
    throw e;
  }
}
