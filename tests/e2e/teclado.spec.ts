import { expect, test, type Locator, type Page } from '@playwright/test';
import {
  RUTA_ESTADO,
  abrirMenuSiMovil,
  codigoTotpNoUsado,
  datosAdmin,
  esperarInicioPanel,
  irA,
} from './utilidades';

/**
 * Formularios completados SOLO con el teclado: nada de clics ni `fill`. Lo único que no es teclado es
 * `goto` (la barra de direcciones). Si un control fuera inalcanzable con Tab, `enfocar` fallaría.
 */
test.use({ storageState: RUTA_ESTADO });

const marca = (proyecto: string) => (proyecto === 'movil' ? 'M' : 'E');
/**
 * El grupo es serial: si una prueba falla, CI reintenta el grupo entero y lo creado en el primer intento sigue en la
 * base. Nombres (` r1`) y prefijos de código (`R`, solo letras) cambian con cada reintento.
 */
const sufijo = (retry: number) => (retry ? ` r${retry}` : '');
const letrasReintento = (retry: number) => 'R'.repeat(retry);
const estadoCon = (page: Page, texto: string) => page.getByRole('status').filter({ hasText: texto });

/** Avanza con Tab hasta que `destino` tenga el foco. */
async function enfocar(page: Page, destino: Locator, maximo = 80) {
  for (let i = 0; i < maximo; i++) {
    if (await destino.evaluate((el) => el === document.activeElement)) return;
    await page.keyboard.press('Tab');
  }
  throw new Error('Inalcanzable con Tab');
}

async function escribirEn(page: Page, destino: Locator, texto: string) {
  await enfocar(page, destino);
  await page.keyboard.type(texto);
}

/**
 * Con la lista del select abierta, baja con ↓ hasta que la opción buscada tiene el foco. Radix mueve el foco en un
 * `setTimeout` tras cada tecla: si la siguiente llega antes, las dos parten de la misma opción y una se pierde. Por
 * eso cada ↓ espera a que el foco pase a otra opción antes de la siguiente (y falla si una tecla no lo mueve).
 */
async function bajarHasta(page: Page, opcion: Locator, maximo = 30) {
  for (let i = 0; i < maximo; i++) {
    if (await opcion.evaluate((el) => el === document.activeElement)) return;
    const antes = await page.evaluateHandle(() => document.activeElement);
    await page.keyboard.press('ArrowDown');
    await page
      .waitForFunction(
        (previo) =>
          document.activeElement !== previo && document.activeElement?.getAttribute('role') === 'option',
        antes,
        { timeout: 5_000 },
      )
      .catch(() => {
        throw new Error('↓ no movió el foco a la opción siguiente');
      });
    await antes.dispose();
  }
  throw new Error('Opción inalcanzable con flechas');
}

/** Pulsa Tab y comprueba que la siguiente parada es la esperada (orden visual). */
async function tabHacia(page: Page, siguiente: Locator) {
  await page.keyboard.press('Tab');
  await expect(siguiente).toBeFocused();
}

