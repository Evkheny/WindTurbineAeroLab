# Wind Turbine Aerodynamics Lab

Aplicación 3D offline (interfaz en inglés) que muestra un aerogenerador de 7 MW / Ø170 m en estela parcial:
viento local → ángulo de ataque → separación dinámica → fuerzas → momentos en raíz → vibración.

Es un **modelo de orden reducido, verificado numéricamente pero no validado experimentalmente**.
Ver [VALIDATION.md](VALIDATION.md) y [KNOWN_ISSUES.md](KNOWN_ISSUES.md).

## Instalar y actualizar (Windows)

1. Descarga `AeroLab-Setup-X.Y.Z.exe` de [Releases](https://github.com/Evkheny/WindTurbineAeroLab/releases/latest) y
   ejecútalo (por usuario, sin permisos de administrador). No está firmado: Windows SmartScreen puede avisar.
2. La aplicación instalada comprueba al arrancar si hay una versión nueva y pregunta antes de descargarla e
   instalarla. También desde el menú **Help → Check for updates…**. Sin Internet funciona igual.

Publicar una versión nueva: subir `version` en `package.json`, commit, y empujar la etiqueta `vX.Y.Z`
(GitHub Actions compila el instalador y crea el release).

## Arrancar desde el código

Doble clic en `START.bat`. Abre `http://localhost:5178` (servidor solo local). Ctrl+C para parar.

`dist/index.html` es un único archivo autocontenido y también puede abrirse directamente
(sin exportación de película MP4). No usa Internet ni CDNs.

## Scripts

| Script | Función | Internet |
|---|---|---|
| `START.bat` | Servidor local + navegador | No |
| `INSTALL.bat` | Instala dependencias de desarrollo y compila | Sí, una vez |
| `BUILD.bat` | Comprueba tipos y genera `dist/index.html` | No |
| `RUN_TESTS.bat` | Pruebas (escribe `tests/results.txt`) | No |

Requisitos para ejecutar: navegador con WebGL 2 y Node.js LTS (solo para el servidor). Para recompilar:
`INSTALL.bat`. Variables opcionales: `PORT`, `FFMPEG` (ruta a ffmpeg.exe para crear el MP4),
`NOBROWSER=1`.

## Documentación

- [USER_GUIDE.md](USER_GUIDE.md): modos, controles, importación y exportación.
- [PHYSICS.md](PHYSICS.md): ecuaciones, convenios e hipótesis.
- [VALIDATION.md](VALIDATION.md): pruebas, resultados y rendimiento medido.
- [REFERENCES.md](REFERENCES.md), [THIRD_PARTY_LICENSES.md](THIRD_PARTY_LICENSES.md), [INSTALL_REPORT.md](INSTALL_REPORT.md).
- Estado del desarrollo: [PROJECT_STATE.md](PROJECT_STATE.md).

## Estructura

```
config/         turbine.json (configuración central), mapping.example.json
src/physics/    viento y estela, BEM, dynamic stall, estructura, espectro (sin dependencia gráfica)
src/render/     turbina, entorno, flujo, perfil, cargas (Three.js)
src/cinematic/  director de la película de 4 minutos
src/ui/ src/io/ interfaz, gráficas, importación de datos
data/external/  IEA-15-240-RWT (perfiles y polares, Apache-2.0)
tools/          extracción de perfiles, búsqueda de escenarios, conversor HDF5
tests/          pruebas físicas y de importación
```
