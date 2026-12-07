// Prueba la comprobación antes de publicar (npm run check:publicacion) con páginas de ejemplo.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { comprobarPublicacion } from '../scripts/check-publicacion.mjs';

function distDePrueba(t, paginas) {
  const dir = mkdtempSync(join(tmpdir(), 'sm-check-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  for (const [ruta, html] of Object.entries(paginas)) {
    mkdirSync(join(dir, ruta, '..'), { recursive: true });
    writeFileSync(join(dir, ruta), html);
  }
  return dir;
}
const pendiente = (q) => `<mark class="pendiente">PENDIENTE: ${q}</mark>`;
const borrador = '<p class="legal__nota">Borrador del 24 de noviembre de 2026. Conviene que lo revise un asesor.</p>';

test('falla con los datos legales como están hoy (titular sin rellenar y avisos de borrador)', (t) => {
  const dist = distDePrueba(t, {
    'aviso-legal/index.html': borrador + `Titular: ${pendiente('nombre del titular')} NIF: ${pendiente('NIF del titular')} ${pendiente('dirección del titular')}`,
    'privacidad/index.html': borrador + `Responsable: ${pendiente('nombre del titular')}`,
    'cookies/index.html': borrador
  });
  const problemas = comprobarPublicacion(dist);
  assert.ok(problemas.some((p) => p.includes('aviso-legal') && p.includes('nombre del titular')));
  assert.ok(problemas.some((p) => p.includes('NIF')));
  assert.ok(problemas.some((p) => p.includes('dirección')));
  assert.ok(problemas.some((p) => p.includes('cookies') && p.includes('Borrador')));
});

test('con el titular relleno, sigue fallando mientras quede el aviso de «Borrador»', (t) => {
  const dist = distDePrueba(t, {
    'aviso-legal/index.html': borrador + 'Titular: Nombre Apellido',
    'privacidad/index.html': '<p>Sin borrador</p>',
    'cookies/index.html': '<p>Sin borrador</p>'
  });
  assert.deepEqual(comprobarPublicacion(dist), ['aviso-legal/index.html: Sigue el aviso de «Borrador» (se quita en plantillas/legal-*.html cuando el asesor dé el visto bueno)']);
});

test('no falla por un «PENDIENTE» editorial (en la home o en una nota)', (t) => {
  const dist = distDePrueba(t, {
    'index.html': pendiente('logo de Transvia') + pendiente('nueva imagen de fondo'),
    'aviso-legal/index.html': '<p class="legal__nota">Última actualización: 1 de enero</p><p>Titular: Nombre Apellido</p>',
    'privacidad/index.html': '<p>Base legal: ' + pendiente('que el asesor confirme cómo se recoge este consentimiento') + '</p>',
    'cookies/index.html': '<p>Política de cookies</p>'
  });
  assert.deepEqual(comprobarPublicacion(dist), []);
});

test('si falta dist/ lo dice en vez de dar por buena la publicación', (t) => {
  const dist = distDePrueba(t, {});
  assert.ok(comprobarPublicacion(dist).some((p) => p.includes('npm run build')));
});