test.describe('formularios solo con teclado', { tag: '@escritorio' }, () => {
  // La pieza y el exhibidor de una prueba los usa la siguiente.
  test.describe.configure({ mode: 'serial' });

  test('alta de vendedor: orden de Tab, selector con flechas y Enter envía', async ({ page }, info) => {
    const m = marca(info.project.name);
    // El reintento de CI no puede repetir el nombre: el primer intento pudo haber creado ya al vendedor.
    const vendedor = `Teclado ${m}${sufijo(info.retry)}`;
    await irA(page, '/panel/vendedores');
    const nombre = page.getByLabel('Nombre');
    await escribirEn(page, nombre, vendedor);
    // Select de escritorio: ↓ abre la lista, ↓ baja a la segunda opción y Enter la elige (el foco vuelve al campo).
    const tipo = page.getByLabel('Tipo');
    await tabHacia(page, tipo);
    await page.keyboard.press('ArrowDown');
    // La opción vigente recibe el foco al abrir; solo entonces las flechas mueven la selección.
    await expect(page.getByRole('option', { name: 'Revendedora' })).toBeFocused();
    await page.keyboard.press('ArrowDown');
    await expect(page.getByRole('option', { name: 'Negocio a consignación' })).toBeFocused();
    await page.keyboard.press('Enter');
    await expect(page.getByRole('listbox')).toHaveCount(0);
    await expect(tipo).toContainText('Negocio a consignación');
    await expect(tipo).toBeFocused();
    const comision = page.getByLabel('Comisión (%)');
    await tabHacia(page, comision);
    await page.keyboard.press('Control+A');
    await page.keyboard.type('15');
    // En CI el tecleo puede ir por delante del estado del formulario: se confirma el valor y el botón listo antes de Enter.
    await expect(comision).toHaveValue('15');
    await expect(page.getByRole('button', { name: 'Agregar asociado' })).toBeEnabled();
    await page.keyboard.press('Enter');
    // La acción del servidor contra la rama de Neon de CI puede pasar de los 5 s por defecto.
    await expect(estadoCon(page, 'Asociado agregado.')).toBeVisible({ timeout: 15_000 });
    await expect(page.getByRole('link', { name: vendedor })).toBeVisible();
  });

  test('alta de cliente con Enter y edición de su ficha sin ratón', async ({ page }, info) => {
    const cliente = `Cliente Teclado ${marca(info.project.name)}${sufijo(info.retry)}`;
    await irA(page, '/panel/clientes');
    await escribirEn(page, page.getByLabel('Nombre', { exact: true }), cliente);
    await tabHacia(page, page.getByLabel('Referencia'));
    await page.keyboard.type('Voca 9');
    await page.keyboard.press('Enter');
    // Enter abre la confirmación. El foco arranca en «Cancelar» si hay nombres parecidos (de otras corridas):
    // se lleva a «Agregar» con el teclado y se confirma con Enter.
    const agregar = page.getByRole('dialog').getByRole('button', { name: 'Agregar', exact: true });
    await expect(agregar).toBeVisible({ timeout: 15_000 });
    await enfocar(page, agregar);
    await page.keyboard.press('Enter');
    await expect(estadoCon(page, 'Cliente agregado.')).toBeVisible({ timeout: 15_000 });

    // La lista va por páginas: según el nombre, la clienta nueva puede no caer en la primera.
    await irA(page, `/panel/clientes?q=${encodeURIComponent(cliente)}`);
    const enlace = page.getByRole('link', { name: cliente, exact: true });
    await enfocar(page, enlace);
    await page.keyboard.press('Enter');
    await expect(page.getByRole('heading', { name: cliente, exact: true })).toBeVisible();
    await escribirEn(page, page.getByLabel('Notas'), 'Prefiere oro');
    await enfocar(page, page.getByRole('button', { name: 'Guardar cambios' }));
    await page.keyboard.press('Space');
    await expect(estadoCon(page, 'Cambios guardados.')).toBeVisible();
  });

  test('nueva pieza: Sugerir código con teclado y envío con Enter', async ({ page }, info) => {
    const m = marca(info.project.name);
    const prefijo = `K${m}${letrasReintento(info.retry)}`;
    const codigo = `${prefijo}01`;
    await irA(page, '/panel/inventario/nueva');
    await escribirEn(page, page.getByLabel('Prefijo'), prefijo);
    await tabHacia(page, page.getByRole('button', { name: 'Sugerir código' }));
    await page.keyboard.press('Enter');
    await expect(page.getByLabel('Código', { exact: true })).toHaveValue(codigo);
    await tabHacia(page, page.getByLabel('Código', { exact: true }));
    await tabHacia(page, page.getByLabel('Categoría', { exact: true }));
    await page.keyboard.type('Aretes');
    await tabHacia(page, page.getByLabel('Descripción'));
    await page.keyboard.type(`Arete teclado ${m}`);
    await enfocar(page, page.getByLabel('Precio'));
    await page.keyboard.type('99');
    await page.keyboard.press('Enter');
    await expect(page).toHaveURL(new RegExp(`/panel/inventario/${codigo}$`));

    // Ficha: cambio de estado con el selector y Space sobre el botón.
    const nuevo = page.getByLabel('Nuevo estado');
    await enfocar(page, nuevo);
    await page.keyboard.type('Defecto');
    await enfocar(page, page.getByRole('button', { name: 'Cambiar estado' }));
    await page.keyboard.press('Space');
    await expect(estadoCon(page, 'Estado actualizado.')).toBeVisible();
  });

  test('captura en tanda: Guardar y agregar otra y listas de catálogo sin ratón', async ({ page }, info) => {
    const m = marca(info.project.name);
    const primero = `KT${m}${letrasReintento(info.retry)}01`;
    const segundo = `KT${m}${letrasReintento(info.retry)}02`;
    await irA(page, '/panel/inventario/nueva');
    await escribirEn(page, page.getByLabel('Código', { exact: true }), primero);
    await tabHacia(page, page.getByLabel('Categoría', { exact: true }));
    await page.keyboard.type('Aretes');
    await tabHacia(page, page.getByLabel('Descripción'));
    await page.keyboard.type(`Arete tanda ${m} 1`);
    await enfocar(page, page.getByLabel('Precio'));
    await page.keyboard.type('99');
    await enfocar(page, page.getByRole('button', { name: 'Guardar y agregar otra' }));
    await page.keyboard.press('Enter');
    await expect(estadoCon(page, `Pieza ${primero} guardada. Agrega la siguiente.`)).toBeVisible();
    await expect(page.getByLabel('Código', { exact: true })).toBeFocused();

    // La categoría se conserva; la segunda pieza se guarda con Enter en el precio y lleva a su ficha.
    await page.keyboard.type(segundo);
    await tabHacia(page, page.getByLabel('Categoría', { exact: true }));
    await expect(page.getByLabel('Categoría', { exact: true })).toHaveValue('Aretes');
    await tabHacia(page, page.getByLabel('Descripción'));
    await page.keyboard.type(`Arete tanda ${m} 2`);
    await enfocar(page, page.getByLabel('Precio'));
    await page.keyboard.type('99');
    await page.keyboard.press('Enter');
    await expect(page).toHaveURL(new RegExp(`/panel/inventario/${segundo}$`));
  });

  test('exhibidor: crear, enviar, regresar y cerrar con confirmación, todo con teclado', async ({
    page,
  }, info) => {
    const m = marca(info.project.name);
    const codigo = `K${m}${letrasReintento(info.retry)}01`;
    const exhibidor = `Exh Teclado ${m}${sufijo(info.retry)}`;
    // La prueba anterior dejó la pieza en Defecto: se vuelve a Disponible para poder enviarla.
    await irA(page, `/panel/inventario/${codigo}`);
    const nuevo = page.getByLabel('Nuevo estado');
    await enfocar(page, nuevo);
    await page.keyboard.type('Disponible');
    await enfocar(page, page.getByRole('button', { name: 'Cambiar estado' }));
    await page.keyboard.press('Enter');
    await expect(estadoCon(page, 'Estado actualizado.')).toBeVisible();

    await irA(page, '/panel/exhibidores');
    const vendedor = page.getByLabel('Asociado', { exact: true });
    await enfocar(page, vendedor);
    // Con el select abierto (Enter) se baja con flechas hasta la opción y Enter la elige. La búsqueda por tecleo
    // de la lista caduca en CI lento (y un espacio elige la opción resaltada), así que no se usa aquí.
    await page.keyboard.press('Enter');
    // Hasta que una opción recibe el foco, lo que se teclee se pierde: se espera a la lista abierta.
    await expect(page.locator('[role="option"][data-highlighted]')).toBeVisible();
    const opcion = page.getByRole('option', { name: new RegExp(`^Teclado ${m}`) }).first();
    await bajarHasta(page, opcion);
    await page.keyboard.press('Enter');
    await expect(vendedor).toContainText(`Teclado ${m}`);
    await expect(vendedor).toBeFocused(); // al cerrarse, la lista devuelve el foco al campo
    await tabHacia(page, page.getByLabel('Nombre del exhibidor'));
    await page.keyboard.type(exhibidor);
    await page.keyboard.press('Enter');
    await expect(estadoCon(page, 'Exhibidor creado.')).toBeVisible();

    await enfocar(page, page.getByRole('link', { name: exhibidor, exact: true }));
    await page.keyboard.press('Enter');
    await expect(page.getByRole('heading', { name: exhibidor, exact: true })).toBeVisible();

    // Selector de lotes: se escribe en el buscador, ↓ resalta la pieza y Enter la agrega (sin enviar el formulario).
    const envio = page.getByRole('form', { name: 'Enviar al exhibidor' });
    const buscar = envio.getByRole('combobox', { name: 'Buscar pieza' });
    await escribirEn(page, buscar, codigo);
    await expect(envio.getByRole('option', { name: new RegExp(codigo) })).toBeVisible();
    await page.keyboard.press('Enter');
    await expect(envio.getByRole('list', { name: 'Piezas del lote' })).toContainText(codigo);
    await expect(buscar).toBeFocused();
    // Tab: «Quitar», «Pegar varios códigos» y el botón, en orden visual.
    await tabHacia(page, envio.getByRole('button', { name: `Quitar ${codigo}` }));
    await tabHacia(page, envio.getByText('Pegar varios códigos'));
    await tabHacia(page, envio.getByRole('button', { name: 'Enviar 1 pieza' }));
    await page.keyboard.press('Space');
    await expect(estadoCon(page, '1 pieza enviada.')).toBeVisible();

    const regreso = page.getByRole('form', { name: 'Regresar del exhibidor' });
    await enfocar(page, regreso.getByRole('checkbox', { name: `Seleccionar ${codigo}` }));
    await page.keyboard.press('Space');
    await enfocar(page, regreso.getByRole('button', { name: 'Regresar 1 pieza' }));
    await page.keyboard.press('Enter');
    await expect(estadoCon(page, '1 pieza regresada.')).toBeVisible();

    // La casilla de confirmación es alcanzable y se marca con Space; sin ella el envío no procede.
    const confirmo = page.getByLabel('Confirmo que quiero cerrar este exhibidor; no se puede reabrir.');
    await enfocar(page, confirmo);
    await page.keyboard.press('Space');
    await expect(confirmo).toBeChecked();
    await tabHacia(page, page.getByRole('button', { name: 'Cerrar exhibidor' }));
    await page.keyboard.press('Enter');
    await expect(estadoCon(page, 'Exhibidor cerrado.')).toBeVisible();
  });
});

