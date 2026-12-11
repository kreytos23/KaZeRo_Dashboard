import { MESES, mesSiguiente, motivoNoCerrable } from './comisiones';
import { diasEntre } from './fechas';

const diaMes = (iso: string) =>
  `${Number(iso.slice(8, 10))} de ${MESES[Number(iso.slice(5, 7)) - 1]!.toLowerCase()}`;

/** El reporte de deudores toca los días 12 y 26 de cada mes (hoy cuenta si coincide). */
export function proximoReporteDeudores(hoy: string): { fecha: string; dias: number } {
  const dia = Number(hoy.slice(8, 10));
  const fecha =
    dia <= 12
      ? `${hoy.slice(0, 7)}-12`
      : dia <= 26
        ? `${hoy.slice(0, 7)}-26`
        : `${mesSiguiente(`${hoy.slice(0, 7)}-01`).slice(0, 7)}-12`;
  return { fecha, dias: diasEntre(hoy, fecha) };
}

export function textoReporteDeudores(hoy: string): string {
  const { fecha, dias } = proximoReporteDeudores(hoy);
  if (dias === 0) return 'Hoy toca el reporte de deudores.';
  if (dias === 1) return `Próximo reporte de deudores: mañana, ${diaMes(fecha)}.`;
  return `Próximo reporte de deudores: ${diaMes(fecha)} (en ${dias} días).`;
}

/** Aviso del inicio: el periodo de comisiones en curso y si ya se puede cortar. */
export function textoCierre(
  abierto: { desde: string; hasta: string },
  hoy: string,
): { texto: string; cerrable: boolean } {
  if (motivoNoCerrable({ desde: abierto.desde, hasta: hoy, hoy }))
    return {
      texto: `Comisiones: ya se cortó hasta hoy; el siguiente periodo empieza el ${diaMes(abierto.desde)}.`,
      cerrable: false,
    };
  return {
    texto: `Comisiones en curso desde el ${diaMes(abierto.desde)}: ya se puede cortar.`,
    cerrable: true,
  };
}
