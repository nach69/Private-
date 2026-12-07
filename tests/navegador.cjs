// Comprobaciones en un navegador real (Chromium + Playwright).
// Uso: npm run test:navegador  (la primera vez: npx playwright install chromium)
//
// Para que no dependan de la fecha de hoy ni de los eventos reales, se construye una copia
// de la web en dist-pruebas/ con los eventos de tests/datos/eventos.json y como si hoy fuera
// 2026-11-20. La carpeta dist/ (la que se publica) no se toca.
const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');
const { execFileSync } = require('node:child_process');
const { chromium, devices } = require('playwright');

const RAIZ = path.join(__dirname, '..');
const DIST = path.join(RAIZ, 'dist-pruebas');
execFileSync(process.execPath, [path.join(RAIZ, 'scripts', 'build.mjs')], {
  stdio: 'inherit',
  env: { ...process.env, SOBREMESA_HOY: '2026-11-20', SOBREMESA_EVENTOS: 'tests/datos/eventos.json', SOBREMESA_DIST: 'dist-pruebas' }
});

// /api/contacto con el código real del Worker; Resend simulado (nunca se envían correos de verdad)
let correosSimulados = 0;
const fetchOriginal = globalThis.fetch;
globalThis.fetch = async (url, opciones) => {
  if (String(url).startsWith('https://api.resend.com/')) { correosSimulados++; return new Response('{"id":"prueba"}', { status: 200 }); }
  return fetchOriginal(url, opciones);
};
const ENV_PRUEBA = { RESEND_API_KEY: 'clave-falsa', EMAIL_FROM: 'Web <web@ejemplo.com>' };
async function atenderFormulario(req, res) {
  const { onRequestPost } = await import('../src/contacto.js');
  const trozos = [];
  for await (const t of req) trozos.push(t);
  const cabeceras = new Headers();
  for (const [k, v] of Object.entries(req.headers)) if (typeof v === 'string') cabeceras.set(k, v);
  const peticion = new Request(`http://${req.headers.host}${req.url}`, { method: 'POST', headers: cabeceras, body: Buffer.concat(trozos) });
  const r = await onRequestPost({ request: peticion, env: ENV_PRUEBA });
  res.writeHead(r.status, Object.fromEntries(r.headers));
  res.end(Buffer.from(await r.arrayBuffer()));
}
const TIPOS = { '.html': 'text/html; charset=utf-8', '.css': 'text/css', '.js': 'text/javascript', '.png': 'image/png', '.jpg': 'image/jpeg', '.woff2': 'font/woff2', '.mp4': 'video/mp4', '.xml': 'application/xml', '.txt': 'text/plain' };
const servidor = http.createServer((req, res) => {
  if (req.method === 'POST' && req.url.split('?')[0] === '/api/contacto') {
    return atenderFormulario(req, res).catch((e) => { console.error(e); res.writeHead(500); res.end(); });
  }
  let ruta = decodeURIComponent(new URL(req.url, 'http://x').pathname);
  if (ruta.endsWith('/')) ruta += 'index.html';
  const archivo = path.join(DIST, ruta);
  if (!archivo.startsWith(DIST) || !fs.existsSync(archivo)) { res.writeHead(404); return res.end(fs.readFileSync(path.join(DIST, '404.html'))); }
  res.writeHead(200, { 'Content-Type': TIPOS[path.extname(archivo)] || 'application/octet-stream' });
  fs.createReadStream(archivo).pipe(res);
});

let fallos = 0;
const ok = (cond, texto) => { console.log((cond ? 'OK   ' : 'FALLA') + ' ' + texto); if (!cond) fallos++; };

