# Modelos neuronales

DDSP y MusicRNN son de **Google Magenta** (https://magenta.tensorflow.org), licencia **Apache 2.0**.

| Carpeta | Modelo | Qué hace |
|---|---|---|
| `ddsp/violin`, `ddsp/flute`, `ddsp/tenor_saxophone`, `ddsp/trumpet` | DDSP (Differentiable Digital Signal Processing) | Síntesis neural de instrumentos a partir de curvas de tono y volumen |
| `separar/` | Spleeter 4 stems, de **Deezer** (https://github.com/deezer/spleeter), licencia **MIT**. Pesos convertidos y cuantizados a 8 bits por canal | Separa voz, batería, bajo y otros instrumentos |
| `improv/` | MusicRNN `chord_pitches_improv` | Red LSTM que improvisa melodías condicionadas a acordes |

Motor: `js/vendor/magentamusic.js` (@magenta/music 1.23.1, incluye TensorFlow.js), Apache 2.0.
