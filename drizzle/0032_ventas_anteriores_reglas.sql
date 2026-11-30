-- Piezas vendidas antes del sistema (decisión 2026-11-30): el importador las pasa de disponible a vendida con un
-- movimiento 'venta_anterior', sin nota KZR. Solo reglas: no cambia ningún dato.
-- OJO: 0031 agrega 'venta_anterior' a tipo_movimiento con ADD VALUE y el migrador aplica todo en UNA transacción: aquí
-- nunca se usa como literal del enum (55P04). Siempre `::text = '...'`.

-- 1. La autorización, en un solo lugar (la usan los dos triggers de abajo). Pide las tres cosas a la vez:
--    - la marca explícita de la transacción `kazero.venta_anterior = 'si'` (set_config(…, true): local a la
--      transacción, como kazero.motivo en 0028 y 0029);
--    - un motivo no vacío en `kazero.motivo`;
--    - que quien escribe tenga los privilegios del DUEÑO de la tabla pieza (el rol de las migraciones y los scripts).
--    La marca sola no basta: cualquier rol puede llamar a set_config, también kazero_app. El tercer punto es el permiso
--    aparte: kazero_app no es miembro del dueño, así que desde el panel nunca pasa, aunque alguien fije la marca.
--    Invoker: lee pg_class y pg_has_role, que cualquiera puede consultar.
CREATE OR REPLACE FUNCTION public.kz_venta_anterior_autorizada() RETURNS boolean
  LANGUAGE sql STABLE SECURITY INVOKER SET search_path = pg_catalog, public, pg_temp
  AS $$
  SELECT coalesce(current_setting('kazero.venta_anterior', true), '') = 'si'
     AND nullif(btrim(coalesce(current_setting('kazero.motivo', true), '')), '') IS NOT NULL
     AND pg_has_role(current_user, (SELECT c.relowner FROM pg_class c WHERE c.oid = 'public.pieza'::regclass), 'USAGE')
$$;
--> statement-breakpoint
-- Los triggers corren con el rol de quien escribe: kazero_app necesita EXECUTE para que su intento termine en el
-- rechazo de siempre (pieza_transicion / movimiento_coherente) y no en un 42501. PUBLIC no.
REVOKE ALL ON FUNCTION public.kz_venta_anterior_autorizada() FROM PUBLIC;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.kz_venta_anterior_autorizada() TO kazero_app;
--> statement-breakpoint
-- 2. kz_validar_transicion_pieza VERSIÓN 7 = el cuerpo de la v6 (0025) SIN CAMBIOS + un agregado (v7, marcado):
--    disponible → vendida solo para una venta anterior al sistema: pieza en Kazero (sin exhibidor ni custodia, antes
--    y después) y la autorización de §1. disponible → vendida no está en kz_transicion_pieza_permitida (0003), así que
--    sin esto sigue rechazada como siempre. El trigger pieza_transicion (0017) la llama por nombre: CREATE OR REPLACE
--    conserva su oid.
CREATE OR REPLACE FUNCTION public.kz_validar_transicion_pieza() RETURNS trigger
  LANGUAGE plpgsql
  AS $$
DECLARE
  ultimo record;
  ex_abierto boolean;
  ultimo_venta record;
