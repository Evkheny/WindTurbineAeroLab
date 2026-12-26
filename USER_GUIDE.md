# Guía de usuario

La interfaz está en inglés.

## Laboratorio en vivo (pantalla inicial)

- **Arrastra los aros blancos**: viento, dirección, shear vertical y lateral, velocidad de rotor, pitch y los lados del triángulo.
  Mayús = ajuste fino; doble clic = valor inicial. Arrastrar rotor o pitch desconecta el controlador.
- **Clic** en cualquier flecha, ángulo, curva, pieza o nombre: su ficha. Mayús+clic: segunda ficha para comparar.
- **Botón derecho**: opciones de lo que haya debajo (fuerzas, coeficientes, momentos, colores, gráficas, explicar, aislar).
- **Doble clic en una pala**: vuela a esa sección. Rueda = zoom, botón izquierdo = girar, botón central = desplazar.
- **What is held**: qué se mantiene fijo (controlador, velocidad o relación de punta). Cambia por completo el resultado.
- **What changed?**: la cadena causa–efecto; en naranja, el valor anterior. *Compare from here* fija una referencia nueva.
- **Barra de tiempo**: vuelve hasta un minuto atrás; si cambias algo, continúa desde ese instante.
- **Guided tour**: el profesor explica la pantalla. *Elements* (Ctrl+F): buscador de todo lo que se puede consultar.
- Teclas: Espacio, Ctrl+Z, ← →, 1 2 3, H, Esc.
- *Film & more* lleva a las demás pantallas; *Live laboratory* vuelve.

## Modos

- **Cinematic**: película de 4:00 en 9 escenas. Pausa, barra de tiempo, botones 1–9, velocidad.
  Las escenas 1–3 usan el caso nominal; las 4–9 un **caso didáctico** de stall (rotulado en pantalla).
- **Interactive**: órbita, zoom y desplazamiento; selección de pala, sección, buje, rotor o estela con clic;
  paneles de viento/estela, operación/estructura y visualización.
- **Engineering**: series temporales, mapas azimut–radio, espectros, comparación de escenarios (misma semilla) y datos.

## Escenarios

- *Nominal partial wake*: 12 m/s, 5D, desplazamiento 0.5D, TI 10 %, cizalladura 0.2, pitch limitado a potencia nominal.
- *Dynamic stall demonstration*: caso **didáctico** (≈16 m/s, pitch fijo −0.07°, 7.55 rpm, yaw 2.56°, lateral 0.46D,
  5.28D): el control de pitch no responde. No representa operación normal.
- *Uniform reference*: sin estela, cizalladura, turbulencia ni gravedad.

## Botones principales

Follow blade / airfoil, Freeze rotor, Find maximum AoA / stall event / maximum root moment,
Compare blades / sections, Reset camera / simulation. Con el rotor congelado, mover el pitch
actualiza el triángulo de velocidades tras el recálculo.

La deformación se muestra real o amplificada ×5/×10/×20. La amplificación es solo gráfica.

## Teclado

| Tecla | Acción | Tecla | Acción |
|---|---|---|---|
| Espacio | Play / pausa | H | Ocultar interfaz |
| ← → | Avanzar / retroceder | F | Pantalla completa |
| 1 2 3 | Seleccionar pala | D | Diagnóstico (FPS…) |
| B | Pala de comparación | V | Realista / científico |
| [ ] | Sección de comparación | P | Captura PNG |
| R | Reiniciar cámara | | |

## Exportación

- **PNG** de la vista (botón PNG), gráficas a PNG y resultados a CSV (pestaña *Data*).
- **WebM** en tiempo real (botón *Rec*). Puede perder fotogramas en equipos lentos.
- **Película determinista fotograma a fotograma** (requiere `START.bat`): abrir
  `http://localhost:5178/?export=1&from=0&to=240&fps=30`. Los fotogramas quedan en `exports/frames` y,
  si FFmpeg está disponible (`set FFMPEG=C:\ruta\ffmpeg.exe` antes de `START.bat`, o `tools\ffmpeg.exe`),
  se crea `exports/aerolab_film.mp4`. Es más lenta que el tiempo real; mantenga la pestaña visible.
  Cada exportación borra los fotogramas anteriores y sobrescribe el MP4.