test.describe('menú del celular con teclado', () => {
  test('abre, atrapa el foco, cierra con Escape y navega con Enter', async ({ page }, info) => {
    test.skip(info.project.name !== 'movil', 'El menú solo existe en pantallas < md');
    await irA(page, '/panel');
    const boton = page.getByRole('button', { name: 'Menú' });
    // Los enlaces se buscan dentro del panel del menú: la barra inferior tiene los suyos («Inicio», «Pedidos»,
    // «Inventario»…), que siguen a la vista con el menú cerrado.
    const menu = page.locator(`[id="${await boton.getAttribute('aria-controls')}"]`);
    await enfocar(page, boton);
    await expect(boton).toHaveAttribute('aria-expanded', 'false');
    // Cerrado: sus enlaces no existen para el teclado ni para el árbol de accesibilidad.
    await expect(menu.getByRole('link', { name: 'Inventario' })).toHaveCount(0);

    await expect(async () => {
      await page.keyboard.press('Enter');
      await expect(boton).toHaveAttribute('aria-expanded', 'true', { timeout: 500 });
    }).toPass();
    await expect(menu.getByRole('link', { name: 'Pedidos' })).toBeFocused();
    await expect(page.locator('main')).toHaveAttribute('inert', '');

    // Escape cierra y devuelve el foco al botón.
    await page.keyboard.press('Escape');
    await expect(boton).toHaveAttribute('aria-expanded', 'false');
    await expect(boton).toBeFocused();
    await expect(page.locator('main')).not.toHaveAttribute('inert', '');

    // Reabre con Space; el foco queda atrapado: tras la última acción vuelve al botón y Shift+Tab da la vuelta.
    await page.keyboard.press('Space');
    await expect(boton).toHaveAttribute('aria-expanded', 'true');
    const salir = page.getByRole('button', { name: 'Cerrar sesión en todos los dispositivos' });
    await enfocar(page, salir);
    await page.keyboard.press('Tab');
    await expect(boton).toBeFocused();
    await page.keyboard.press('Shift+Tab');
    await expect(salir).toBeFocused();

    // Elegir una sección con Enter navega, cierra el menú y devuelve el foco al botón.
    await page.keyboard.press('Tab'); // salir -> botón (vuelta completa)
    await expect(boton).toBeFocused();
    await enfocar(page, menu.getByRole('link', { name: 'Asociados' }));
    await page.keyboard.press('Enter');
    await expect(page).toHaveURL(/\/panel\/vendedores$/);
    await expect(boton).toHaveAttribute('aria-expanded', 'false');
    await expect(boton).toBeFocused();

    // Y la sección actual se marca en el menú.
    await page.keyboard.press('Enter');
    await expect(menu.getByRole('link', { name: 'Asociados' })).toHaveAttribute('aria-current', 'page');
  });

  test('en escritorio no hay botón de menú y la navegación está a la vista', async ({ page }, info) => {
    test.skip(info.project.name === 'movil');
    await irA(page, '/panel');
    await expect(page.getByRole('button', { name: 'Menú' })).toBeHidden();
    await expect(page.getByRole('navigation', { name: 'Secciones' })).toBeVisible();
  });
});

