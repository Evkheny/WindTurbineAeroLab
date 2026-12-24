# Limitaciones y problemas conocidos

## Física
- Inducción cuasi-estacionaria: sin modelo de inflow dinámico ni corrección de rotor en yaw.
- Sin controlador dinámico; rpm constante. Sin tilt, conicidad, sombra de torre ni dinámica de torre.
- Constantes de dynamic stall comunes a todos los perfiles; Re fijo.
- Estructura ilustrativa, sin acoplamientos ni rigidización centrífuga dependiente de rpm.
- La flecha edgewise inducida por stall es sensible a paso y amortiguamiento (ahora 0.005 s y ζ = 1 %).
- El caso de stall es didáctico (pitch sin responder); en el caso nominal con límite de potencia no se reproduce.

## Aplicación
- Número de secciones solo configurable en `config/turbine.json` (recompilar); la importación asume la malla radial de la configuración.
- Sustitución de la visualización del perfil por datos CFD: no implementada.
- Diagramas de momentos de la escena 7 sobre una sola pala.
- Gráficas propias en canvas (no Plotly); no hay meshoptimizer, GLTF ni librería de tweening.
- Exportación determinista por URL, sin botón.
- Datos importados: la rotación 3D usa la velocidad media del rotor.

## Sin probar
Ver [VALIDATION.md](VALIDATION.md).

- Audio guide explains experiments that are not built yet, and is not synchronised with the 3D view. The 4-minute film
  has captions only (no voice).
- Do not distribute outside without thinking about it: the installer contains audio with the user's cloned voice.
