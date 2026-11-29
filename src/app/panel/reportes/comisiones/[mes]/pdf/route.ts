import { conDbLectura } from '@/db/client';
import { asociadosSinComision } from '@/domain/cobrado-metodo';
import { finDeMes, mesDeUrl } from '@/domain/comisiones';
import { uuidOpcional } from '@/server/acciones';
import { sesionDeApi } from '@/server/auth/sesion-actual';
import { reporteComisiones } from '@/server/comisiones/lecturas';
import { ErrorNegocio } from '@/server/errores';
import { cobradoConNombreEnPeriodo } from '@/server/reportes/cobrado-metodo';
import { pdfComisiones } from '@/server/pdf/generar';
import { nombreArchivoComisiones } from '@/server/pdf/nombres';
import { respuestaPdf } from '@/server/pdf/respuesta';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';
const SIN_CACHE = { 'Cache-Control': 'private, no-store' };

export async function GET(req: Request, { params }: { params: Promise<{ mes: string }> }) {
  const s = await sesionDeApi();
  if (!s) return Response.json({ error: 'no_autenticado' }, { status: 401, headers: SIN_CACHE });
  const { mes: mesUrl } = await params;
  const mes = mesDeUrl(mesUrl);
  if (!mes) return Response.json({ error: 'mes_invalido' }, { status: 400, headers: SIN_CACHE });
  const vendedorId = uuidOpcional(new URL(req.url).searchParams.get('vendedor')); // inválido → sin filtro
  try {
    const filtro = vendedorId ?? undefined;
    const [r, lista] = await conDbLectura((db) =>
      Promise.all([
        reporteComisiones(db, mes, { vendedorId: filtro }),
        cobradoConNombreEnPeriodo(db, { desde: mes, hasta: finDeMes(mes), vendedorId: filtro }),
      ]),
    );
    const cobrado = new Map(lista.map((a) => [a.vendedorId, a.cobrado]));
    // Cobraron sin pedidos comisionables: van aparte, sin comisión (la consulta ya respeta el filtro).
    const soloCobro = asociadosSinComision(
      lista,
      r.vendedoras.map((v) => v.vendedorId),
    );
    const nombre = vendedorId
      ? (r.vendedoras[0]?.vendedorNombre ?? soloCobro[0]?.vendedorNombre ?? null)
      : null;
    const bytes = await pdfComisiones(r, cobrado, soloCobro);
    return respuestaPdf(bytes, nombreArchivoComisiones(mesUrl, nombre));
  } catch (e) {
    if (e instanceof ErrorNegocio && e.codigo === 'no_encontrado')
      return Response.json({ error: 'no_encontrado' }, { status: 404, headers: SIN_CACHE });
    throw e;
  }
}
