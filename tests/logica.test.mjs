import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { hoyEnMadrid, eventosFuturos, visibleHasta, erroresEvento, fechaCorta, fechaLarga, ordenarCarpetas } from '../scripts/lib.mjs';
import { revisarEnvio, componerCorreo, TEXTO_CONSENTIMIENTO_NEWSLETTER, TEXTO_ALTA_INVITACION } from '../lib/formulario.mjs';

test('hoy en Madrid cambia a medianoche de Valencia, no de UTC', () => {
  assert.equal(hoyEnMadrid(new Date('2026-11-27T22:59:00Z')), '2026-11-27');
  assert.equal(hoyEnMadrid(new Date('2026-11-27T23:01:00Z')), '2026-11-28');
  assert.equal(hoyEnMadrid(new Date('2026-07-01T22:30:00Z')), '2026-07-02'); // horario de verano
});

test('solo eventos de hoy en adelante, ordenados', () => {
  const evs = [
    { fecha: '2026-12-22', hora: null }, { fecha: '2026-11-10' },
    { fecha: '2026-11-28', hora: '20:00' }, { fecha: '2026-11-28', hora: '18:00' }
  ];
  assert.deepEqual(eventosFuturos(evs, '2026-11-28').map((e) => e.fecha + (e.hora || '')),
    ['2026-11-2818:00', '2026-11-2820:00', '2026-12-22']);
  assert.deepEqual(eventosFuturos(evs, '2027-01-01'), []);
});

test('detecta errores típicos al añadir un evento', () => {
  const ids = ['veleta', 'solea'];
  assert.deepEqual(erroresEvento({ marca: 'veleta', fecha: '2026-11-28' }, ids), []);
  assert.equal(erroresEvento({ marca: 'veletta', fecha: '28/11/2026', hora: '8pm', entradas: 'www.x.com' }, ids).length, 4);
});

test('fechas en español', () => {
  assert.equal(fechaCorta('2026-11-28'), 'sáb 28 nov');
  assert.equal(fechaLarga('2026-12-22'), 'martes 22 de diciembre');
});

test('galería: carpetas fechadas primero, de más nueva a más vieja', () => {
  assert.deepEqual(ordenarCarpetas(['fotos-web-base', '2026-11-28-basto', '2026-12-22']),
    ['2026-12-22', '2026-11-28-basto', 'fotos-web-base']);
});

test('los datos reales del repositorio son válidos', () => {
  const marcas = JSON.parse(readFileSync(new URL('../datos/marcas.json', import.meta.url)));
  const eventos = JSON.parse(readFileSync(new URL('../datos/eventos.json', import.meta.url)));
  for (const ev of eventos) assert.deepEqual(erroresEvento(ev, marcas.map((m) => m.id)), []);
});

const AHORA = Date.parse('2026-11-19T12:00:00Z');
const base = { tipo: 'contacto', t: String(AHORA - 60000), web: '', nombre: 'Lucía', email: 'Lucia@Ejemplo.com', soy: 'marca', mensaje: 'Hola, queremos patrocinar un evento.', privacidad: 'si' };

test('formulario de contacto correcto', () => {
  const r = revisarEnvio(base, AHORA);
  assert.deepEqual(r.datos, { nombre: 'Lucía', email: 'lucia@ejemplo.com', soy: 'marca', mensaje: 'Hola, queremos patrocinar un evento.' });
});

test('la hora del navegador (t) ya no descarta envíos: sin t, en el futuro o de hace 1 s', () => {
  for (const t of [undefined, '', String(AHORA + 3600e3), String(AHORA - 1000), 'basura']) {
    const r = revisarEnvio({ ...base, t });
    assert.ok(r.datos && !r.error, `t=${t}`);
  }
});

test('campo trampa y muchos enlaces: error honesto con el email, nunca un «ok» falso', () => {
  const trampa = revisarEnvio({ ...base, web: 'http://spam' });
  assert.match(trampa.error, /info@gruposobremesa\.com/);
  assert.equal(trampa.datos, undefined);
  const enlaces = revisarEnvio({ ...base, mensaje: 'http://a http://b http://c http://d' });
  assert.match(enlaces.error, /enlaces.*info@gruposobremesa\.com/);
  assert.ok(revisarEnvio({ ...base, mensaje: 'Mirad http://a http://b http://c' }).datos, '3 enlaces sí se aceptan');
  const nl = revisarEnvio({ tipo: 'newsletter', origen: 'invitacion', email: 'a@b.es', web: 'x' });
  assert.ok(nl.error && !nl.datos, 'también en la newsletter');
});

test('fechas y horas imposibles no se publican', () => {
  const ids = ['veleta'];
  const ev = (extra) => ({ marca: 'veleta', fecha: '2027-03-14', ...extra });
  assert.match(erroresEvento(ev({ fecha: '2027-02-30' }), ids).join(), /2027-02-30.*no existe/);
  assert.match(erroresEvento(ev({ fecha: '2027-04-31' }), ids).join(), /2027-04-31.*no existe/);
  assert.match(erroresEvento(ev({ hora: '25:99' }), ids).join(), /25:99.*00:00 a 23:59/);
  assert.match(erroresEvento(ev({ horaFin: '24:00', hora: '20:00' }), ids).join(), /24:00/);
  assert.match(erroresEvento(ev({ horaFin: '03:30' }), ids).join(), /falta la hora de inicio/);
  assert.match(erroresEvento(ev({ hora: null, horaFin: '03:30' }), ids).join(), /falta la hora de inicio/);
  assert.match(erroresEvento(ev({ fecha: '2027-3-14' }), ids).join(), /formato AAAA-MM-DD/);
  // Lo que sí existe
  assert.deepEqual(erroresEvento(ev({ fecha: '2028-02-29', hora: '00:00', horaFin: '23:59' }), ids), []);
  assert.deepEqual(erroresEvento(ev({ fecha: '2027-12-31', hora: null }), ids), []);
});

