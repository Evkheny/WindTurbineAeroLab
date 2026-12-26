# Modelo físico

Unidades SI. Parámetros en `config/turbine.json`. La geometría y las propiedades estructurales son
**ilustrativas**; no son datos de ninguna turbina comercial.

## Convenios

- Ejes: Y arriba, +X a sotavento. Azimut ψ = 0 pala arriba, horario visto desde barlovento.
- `e_r = (0, cos ψ, sin ψ)`, `e_t = (0, −sin ψ, cos ψ)`.
- `φ = atan2(Va, Vt)`, `α = φ − (twist + pitch + torsión elástica)`.
- Momento aerodinámico positivo = morro arriba; grado de libertad de torsión positivo hacia bandera.
- Momento de tilt positivo: la parte superior del rotor empujada a sotavento. Momento de yaw: alrededor de +Y.

## Geometría

Radio 85 m, buje 2.6 m (pala de 82.4 m), torre 111 m, buje a 115 m, punta entre 30 y 200 m.
Perfiles y polares del IEA 15 MW RWT interpolados por espesor relativo; raíz cilíndrica.
Prebend 3 m, sweep configurable (0). Tilt y conicidad: 0.

## Viento y estela

- Cizalladura potencial, veer y yaw.
- Déficit gaussiano de Bastankhah y Porté-Agel: `C = 1 − sqrt(1 − Ct / (8 (σ/D)²))`,
  `σ/D = k* x/D + 0.2 sqrt(β)`.
- `k* = 0.38 I + 0.004` (Niayifar y Porté-Agel), con I limitada a 6.5–15 %.
- Turbulencia: 28 modos de Fourier aleatorios con espectro tipo Kaimal, periódicos en el registro, con semilla.
  No es un campo de Mann ni TurbSim. La turbulencia añadida en la estela (factor `1 + 1.5·déficit`) es ilustrativa.
- Meandering: desplazamiento senoidal del centro de la estela (ilustrativo, no es el modelo DWM).

## Aerodinámica

- BEM promediado por anillo: inducción **cuasi-estacionaria**, calculada una vez con el viento medio
  (estela incluida) y polares estáticas. Prandtl (punta y raíz) y corrección de Buhl a alta carga.
- Alivio de carga en punta/raíz en la integración temporal: factor `0.5 + 0.5 F` (aproximación de ingeniería propia).
- Velocidad relativa con viento local, inducción, rotación y velocidad estructural flap/edge.
- Re constante, el de las polares.
- `L = ½ρV²c·Cl`, `D = ½ρV²c·Cd`, `M = ½ρV²c²·Cm` más el brazo entre eje de pitch y 25 % de cuerda.
- Sustentación perpendicular y resistencia paralela a la velocidad relativa.

## Dynamic stall

Familia Hansen–Gaunaa–Madsen / Beddoes–Leishman:

- Retardo de circulación (A1 0.165, A2 0.335, b1 0.0455, b2 0.3).
- Retardo de presión `Tp = 1.7` y de separación `Tf = 3` (en semicuerdas).
- Punto de separación estático `f` obtenido de cada polar (Kirchhoff): no hay un umbral único de α.
- Módulo de vórtice de borde de ataque (`Tv = 6`, `Tvl = 11`), activado por `Cn1`/`Cn2`.
- Retraso de stall por rotación de Snel sobre Cl: factor `3 (c/r)²`.

Limitaciones: constantes comunes a todos los perfiles, sin compresibilidad, polar estática para |α| > 45°
y en la raíz cilíndrica. El vórtice es un término integral, no una simulación del flujo.

## Estructura

`q̈ + 2ζω q̇ + ω² q = Q/M` por pala: flap 1 (0.62 Hz), flap 2 (1.78), edge 1 (0.98), edge 2 (3.20),
torsión 1 (5.90). Integración con propagador exacto (carga constante en el paso), paso 0.005 s.

- Formas modales: flap 1 usa los coeficientes publicados del NREL 5 MW; flap 2 y edge 1 se tomaron de
  la misma referencia **de memoria, sin verificar**; edge 2 y torsión son ilustrativos.
- Amortiguamiento edge 1 = 1 % (con 0.6 % la oscilación inducida por stall era muy sensible).
- Fuerzas aerodinámicas y de gravedad. La rigidez centrífuga va incluida solo en las frecuencias introducidas.
- Sin acoplamientos flap–torsión, giroscópicos ni dinámica de torre o tren de potencia.
- **Momento aerodinámico** = integral de las fuerzas aerodinámicas. **Momento total** = aero + gravedad − inercia modal
  (no incluye fuerzas centrífugas).

