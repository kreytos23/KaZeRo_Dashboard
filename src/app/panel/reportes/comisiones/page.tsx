import Link from 'next/link';
import { notFound } from 'next/navigation';
import { conDbLectura } from '@/db/client';
import { COBRADO_VACIO, asociadosSinComision, totalesComision } from '@/domain/cobrado-metodo';
import { nombrePeriodo } from '@/domain/comisiones';
import { formatoMXN, porcentajeLegible } from '@/domain/dinero';
import { fechaCorta, hoyMX } from '@/domain/fechas';
import { formatoFolio } from '@/domain/pedidos';
import { Selector } from '@/features/ui/Campo';
import { EstadoVacio } from '@/features/ui/EstadoVacio';
import { FormFiltros } from '@/features/ui/FormFiltros';
import { EtiquetaEstado } from '@/features/ui/EtiquetaEstado';
import { vistaEstadoPago } from '@/features/ui/estado-visual';
import { uuidOpcional } from '@/server/acciones';
import { requerirSesion } from '@/server/auth/sesion-actual';
import { cortesComisiones, reporteComisiones } from '@/server/comisiones/lecturas';
import { ErrorNegocio } from '@/server/errores';
import { cobradoConNombreEnPeriodo, cobradoPorNotas } from '@/server/reportes/cobrado-metodo';
import { listarVendedores } from '@/server/vendedores/servicio';
import { ETIQUETA_METODO, textoCobrado } from '../../pedidos/etiquetas';
import { SelectorVendedora } from '../SelectorVendedora';
import { FormCerrarCorte, FormRegistrarPagoComision, PagoRegistrado } from './FormsComisiones';

export const metadata = { title: 'Comisiones' };

const AVISOS = new Map([
  ['cerrado', 'Corte cerrado: los pedidos y montos quedaron congelados.'],
  ['pagado', 'Pago registrado.'],
  ['deshecho', 'Pago deshecho.'],
]);
const fechaMX = (iso: string) => fechaCorta(hoyMX(new Date(iso)));