## Importar resultados externos

Pestaña *Data*: elegir archivo de datos (CSV, JSON, OpenFAST `.out`, `.outb`) y un JSON de mapeo
(plantilla `config/mapping.example.json`). HDF5 se convierte antes:

```powershell
.venv\Scripts\python.exe tools\h5_to_json.py results.h5 results.json
```

- `{b}` en un nombre de canal = número de pala; `{n}` = nodo radial (`sectionRadii` en metros).
- Unidades internas: deg, m, m/s, N/m, N·m, W; use `scale` para convertir.
- Azimut interno: 0° = pala 1 arriba, sentido horario visto desde barlovento (`azimuthOffsetDeg`, `bladeOrder`).
- Un único canal de azimut se toma como el de la pala 1; las palas 2 y 3 se reconstruyen a +120°/+240°
  y el informe lo indica.
- Para la rotación 3D se usa la velocidad media del rotor.
- Las señales ausentes se muestran como `n/a`; no se inventan. Revise siempre el informe de importación.

## Installed application (Windows 10 / 11)
Run `AeroLab-Setup-X.Y.Z.exe` (no administrator rights needed). The installer is not digitally signed, so Windows
SmartScreen may warn ("More info" → "Run anyway") and company policy may block it. The application works offline.

## Updates
At start-up the installed application asks GitHub whether there is a newer release (no other data is sent by the
laboratory) and asks before downloading and before installing. "Help > Check for updates..." does the same on demand.
The installers are not code-signed: an update is as trustworthy as the GitHub account that publishes it.
Menu (press Alt): export the film, open the export folder, full screen. Exported frames go to `Videos\\AeroLab`;
the MP4 is built only if FFmpeg is found (`FFMPEG` variable or PATH).

## Audio guide
Button "Audio guide" (top bar): choose a topic, play, pause, previous and next. Subtitles show the spoken text. It works
in the installed application and with START.bat, not when the HTML file is opened directly.

## Experiments
Button "Experiments" (top bar): four tabs with precalculated OpenFAST results. Change one setting and compare with
the grey reference. "Explain" plays the narration of the tab.

## Dentro de la máquina (1.6.0)

- **Hub** y **Nacelle** en la barra superior, o doble clic sobre el buje o la góndola en la vista Rotor.
- **Open the housing** mueve el plano de corte; **Take it apart** separa las piezas.
- **Loads inside the machine** dibuja las fuerzas en ejes, rodamientos, brazos de par y cilindro de pitch, con escala fija (se lee en la ficha).
- Clic en una pieza: ficha. Botón derecho: acercarse, girar despacio, bloquear un cilindro, parar u orientar, según la pieza.
- **Emergency stop** lleva las tres palas a bandera; **Turn the nacelle to the wind** corrige el error de orientación a 0,4 °/s.
- Formas y dimensiones son ilustrativas. Los sónicos no muestran lectura porque el flujo detrás del rotor aún no está calculado.

## Viento, aceite y giro a mano (1.7.0)

- **Viento en cada punto:** cada flecha de los perfiles lleva su valor. Clic: ficha con la parte debida al shear vertical y al lateral. **Wind over the rotor area** pinta el mapa del disco; el anillo **Probe** se arrastra por él.
- **Viento en cada sección:** **Wind at each blade section** dibuja lo que ve cada tramo de la pala. En las gráficas, pulse **Time** hasta **Radius** para verlo a lo largo de las tres palas.
- **Cilindros:** en **Hub**, arrastre el anillo del extremo del vástago; solo gira esa pala. **Same pitch on the three blades** lo deshace.
- **Presión:** vista **Gauge**. La aguja baja cuando el cilindro gasta aceite y sube cuando trabaja la bomba. Pruebe **Hydraulic pump available** y **Leaking hose on this blade**.
- **Góndola:** arrastre el anillo junto a la torre (en Rotor, el de detrás de la góndola); el viento no cambia de dirección sobre el terreno. **Follow the wind by itself** activa la orientación automática.
- **Transformer** y **Oil** en la barra de Nacelle abren la carcasa por el otro lado.
- Tras una parada, **Start again** vuelve a arrancar.