## Operación

Velocidad de rotor constante. Con `autoPitch`, pitch colectivo constante que limita la potencia media a 7 MW.
No hay controlador dinámico. IPC: offsets fijos por pala; la inducción usa el pitch colectivo.

## Visualización ilustrativa

El flujo alrededor del perfil combina un método de paneles (Hess–Smith) con un modelo procedural de
separación y vórtices; no resuelve Navier–Stokes. El mapa de presión, los vórtices de punta y las
partículas son ilustrativos. No hay análisis de flutter ni se afirma que exista.

## Laboratorio en vivo (1.5.0)

Modelo de 170 m (`src/data/live170.json`), paso 0.01 s, 30 secciones por pala, dos turbinas a la vez (actual y referencia).

- BEM por pala con pérdida de punta y raíz, inflow dinámico (Øye), corrección por desalineación, dynamic stall
  y flujo potencial alrededor de la torre. Flexión de pala (3 modos), torre (modos longitudinal y lateral) y tren de dos masas.
- Controlador **genérico**: par óptimo por debajo de nominal, PI de pitch con ganancias programadas por encima.
  No representa el de ninguna máquina comercial.
- El viento que llega al rotor sigue al mando a 2 m/s por segundo como máximo: es una simplificación para no simular un escalón imposible.
- En pausa, un cambio se calcula con la pala fija hasta el nuevo equilibrio ("blade held").
- **No incluye:** torsión de pala ni flutter, IPC, ruido estructural, estela de otra turbina ni efecto de la góndola.
- El aire dibujado alrededor de la sección es ilustrativo.

## Interior de la máquina (1.6.0)

Las formas son genéricas. Una sola lista de cotas y dientes (`src/data/machine.json`) alimenta el dibujo y el cálculo (`src/live/machine.ts`).

- **Multiplicadora:** dos etapas planetarias (corona fija) y una paralela. i = (1+112/26)·(1+134/28)·(95/23) = 126,84. Los números de dientes son una elección propia que cumple la condición de montaje; la arquitectura sigue la de la multiplicadora pública de Nejad et al. (2016). Sin pérdidas en engranajes: todas se cuentan en el generador.
- **Reacción de la carcasa:** Q·(1+1/i), repartida como par de fuerzas en dos brazos separados 4,4 m.
- **Rodamientos principales:** eje rígido sobre dos apoyos; el trasero toma la fuerza axial. No incluye el peso del eje ni de la multiplicadora, ni vida a fatiga.
- **Pitch:** biela–manivela; fuerza = −momento sobre el eje de pala / brazo. Sin fricción del rodamiento, que en una máquina real es una parte grande. Sin torsión de pala.
- **Generador:** deslizamiento con red de 50 Hz y seis polos (supuestos); Ps = Pe/(1−s), Pr = −s·Ps. No modela la desconexión lejos del sincronismo.
- **Yaw:** momento en la cabeza de torre repartido por igual entre ocho piñones; velocidad de giro ilustrativa.
- **Parada de emergencia:** par del generador nulo y palas a 88°.

## Pitch hydraulics (1.7.0)

Structure after Liniger et al. (2018) and arXiv 2312.09018: pump in the nacelle, rotary union, and per blade accumulators, proportional valve and differential cylinder.
- Gas: p V / T = constant; the first law gives the temperature, with heat exchange with the wall (time constant 40 s).
- Extending: rod-side oil returns to the supply, so only the rod volume is used. If less than 25 bar are left for the valve, the rod side goes to the tank: more force, more oil (our choice).
- Orifice law for the valve; chambers are quasi-steady; no pressure waves. Pump on below 200 bar and off above 260 bar (example band); protective stop below 190 bar.
- Bore, rod, bottle volume, pump flow and leakage are illustrative.

## Yaw (1.7.0)

Phases: brakes release to residual pressure, motors accelerate, constant 0.4 deg/s, stop, brakes hold. Pinion load = (yaw moment + brake friction + inertia) / 8, shared equally. Friction of the yaw bearing is inside the brake term. Pressures and areas are illustrative, sized to hold the largest yaw moment of the model at 24 m/s with turbulence.

## Controller start-up and large gusts (1.7.0)

When the rotor accelerates quickly the speed error is advanced by 3 s times the acceleration, so that the blades move before rated speed. Below 85 % of rated speed the blades leave feather at 1.3 deg/s at most, so that the pump can follow.
