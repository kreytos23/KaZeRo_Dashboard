'use server';

import { revalidatePath } from 'next/cache';
import { conDb } from '@/db/client';
import type { EstadoAccion } from '@/features/ui/estado';
import { ejecutarAccion, texto, uuidDe, uuidOpcionalDe, versionDe } from '@/server/acciones';
import { requerirSesion } from '@/server/auth/sesion-actual';
import { actualizarCliente, clientesParecidos, crearCliente } from '@/server/clientes/servicio';

export async function accionCrearCliente(_: EstadoAccion, fd: FormData): Promise<EstadoAccion> {
  await requerirSesion();
  return ejecutarAccion(async () => {
    const id = await conDb((db) =>
      crearCliente(db, { nombre: texto(fd, 'nombre'), referencia: texto(fd, 'referencia') }),
    );
    revalidatePath('/panel/clientes');
    // La lista va por páginas: la clienta nueva puede no caer en la que se está viendo.
    return { ok: 'Cliente agregado.', enlace: { href: `/panel/clientes/${id}`, texto: 'Abrir su ficha' } };
  });
}

export async function accionEditarCliente(_: EstadoAccion, fd: FormData): Promise<EstadoAccion> {
  const { adminId } = await requerirSesion();
  return ejecutarAccion(async () => {
    const id = uuidDe(fd, 'id');
    const version = versionDe(fd);
    const vendedorHabitualId = uuidOpcionalDe(fd, 'vendedorHabitualId');
    const previas = texto(fd, 'comprasPrevias');
    const { cambios } = await conDb((db) =>
      actualizarCliente(db, {
        id,
        version,
        adminId,
        motivo: texto(fd, 'motivo'),
        nombre: texto(fd, 'nombre'),
        referencia: texto(fd, 'referencia'),
        telefono: texto(fd, 'telefono'),
        cumpleanos: texto(fd, 'cumpleanos'),
        redSocial: texto(fd, 'redSocial'),
        usuarioRed: texto(fd, 'usuarioRed'),
        vendedorHabitualId,
        notas: texto(fd, 'notas'),
        comprasPrevias: previas === '' ? undefined : Number(previas),
      }),
    );
    if (cambios === 0) return 'Sin cambios.';
    revalidatePath(`/panel/clientes/${id}`);
    revalidatePath('/panel/clientes');
    return 'Cambios guardados.';
  });
}

/** Para el aviso previo al alta: nunca lanza, y sin coincidencias (o ante un error) devuelve []. */
export async function accionClientesParecidos(
  nombre: string,
): Promise<{ id: string; nombre: string; referencia: string | null }[]> {
  await requerirSesion();
  if (typeof nombre !== 'string') return [];
  try {
    return await conDb((db) => clientesParecidos(db, nombre.slice(0, 120)));
  } catch {
    return [];
  }
}
