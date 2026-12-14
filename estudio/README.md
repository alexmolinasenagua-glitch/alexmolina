# Estudio Cover

App para crear **covers** y **música nueva** a partir de prompts, con instrumentos reales.
Funciona en el navegador (`/estudio/` en GitHub Pages) y como **APK de Android** (`descargas/EstudioCover.apk`).

## Qué hace
- **Mi voz** (pestaña principal): cambia la voz de Suno por la tuya.
  1. Carga tu pista de Suno: canción completa (la app separa la voz), *stems* de Suno (voz + instrumental, mejor calidad) o solo el instrumental.
  2. Pon tu voz de una de dos formas:
     - **Grabar cantando**: escuchas la pista y la voz guía con audífonos y grabas tomas; se sincronizan solas con la voz de Suno.
     - **Clonar sin IA** (gratis, sin internet):
       - *Doblaje guiado* (estilo VocAlign + Melodyne): cantas la canción (o subes tu voz ya grabada, con opción de separarla de la música) y la app ajusta cada sílaba al tiempo de la voz de Suno
         (DTW sobre rasgos MFCC + WSOLA) y afina cada nota a su melodía. El resultado es 100 % tu voz.
       - *Transformar timbre*: mide tu voz (registro, formantes, color) y transforma la voz de Suno hacia tu timbre
         (cambio de octava, deformación de formantes por cepstro y ecualización de color). Se acerca a tu voz; no es una copia exacta.
     - **Clonar con IA**: entrenas un modelo de tu voz (RVC en Replicate, o ElevenLabs) con 5–15 min de canto a capela
       y la IA canta la canción de Suno con tu timbre, respetando melodía y letra. Necesita tu propia clave del servicio (de pago por uso).
  3. **Mezcla y máster**: afinación automática hacia la melodía guía, EQ, de-esser, compresión, reverb y eco a tempo,
     la pista se aparta cuando cantas y máster a −14 LUFS (Spotify/YouTube) con limitador a −1 dB. Exporta MP3, WAV o solo la voz.
- **Separar por instrumentos** (pestaña Neural, arriba), estilo Moises: la red neuronal **Spleeter 4 stems** (Deezer)
  divide la canción en **voz · batería · bajo · otros**. Mezclador con volumen, silenciar (M) y solo (S) por instrumento,
  y descarga de cada stem o de tu mezcla en MP3/WAV. La misma red separa ahora la voz de Suno en **Mi voz** y en **Neural**
  (si el teléfono no puede correrla, se usa la separación clásica).
- **Neural**: cover creado por **redes neuronales que corren en el teléfono** (Google Magenta, sin internet):
  *DDSP* — violín, flauta, saxo o trompeta neurales tocan la melodía de la voz original;
  *MusicRNN* — una red LSTM improvisa melodías nuevas sobre los acordes detectados (en los huecos de la voz o como contramelodía).
  Modelos en `modelos/` (≈60 MB con la separación), créditos en `modelos/CREDITOS.md`.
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
Todo corre en el dispositivo, excepto la clonación con IA (opcional), que usa tu cuenta de Replicate o ElevenLabs:
- `js/dsp.js` (en un Web Worker): FFT, detección de tempo/tonalidad/acordes, separación de voz, vocoder de fase (tempo y tono), seguimiento de melodía.
- `js/voz.js`, `js/cloud.js`, `js/rec-worklet.js`: pestaña Mi voz (grabación, IA en la nube, mezcla profesional).
  Las claves de IA se guardan solo en el teléfono y se envían solo al servicio elegido.
- `js/separar.js`: separación por instrumentos (4 U-Net de Spleeter en TensorFlow.js; espectros e ISTFT en el worker).
- `js/neural.js`: pestaña Neural (DDSP + MusicRNN con TensorFlow.js en la GPU del teléfono).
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
