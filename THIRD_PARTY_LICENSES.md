# Licencias de terceros

## Incluido en `dist/index.html`

| Componente | Versión | Licencia |
|---|---|---|
| three (con addons) | 0.180.0 | MIT |
| @fontsource/inter | 5.3.2 | SIL OFL 1.1 |
| @fontsource/jetbrains-mono | 5.3.1 | SIL OFL 1.1 |
| Perfiles y polares IEA-15-240-RWT | commit 28ae083 | Apache-2.0 |

El texto completo de cada licencia está en `node_modules/<paquete>/LICENSE` y `data/external/iea15/LICENSE`.
Si se redistribuye `dist/` por separado, hay que acompañarlo de esos textos.

## Solo desarrollo

| Componente | Versión | Licencia |
|---|---|---|
| typescript | 7.1.2 | Apache-2.0 |
| vite | 8.4.6 | MIT |
| vite-plugin-singlefile | 2.3.4 | MIT |
| vitest | 5.1.2 | MIT |
| @types/three | 0.180.0 | MIT |
| h5py | 3.16.0 | BSD-3-Clause |
| numpy | 2.5.5 | BSD-3-Clause |

FFmpeg no se distribuye con el proyecto; su licencia (LGPL/GPL) depende de la compilación que se use.

## Desktop application (installer)
- Electron 45.8.2 — MIT. Its Chromium licences are installed with the program (`LICENSES.chromium.html`).
- electron-builder 26.18.0 — MIT (build tool, not shipped). NSIS — zlib licence (installer stub).

## Simulation tools (development only, not shipped yet)
- OpenFAST 4.2.1 / TurbSim 5.0.0 — Apache-2.0, official NREL binaries.

## Turbine models
- IEA-10.0-198-RWT (IEAWindSystems, Apache-2.0, commit 2e4462b). `models/aerolab170` is a **modified** derivative
  (geometrically scaled to 170 m, new tower height); the licence is copied next to it.

## Updater
- electron-updater 6.8.11 (MIT), part of electron-builder.

## Modelado del interior (solo desarrollo)

- Blender 4.5 LTS (GPL): genera las piezas; no se distribuye con la aplicación.
- glTF Transform 4.5 (MIT): compresión. El descodificador meshoptimizer (MIT) sí va dentro de la aplicación, a través de three.js.
