// Comprobación antes de publicar la web de verdad. Se ejecuta A MANO (no va en la build de Cloudflare):
//   npm run build && npm run check:publicacion
// Revisa el HTML ya generado en dist/ y falla SOLO por lo que bloquea la publicación.
// Un «PENDIENTE» en una nota o en un texto de la home (logo de Transvia, foto de fondo…) NO la hace fallar.
// Para añadir o quitar una comprobación, toca la lista COMPROBACIONES de abajo.
import { readFileSync, existsSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const PAGINAS_LEGALES = ['aviso-legal/index.html', 'privacidad/index.html', 'cookies/index.html'];

export const COMPROBACIONES = [
  {
    que: 'Falta el nombre del titular',
    paginas: PAGINAS_LEGALES,
    busca: /PENDIENTE: nombre del titular/
  },
  {
    que: 'Falta el NIF del titular',
    paginas: PAGINAS_LEGALES,
    busca: /PENDIENTE: NIF del titular/
  },
  {
    que: 'Falta la dirección del titular',
    paginas: PAGINAS_LEGALES,
    busca: /PENDIENTE: dirección del titular/
  },
  {
    que: 'Sigue el aviso de «Borrador» (se quita en plantillas/legal-*.html cuando el asesor dé el visto bueno)',
    paginas: PAGINAS_LEGALES,
    busca: /class="legal__nota">\s*Borrador/
  }
];

/** Devuelve la lista de problemas encontrados en la carpeta dist indicada (vacía = se puede publicar). */
export function comprobarPublicacion(dist, comprobaciones = COMPROBACIONES) {
  const problemas = [];
  for (const c of comprobaciones) {
    for (const pagina of c.paginas) {
      const ruta = join(dist, pagina);
      if (!existsSync(ruta)) { problemas.push(`${pagina}: no existe (¿has ejecutado npm run build?)`); continue; }
      if (c.busca.test(readFileSync(ruta, 'utf8'))) problemas.push(`${pagina}: ${c.que}`);
    }
  }
  return [...new Set(problemas)];
}

// Ejecutado directamente (npm run check:publicacion)
if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  const dist = join(dirname(fileURLToPath(import.meta.url)), '..', 'dist');
  const problemas = comprobarPublicacion(dist);
  if (problemas.length) {
    console.error('\nTodavía NO se puede publicar:\n- ' + problemas.join('\n- ') + '\n');
    process.exit(1);
  }
  console.log('Comprobación superada: no hay pendientes que bloqueen la publicación.');
}
