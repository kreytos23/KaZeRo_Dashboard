'use server';

import { revalidatePath } from 'next/cache';
import { redirect } from 'next/navigation';
import { conDb } from '@/db/client';
import type { EstadoAccion } from '@/features/ui/estado';
import { ejecutarAccion, texto, uuidDe } from '@/server/acciones';
import { requerirSesion } from '@/server/auth/sesion-actual';
import { ErrorNegocio } from '@/server/errores';
import {
  anularPagoComision,
  cerrarCorteComisiones,
  registrarPagoComision,
} from '@/server/comisiones/servicio';

function refrescar() {
  revalidatePath('/panel/reportes/comisiones');
  revalidatePath('/panel/vendedores/[id]', 'page');
}

/** Vuelve al corte (vacío = en curso) y la vendedora que la usuaria estaba viendo, con el aviso de éxito. */
function volver(fd: FormData, aviso: 'cerrado' | 'pagado' | 'deshecho', corteId?: string): never {
  const q = new URLSearchParams({ aviso });
  const corte = corteId ?? texto(fd, 'corte').slice(0, 36);
  if (corte) q.set('corte', corte);
  const vendedor = texto(fd, 'vendedor');
  if (vendedor) q.set('vendedor', vendedor);
  redirect(`/panel/reportes/comisiones?${q}`);
}

export async function accionCerrarCorte(_: EstadoAccion, fd: FormData): Promise<EstadoAccion> {
  const { adminId } = await requerirSesion();
  return ejecutarAccion(async () => {
    // Irreversible: la casilla `required` no basta, un POST directo la saltaría.
    if (texto(fd, 'confirmo') !== 'on')
      throw new ErrorNegocio('confirmacion', 'Marca la casilla para confirmar el cierre.');
    // Nunca se pasa `hoy`: el servicio usa la fecha real del servidor.
    const r = await conDb((db) =>
      cerrarCorteComisiones(db, { key: uuidDe(fd, 'key'), adminId, hasta: texto(fd, 'hasta').slice(0, 10) }),
    );
    refrescar();
    volver(fd, 'cerrado', r.corteId);
  });
}

export async function accionRegistrarPagoComision(_: EstadoAccion, fd: FormData): Promise<EstadoAccion> {
  const { adminId } = await requerirSesion();
  return ejecutarAccion(async () => {
    await conDb((db) =>
      registrarPagoComision(db, {
        key: uuidDe(fd, 'key'),
        adminId,
        corteId: uuidDe(fd, 'corteId'),
        vendedorId: uuidDe(fd, 'vendedorId'),
        fecha: texto(fd, 'fecha').slice(0, 20),
        metodo: texto(fd, 'metodo'), // el servicio valida contra sus métodos
        nota: texto(fd, 'nota').slice(0, 400),
      }),
    );
    refrescar();
    volver(fd, 'pagado');
  });
}

export async function accionAnularPagoComision(_: EstadoAccion, fd: FormData): Promise<EstadoAccion> {
  const { adminId } = await requerirSesion();
  return ejecutarAccion(async () => {
    await conDb((db) =>
      anularPagoComision(db, {
        key: uuidDe(fd, 'key'),
        adminId,
        pagoId: uuidDe(fd, 'pagoId'),
        motivo: texto(fd, 'motivo').slice(0, 400),
      }),
    );
    refrescar();
    volver(fd, 'deshecho');
  });
}
