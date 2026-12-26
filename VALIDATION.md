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

## Laboratorio en vivo frente a OpenFAST (1.5.0)

Verificación numérica contra los casos de F2 y F3 (`tools/live_check.ts`), **no validación experimental**.

| Magnitud | Diferencia con OpenFAST |
|---|---|
| Potencia, 5–24 m/s | −2.5 a +3.7 % |
| Empuje, 5–24 m/s | −1.3 a +4.9 % |
| Momento de raíz fuera del plano | hasta +4.5 % (≤15 m/s), +9.7 % a 20 m/s, +16.7 % a 24 m/s |
| Flecha de punta | menos de 0.5 m |
| 1P en el plano | alrededor del 1 % |
| 1P fuera del plano, sin shear y con peso | 561 frente a 406 kNm (+38 %); con shear 0.2, 987 frente a 1015 |
| 3P en tilt y yaw | alrededor del 15 %; el 6P sale más bajo (31–33 frente a 50–53 kNm en tilt) |
| Tilt medio | diferencias de 300–500 kNm cuando actúa el peso |
| Distancia punta–torre | unos 5 m mayor, porque incluye 5.3 m de prebend y los casos de OpenFAST usan pala recta |
| Efecto de shear −0.2 en vez de +0.2 | −1.9 m (OpenFAST −1.9 m) |

Las relaciones entre cantidades de cada ficha, el arrastre y que nada dibujado quede sin ficha se comprueban en
`tests/live.test.ts` y `tests/live_cards.test.ts`. Respuesta medida de un cambio a la pantalla: 31–64 ms, 30 FPS en el panel del navegador.

## Interior de la máquina (1.6.0)

Verificación numérica, no validación: no se ha comparado con medidas ni con otro programa de trenes de potencia.

- 51 pruebas automáticas superadas (2026-12-26). Las nuevas comprueban: relación de transmisión y montaje de planetas, dientes engranados en cualquier ángulo, misma potencia en todos los ejes, equilibrio de carcasa y rodamientos, fuerza en el buje = empuje + peso, el vástago dentro del cilindro de 0° a 88°, parada de emergencia (también con una pala bloqueada) y yaw.
- Ejecutable con ratón real, en este portátil, ventana de 1522 × 838: 60 FPS en Hub y Nacelle con NVIDIA RTX 1000 Ada (Cinematic) y 60 FPS con la Intel Graphics integrada (Balanced). No medido en Iris Xe ni en Windows 10.

## 1.7.0 (numerical checks, not validation with measurements)

- Assembly audit in four poses: no loose part and no clash between bodies that move differently. The hoses drawn by the application are not covered.
- Piston balance in every phase, oil volumes, adiabatic discharge; 24 m/s with turbulence keeps the three blades between 195 and 262 bar; feathering without pump and without grid; leak without pump ends in a protective stop.
- Wind changes 5 to 25, 6 to 20, 7 to 14, 9 to 16, 9 to 25 and 24 to 6 m/s: highest speed 16 % above rated, no protective stop.
- Wind on an arrow equals the wind used by the blade model at the same point (tower influence and turbulence excluded).
