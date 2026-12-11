const slug = (t: string) =>
  t
    .normalize('NFD')
    .replace(/\p{M}/gu, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 40)
    .replace(/-+$/, '');

function nombre(base: string, vendedora?: string | null) {
  const s = vendedora ? slug(vendedora) : '';
  return `${base}${s ? `-${s}` : ''}.pdf`;
}

/** 'deudores-2026-11-12.pdf' | 'deudores-2026-11-12-perla-ejemplo.pdf' */
export const nombreArchivoDeudores = (fecha: string, vendedora?: string | null) =>
  nombre(`deudores-${fecha}`, vendedora);

/** 'comisiones-2026-10-01_2026-12-10.pdf' | 'comisiones-2026-10-01_2026-12-10-perla-ejemplo.pdf' */
export const nombreArchivoComisiones = (desde: string, hasta: string, vendedora?: string | null) =>
  nombre(`comisiones-${desde}_${hasta}`, vendedora);

/** 'exhibidores-2026-11.pdf' | 'exhibidores-2026-11-salon-ejemplo.pdf' */
export const nombreArchivoExhibidores = (mes: string, exhibidor?: string | null) =>
  nombre(`exhibidores-${mes}`, exhibidor);