test('los mensajes de éxito del navegador y de las páginas sin JavaScript coinciden', () => {
  const js = readFileSync(new URL('../publico/js/main.js', import.meta.url), 'utf8');
  assert.ok(!js.includes('Ya estás en la lista'));
  for (const [tipo, pagina] of [['contacto', 'formulario/mensaje-enviado'], ['newsletter', 'formulario/solicitud-recibida']]) {
    const texto = js.match(new RegExp(`${tipo}: '([^']+)'`))[1];
    const html = readFileSync(new URL(`../dist/${pagina}/index.html`, import.meta.url), 'utf8');
    assert.ok(html.includes(texto.replace(/'/g, '&#39;')), `${pagina} dice «${texto}»`);
    assert.match(html, /<meta name="robots" content="noindex">/);
  }
  const error = readFileSync(new URL('../dist/formulario/error/index.html', import.meta.url), 'utf8');
  assert.match(error, /mailto:info@gruposobremesa\.com/);
});

test('errores de formulario', () => {
  assert.ok(revisarEnvio({ ...base, privacidad: undefined }, AHORA).error);
  assert.ok(revisarEnvio({ ...base, soy: 'hacker' }, AHORA).error);
  assert.ok(revisarEnvio({ ...base, email: 'no-es-email' }, AHORA).error);
  assert.ok(revisarEnvio({ ...base, mensaje: 'corto' }, AHORA).error);
});

test('newsletter: la casilla es obligatoria y el correo guarda fecha, hora, IP y texto', () => {
  const nl = { tipo: 'newsletter', t: String(AHORA - 9000), email: 'a@b.es' };
  assert.ok(revisarEnvio(nl, AHORA).error);
  const r = revisarEnvio({ ...nl, consentimiento: 'si' }, AHORA);
  const c = componerCorreo(r, { ip: '1.2.3.4', fecha: new Date(AHORA) });
  assert.match(c.texto, /19\/11\/2026, 13:00:00 \(hora de Madrid\)/);
  assert.match(c.texto, /1\.2\.3\.4/);
  assert.ok(c.texto.includes(TEXTO_CONSENTIMIENTO_NEWSLETTER));
});

test('newsletter desde la tarjeta: sin casilla, y el correo guarda cómo se apuntó', () => {
  const nl = { tipo: 'newsletter', origen: 'invitacion', t: String(AHORA - 9000), email: 'a@b.es' };
  const r = revisarEnvio(nl, AHORA);
  assert.ok(!r.error);
  const c = componerCorreo(r, { ip: '1.2.3.4', fecha: new Date(AHORA) });
  assert.ok(c.texto.includes(TEXTO_ALTA_INVITACION));
  assert.match(c.texto, /1\.2\.3\.4/);
});

test('el texto de la tarjeta guardado coincide con el de la web', () => {
  const html = readFileSync(new URL('../dist/index.html', import.meta.url), 'utf8');
  const txt = html.match(/<span data-texto-alta>([\s\S]*?)<\/span>/)[1].replace(/\s+/g, ' ').trim();
  assert.equal(txt, TEXTO_ALTA_INVITACION);
});

test('el texto de consentimiento guardado coincide con el de la web', () => {
  const html = readFileSync(new URL('../dist/contacto/index.html', import.meta.url), 'utf8');
  const label = html.match(/<label for="nl-consentimiento">([\s\S]*?)<\/label>/)[1].replace(/<[^>]+>/g, '').replace(/\s+/g, ' ').trim();
  assert.equal(label, TEXTO_CONSENTIMIENTO_NEWSLETTER);
});

test('el asunto no admite saltos de línea (inyección de cabeceras)', () => {
  const r = revisarEnvio({ ...base, nombre: 'Ana\r\nBcc: x@y.z' }, AHORA);
  assert.ok(!componerCorreo(r).asunto.includes('\n'));
});

test('eventos que acaban o empiezan de madrugada siguen visibles al día siguiente', () => {
  assert.equal(visibleHasta({ fecha: '2026-11-28', hora: '20:00', horaFin: '03:30' }), '2026-11-29');
  assert.equal(visibleHasta({ fecha: '2026-12-31', hora: '00:30', horaFin: '05:30' }), '2027-01-01');
  assert.equal(visibleHasta({ fecha: '2026-12-22', hora: '18:00', horaFin: '23:00' }), '2026-12-22');
  assert.equal(visibleHasta({ fecha: '2026-12-22', hora: null }), '2026-12-22');
});

test('galería: todas las fotos iguales y con carga diferida', () => {
  const html = readFileSync(new URL('../dist/vosotros/index.html', import.meta.url), 'utf8');
  const items = [...html.matchAll(/<li( class="([^"]*)")?><a[^>]*instagram[^>]*>(<img[^>]*>)/g)];
  assert.ok(items.length > 0);
  for (const m of items) {
    assert.equal(m[1], undefined, 'ninguna foto ocupa dos huecos');
    assert.match(m[3], /loading="lazy"/);
  }
});
