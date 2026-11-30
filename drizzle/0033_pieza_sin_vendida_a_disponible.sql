-- Cierra el hueco que dejó 0003: 'vendida>disponible' estaba en la lista de transiciones permitidas, así que kazero_app
-- (o un error en un servicio) podía devolver una pieza vendida al inventario con un UPDATE directo, sin movimiento y
-- sin tocar el pedido. Ningún flujo de la app lo usa: una pieza vendida solo sale por la devolución (vendida → defecto,
-- v5) o al anular un pago de un pedido liquidado (vendida → apartada, v6), y las dos tienen su propia regla en
-- kz_validar_transicion_pieza. Solo reglas: no cambia ningún dato.
-- Misma lista que 0003 SIN 'vendida>disponible'. El trigger pieza_transicion llama a kz_validar_transicion_pieza, que
-- llama a esta función por nombre: CREATE OR REPLACE la reemplaza en su lugar.
CREATE OR REPLACE FUNCTION public.kz_transicion_pieza_permitida(de estado_pieza, a estado_pieza) RETURNS boolean
  LANGUAGE sql IMMUTABLE SET search_path = pg_catalog, public, pg_temp
  AS $$ SELECT de = a OR (de::text || '>' || a::text) = ANY (ARRAY[
    'disponible>en_exhibidor', 'en_exhibidor>disponible',
    'disponible>apartada', 'en_exhibidor>apartada',
    'apartada>vendida', 'apartada>disponible', 'apartada>en_exhibidor',
    'disponible>regalo', 'disponible>defecto', 'disponible>guardada',
    'en_exhibidor>regalo', 'en_exhibidor>defecto', 'en_exhibidor>guardada',
    'defecto>disponible', 'guardada>disponible'
  ]) $$;
