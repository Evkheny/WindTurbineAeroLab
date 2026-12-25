import '@fontsource/inter/300.css';
import '@fontsource/inter/400.css';
import '@fontsource/inter/600.css';
import '@fontsource/jetbrains-mono/400.css';
import './ui/style.css';
import { App } from './app.ts';
import { mountAudioGuide } from './ui/narration.ts';
import { mountExperiments } from './ui/experiments.ts';
import { LiveLab } from './live/lab.ts';

const app = new App();
(window as unknown as { __lab: App }).__lab = app;
// the live laboratory opens at once; the film is solved in the background
const live = new LiveLab(app);
app.live = live;
if (!new URLSearchParams(location.search).has('export')) live.open();
const back = document.createElement('button');
back.textContent = '⟵ Live laboratory';
back.onclick = () => live.open();
document.getElementById('modes')!.before(back);
app.startLoop();
void app.start();
void mountAudioGuide().then(mountExperiments);
