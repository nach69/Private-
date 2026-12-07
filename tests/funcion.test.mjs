// Prueba el formulario del Worker tal cual, con un envío de correo simulado (nunca se envían correos reales).
import { test, mock } from 'node:test';
import assert from 'node:assert/strict';
import { onRequestPost, LIMITE_BYTES } from '../src/contacto.js';
import worker from '../src/worker.js';

const URL_WEB = 'https://gruposobremesa.com/api/contacto';
const ORIGEN = 'https://gruposobremesa.com';
function peticion(campos, cabeceras = {}) {
  const fd = new FormData();
  for (const [k, v] of Object.entries(campos)) if (v !== undefined) fd.append(k, v);
  return new Request(URL_WEB, { method: 'POST', body: fd, headers: { Accept: 'application/json', Origin: ORIGEN, 'CF-Connecting-IP': '9.9.9.9', ...cabeceras } });
}
const campos = () => ({ tipo: 'contacto', web: '', nombre: 'Lucía', email: 'lucia@ejemplo.com', soy: 'local', mensaje: 'Tenemos un local en Ruzafa.', privacidad: 'si' });
const env = { RESEND_API_KEY: 'clave-falsa', EMAIL_FROM: 'Web <web@gruposobremesa.com>' };

/** Simula Resend: cuenta las llamadas y responde lo que se le diga. */
function simularResend(t, responder = async () => new Response('{"id":"1"}', { status: 200 })) {
  const f = mock.method(globalThis, 'fetch', responder);
  t.after(() => f.mock.restore());
  return f;
}
/** Captura console.error para revisar qué se registra. */
function capturarRegistro(t) {
  const lineas = [];
  const e = mock.method(console, 'error', (...args) => lineas.push(args.map(String).join(' ')));
  t.after(() => e.mock.restore());
  return lineas;
}

test('envía el mensaje a info@ con responder-a la persona', async (t) => {
  const f = simularResend(t);
  const res = await onRequestPost({ request: peticion(campos()), env });
  assert.equal(res.status, 200);
  assert.deepEqual(await res.json(), { ok: true });
  const cuerpo = JSON.parse(f.mock.calls[0].arguments[1].body);
  assert.deepEqual(cuerpo.to, ['info@gruposobremesa.com']);
  assert.equal(cuerpo.reply_to, 'lucia@ejemplo.com');
  assert.match(cuerpo.subject, /Local: Lucía/);
});

test('A · sin t, con t en el futuro y con t de hace 1 s: se envía 1 correo y ok:true', async (t) => {
  for (const tt of [undefined, String(Date.now() + 3600e3), String(Date.now() - 1000)]) {
    const f = mock.method(globalThis, 'fetch', async () => new Response('{"id":"1"}', { status: 200 }));
    const res = await onRequestPost({ request: peticion({ ...campos(), t: tt }), env });
    const cuerpo = await res.json();
    const llamadas = f.mock.callCount();
    f.mock.restore();
    assert.equal(res.status, 200, `t=${tt}`);
    assert.deepEqual(cuerpo, { ok: true });
    assert.equal(llamadas, 1, `t=${tt}`);
  }
});

test('A · campo trampa relleno: 400 con el email y 0 correos', async (t) => {
  const f = simularResend(t);
  const res = await onRequestPost({ request: peticion({ ...campos(), web: 'x' }), env });
  assert.equal(res.status, 400);
  const cuerpo = await res.json();
  assert.equal(cuerpo.ok, false);
  assert.match(cuerpo.error, /info@gruposobremesa\.com/);
  assert.equal(f.mock.callCount(), 0);
});

test('A · demasiados enlaces: 400 y 0 correos', async (t) => {
  const f = simularResend(t);
  const res = await onRequestPost({ request: peticion({ ...campos(), mensaje: 'http://a http://b http://c http://d' }), env });
  assert.equal(res.status, 400);
  assert.match((await res.json()).error, /info@gruposobremesa\.com/);
  assert.equal(f.mock.callCount(), 0);
});

