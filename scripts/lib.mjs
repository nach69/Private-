// Funciones puras que usa la construcción de la web (y que prueban los tests).

/** Fecha de hoy en Valencia (Europe/Madrid) como AAAA-MM-DD. */
export function hoyEnMadrid(ahora = new Date()) {
  const partes = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Europe/Madrid', year: 'numeric', month: '2-digit', day: '2-digit'
  }).formatToParts(ahora);
  const v = (t) => partes.find((p) => p.type === t).value;
  return `${v('year')}-${v('month')}-${v('day')}`;
}

const FECHA_RE = /^\d{4}-\d{2}-\d{2}$/;
const HORA_RE = /^\d{2}:\d{2}$/;

/** ¿Existe ese día en el calendario? (2027-02-30 o 2027-04-31, no) */
function fechaExiste(iso) {
  const [a, m, d] = iso.split('-').map(Number);
  const f = new Date(Date.UTC(a, m - 1, d));
  return f.getUTCFullYear() === a && f.getUTCMonth() === m - 1 && f.getUTCDate() === d;
}

/** Problema de una hora «HH:MM», o '' si está bien (de 00:00 a 23:59). */
function problemaHora(valor, campo, ejemplo) {
  if (!HORA_RE.test(valor)) return `${campo} «${valor}» no válida (formato ${ejemplo})`;
  const [h, m] = valor.split(':').map(Number);
  if (h > 23 || m > 59) return `${campo} «${valor}» no existe (va de 00:00 a 23:59)`;
  return '';
}

/** Comprueba que un evento tiene lo mínimo; devuelve la lista de problemas. */
export function erroresEvento(ev, idsMarcas) {
  const errores = [];
  if (!ev || typeof ev !== 'object') return ['no es un evento'];
  if (!idsMarcas.includes(ev.marca)) errores.push(`marca desconocida «${ev.marca}» (usa una de: ${idsMarcas.join(', ')})`);
  if (typeof ev.fecha !== 'string' || !FECHA_RE.test(ev.fecha)) errores.push(`fecha «${ev.fecha}» no válida (formato AAAA-MM-DD)`);
  else if (!fechaExiste(ev.fecha)) errores.push(`fecha «${ev.fecha}» no existe en el calendario (revisa el día y el mes)`);
  if (ev.hora) { const p = problemaHora(String(ev.hora), 'hora', '18:00'); if (p) errores.push(p); }
  if (ev.horaFin) { const p = problemaHora(String(ev.horaFin), 'horaFin', '03:30'); if (p) errores.push(p); }
  if (ev.horaFin && !ev.hora) errores.push(`hay horaFin («${ev.horaFin}») pero falta la hora de inicio («hora»)`);
  if (ev.entradas && !/^https:\/\//.test(ev.entradas)) errores.push('el enlace de entradas debe empezar por https://');
  return errores;
}

/** Día siguiente a una fecha AAAA-MM-DD. */
function diaSiguiente(iso) {
  const d = new Date(iso + 'T12:00:00Z');
  d.setUTCDate(d.getUTCDate() + 1);
  return d.toISOString().slice(0, 10);
}

/**
 * Último día en que el evento se muestra. Normalmente su propio día; si acaba de madrugada
 * (horaFin menor que hora) o empieza de madrugada (antes de las 06:00, como una Nochevieja
 * a las 00:30), sigue visible también el día siguiente.
 */
export function visibleHasta(ev) {
  const cruzaMedianoche = (ev.hora && ev.horaFin && ev.horaFin < ev.hora) || (ev.hora && ev.hora < '06:00');
  return cruzaMedianoche ? diaSiguiente(ev.fecha) : ev.fecha;
}

/** Eventos que aún no han terminado, ordenados por fecha y hora. */
export function eventosFuturos(eventos, hoy) {
  return eventos
    .filter((ev) => visibleHasta(ev) >= hoy)
    .sort((a, b) => (a.fecha + (a.hora || '')).localeCompare(b.fecha + (b.hora || '')));
}

const DIAS = ['dom', 'lun', 'mar', 'mié', 'jue', 'vie', 'sáb'];
const MESES = ['ene', 'feb', 'mar', 'abr', 'may', 'jun', 'jul', 'ago', 'sep', 'oct', 'nov', 'dic'];
const MESES_LARGOS = ['enero', 'febrero', 'marzo', 'abril', 'mayo', 'junio', 'julio', 'agosto', 'septiembre', 'octubre', 'noviembre', 'diciembre'];
const DIAS_LARGOS = ['domingo', 'lunes', 'martes', 'miércoles', 'jueves', 'viernes', 'sábado'];

function partesFecha(iso) {
  const [a, m, d] = iso.split('-').map(Number);
  const dia = new Date(Date.UTC(a, m - 1, d)).getUTCDay();
  return { a, m, d, dia };
}

/** «sáb 28 nov» */
export function fechaCorta(iso) {
  const { m, d, dia } = partesFecha(iso);
  return `${DIAS[dia]} ${d} ${MESES[m - 1]}`;
}

/** «28 de noviembre» (sin el día de la semana) */
export function fechaSinDia(iso) {
  const { m, d } = partesFecha(iso);
  return `${d} de ${MESES_LARGOS[m - 1]}`;
}

/** «sábado 28 de noviembre» */
export function fechaLarga(iso) {
  const { m, d, dia } = partesFecha(iso);
  return `${DIAS_LARGOS[dia]} ${d} de ${MESES_LARGOS[m - 1]}`;
}

export function escapar(texto) {
  return String(texto)
    .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;').replace(/'/g, '&#39;');
}

/** Orden de las carpetas de la galería: las fechadas (AAAA-MM-DD…) de más nueva a más vieja; el resto, al final. */
export function ordenarCarpetas(nombres) {
  const fechadas = nombres.filter((n) => /^\d{4}-\d{2}-\d{2}/.test(n)).sort().reverse();
  const otras = nombres.filter((n) => !/^\d{4}-\d{2}-\d{2}/.test(n)).sort();
  return [...fechadas, ...otras];
}
