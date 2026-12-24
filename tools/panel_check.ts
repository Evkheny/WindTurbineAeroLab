import { contour, panelSolve } from '../src/physics/panel.ts';
import { makeSection, X, DEG } from '../src/physics/turbine.ts';
for (const mu of [0.3, 0.7]) {
  const s = makeSection(mu * 85, 2);
  const sol = panelSolve(contour(X, s.yu, s.yl, 2));
  for (const a of [0, 6]) {
    const g = sol.kutta(Math.cos(a * DEG), Math.sin(a * DEG));
    const cp = sol.cp(Math.cos(a * DEG), Math.sin(a * DEG), g);
    console.log(mu, a, 'cl', (g * 2 * sol.per).toFixed(2), 'cpmin', Math.min(...cp).toFixed(2), 'cpmax', Math.max(...cp).toFixed(2));
  }
}
