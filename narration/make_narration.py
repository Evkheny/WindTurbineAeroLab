"""Writes narration_lab.json (format of the tts_eleven tool: voice, model, settings, scenes -> segments).
'show' tells which view the segment belongs to; 'say' is the spoken form when it differs from the written one."""
import json, pathlib, re

SCENES = {}

def scene(key, *segments):
    out = []
    for i, (show, text) in enumerate(segments):
        s = {"id": f"s{i}", "show": show, "text": text}
        said = text
        for a, b in (("1P", "one P"), ("2P", "two P"), ("3P", "three P"), ("4P", "four P"), ("5P", "five P"), ("6P", "six P"), ("7P", "seven P"), ("0P", "zero P")):
            said = re.sub(rf"\b{a}\b", b, said)
        if said != text:
            s["say"] = said
        out.append(s)
    SCENES[key] = out

scene("L00_welcome",
 ("overview", "Welcome to the laboratory. I will be your guide. Here we do not only watch a wind turbine: we provoke it, we measure it, and we ask why."),
 ("turbine", "This is our machine: three blades, a rotor of one hundred and seventy metres, a hub one hundred and fifteen metres above the ground, and seven megawatts. It is a public reference model, not a commercial product."),
 ("badges", "Look at the label on each view. Simulated means a precalculated high fidelity result. Live reduced model means a light model computed now. Illustration means a drawing to build intuition. Never confuse the three."),
 ("menu", "In every experiment, do the same: predict first, then run, then switch one effect off and compare. That comparison is where understanding starts."))

scene("E01_stall",
 ("section", "We cut one blade and look at its section. The wind it feels is the sum of two velocities: the wind through the rotor, and the speed of the blade itself."),
 ("triangle", "The angle between that relative wind and the chord is the angle of attack. Raise the wind, and it grows. Pitch towards feather, and it falls. Try both."),
 ("polar", "While the flow stays attached, lift grows with the angle of attack. Beyond the stall angle the flow separates, lift stops growing and drag rises quickly."),
 ("loop", "Now the angle changes fast. The flow needs time to react, so lift follows one path going up and another coming down. That loop is dynamic stall."))

scene("E02_shear",
 ("profile", "The wind is not the same at all heights. With normal shear it is faster at the top. Each blade therefore meets a stronger wind going over the top, and a weaker one going past the tower."),
 ("blade", "Watch the root bending moment of one blade. It rises and falls once per revolution. That is a 1P load, and here most of it comes from the difference in wind between up and down."),
 ("negative", "Now reverse the profile: faster below than above. Low level jets can produce this. The blade is now loaded more at the bottom, where it passes the tower."),
 ("clearance", "So it bends more towards the tower there, and the distance between tip and tower shrinks. Compare the two cases, and read the minimum clearance, not the average."))

scene("E03_tower",
 ("tower", "A tower is an obstacle. Even upwind of it, the air slows down and moves aside before it arrives."),
 ("passing", "A blade crossing that region suddenly meets less wind. Its lift drops, it unloads, and it springs forward. Then it leaves the shadow and is loaded again."),
 ("off", "Switch the tower influence off, and keep everything else. The sharp dip disappears. What remains comes from gravity, the tilted shaft and, if there is any, shear."),
 ("tower_load", "Three blades pass, one after another. The tower feels a pulse three times per revolution: the blade passing frequency, 3P."))

scene("E04_harmonics",
 ("spectrum", "Rotor frequency is called 1P. At the rated speed of this machine, 1P is about zero point one five hertz. Everything that repeats once per turn appears there."),
 ("sources", "On a blade you find 1P and its multiples: shear, gravity, tower shadow and yaw error. Gravity bends the blade edgewise once forwards and once backwards in every revolution."),
 ("fixed", "On the fixed parts, three identical blades cancel most of these. What survives is 3P, 6P and so on."),
 ("imbalance", "Unless the blades are not identical. A mass or pitch difference brings 1P back to the tower. That is why 1P in the nacelle is a warning."))

scene("E05_coleman",
 ("rotating", "Each blade root has its own strain gauges, turning with the rotor. Three signals, all oscillating. What does the main bearing feel? We must change the frame of reference."),
 ("transform", "Multiply each blade moment by the cosine of its azimuth and add the three. That gives the tilt moment at the hub. With the sine you obtain the yaw moment. Scaled by two thirds, these sums are the coordinates of the Coleman transform."),
 ("result", "A steady difference between top and bottom was a 1P oscillation on the blade. In the fixed frame it becomes a constant tilt moment: 0P."),
 ("mapping", "In the same way, 2P and 4P on the blades appear as 3P in tilt and yaw. The frame changes the frequency, not the physics."))

scene("E06_campbell",
 ("diagram", "This is the Campbell diagram. Horizontal: rotor speed. Vertical: frequency. The nearly flat lines are the natural frequencies of the structure."),
 ("excitations", "The straight lines from the origin are the excitations: 1P, 3P, 6P. Where one crosses a natural frequency, resonance is possible."),
 ("sweep", "Sweep the rotor speed slowly and watch the tower. Near the crossing, the same small excitation builds a large motion, because the damping is low."),
 ("cure", "The controller avoids living at that speed: a higher minimum speed, or a speed exclusion zone that is crossed quickly."))

