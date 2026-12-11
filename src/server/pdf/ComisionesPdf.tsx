import { Document, Page, Text, View } from '@react-pdf/renderer';
import { ETIQUETA_METODO, textoCobrado } from '@/app/panel/pedidos/etiquetas';
import { COBRADO_VACIO, type AsociadoCobro, type CobradoPorMetodo } from '@/domain/cobrado-metodo';
import { formatoMXN, porcentajeLegible } from '@/domain/dinero';
import { fechaCorta, hoyMX } from '@/domain/fechas';
import { formatoFolio } from '@/domain/pedidos';
import { vistaEstadoPago } from '@/features/ui/estado-visual';
import type { ReporteComisiones, VendedoraComision } from '@/server/comisiones/lecturas';
import { Encabezado, Fila, Pie, estilos } from './estilos';

const estadoPago = (v: VendedoraComision) =>
  v.estadoPago === 'pagado' && v.pago
    ? `Pagado el ${fechaCorta(v.pago.fecha)} (${ETIQUETA_METODO[v.pago.metodo]})`
    : vistaEstadoPago(v.estadoPago).texto;

const A_RESUMEN = [34, 8, 12, 23, 23];
const L_RESUMEN: ('l' | 'r')[] = ['l', 'r', 'r', 'r', 'r'];
const A_DETALLE = [12, 32, 20, 18, 18];
const A_COBRO = [34, 22, 22, 22];
const L_COBRO: ('l' | 'r')[] = ['l', 'r', 'r', 'r'];
const L_DETALLE: ('l' | 'r')[] = ['l', 'l', 'l', 'r', 'r'];

/** «Corte cerrado el 1/12/2026»: el instante de cierre (UTC) se muestra en el día de México. */
export function textoCierre(cerradoAt: string | null): string {
  return `Corte cerrado${cerradoAt ? ` el ${fechaCorta(hoyMX(new Date(cerradoAt)))}` : ''}`;
}

export function ComisionesPdf({
  r,
  cobrado,
  soloCobro = [],
  logo,
}: {
  r: ReporteComisiones;
  /** Lo cobrado en el periodo por método, por asociado (vista adicional, no cambia la comisión). */
  cobrado: ReadonlyMap<string, CobradoPorMetodo>;
  /** Cobraron en el periodo sin pedidos comisionables: van aparte, sin comisión. */
  soloCobro?: readonly AsociadoCobro[];
  logo: Buffer;
}) {
  return (
    <Document title={`Comisiones — ${r.nombre}`} author="KaZeRo">
      <Page size="LETTER" style={estilos.pagina}>
        <Encabezado
          logo={logo}
          titulo={`Comisiones — ${r.nombre}`}
          meta={[
            `Generado el ${fechaCorta(hoyMX())}`,
            r.cerrado ? textoCierre(r.cerradoAt) : 'Estimado, sin cerrar',
          ]}
        />
        {r.vendedoras.length === 0 && <Text style={estilos.vacio}>No hay comisiones en este periodo.</Text>}
        {r.vendedoras.map((v) => (
          <View key={v.vendedorId} style={estilos.grupo}>
            <Text style={estilos.grupoTitulo} minPresenceAhead={80}>
              {v.vendedorNombre}
            </Text>
            <Fila
              estilo={estilos.filaCab}
              anchos={A_RESUMEN}
              alinear={L_RESUMEN}
              celdas={['Estado de pago', '%', 'Pedidos', 'Base', 'Comisión']}
            />
            <Fila
              anchos={A_RESUMEN}
              alinear={L_RESUMEN}
              celdas={[
                estadoPago(v),
                v.pct ? `${porcentajeLegible(v.pct)}%` : '',
                String(v.pedidos),
                formatoMXN(v.baseCentavos),
                formatoMXN(v.comisionCentavos),
              ]}
            />
            <Text style={estilos.cobrado}>
              Cobrado en el periodo: {textoCobrado(cobrado.get(v.vendedorId) ?? COBRADO_VACIO)}
            </Text>
            {v.pedidosDetalle.length > 0 && (
              <View style={{ marginTop: 6 }}>
                <Fila
                  estilo={estilos.filaCab}
                  anchos={A_DETALLE}
                  alinear={L_DETALLE}
                  celdas={['Folio', 'Clienta', 'Liquidado', 'Base', 'Comisión']}
                />
                {v.pedidosDetalle.map((p) => (
                  <Fila
                    key={p.pedidoId}
                    anchos={A_DETALLE}
                    alinear={L_DETALLE}
                    celdas={[
                      formatoFolio(p.folio),
                      p.clienteNombre,
                      fechaCorta(p.fechaLiquidacion),
                      formatoMXN(p.baseCentavos),
                      formatoMXN(p.montoCentavos),
                    ]}
                  />
                ))}
              </View>
            )}
          </View>
        ))}
        {soloCobro.length > 0 && (
          <View style={estilos.grupo}>
            <Text style={estilos.grupoTitulo} minPresenceAhead={60}>
              Cobraron sin pedidos comisionables
            </Text>
            <Fila
              estilo={estilos.filaCab}
              anchos={A_COBRO}
              alinear={L_COBRO}
              celdas={['Asociado', ETIQUETA_METODO.efectivo, ETIQUETA_METODO.transferencia, 'Otros']}
            />
            {soloCobro.map((a) => (
              <Fila
                key={a.vendedorId}
                anchos={A_COBRO}
                alinear={L_COBRO}
                celdas={[
                  a.vendedorNombre,
                  formatoMXN(a.cobrado.efectivoCentavos),
                  formatoMXN(a.cobrado.transferenciaCentavos),
                  formatoMXN(a.cobrado.otrosCentavos),
                ]}
              />
            ))}
            <Text style={estilos.cobrado}>Sin comisión: no tienen pedidos comisionables en el periodo.</Text>
          </View>
        )}
        <View style={estilos.total}>
          <Text>
            Total ({r.numPedidos} pedidos): {formatoMXN(r.totalCentavos)}
          </Text>
        </View>
        <Pie />
      </Page>
    </Document>
  );
}