BEGIN
  IF NOT kz_transicion_pieza_permitida(OLD.estado, NEW.estado) THEN
    -- Única excepción: deshacer el último cambio manual a regalo/defecto/guardada. Lo decide el historial
    -- (solo inserción y coherente con la pieza, ver kz_validar_movimiento_pieza), no una bandera de sesión.
    -- Solo llegan aquí regalo→disponible y {regalo,defecto,guardada}→en_exhibidor: defecto→disponible y
    -- guardada→disponible ya son cambios manuales normales.
    IF OLD.estado::text IN ('regalo', 'defecto', 'guardada') AND NEW.estado::text IN ('disponible', 'en_exhibidor') THEN
      SELECT mp.tipo::text AS tipo, mp.de_estado::text AS de, mp.a_estado::text AS a, mp.exhibidor_id
        INTO ultimo
        FROM public.movimiento_pieza mp
        WHERE mp.pieza_id = OLD.id
        ORDER BY mp.orden DESC
        LIMIT 1;
      IF FOUND AND ultimo.tipo = 'cambio_estado' AND ultimo.a = OLD.estado::text THEN
        IF ultimo.de = 'disponible' THEN
          -- Venía de disponible: solo vuelve a disponible.
          IF NEW.estado::text = 'disponible' THEN
            RETURN NEW;
          END IF;
        ELSIF ultimo.de = 'en_exhibidor' AND ultimo.exhibidor_id IS NOT NULL THEN
          -- FOR SHARE: el exhibidor no se cierra mientras esta corrección decide. El servicio ya lo bloqueó
          -- antes que a la pieza (orden exhibidor → pieza), así que aquí no se espera.
          SELECT e.estado::text = 'abierto' INTO ex_abierto
            FROM public.exhibidor e
            WHERE e.id = ultimo.exhibidor_id
            FOR SHARE;
          -- Abierto: vuelve a ESE exhibidor. Cerrado: queda disponible (la app avisa).
          IF ex_abierto AND NEW.estado::text = 'en_exhibidor' AND NEW.exhibidor_id = ultimo.exhibidor_id THEN
            RETURN NEW;
          END IF;
          IF NOT ex_abierto AND NEW.estado::text = 'disponible' THEN
            RETURN NEW;
          END IF;
        END IF;
      END IF;
    END IF;
    -- (v5, D-17) vendida → defecto solo por una devolución: el último movimiento es la venta del pedido P y la
    -- línea de esta pieza en P tiene su devolución registrada. Tras el movimiento 'devolucion' ya no se cumple,
    -- así que no hay una segunda sin una venta nueva. Una pieza vendida no tiene exhibidor ni custodia (CHECK),
    -- y defecto tampoco: no hay más reglas que revisar.
    IF OLD.estado::text = 'vendida' AND NEW.estado::text = 'defecto' THEN
      SELECT mp.tipo::text AS tipo, mp.pedido_id INTO ultimo_venta
        FROM public.movimiento_pieza mp WHERE mp.pieza_id = OLD.id ORDER BY mp.orden DESC LIMIT 1;
      IF FOUND AND ultimo_venta.tipo = 'venta' AND EXISTS (
           SELECT 1 FROM public.devolucion d JOIN public.pedido_item i ON i.id = d.pedido_item_id
           WHERE i.pieza_id = OLD.id AND i.pedido_id = ultimo_venta.pedido_id) THEN
        RETURN NEW;
      END IF;
    END IF;
    -- (v6, P-5)
    IF OLD.estado::text = 'vendida' AND NEW.estado::text = 'apartada'
       AND NEW.exhibidor_id IS NULL AND NEW.vendedor_custodia_id IS NULL THEN
      SELECT mp.tipo::text AS tipo, mp.pedido_id INTO ultimo_venta
        FROM public.movimiento_pieza mp WHERE mp.pieza_id = OLD.id ORDER BY mp.orden DESC LIMIT 1;
      IF FOUND AND ultimo_venta.tipo = 'venta' AND EXISTS (
           SELECT 1 FROM public.pedido p JOIN public.pedido_item i ON i.pedido_id = p.id
           WHERE p.id = ultimo_venta.pedido_id AND i.pieza_id = OLD.id AND i.vigente
             AND p.estado::text = 'liquidado'
             AND p.total > (SELECT coalesce(sum(a.monto), 0) FROM public.aplicacion_pago a
                            WHERE a.pedido_id = p.id AND a.anulada_at IS NULL)) THEN
        RETURN NEW;
      END IF;
    END IF;
    -- (v7, 2026-11-30) Venta anterior al sistema: solo desde Kazero y con la autorización de
    -- kz_venta_anterior_autorizada (marca + motivo + rol dueño). La app nunca la cumple.
    IF OLD.estado::text = 'disponible' AND NEW.estado::text = 'vendida'
       AND OLD.exhibidor_id IS NULL AND OLD.vendedor_custodia_id IS NULL
       AND NEW.exhibidor_id IS NULL AND NEW.vendedor_custodia_id IS NULL
       AND public.kz_venta_anterior_autorizada() THEN
      RETURN NEW;
    END IF;
    RAISE EXCEPTION 'Transición de pieza no permitida: % → %', OLD.estado, NEW.estado
      USING ERRCODE = 'P0001', CONSTRAINT = 'pieza_transicion';
  END IF;
  -- (v4, D-11) Sustituye la regla v3 "en_exhibidor -> en_exhibidor con otro exhibidor", que dejaba el hueco
  -- vía apartada: nunca de un exhibidor a otro, en ningún estado.
  IF OLD.exhibidor_id IS NOT NULL AND NEW.exhibidor_id IS NOT NULL AND NEW.exhibidor_id <> OLD.exhibidor_id THEN
    RAISE EXCEPTION 'La pieza debe regresar antes de cambiar de exhibidor'
      USING ERRCODE = 'P0001', CONSTRAINT = 'pieza_cambio_exhibidor';
  END IF;
  -- Solo una pieza que entra a un exhibidor gana exhibidor. Se nombra 'apartada' (el único otro estado que
  -- puede tener exhibidor): en los demás, el CHECK pieza_exhibidor_solo_si_aplica ya rechaza con su propio
  -- mensaje, que la prueba del Plan 2 conserva.
  IF OLD.exhibidor_id IS NULL AND NEW.exhibidor_id IS NOT NULL AND NEW.estado::text = 'apartada' THEN
    RAISE EXCEPTION 'Solo una pieza que entra a un exhibidor puede ganar exhibidor'
      USING ERRCODE = 'P0001', CONSTRAINT = 'pieza_cambio_exhibidor';
  END IF;
  -- (v5, D-9) Custodia de vendedora: NULL → valor solo al entregar (disponible → disponible); valor → NULL al
  -- regresar, vender o cambiar a mano; nunca de una vendedora a otra, ni ganarla o perderla estando apartada.
  IF OLD.vendedor_custodia_id IS NOT NULL AND NEW.vendedor_custodia_id IS NOT NULL
     AND NEW.vendedor_custodia_id <> OLD.vendedor_custodia_id THEN
    RAISE EXCEPTION 'La pieza debe regresar a Kazero antes de entregarse a otra vendedora'
      USING ERRCODE = 'P0001', CONSTRAINT = 'pieza_cambio_custodia';
  END IF;
  IF OLD.vendedor_custodia_id IS NULL AND NEW.vendedor_custodia_id IS NOT NULL
     AND NOT (OLD.estado::text = 'disponible' AND NEW.estado::text = 'disponible') THEN
    RAISE EXCEPTION 'Solo una pieza disponible en Kazero se entrega a una vendedora'
      USING ERRCODE = 'P0001', CONSTRAINT = 'pieza_cambio_custodia';
  END IF;
  IF OLD.vendedor_custodia_id IS NOT NULL AND NEW.vendedor_custodia_id IS NULL AND NEW.estado::text = 'apartada' THEN
    RAISE EXCEPTION 'Una pieza apartada conserva su vendedora'
      USING ERRCODE = 'P0001', CONSTRAINT = 'pieza_cambio_custodia';
  END IF;
  RETURN NEW;