test('A · ninguna respuesta dice ok:true sin haber llamado a Resend', async () => {
  const casos = [
    { nombre: 'correcto', pet: () => peticion(campos()) },
    { nombre: 'trampa', pet: () => peticion({ ...campos(), web: 'x' }) },
    { nombre: 'enlaces', pet: () => peticion({ ...campos(), mensaje: 'http://a http://b http://c http://d' }) },
    { nombre: 'sin privacidad', pet: () => peticion({ ...campos(), privacidad: undefined }) },
    { nombre: 'email malo', pet: () => peticion({ ...campos(), email: 'no' }) },
    { nombre: 'newsletter sin casilla', pet: () => peticion({ tipo: 'newsletter', email: 'a@b.es' }) },
    { nombre: 'newsletter tarjeta', pet: () => peticion({ tipo: 'newsletter', origen: 'invitacion', email: 'a@b.es' }) },
    { nombre: 'otra web', pet: () => peticion(campos(), { Origin: 'https://malo.com' }) },
    { nombre: 'grande', pet: () => peticion({ ...campos(), mensaje: 'x'.repeat(LIMITE_BYTES + 10) }) },
    { nombre: 'vacío', pet: () => new Request(URL_WEB, { method: 'POST', headers: { Accept: 'application/json', Origin: ORIGEN } }) }
  ];
  const respuestasResend = [
    async () => new Response('{"id":"1"}', { status: 200 }),
    async () => new Response('fallo', { status: 500 }),
    async () => { throw new TypeError('red'); }
  ];
  const e = mock.method(console, 'error', () => {});
  try {
    for (const c of casos) {
      for (const responder of respuestasResend) {
        const f = mock.method(globalThis, 'fetch', responder);
        const res = await onRequestPost({ request: c.pet(), env });
        const texto = await res.text();
        const llamadasOk = f.mock.calls.length > 0 && responder === respuestasResend[0];
        f.mock.restore();
        let cuerpo = null;
        try { cuerpo = JSON.parse(texto); } catch { /* texto plano */ }
        if (cuerpo && cuerpo.ok === true) assert.ok(llamadasOk, `«${c.nombre}» dijo ok sin que Resend aceptara el correo`);
      }
    }
  } finally {
    e.mock.restore();
  }
});

test('D · Origin «null», «%%%» u otra web: 403 sin excepción; Origin propio funciona; sin Origin se acepta', async (t) => {
  const f = simularResend(t);
  for (const origen of ['null', '%%%', 'https://malo.com', 'gruposobremesa.com', 'https://gruposobremesa.com.malo.com']) {
    const res = await onRequestPost({ request: peticion(campos(), { Origin: origen }), env });
    assert.equal(res.status, 403, `Origin ${origen}`);
  }
  assert.equal(f.mock.callCount(), 0);
  assert.equal((await onRequestPost({ request: peticion(campos(), { Origin: ORIGEN }), env })).status, 200);
  const sinOrigen = peticion(campos());
  sinOrigen.headers.delete('Origin');
  assert.equal((await onRequestPost({ request: sinOrigen, env })).status, 200, 'sin Origin: comportamiento de siempre (se acepta)');
});

test('D · el Worker entero responde 403 (no 500) con Origin null', async () => {
  const res = await worker.fetch(peticion(campos(), { Origin: 'null' }), env);
  assert.equal(res.status, 403);
});

test('si falla el proveedor de correo: 502 y registro sin datos personales ni clave', async (t) => {
  // Resend devuelve un error que repite el email de la persona: no debe acabar en el registro
  simularResend(t, async () => new Response('{"message":"Invalid reply_to: lucia@ejemplo.com","statusCode":422}', { status: 422 }));
  const registro = capturarRegistro(t);
  const res = await onRequestPost({ request: peticion(campos()), env });
  assert.equal(res.status, 502);
  assert.match((await res.json()).error, /info@gruposobremesa\.com/);
  const todo = registro.join('\n');
  assert.match(todo, /HTTP 422/);
  assert.ok(!todo.includes('lucia@ejemplo.com'), 'sin el email');
  assert.ok(!todo.includes('Ruzafa'), 'sin el mensaje');
  assert.ok(!todo.includes('Lucía'), 'sin el nombre');
  assert.ok(!todo.includes('clave-falsa'), 'sin la clave');
});

test('D · si Resend no contesta a tiempo: 502 controlado y registrado', async (t) => {
  // Resend «colgado»: solo termina cuando se agota el tiempo máximo
  // (el temporizador «vigía» solo mantiene viva la prueba: el de AbortSignal.timeout no lo hace en Node)
  const f = simularResend(t, (url, opciones) => new Promise((_, rechazar) => {
    const vigia = setTimeout(() => rechazar(new Error('no se ha cortado a tiempo')), 5000);
    opciones.signal.addEventListener('abort', () => { clearTimeout(vigia); rechazar(opciones.signal.reason); });
  }));
  const registro = capturarRegistro(t);
  const res = await onRequestPost({ request: peticion(campos()), env, tiempoMaximoMs: 50 });
  assert.equal(res.status, 502);
  assert.equal(f.mock.callCount(), 1);
  assert.match(registro.join('\n'), /no ha respondido.*50 ms/);
  assert.ok(!registro.join('\n').includes('lucia@ejemplo.com'));
});

