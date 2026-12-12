# Estudio Cover

App para crear **covers** y **música nueva** a partir de prompts, con instrumentos reales.
Funciona en el navegador (`/estudio/` en GitHub Pages) y como **APK de Android** (`descargas/EstudioCover.apk`).

## Qué hace
- **Cover**: cargas tu canción, la app detecta tempo, tonalidad, acordes y energía de cada compás,
  separa la voz (aproximado) y te propone 3 versiones según tu prompt
  (ej.: “salsa con trompetas y congas, más rápida, ambiente de concierto”).
  Cada propuesta se puede **mejorar** con otro prompt (“más lento”, “sin batería”, “sube un tono”…).
  Modos de voz: tu voz original · sobre la mezcla original · instrumental (con la melodía en un instrumento) · solo voz.
- **Crear**: compone desde cero una base con acordes, bajo, percusión y melodía.
- **Sonidos**: banco **real** (muestras grabadas) y banco **original** (sintetizado por la app), teclado y pads.
- **Mis temas**: guarda tus creaciones en el dispositivo; descarga MP3/WAV o compártelas desde Android.

Estilos: salsa, cumbia, balada, bolero, bachata, merengue, vallenato, reggaetón, pop, rock, acústico, lo-fi, electrónica, jazz.

## Cómo está hecho
Todo corre en el dispositivo, sin servidor ni IA en la nube:
- `js/dsp.js` (en un Web Worker): FFT, detección de tempo/tonalidad/acordes, separación de voz, vocoder de fase (tempo y tono), seguimiento de melodía.
- `js/arranger.js`: patrones de cada estilo y mezcla con Web Audio (`OfflineAudioContext`).
- `js/prompt.js`: interpreta los prompts en español.
- `js/sounds.js`: bancos de sonidos. Créditos en `sonidos/CREDITOS.md`.

## Compilar la APK
```
cd android-app
npm install
npm run apk        # requiere Node 24, JDK 21 y Android SDK 37
```
También se compila con la acción de GitHub “Compilar APK de Estudio Cover” (pestaña Actions).
