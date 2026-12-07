// Recibe el formulario de contacto y el de la newsletter
// y los manda por correo a info@ usando la API de Resend (plan gratuito).
//
// Variables que hay que poner en Cloudflare (el Worker → Settings → Variables and Secrets):
//   RESEND_API_KEY  (secreto)  clave de Resend
//   EMAIL_FROM                 p. ej.  Web Grupo Sobremesa <web@gruposobremesa.com>
//   EMAIL_TO                   opcional; por defecto info@gruposobremesa.com
//
// Regla: nunca se responde «ok» sin que Resend haya aceptado el correo.
// Ojo: que Resend lo acepte no demuestra que haya llegado a la bandeja de info@.
import { revisarEnvio, componerCorreo } from '../lib/formulario.mjs';

const DESTINO_POR_DEFECTO = 'info@gruposobremesa.com';
export const LIMITE_BYTES = 32 * 1024;        // un mensaje de 3.000 caracteres ocupa mucho menos
export const TIEMPO_MAXIMO_RESEND_MS = 10000;

// Páginas que genera la build para quien envía sin JavaScript
export const PAGINAS_RESULTADO = {
  contacto: '/formulario/mensaje-enviado/',
  newsletter: '/formulario/solicitud-recibida/',
  error: '/formulario/error/'
};

function respuesta(request, tipo, ok, error, status) {
  const quiereJSON = (request.headers.get('Accept') || '').includes('application/json');
  if (quiereJSON) {
    return new Response(JSON.stringify(ok ? { ok: true } : { ok: false, error }), {
      status: ok ? 200 : status || 400,
      headers: { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' }
    });
  }
  // Sin JavaScript: se lleva a una página que dice claramente qué ha pasado
  const destino = new URL(ok ? PAGINAS_RESULTADO[tipo] : PAGINAS_RESULTADO.error, request.url);
  return Response.redirect(destino.toString(), 303);
}

/** ¿Viene de la propia web? Un Origin ilegible («null», «%%%»…) cuenta como otra web. Sin Origin se acepta. */
function origenPermitido(request) {
  const origen = request.headers.get('Origin');
  if (!origen) return true;
  try {
    return new URL(origen).host === new URL(request.url).host;
  } catch {
    return false;
  }
}

/**
 * Lee el cuerpo contando los bytes que llegan y corta al pasar el límite (devuelve null).
 * Content-Length solo sirve para rechazar antes: puede faltar o ser falso.
 */
async function leerCuerpo(request, limite) {
  const declarado = Number(request.headers.get('Content-Length'));
  if (Number.isFinite(declarado) && declarado > limite) return null;
  if (!request.body) return new Uint8Array(0);
  const lector = request.body.getReader();
  const trozos = [];
  let total = 0;
  for (;;) {
    const { done, value } = await lector.read();
    if (done) break;
    total += value.byteLength;
    if (total > limite) {
      await lector.cancel().catch(() => {});
      return null;
    }
    trozos.push(value);
  }
  const bytes = new Uint8Array(total);
  let pos = 0;
  for (const t of trozos) { bytes.set(t, pos); pos += t.byteLength; }
  return bytes;
}

/** Fragmento corto de la respuesta de Resend para el registro, sin direcciones de email. */
function fragmentoSeguro(texto) {
  return String(texto || '').slice(0, 200).replace(/[^\s"'<>@]+@[^\s"'<>@]+/g, '[email]');
}

export async function onRequestPost({ request, env, tiempoMaximoMs = TIEMPO_MAXIMO_RESEND_MS }) {
  const destino = env.EMAIL_TO || DESTINO_POR_DEFECTO;
  // Solo aceptamos envíos desde la propia web (no es una protección contra robots: solo evita envíos desde otras webs)
  if (!origenPermitido(request)) {
    return new Response('Origen no permitido', { status: 403, headers: { 'Cache-Control': 'no-store' } });
  }

  const bytes = await leerCuerpo(request, LIMITE_BYTES).catch(() => undefined);
  if (bytes === null) {
    return respuesta(request, 'contacto', false, `El envío es demasiado grande. Acórtalo o escríbenos directamente a ${destino}.`, 413);
  }

  let campos;
  try {
    if (bytes === undefined) throw new Error('cuerpo ilegible');
    const form = await new Response(bytes, {
      headers: { 'Content-Type': request.headers.get('Content-Type') || '' }
    }).formData();
    campos = Object.fromEntries([...form.entries()].map(([k, v]) => [k, typeof v === 'string' ? v : '']));
  } catch {
    return respuesta(request, 'contacto', false, `No se ha podido leer el formulario. Escríbenos directamente a ${destino}.`, 400);
  }

  const revision = revisarEnvio(campos);
  if (revision.error) return respuesta(request, revision.tipo, false, revision.error, 400);

  if (!env.RESEND_API_KEY || !env.EMAIL_FROM) {
    return respuesta(request, revision.tipo, false,
      'El formulario todavía no está conectado. Escríbenos directamente a ' + destino + '.', 503);
  }

  const correo = componerCorreo(revision, { ip: request.headers.get('CF-Connecting-IP') });
  let envio = null;
  try {
    envio = await fetch('https://api.resend.com/emails', {
      method: 'POST',
      headers: { Authorization: `Bearer ${env.RESEND_API_KEY}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        from: env.EMAIL_FROM,
        to: [destino],
        reply_to: correo.responderA,
        subject: correo.asunto,
        text: correo.texto
      }),
      signal: AbortSignal.timeout(tiempoMaximoMs)
    });
  } catch (err) {
    // Sin datos personales ni la clave: solo qué tipo de fallo ha sido
    console.error('[contacto] Resend no ha respondido:', err && err.name === 'TimeoutError' ? `más de ${tiempoMaximoMs} ms` : (err && err.name) || 'error de red');
  }

  if (envio && !envio.ok) {
    const texto = await envio.text().catch(() => '');
    console.error(`[contacto] Resend ha rechazado el envío: HTTP ${envio.status} · ${fragmentoSeguro(texto)}`);
  }
  if (!envio || !envio.ok) {
    return respuesta(request, revision.tipo, false,
      'No se ha podido enviar ahora mismo. Inténtalo en unos minutos o escríbenos a ' + destino + '.', 502);
  }
  return respuesta(request, revision.tipo, true);
}

export function onRequest() {
  return new Response('Método no permitido', { status: 405, headers: { Allow: 'POST' } });
}
