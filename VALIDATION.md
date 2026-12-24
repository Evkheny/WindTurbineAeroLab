# Verificación y validación

**Verificación numérica** (el código hace lo que dicen las ecuaciones): sí, ver abajo.
**Validación experimental** (las ecuaciones reproducen una máquina real): **no se ha hecho**. Tampoco se ha
comparado con OpenFAST/AeroDyn.

## Pruebas automáticas (`RUN_TESTS.bat`, 15 pruebas, todas superadas el 2026-12-24)

| Prueba | Resultado |
|---|---|
| Geometría | D 170 m, torre 111 m, buje 115 m, punta 30–200 m, periodo 6.795 s, 40 secciones en 82.4 m; 1P…9P correctos |
| TEST 1, simetría | Diferencia de α entre palas: 0° |
| TEST 2, estela parcial | α (r/R ≈ 0.7) varía 1.67–5.45° por vuelta |
| TEST 3, más viento | α 5.82° (12 m/s) → 7.72° (14 m/s) |
| TEST 4, más pitch | α 5.82° (pitch 3°) → 2.47° (pitch 7°) |
| TEST 5, decaimiento libre (amortiguamiento ×4) | flap 1: 2.00 → 0.134 m; pico 0.613 Hz (entrada 0.62) |
| TEST 6, estacionario/no estacionario | Cl a 14°: subida 1.965, bajada 1.819 |
| TEST 7, convergencia | paso 0.005→0.0025 s: potencia 0.018 %, flecha flap 0.035 %; 40→80 secciones: empuje 0.143 % |
| TEST 8, potencia–par | P = Q·Ω; uniforme 12 m/s y pitch 3° fijo: 8.57 MW, Cp 0.357 |
| Triángulo y direcciones | Vrel, φ, α y D/L coherentes |
| Integración radial | Reproduce el par del rotor |
| Estela | Déficit central 44.2 % a 3D y 15.4 % a 8D; viento a ±0.5D: 7.31 / 11.81 m/s |
| Caso didáctico | 278 instantes con tres estados distintos en r/R = 0.50 |
| Importación | `.out`, `.outb`, JSON; unidades, azimut, numeración de palas y base de tiempo |

En TEST 8 la potencia supera 7 MW porque el pitch está fijado, sin limitación.

La convergencia de la flecha **edgewise** se comprobó aparte (1.52 / 1.50 / 1.49 / 1.48 m para
paso de registro 0.02 / 0.01 / 0.005 / 0.0025 s); no forma parte de las pruebas automáticas.

## Comprobación visual

Con el navegador integrado de Claude (no con Playwright: la política del equipo bloquea la depuración remota
de Edge y no se ha intentado eludir). Vistas las 9 escenas y los modos interactivo e ingeniería.
Una exportación corta a MP4 (0.3 s) funcionó.

No probado: selección con clic en la escena 3D, grabación WebM, pantalla completa, todas las teclas,
descarga real de CSV/PNG, apertura de `dist/index.html` por doble clic, `INSTALL.bat`, la película completa
de 4 minutos en tiempo real o exportada, y otros navegadores.

## Rendimiento

Equipo de medida: Intel Core Ultra 7 165H, 31.4 GB, Intel Graphics (iGPU Arc), Windows 11, panel del navegador integrado,
viewport 1920×1080 emulado (la pantalla lo muestra reducido), modo interactivo, 5 s por nivel.

| Calidad | FPS | Render | Draw calls | Heap JS |
|---|---|---|---|---|
| Performance | 30.0 | 1351×760 | 192 | 134 MB |
| Balanced | 30.0 | 1920×1080 | 368 | 130 MB |
| Cinematic | 30.0 | 2112×1188 | 368 | 134 MB |

Lecturas y límites:

- El valor exacto de 30.0 sugiere un tope de refresco del panel; **no se puede afirmar nada sobre 60 FPS**.
- La escala adaptativa bajó la resolución (0.88) en Performance y Cinematic.
- El equipo es **más potente que el de referencia** (i5 con Iris Xe, 16 GB): los objetivos no están
  demostrados en ese hardware.
- El heap JS no incluye memoria de GPU ni del proceso; no se ha medido el límite de 2 GB ni fugas en sesiones largas.
- Al cargar hay unos segundos de cálculo de dos simulaciones.