(async () => {
  await new Promise((r) => servidor.listen(0, r));
  const BASE = `http://localhost:${servidor.address().port}`;
  // CHROMIUM_PATH: usar un Chromium ya instalado si no se puede descargar el de Playwright
  const navegador = await chromium.launch(process.env.CHROMIUM_PATH ? { executablePath: process.env.CHROMIUM_PATH } : {});

  // 1. Nada de terceros y sin errores
  const ctx = await navegador.newContext({ ...devices['iPhone 13'] });
  const p = await ctx.newPage();
  const externas = []; const errores = [];
  p.on('request', (r) => { if (!r.url().startsWith(BASE)) externas.push(r.url()); });
  p.on('pageerror', (e) => errores.push(e.message));
  for (const ruta of ['/', '/eventos/', '/vosotros/', '/contacto/', '/aviso-legal/', '/privacidad/', '/cookies/']) {
    const r = await p.goto(BASE + ruta, { waitUntil: 'networkidle' });
    ok(r.status() === 200, `${ruta} carga`);
    const og = await p.$eval('meta[property="og:image"]', (m) => m.content);
    ok(og.startsWith('https://gruposobremesa.com/'), `${ruta} og:image absoluta`);
    ok(await p.$$eval('footer a[href="/aviso-legal/"], footer a[href="/privacidad/"], footer a[href="/cookies/"]', (a) => a.length) === 3, `${ruta} legales en el pie`);
  }
  ok(externas.length === 0, 'no se carga nada de otras webs' + (externas.length ? ': ' + externas.join(', ') : ''));
  ok(errores.length === 0, 'sin errores de JavaScript' + (errores.length ? ': ' + errores.join(' | ') : ''));

  // 2. Banner de cookies: aparece, Denegar lo cierra y se recuerda
  await p.goto(BASE + '/');
  ok(await p.isVisible('#aviso-cookies'), 'aviso de cookies visible la primera vez');
  await p.click('[data-cookies="denegar"]');
  ok(!(await p.isVisible('#aviso-cookies')), '«Denegar» cierra el aviso');
  await p.reload();
  ok(!(await p.isVisible('#aviso-cookies')), 'la elección se recuerda');

  // 3. Enlaces internos sin romper
  const enlaces = new Set();
  for (const ruta of ['/', '/eventos/', '/vosotros/', '/contacto/']) {
    await p.goto(BASE + ruta);
    (await p.$$eval('a[href^="/"]', (as) => as.map((a) => a.getAttribute('href')))).forEach((h) => enlaces.add(h.split('#')[0].split('?')[0] || '/'));
  }
  for (const h of enlaces) {
    const r = await p.request.get(BASE + h);
    ok(r.status() === 200, `enlace ${h}`);
  }

  // 4. Desplegable «Soy» preseleccionado y validación del formulario
  await p.goto(BASE + '/contacto/?soy=patrocinador');
  ok(await p.inputValue('#cf-soy') === 'patrocinador', 'Colabora → Contacto llega con «Patrocinador» elegido');
  ok(!(await p.isChecked('#nl-consentimiento')), 'casilla de newsletter sin marcar');
  await p.click('#form-contacto [type=submit]');
  ok((await p.textContent('#cf-nombre-error')).length > 0, 'avisa si falta el nombre');
  await ctx.close();

  // 5. Eventos pasados: el 29/11 desaparece el del 28; el 23/12 ya no queda ninguno y el bloque desaparece
  const ctx2 = await navegador.newContext();
  const p2 = await ctx2.newPage();
  await p2.clock.setFixedTime(new Date('2026-11-29T10:00:00+01:00'));
  await p2.goto(BASE + '/eventos/');
  ok((await p2.$$('.evento-ficha')).length === 3, 'el 29/11 aún sale el del 28 (acaba a las 03:30)');
  await p2.clock.setFixedTime(new Date('2026-11-30T10:00:00+01:00'));
  await p2.goto(BASE + '/eventos/');
  ok((await p2.$$('.evento-ficha')).length === 2, 'el 30/11 ya no sale el del 28/11');
  await p2.clock.setFixedTime(new Date('2027-01-01T03:00:00+01:00'));
  await p2.goto(BASE + '/eventos/');
  ok((await p2.$$('.evento-ficha')).length === 1, 'la madrugada del 1/1 sigue saliendo la Nochevieja');
  await p2.clock.setFixedTime(new Date('2027-01-02T10:00:00+01:00'));
  await p2.goto(BASE + '/');
  ok(await p2.isHidden('#proximos'), 'sin eventos futuros, la home oculta el bloque entero');
  await p2.goto(BASE + '/eventos/');
  ok(await p2.isVisible('[data-sin-eventos]') && await p2.isHidden('.eventos-lista'), 'sin eventos, la página de Eventos no enseña un calendario vacío');
  await ctx2.close();

  // Invitación a la newsletter: nunca a la vez que el aviso de cookies, opcional y se recuerda
  const ctx3 = await navegador.newContext({ ...devices['iPhone 13'] });
  const p3 = await ctx3.newPage();
  await p3.clock.install();
  await p3.goto(BASE + '/');
  await p3.clock.runFor(8000);
  ok(await p3.isHidden('#invitacion-newsletter'), 'la invitación no sale mientras está el aviso de cookies');
  await p3.click('[data-cookies="denegar"]');
  await p3.clock.runFor(7000);
  ok(await p3.isVisible('#invitacion-newsletter'), 'la invitación sale unos segundos después de contestar a las cookies');
  ok(await p3.$$eval('#invitacion-newsletter input[type=checkbox]', (c) => c.length) === 0, 'la invitación no pide marcar casillas');
  await p3.click('#invitacion-newsletter [data-invitacion-cerrar]');
  ok(await p3.isHidden('#invitacion-newsletter'), 'la × cierra la invitación');
  await p3.reload();
  await p3.clock.runFor(8000);
  ok(await p3.isHidden('#invitacion-newsletter'), 'tras cerrarla no vuelve a salir');
  await ctx3.close();

  // 6. Respuesta del formulario con JavaScript: solo {"ok":true} es éxito
  const ctx4 = await navegador.newContext();
  const p4 = await ctx4.newPage();
  const rellenarContacto = async (pag) => {
    await pag.fill('#cf-nombre', 'Lucía');
    await pag.fill('#cf-email', 'lucia@ejemplo.com');
    await pag.selectOption('#cf-soy', 'local');
    await pag.fill('#cf-mensaje', 'Tenemos un local en Ruzafa y queremos hablar.');
    await pag.check('#cf-privacidad');
  };
  const estadoContacto = '#form-contacto .form-status';
  await p4.route('**/api/contacto', (r) => r.fulfill({ status: 200, contentType: 'text/html', body: '<html>Página de error del proxy</html>' }));
  await p4.goto(BASE + '/contacto/');
  await rellenarContacto(p4);
  await p4.click('#form-contacto [type=submit]');
  await p4.waitForSelector(estadoContacto + '.is-error, ' + estadoContacto + '.is-success');
  ok(await p4.$eval(estadoContacto, (e) => e.classList.contains('is-error')), 'un 200 con HTML se muestra como error');
  ok((await p4.textContent(estadoContacto)).includes('info@gruposobremesa.com'), 'el error incluye el email de contacto');
  await p4.unroute('**/api/contacto');
  await p4.route('**/api/contacto', (r) => r.fulfill({ status: 200, contentType: 'application/json', body: '{"ok":false}' }));
  await p4.goto(BASE + '/contacto/');
  await rellenarContacto(p4);
  await p4.click('#form-contacto [type=submit]');
  await p4.waitForSelector(estadoContacto + '.is-error, ' + estadoContacto + '.is-success');
  ok(await p4.$eval(estadoContacto, (e) => e.classList.contains('is-error')), 'un 200 con {"ok":false} se muestra como error');
  await p4.unroute('**/api/contacto');
  await p4.route('**/api/contacto', (r) => r.abort('failed'));
  await p4.goto(BASE + '/contacto/');
  await rellenarContacto(p4);
  await p4.click('#form-contacto [type=submit]');
  await p4.waitForSelector(estadoContacto + '.is-error');
  ok((await p4.textContent(estadoContacto)).includes('info@gruposobremesa.com'), 'sin conexión: error con el email (no «Failed to fetch»)');
  await p4.unroute('**/api/contacto');
  await p4.route('**/api/contacto', (r) => r.fulfill({ status: 200, contentType: 'application/json', body: '{"ok":true}' }));
  await p4.goto(BASE + '/contacto/');
  await rellenarContacto(p4);
  await p4.click('#form-contacto [type=submit]');
  await p4.waitForSelector(estadoContacto + '.is-error, ' + estadoContacto + '.is-success');
  ok(await p4.$eval(estadoContacto, (e) => e.classList.contains('is-success')), '{"ok":true} se muestra como éxito');
  await p4.fill('#nl-email', 'ana@ejemplo.com');
  await p4.check('#nl-consentimiento');
  await p4.click('#form-newsletter [type=submit]');
  await p4.waitForSelector('#form-newsletter .form-status.is-success');
  ok((await p4.textContent('#form-newsletter .form-status')) === 'Solicitud recibida. Te escribiremos a este email con los próximos planes.', 'la newsletter dice «Solicitud recibida», no «ya estás en la lista»');
  await ctx4.close();

  // 7. Sin JavaScript: el envío se procesa (con el código real del Worker) y se ve un resultado
  const ctx5 = await navegador.newContext({ javaScriptEnabled: false });
  const p5 = await ctx5.newPage();
  const antes = correosSimulados;
  await p5.goto(BASE + '/contacto/');
  await p5.fill('#cf-nombre', 'Lucía');
  await p5.fill('#cf-email', 'lucia@ejemplo.com');
  await p5.selectOption('#cf-soy', 'local');
  await p5.fill('#cf-mensaje', 'Tenemos un local en Ruzafa y queremos hablar.');
  await p5.check('#cf-privacidad');
  await Promise.all([p5.waitForURL('**/formulario/mensaje-enviado/'), p5.click('#form-contacto [type=submit]')]);
  ok(correosSimulados === antes + 1 && (await p5.textContent('h1')).includes('Mensaje enviado'), 'sin JavaScript: contacto enviado y página «Mensaje enviado»');
  await p5.goto(BASE + '/contacto/');
  await p5.fill('#nl-email', 'ana@ejemplo.com');
  await p5.check('#nl-consentimiento');
  await Promise.all([p5.waitForURL('**/formulario/solicitud-recibida/'), p5.click('#form-newsletter [type=submit]')]);
  ok((await p5.textContent('h1')).includes('Solicitud recibida'), 'sin JavaScript: newsletter y página «Solicitud recibida»');
  await p5.goto(BASE + '/contacto/');
  await p5.fill('#nl-email', 'ana@ejemplo.com');
  await Promise.all([p5.waitForURL('**/formulario/error/'), p5.click('#form-newsletter [type=submit]')]);
  ok((await p5.textContent('main')).includes('info@gruposobremesa.com'), 'sin JavaScript: si falta la casilla, página de error con el email');
  await ctx5.close();

  await navegador.close();
  servidor.close();
  console.log(fallos ? `\n${fallos} comprobación(es) fallida(s)` : '\nTodo correcto');
  process.exit(fallos ? 1 : 0);
})();
