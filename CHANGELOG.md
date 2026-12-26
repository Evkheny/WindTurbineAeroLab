# Cambios

## 1.1.0 — 2026-12-24
- Windows installer (Electron 45 + electron-builder, NSIS, x64, per user, unsigned): `BUILD_INSTALLER.bat` → `release/AeroLab-Setup-1.1.0.exe`.
- Desktop shell `electron/main.mjs` (private `app://` scheme, no network port); frame export goes to `Videos\\AeroLab`.
- Film export code shared with the local server (`export.mjs`).
- Physics unchanged from 1.0.0.

## 1.0.0 (2026-12-24)

- Primera versión: geometría, estela, BEM, dynamic stall, estructura modal, visualización de flujo,
  película de 9 escenas, modos interactivo e ingeniería, importadores, exportación, scripts y documentación.
- Correcciones finales: azimut de palas 2 y 3 al importar; momentos totales en la comparación; potencia, par,
  empuje, tilt y yaw en las gráficas; encuadre de la escena 9; costura del terreno; área de sombras; rótulo
  del caso didáctico en la película.

## 1.2.0 — 2026-12-24
- **Audio guide** button: 16 topics, 62 English segments in the user's cloned voice, with subtitles (about 9 minutes).
  Not yet synchronised with the 3D view; several experiments it describes are not built.
- F2: 170 m / 7 MW public OpenFAST model and case scripts (`sim/`), not yet used by the application.

## 1.3.0 — 2026-12-24
- New "Experiments" screen playing verified OpenFAST results: shear and tip clearance, tower shadow, 1P/3P/6P,
  rotating blades to tilt and yaw.
- Four narration segments corrected and recorded again.
- Fixed: tip clearance of the power curve was to the tower centreline.

## 1.4.0 — 2026-12-24
- Updates from inside the application (GitHub releases), with confirmation before download and install.
- Menu bar visible, with Help > Check for updates. First public release of the code.

## 1.4.1 — 2026-12-24
- Release publishing fixed (one release with all the files). No change in the application.

## 1.5.0 — 2026-12-25
- **Live laboratory** (opens first): the 170 m model is calculated while you watch and answers to your hand.
  Drag the wind, both shear profiles, the direction, the rotor speed, the pitch and the sides of the velocity triangle.
- Click anything drawn to open its card; right-click for its options; reference turbine, cause chain, undo, one-minute rewind.
- Professor: two guided tours, comments and "Explain". New sentences are text only until they are recorded.
- The film, analysis and experiments screens are one button away.

## 1.6.0 — 2026-12-26
- Interior de la máquina en vivo: nuevos lugares **Hub** y **Nacelle**, modelados con Blender (`tools/blender_src/machine.py`).
- Buje: cilindro de pitch por pala, rodamientos, acumuladores, válvulas. Nacelle: eje, dos rodamientos principales, multiplicadora, freno, generador doblemente alimentado, yaw con ocho motores, sónicos.
- Corte de carcasas, despiece, cargas sobre el eje, parada de emergencia, bloqueo de un cilindro de pitch y orientación al viento.
- Fichas, menús, gráficas y dos visitas guiadas nuevas (texto, sin voz todavía).
- Velocidad 0.02× para ver girar los ejes rápidos.
- Corregido: un fotograma en negro cada vez que cambiaba la resolución automática.

## 1.7.0 — 2026-12-26
- 3D model checked part by part: automatic audit of loose parts, gaps and clashes in four positions of rotor, pitch and yaw (`tools/blender_src/check.sh`). Yaw pinions now mesh with the ring; many supports and connections added.
- New parts: hydraulic power unit, transformer, converter, a pressure gauge for each blade, hoses with moving oil.
- Live pitch hydraulics: accumulators, pump, cylinder chambers, 200 to 260 bar working band (example), leak and pump failure, protective stop.
- Yaw in phases: brakes release, motors turn, brakes hold. The nacelle and each pitch cylinder can be moved with the mouse.
- Wind at any point: values on every arrow, coloured map of the rotor area, probe, wind at each blade section, plots along the radius.
- Controller: large wind changes no longer cause a runaway; a stopped machine can be started again; wind changes at 1 m/s per second at most.
- An update removes the downloaded installers of earlier versions; builds keep only the latest installer.