scene("E07_asymmetry",
 ("imbalance", "Make one blade slightly heavier, or set one with a small pitch error. Nothing looks different, but the three blades no longer cancel each other."),
 ("signature", "The mass error pushes with the centrifugal force, mostly in the rotor plane. The pitch error changes the aerodynamic force, mostly along the wind. The direction tells them apart."),
 ("yaw", "Now turn the wind away from the rotor axis. Each blade sees its angle of attack change once per revolution."),
 ("veer", "Veer, the change of wind direction with height, does something similar, and it cannot be removed by yawing."))

scene("E08_turbulence",
 ("field", "Real wind is turbulent. The rotor turns through eddies, and each blade samples the same eddy again and again."),
 ("sampling", "This moves energy from low frequencies to 1P and its multiples. It is called rotational sampling."),
 ("wake", "Put a turbine upstream. Its wake is slower and more turbulent. When the rotor is half inside, the asymmetry is large."),
 ("control", "Ask yourself which of these variations a controller can follow, and which are too local or too fast."))

scene("E09_flutter",
 ("section", "Flutter needs two motions that help each other: the blade bending flapwise, and the blade twisting."),
 ("phase", "Lift acts near the quarter chord. The section twists about an axis further back, and the mass is behind it. When the blade accelerates, the mass lags, and the nose turns up."),
 ("work", "More angle means more lift. If the extra lift arrives at the right moment of the cycle, the air puts energy in during every cycle. When that exceeds the damping, the motion grows by itself."),
 ("speed", "The forces grow with the square of the relative wind, mostly rotor speed. Raise the speed step by step, and watch the damping fall towards zero."),
 ("margin", "The speed where it reaches zero is the critical speed. It depends on the model, so read it as a band, not as one exact number. Overspeed protection must stay well below it."))

scene("E10_edge",
 ("damping", "A vibration is a balance of energy. Air can take energy out of a moving blade, or put it in. The sign is the aerodynamic damping."),
 ("edgewise", "Edgewise, the structure damps little and the air helps little. Near stall, on dirty or iced blades, the lift slope turns negative and the air can feed the motion."),
 ("growth", "Watch the edgewise tip displacement. If the amplitude grows cycle after cycle, the total damping is negative. This is not classical flutter."),
 ("cure", "The remedies are to stay away from stall, to change the rotor speed, and to add damping in the blade."))

scene("E11_standstill",
 ("parked", "The rotor is stopped and locked. It looks safe. But now the wind may arrive from any side, at any angle of attack."),
 ("map", "In some directions the lift slope is negative. In others, vortices leave the blade in step with one of its frequencies."),
 ("limits", "These phenomena are among the hardest to predict. Treat this view as an exploration of risky sectors, not as a certified answer."))

scene("E12_handles",
 ("handles", "The controller has few hands: pitch and generator torque, and each has a cost."),
 ("ipc", "Individual pitch gives each blade its own small correction, to reduce tilt and yaw moments. Compare the loads, and then compare the pitch activity."),
 ("clearance", "To protect the tip clearance, the blade can be pitched as it approaches the tower. It costs some energy and some bearing wear."),
 ("tradeoff", "Never accept a load reduction without asking what became worse."))

scene("E13_stops",
 ("overspeed", "The grid is lost. The generator torque disappears, but the wind keeps pushing. The rotor accelerates."),
 ("pitch", "Only pitching to feather stops it in time. Watch how fast the speed rises in the first seconds."),
 ("loads", "The thrust can reverse, and the tower swings back. Stopping is also a load case."),
 ("failure", "Now let one pitch drive fail. The asymmetry is severe, and it shows at once in the tilt and yaw moments."))

scene("E14_nacelle",
 ("sensor", "The wind sensors sit on the nacelle, behind the rotor. They do not measure the free wind."),
 ("flow", "The rotor has already slowed the air and set it rotating. The blade roots and the nacelle shed their own wakes past the instruments."),
 ("transfer", "A correction, the nacelle transfer function, relates what the sensor reads to the free wind. It changes with thrust, yaw error and terrain."),
 ("warning", "So a calibrated sensor on the nacelle is still not a weather mast. Keep that in mind whenever a signal says wind speed."))

scene("L99_close",
 ("overview", "You have followed the chain: wind, angle of attack, force, moment, vibration, and control."),
 ("questions", "Before you leave, pick one load and name its source, its frequency in each frame, and what would reduce it. If you can, you have understood it."))

data = {"voice": "Eugenio IVC", "model": "eleven_v4", "settings": {"stability": 0.4, "similarity_boost": 0.8}, "status": "DRAFT, to be reviewed and matched to each experiment before recording", "scenes": SCENES}
here = pathlib.Path(__file__).parent
(here / "narration_lab.json").write_text(json.dumps(data, indent=1, ensure_ascii=False), encoding="utf-8")
chars = sum(len(s.get("say", s["text"])) for v in SCENES.values() for s in v)
print(len(SCENES), "scenes", sum(map(len, SCENES.values())), "segments", chars, "characters")
