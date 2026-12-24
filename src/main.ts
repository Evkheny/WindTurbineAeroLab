import '@fontsource/inter/300.css';
import '@fontsource/inter/400.css';
import '@fontsource/inter/600.css';
import '@fontsource/jetbrains-mono/400.css';
import './ui/style.css';
import { App } from './app.ts';
import { mountAudioGuide } from './ui/narration.ts';
import { mountExperiments } from './ui/experiments.ts';

const app = new App();
(window as unknown as { __lab: App }).__lab = app;
app.start();
void mountAudioGuide().then(mountExperiments);