export default async function Comisiones({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  await requerirSesion();
  const sp = await searchParams;
  const vendedorId = uuidOpcional(typeof sp.vendedor === 'string' ? sp.vendedor : null) ?? '';
  const hoy = hoyMX();
  const corteId = uuidOpcional(typeof sp.corte === 'string' ? sp.corte : null);
  // El reporte completo (no filtrado): el cierre y su confirmación siempre hablan de todo el periodo.
  const { cortes, vendedores, r, cobradoLista, cobradoNotas } = await conDbLectura(async (db) => {
    const cortes = await cortesComisiones(db, hoy);
    // Vista adicional: lo cobrado en el periodo por método (no toca la comisión).
    const r = await reporteComisiones(db, corteId, { hoy, abierto: cortes.abierto });
    const [vendedores, cobradoLista, cobradoNotas] = await Promise.all([
      listarVendedores(db),
      cobradoConNombreEnPeriodo(db, {
        desde: r.desde,
        hasta: r.hasta,
        vendedorId: vendedorId || undefined,
      }),
      // Desglose por método de cada pedido comisionable (lo aplicado vigente a la nota).
      cobradoPorNotas(
        db,
        r.vendedoras.flatMap((v) => v.pedidosDetalle.map((p) => p.pedidoId)),
      ),
    ]);
    return { cortes, vendedores, r, cobradoLista, cobradoNotas };
  }).catch((e: unknown) => {
    if (e instanceof ErrorNegocio && e.codigo === 'no_encontrado') notFound();
    throw e;
  });
  const vendedoras = vendedorId ? r.vendedoras.filter((x) => x.vendedorId === vendedorId) : r.vendedoras;
  const cobrado = new Map(cobradoLista.map((a) => [a.vendedorId, a.cobrado]));
  // Cobraron en el periodo sin pedidos comisionables: no tienen tarjeta de comisión, pero su efectivo también cuenta.
  // La consulta ya viene filtrada por asociado.
  const soloCobro = asociadosSinComision(
    cobradoLista,
    r.vendedoras.map((x) => x.vendedorId),
  );
  const totalCentavos = vendedoras.reduce((s, x) => s + x.comisionCentavos, 0);
  const numPedidos = vendedoras.reduce((s, x) => s + x.pedidos, 0);
  const totalGeneral = totalesComision(
    vendedoras.flatMap((x) => x.pedidosDetalle),
    cobradoNotas,
  );
  const opcionesCorte = [
    { valor: '', texto: `En curso (desde ${fechaCorta(cortes.abierto.desde)})` },
    ...cortes.cerrados.map((c) => ({
      valor: c.id,
      texto: `${nombrePeriodo(c.desde, c.hasta)} · cerrado el ${fechaMX(c.cerradoAt)}`,
    })),
  ];
  const pdf = '/panel/reportes/comisiones/pdf';
  const pdfCorte = r.corteId ? `corte=${r.corteId}` : '';
  const aviso = typeof sp.aviso === 'string' ? AVISOS.get(sp.aviso) : undefined;
  const hrefPdf = (vendedor: string) => {
    const q = [pdfCorte, vendedor ? `vendedor=${vendedor}` : ''].filter(Boolean).join('&');
    return q ? `${pdf}?${q}` : pdf;
  };
  return (
    <div className="flex flex-col gap-6">
      {aviso && (
        <p role="status" className="aviso-exito">
          {aviso}
        </p>
      )}
      <FormFiltros className="flex flex-wrap items-end gap-2">
        <Selector etiqueta="Periodo" name="corte" defaultValue={r.corteId ?? ''} opciones={opcionesCorte} />
        <SelectorVendedora vendedores={vendedores} actual={vendedorId} />
      </FormFiltros>

      <div className="flex flex-wrap items-end justify-between gap-x-6 gap-y-3">
        <div className="flex flex-col gap-1">
          <h2 className="text-destacado font-bold tabular-nums">
            {r.nombre}: {formatoMXN(totalCentavos)}
          </h2>
          <p className="text-dato text-tinta-suave">
            {numPedidos} {numPedidos === 1 ? 'pedido' : 'pedidos'}
            {r.cerrado && r.cerradoAt ? ` · cerrado el ${fechaMX(r.cerradoAt)}` : ` · en curso hasta hoy`}
          </p>
          {numPedidos > 0 && (
            <p className="text-dato tabular-nums text-tinta-suave">
              Total pedidos {formatoMXN(totalGeneral.baseCentavos)} ·{' '}
              {textoCobrado(totalGeneral, { sinOtros: !totalGeneral.hayOtros })}
            </p>
          )}
        </div>
        <a href={hrefPdf(vendedorId)} download className="boton-secundario">
          Descargar PDF
        </a>
      </div>

      {!r.cerrado && (
        <div className="flex flex-col gap-3">
          <p className="aviso-atencion">Estimado con el % actual; se congela al cerrar el corte.</p>
          {r.cerrable ? (
            <FormCerrarCorte
              vendedor={vendedorId}
              desde={r.desde}
              hoy={hoy}
              lineas={r.vendedoras.flatMap((v) =>
                v.pedidosDetalle.map((p) => ({
                  fechaLiquidacion: p.fechaLiquidacion,
                  montoCentavos: p.montoCentavos,
                })),
              )}
            />
          ) : (
            <div className="flex flex-col items-start gap-2">
              <button type="button" disabled className="boton-primario">
                Cerrar corte
              </button>
              {r.motivoNoCerrable && <p className="text-dato text-tinta-suave">{r.motivoNoCerrable}</p>}
            </div>
          )}
        </div>
      )}

      {vendedoras.length === 0 ? (
        <EstadoVacio
          titulo="Sin comisiones en este periodo."
          detalle="Aparecen aquí los pedidos liquidados que entran en el periodo."
        />
      ) : (
        <div className="grid items-start gap-4 lg:grid-cols-2">
          {vendedoras.map((x) => {
            const totales = totalesComision(x.pedidosDetalle, cobradoNotas);
            return (
              <details key={x.vendedorId} open className="tarjeta">
                <summary className="flex min-h-14 cursor-pointer flex-wrap items-center justify-between gap-x-4 gap-y-1 py-3 ps-4 pe-10">
                  <span className="flex flex-col">
                    <span className="text-lg font-semibold">{x.vendedorNombre}</span>
                    <span className="text-meta text-tinta-suave">
                      {x.pct ? `${porcentajeLegible(x.pct)} %` : 'Sin %'} · {x.pedidos}{' '}
                      {x.pedidos === 1 ? 'pedido' : 'pedidos'}
                    </span>
                  </span>
                  <span className="flex flex-wrap items-center gap-3">
                    <span className="text-monto font-semibold tabular-nums">
                      {formatoMXN(x.comisionCentavos)}
                    </span>
                    <EtiquetaEstado vista={vistaEstadoPago(x.estadoPago)} />
                  </span>
                </summary>
                <div className="flex flex-col gap-4 border-t border-borde px-4 py-3">
                  <p className="text-dato tabular-nums">
                    <span className="font-medium">Cobrado en el periodo:</span>{' '}
                    {textoCobrado(cobrado.get(x.vendedorId) ?? COBRADO_VACIO)}
                  </p>
                  {r.cerrado && r.corteId && x.estadoPago === 'pendiente' && (
                    <FormRegistrarPagoComision
                      corte={r.corteId ?? ''}
                      vendedor={vendedorId}
                      corteId={r.corteId}
                      vendedorId={x.vendedorId}
                      montoTexto={formatoMXN(x.comisionCentavos)}
                      hoy={hoy}
                    />
                  )}
                  {x.pago && (
                    <PagoRegistrado
                      corte={r.corteId ?? ''}
                      vendedor={vendedorId}
                      pagoId={x.pago.id}
                      resumen={`Pagado el ${fechaCorta(x.pago.fecha)} · ${ETIQUETA_METODO[x.pago.metodo]}${
                        x.pago.nota ? ` · ${x.pago.nota}` : ''
                      }`}
                    />
                  )}
                  {x.pedidosDetalle.length > 0 && (
                    <ul className="flex flex-col divide-y divide-borde">
                      {x.pedidosDetalle.map((p) => (
                        <li key={p.pedidoId} className="flex flex-col gap-0.5 py-2 text-dato">
                          <div className="flex flex-wrap items-center gap-x-3">
                            <Link
                              href={`/panel/pedidos/${p.folio}`}
                              className="enlace inline-flex min-h-11 items-center text-monto font-semibold"
                            >
                              {formatoFolio(p.folio)}
                            </Link>
                            <span className="min-w-0 flex-1 font-medium">{p.clienteNombre}</span>
                            <span className="font-semibold tabular-nums">{formatoMXN(p.montoCentavos)}</span>
                          </div>
                          <p className="text-meta text-tinta-suave tabular-nums">
                            Liquidado el {fechaCorta(p.fechaLiquidacion)} · total {formatoMXN(p.baseCentavos)}{' '}
                            ·{' '}
                            {textoCobrado(cobradoNotas.get(p.pedidoId) ?? COBRADO_VACIO, {
                              sinOtros: !(cobradoNotas.get(p.pedidoId)?.otrosCentavos ?? 0),
                            })}
                          </p>
                        </li>
                      ))}
                      <li className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-0.5 py-2 text-dato font-semibold tabular-nums">
                        <span>Totales</span>
                        <span>
                          Total {formatoMXN(totales.baseCentavos)} ·{' '}
                          {textoCobrado(totales, { sinOtros: !totales.hayOtros })} · Comisión{' '}
                          {formatoMXN(totales.comisionCentavos)}
                        </span>
                      </li>
                    </ul>
                  )}
                  <a
                    href={hrefPdf(x.vendedorId)}
                    download
                    className="enlace inline-flex min-h-11 items-center self-start text-meta"
                  >
                    Descargar PDF de {x.vendedorNombre}
                  </a>
                </div>
              </details>
            );
          })}
        </div>
      )}

      {soloCobro.length > 0 && (
        <section aria-labelledby="cobro-sin-comision" className="flex flex-col gap-2">
          <h2 id="cobro-sin-comision" className="text-lg font-semibold">
            Cobraron sin pedidos comisionables
          </h2>
          <ul className="tarjeta flex flex-col divide-y divide-borde px-4">
            {soloCobro.map((a) => (
              <li
                key={a.vendedorId}
                className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-0.5 py-2 text-dato"
              >
                <span className="flex flex-col">
                  <span className="font-semibold">{a.vendedorNombre}</span>
                  <span className="tabular-nums">
                    <span className="font-medium">Cobrado en el periodo:</span> {textoCobrado(a.cobrado)}
                  </span>
                </span>
                <span className="text-meta text-tinta-suave">Sin comisión</span>
              </li>
            ))}
          </ul>
        </section>
      )}
    </div>
  );
}
