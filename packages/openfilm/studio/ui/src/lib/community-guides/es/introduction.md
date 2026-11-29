# Introducción

OpenFilm convierte un agente de programación en un agente de video. Le pides un video a Claude Code, a Codex o a cualquier agente que pueda ejecutar un comando; él escribe la película; tú la ves y cambias lo que quieras a mano en OpenFilm Studio.

## Cómo funciona

Una película es una carpeta:

- `film.html` contiene el montaje: qué clips se reproducen, dónde y cuándo, y cómo se ve cada uno (CSS). También es una página web. Studio la cambia cuando recortas un clip o mueves un título.
- Las páginas de la película (`*.html`) dibujan los planos. Una página es una página web con una función, `frame(t)`, que dibuja el momento `t`. Sirve todo lo que un navegador puede dibujar: CSS, SVG, canvas, WebGL.
- `assets/` guarda tu metraje, música, voz e imágenes.

Como una película son archivos normales, tú o cualquier agente pueden leerla, versionarla, copiarla y cambiarla como si fuera código.

## Qué necesitas

- Node.js 22 o posterior.
- Un agente de programación: Claude Code, Codex, Cursor, OpenCode o cualquier otro que ejecute comandos de shell.

No hace falta cuenta. Hacer, editar y renderizar películas es gratis y local; para generar voz, música, imágenes y video, conecta los servicios que ya usas.

## Siguientes pasos

- [Inicio rápido](/docs/quickstart/): tu primera película en pocos minutos.
- [Studio](/docs/studio/): ver y editar a mano.
- [CLI](/docs/cli/): todos los comandos.
- [Manual del agente](/docs/manual/): lo que lee tu agente.
- [Especificación](/spec/): el formato de película, para quien construya herramientas.