test('D · si la red falla al llamar a Resend: 502', async (t) => {
  simularResend(t, async () => { throw new TypeError('fetch failed'); });
  capturarRegistro(t);
  const res = await onRequestPost({ request: peticion(campos()), env });
  assert.equal(res.status, 502);
});

test('E · cuerpo grande con Content-Length correcto: 413 y 0 correos', async (t) => {
  const f = simularResend(t);
  const res = await onRequestPost({ request: peticion({ ...campos(), mensaje: 'x'.repeat(LIMITE_BYTES) }), env });
  assert.equal(res.status, 413);
  assert.match((await res.json()).error, /info@gruposobremesa\.com/);
  assert.equal(f.mock.callCount(), 0);
});

/** Petición «a mano» para poder mandar un Content-Length falso o ninguno (Request no lo permite). */
function peticionCruda(bytes, contentLength) {
  const cabeceras = new Headers({ Accept: 'application/json', Origin: ORIGEN, 'Content-Type': 'application/x-www-form-urlencoded' });
  if (contentLength !== undefined) cabeceras.set('Content-Length', String(contentLength));
  let enviados = 0;
  const body = new ReadableStream({
    pull(c) {
      if (enviados >= bytes.length) return c.close();
      c.enqueue(bytes.subarray(enviados, enviados + 4096));
      enviados += 4096;
    }
  });
  return { url: URL_WEB, method: 'POST', headers: cabeceras, body };
}
const cuerpoGrande = () => new TextEncoder().encode(new URLSearchParams({ ...campos(), mensaje: 'x'.repeat(LIMITE_BYTES) }).toString());

test('E · cuerpo grande sin Content-Length: 413 y 0 correos', async (t) => {
  const f = simularResend(t);
  const res = await onRequestPost({ request: peticionCruda(cuerpoGrande()), env });
  assert.equal(res.status, 413);
  assert.equal(f.mock.callCount(), 0);
});

test('E · cuerpo grande con Content-Length falso (pequeño): 413 y 0 correos', async (t) => {
  const f = simularResend(t);
  const res = await onRequestPost({ request: peticionCruda(cuerpoGrande(), 100), env });
  assert.equal(res.status, 413);
  assert.equal(f.mock.callCount(), 0);
});

test('E · Content-Length enorme se rechaza antes de leer nada', async (t) => {
  const f = simularResend(t);
  const res = await onRequestPost({ request: peticionCruda(new Uint8Array(10), 10 * 1024 * 1024), env });
  assert.equal(res.status, 413);
  assert.equal(f.mock.callCount(), 0);
});

test('E · un formulario normal leído a mano (sin Content-Length) sigue funcionando', async (t) => {
  const f = simularResend(t);
  const bytes = new TextEncoder().encode(new URLSearchParams(campos()).toString());
  const res = await onRequestPost({ request: peticionCruda(bytes), env });
  assert.equal(res.status, 200);
  assert.equal(f.mock.callCount(), 1);
});

test('sin clave configurada avisa en vez de fingir que envía', async () => {
  const res = await onRequestPost({ request: peticion(campos()), env: {} });
  assert.equal(res.status, 503);
  assert.match((await res.json()).error, /info@gruposobremesa\.com/);
});

test('sin JavaScript: éxito lleva a la página de enviado; error, a la de error', async (t) => {
  simularResend(t);
  const html = { Accept: 'text/html' };
  const nl = await onRequestPost({ request: peticion({ tipo: 'newsletter', email: 'a@b.es', consentimiento: 'si' }, html), env });
  assert.equal(nl.status, 303);
  assert.equal(nl.headers.get('Location'), 'https://gruposobremesa.com/formulario/solicitud-recibida/');
  const cf = await onRequestPost({ request: peticion(campos(), html), env });
  assert.equal(cf.headers.get('Location'), 'https://gruposobremesa.com/formulario/mensaje-enviado/');
  const mal = await onRequestPost({ request: peticion({ ...campos(), web: 'x' }, html), env });
  assert.equal(mal.headers.get('Location'), 'https://gruposobremesa.com/formulario/error/');
});