END
$$;
--> statement-breakpoint
-- 3. kz_validar_movimiento_pieza VERSIÓN 3 = el cuerpo de la v2 (0017) SIN CAMBIOS + una condición (v3, marcada) en el
--    IF de incoherencia: un movimiento 'venta_anterior' va de disponible a vendida, sin pedido, exhibidor ni
--    vendedora, con nota, y con la misma autorización de §1. kazero_app tiene INSERT en movimiento_pieza: sin esto
--    podría fabricar uno que, al quedar como último movimiento, cambia lo que leen las reglas del historial. El
--    trigger movimiento_pieza_coherente (0009) llama a la función por nombre: CREATE OR REPLACE conserva su oid.
CREATE OR REPLACE FUNCTION public.kz_validar_movimiento_pieza() RETURNS trigger
  LANGUAGE plpgsql
  AS $$
DECLARE
  estado_actual text;
  exhibidor_actual uuid;
  custodia_actual uuid;
  hay_previo boolean;
  previo_a text;
  previo_exhibidor uuid;
  ultima_custodia record;
BEGIN
  -- FOR NO KEY UPDATE: serializa los movimientos de una pieza sin chocar con el FOR KEY SHARE que toman las
  -- FK que apuntan a pieza (p. ej. las líneas de pedido del Plan 3).
  -- Los servicios DEBEN bloquear la pieza (FOR UPDATE, o con el UPDATE de la pieza) ANTES de insertar su
  -- movimiento: `orden` sale de nextval al armar la fila, antes de este trigger, así que dos inserciones sin
  -- ese bloqueo previo podrían quedar con `orden` invertido respecto al orden real en que se validaron.
  SELECT p.estado::text, p.exhibidor_id, p.vendedor_custodia_id INTO estado_actual, exhibidor_actual, custodia_actual
    FROM public.pieza p WHERE p.id = NEW.pieza_id FOR NO KEY UPDATE;
  IF NOT FOUND THEN
    RETURN NEW; -- La FK rechaza la fila.
  END IF;
  SELECT mp.a_estado::text, mp.exhibidor_id INTO previo_a, previo_exhibidor
    FROM public.movimiento_pieza mp
    WHERE mp.pieza_id = NEW.pieza_id
    ORDER BY mp.orden DESC
    LIMIT 1;
  hay_previo := FOUND;
  -- (v2) Un regreso deshace la entrega VIGENTE: el último movimiento que pudo cambiar la custodia (todos salvo
  -- apartado/liberacion, que la conservan) debe ser la entrega a esa misma vendedora. Así un regreso repetido,
  -- uno sin entrega o uno tras un cambio manual que ya la sacó de la custodia no pasan.
  IF NEW.tipo::text = 'regreso_vendedora' THEN
    SELECT mp.tipo::text AS tipo, mp.vendedor_id INTO ultima_custodia
      FROM public.movimiento_pieza mp
      WHERE mp.pieza_id = NEW.pieza_id AND mp.tipo::text NOT IN ('apartado', 'liberacion')
      ORDER BY mp.orden DESC
      LIMIT 1;
    IF NOT FOUND OR ultima_custodia.tipo <> 'entrega_vendedora'
       OR ultima_custodia.vendedor_id IS DISTINCT FROM NEW.vendedor_id THEN
      RAISE EXCEPTION 'Movimiento incoherente con la pieza o su historial'
        USING ERRCODE = 'P0001', CONSTRAINT = 'movimiento_coherente';
    END IF;
  END IF;
  IF NEW.a_estado::text <> estado_actual
     OR (NEW.tipo::text = 'alta' AND (hay_previo OR NEW.de_estado IS NOT NULL))
     -- (v2) El alta es en Kazero (también lo exige el trigger pieza_alta_sin_custodia).
     OR (NEW.tipo::text = 'alta' AND custodia_actual IS NOT NULL)
     OR (NEW.tipo::text <> 'alta' AND NEW.de_estado::text IS DISTINCT FROM previo_a)
     OR (NEW.a_estado::text = 'en_exhibidor' AND NEW.exhibidor_id IS DISTINCT FROM exhibidor_actual)
     OR (NEW.de_estado::text = 'en_exhibidor' AND NEW.exhibidor_id IS DISTINCT FROM previo_exhibidor)
     -- (v2, D-9)
     OR (NEW.tipo::text = 'entrega_vendedora'
         AND (NEW.vendedor_id IS NULL OR NEW.vendedor_id IS DISTINCT FROM custodia_actual OR NEW.a_estado::text <> 'disponible'))
     OR (NEW.tipo::text = 'regreso_vendedora'
         AND (NEW.vendedor_id IS NULL OR custodia_actual IS NOT NULL OR NEW.a_estado::text <> 'disponible'))
     -- (v2, D-17)
     OR (NEW.tipo::text = 'devolucion'
         AND (NEW.pedido_id IS NULL OR NEW.de_estado::text IS DISTINCT FROM 'vendida'
              OR NEW.a_estado::text <> 'defecto' OR NOT EXISTS (
                SELECT 1 FROM public.devolucion d JOIN public.pedido_item i ON i.id = d.pedido_item_id
                WHERE i.pieza_id = NEW.pieza_id AND i.pedido_id = NEW.pedido_id)))
     -- (v3, 2026-11-30) Venta anterior al sistema.
     OR (NEW.tipo::text = 'venta_anterior'
         AND (NEW.de_estado::text IS DISTINCT FROM 'disponible' OR NEW.a_estado::text <> 'vendida'
              OR NEW.pedido_id IS NOT NULL OR NEW.exhibidor_id IS NOT NULL OR NEW.vendedor_id IS NOT NULL
              OR nullif(btrim(coalesce(NEW.nota, '')), '') IS NULL
              OR NOT public.kz_venta_anterior_autorizada())) THEN
    RAISE EXCEPTION 'Movimiento incoherente con la pieza o su historial'
      USING ERRCODE = 'P0001', CONSTRAINT = 'movimiento_coherente';
  END IF;
  RETURN NEW;
END
$$;
