# Studio

Studio es el editor. Se ejecuta en tu equipo (`npx openfilm open`) y se abre en tu navegador. Tiene cinco paneles: Recursos, Capas, Visor, Inspector y Línea de tiempo.

## Recursos

Todo lo que hay en el proyecto: las carpetas de `assets/` y cada página de la película. Importa archivos con el botón + o arrastrándolos. Arrastra un archivo a la línea de tiempo para usarlo. Si cambias el nombre de un archivo o lo mueves, `film.html` se actualiza con él.

## Capas

Lo que hay en la imagen en la posición del cabezal de reproducción, con la capa superior primero. Un clip de página se despliega en los elementos que dibuja. Haz clic en una fila para seleccionarla, ocúltala con el ojo, bloquéala para que no se pueda mover, o arrástrala arriba o abajo para cambiar su orden.

## Visor

La película, reproduciéndose. Haz clic en un elemento de la imagen para seleccionarlo; pasa el cursor por encima para ver qué seleccionarías. Arrastra para moverlo y tira de una esquina para cambiar su tamaño. Haz doble clic en un texto para reescribirlo ahí mismo.

## Inspector

Las propiedades de lo seleccionado:

- Para un elemento de una página: texto, posición, tamaño, rotación, opacidad, tipografía y relleno. Los colores abren un selector con saturación, tono, opacidad, cuentagotas y colores recientes.
- Para un clip: cuándo empieza, cuánto dura, en qué punto de su origen empieza, los fundidos y su transformación.

Los cambios se ven en la imagen mientras arrastras y se guardan al soltar.

## Línea de tiempo

Una fila por pista; la pista superior se dibuja encima. Arrastra un clip para moverlo y arrastra un borde para recortarlo; los bordes se ajustan a los cortes y al cabezal de reproducción. Divide con las tijeras; deshaz y rehaz con las flechas.

## Tus cambios y los del agente

Studio nunca reescribe una página. Un cambio en un elemento se guarda en `film.html` como un override en ese clip: el selector y lo que hay que cambiar. El agente lee el mismo `film.html`, así que conserva tus cambios cuando trabaja en la película, y puedes ver cada cambio en el historial del archivo.
