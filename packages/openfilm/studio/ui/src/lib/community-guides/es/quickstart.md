# Inicio rápido

## 1. Añade la skill

```
npx skills add openfilm/openfilm
```

Enseña a Claude Code, Codex, Cursor y los demás agentes que admiten skills a hacer películas con OpenFilm.

## 2. Pídeselo a tu agente

Abre tu agente de programación en una carpeta y pídele un video:

```
Haz un video de lanzamiento de 20 segundos para mi CLI, con música.
```

Di de qué trata el video y añade archivos si los tienes: metraje, música, un logo, un guion. El agente ejecuta `npx openfilm`, lee el manual que imprime y escribe la película: `film.html`, sus páginas y sus recursos. Un agente sin skills hace lo mismo si le dices "Usa npx openfilm para hacer un video".

## 3. Mira y edita en Studio

El agente abre la película en Studio con `npx openfilm open`. Studio se ejecuta en tu equipo y se abre en tu navegador. Sigue al agente: cada archivo que guarda aparece en segundos.

Haz clic en cualquier cosa de la imagen para cambiarla: texto, color, posición, tamaño. Recorta y mueve clips en la línea de tiempo. Tus cambios se escriben en `film.html`, así que el agente también los ve y puede seguir trabajando sobre ellos.

Para abrir Studio tú mismo:

```
npx openfilm open
```

## 4. Renderiza

```
npx openfilm render
```

El MP4 se guarda junto a `film.html`, con el nombre de la carpeta. Añade `--4k` para 3840 px de ancho y `--fps 60` para una frecuencia de fotogramas más alta.

## Sigue adelante

Pide cambios con palabras sencillas: "haz el título más grande", "corta el tercer plano al ritmo", "añade un mapa de la ruta". El agente edita los mismos archivos que tú editas en Studio.