test.describe('login y verificación con teclado', () => {
  test.use({ storageState: { cookies: [], origins: [] } });
  test('Correo, Contraseña, Enter; código TOTP (con foco inicial) y Enter', async ({ page }) => {
    const d = datosAdmin();
    await irA(page, '/login');
    await escribirEn(page, page.getByLabel('Correo'), d.email);
    await tabHacia(page, page.getByLabel('Contraseña'));
    await page.keyboard.type(d.password);
    await page.keyboard.press('Enter');
    await expect(page.getByRole('heading', { name: 'Verificación en dos pasos' })).toBeVisible();
    const codigo = page.getByLabel('Código de 6 dígitos');
    await expect(codigo).toBeFocused(); // autoFocus: se puede teclear sin tocar nada
    await page.keyboard.type(await codigoTotpNoUsado(d.secretoTotp));
    await page.keyboard.press('Enter');
    await esperarInicioPanel(page);
    await abrirMenuSiMovil(page);
  });
});

test.describe('foco visible', () => {
  // /panel (nav + contenido) se recorre también en móvil; las demás solo en escritorio (el resto de las
  // pantallas comparten los mismos controles y estilos de foco).
  const PAGINAS = [
    { ruta: '/panel', tag: [] as string[] },
    { ruta: '/panel/inventario', tag: ['@escritorio'] },
    { ruta: '/panel/inventario/nueva', tag: ['@escritorio'] },
    { ruta: '/panel/exhibidores', tag: ['@escritorio'] },
  ];

  for (const { ruta, tag } of PAGINAS) {
    test(
      `todo control alcanzable con Tab muestra un indicador de foco en ${ruta}`,
      { tag },
      async ({ page }) => {
        await irA(page, ruta);
        // Sin esperar, el recorrido pasaría por el esqueleto de loading.tsx y no por la página real.
        await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
        const sinIndicador: string[] = [];
        const vistos = new Set<string>();
        for (let i = 0; i < 60; i++) {
          await page.keyboard.press('Tab');
          const r = await page.evaluate(() => {
            const el = document.activeElement;
            if (!el || el === document.body) return null;
            const s = getComputedStyle(el);
            const contorno = s.outlineStyle !== 'none' && parseFloat(s.outlineWidth) > 0;
            const sombra = s.boxShadow !== 'none';
            const nombre = `${el.tagName.toLowerCase()}${el.id ? `#${el.id}` : ''} "${(el.getAttribute('aria-label') ?? el.textContent ?? '').trim().slice(0, 30)}"`;
            return { ok: contorno || sombra, nombre, tabindex: el.getAttribute('tabindex') };
          });
          if (!r) break; // el foco salió de la página
          const clave = `${i}:${r.nombre}`;
          if (vistos.has(r.nombre) && r.nombre.startsWith('body')) break;
          vistos.add(clave);
          if (r.tabindex !== null && Number(r.tabindex) > 0)
            sinIndicador.push(`tabindex positivo en ${r.nombre}`);
          if (!r.ok) sinIndicador.push(r.nombre);
        }
        expect(vistos.size).toBeGreaterThan(3);
        expect(sinIndicador).toEqual([]);
      },
    );
  }
});
