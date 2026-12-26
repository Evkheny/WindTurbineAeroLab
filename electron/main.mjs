/** Desktop shell: serves the single-file app through a private app:// scheme (no network port). */
import { app, BrowserWindow, Menu, protocol, shell } from 'electron';
import { readFile, writeFile, mkdir } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { exportRoute } from '../export.mjs';
import { initUpdates, checkForUpdates } from './update.mjs';

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const HOME = 'app://lab/index.html';
const selftest = process.argv.find((a) => a.startsWith('--selftest='))?.slice(11);

protocol.registerSchemesAsPrivileged([{ scheme: 'app', privileges: { standard: true, secure: true, supportFetchAPI: true, stream: true } }]);
// laptops with two GPUs: ask for the discrete one
app.commandLine.appendSwitch(selftest && process.argv.includes('--lowgpu') ? 'force_low_power_gpu' : 'force_high_performance_gpu');

async function handle(request) {
  const url = new URL(request.url);
  try {
    if (url.host !== 'lab') return new Response('forbidden', { status: 403 });
    if (request.method === 'POST') {
      const out = path.join(app.getPath('videos'), 'AeroLab');
      return new Response(await exportRoute(url, async () => Buffer.from(await request.arrayBuffer()), out));
    }
    const rel = url.pathname === '/' ? 'index.html' : url.pathname.slice(1);
    // only the page itself and the flat narration folder are served
    if (rel !== 'index.html' && !/^narration\/[\w-]+\.(json|ogg|wav|mp3)$/.test(rel)) return new Response('not found', { status: 404 });
    const type = { html: 'text/html; charset=utf-8', json: 'application/json', ogg: 'audio/ogg', wav: 'audio/wav', mp3: 'audio/mpeg' }[rel.split('.').pop()];
    return new Response(await readFile(path.join(root, 'dist', rel)), { headers: { 'content-type': type } });
  } catch (e) { return new Response(String(e.message || e), { status: 500 }); }
}

function menu(win) {
  return Menu.buildFromTemplate([
    { label: 'File', submenu: [
      { label: 'Restart laboratory', click: () => win.loadURL(HOME) },
      { label: 'Export full film (4 min, 30 fps)', click: () => win.loadURL(`${HOME}?export=1&from=0&to=240&fps=30`) },
      { label: 'Open export folder', click: async () => { const d = path.join(app.getPath('videos'), 'AeroLab'); await mkdir(d, { recursive: true }); await shell.openPath(d); } },
      { role: 'quit' }] },
    { label: 'View', submenu: [{ role: 'togglefullscreen' }, { role: 'resetZoom' }, { role: 'zoomIn' }, { role: 'zoomOut' }] },
    { label: 'Help', submenu: [
      { label: `Version ${app.getVersion()}`, enabled: false },
      { label: 'Check for updates…', click: () => checkForUpdates(true) }] },
  ]);
}

/** automated start-up check: load, render a few film instants, save pictures and a report, quit */
async function runSelftest(win, errors) {
  const report = { ok: false, errors }, innerCenter = [win.getContentSize()[0] / 2, win.getContentSize()[1] / 2];
  try {
    await mkdir(selftest, { recursive: true });
    const js = (code) => win.webContents.executeJavaScript(code);
    const t0 = Date.now(), pause = (ms) => new Promise((r) => setTimeout(r, ms)), shot = async (n) => writeFile(path.join(selftest, n), (await win.webContents.capturePage()).toPNG());
    // live laboratory: opens first, and answers to real mouse events
    while (!(await js('!!window.__lab?.live?.active')) && Date.now() - t0 < 60000) await pause(100);
    const live = report.live = { openSeconds: (Date.now() - t0) / 1000 };
    await pause(4000); await shot('live_rotor.png');
    const mouse = (type, x, y, button = 'left') => win.webContents.sendInputEvent({ type, x: Math.round(x), y: Math.round(y), button, clickCount: type === 'mouseMove' ? 0 : 1 });
    const handle = (name) => js(`(() => { const h = [...document.querySelectorAll('.lv-handle')].find((e) => e.style.display !== 'none' && e.dataset.tip.startsWith('${name}')).getBoundingClientRect(); return [h.x + h.width / 2, h.y + h.height / 2]; })()`);
    await js(`__lab.live.go('section'); __lab.live.hold('speed'); 1`); await pause(3000);
    const [x, y] = await handle('Wind speed');
    live.windBefore = await js('__lab.live.ses.p.wind');
    mouse('mouseMove', x, y); mouse('mouseDown', x, y);
    for (let k = 1; k <= 15; k++) { mouse('mouseMove', x, y + 5 * k); await pause(30); }
    mouse('mouseUp', x, y + 75); await pause(7000);
    Object.assign(live, await js(`({ windAfter: __lab.live.ses.p.wind, attached: __lab.live.ses.stats((f) => f[__lab.live.sepIndex()]).min, fps: __lab.stats.fps })`));
    await shot('live_section.png');
    const l = await js(`(() => { const r = document.querySelector('.label[data-id^="lift"]').getBoundingClientRect(); return [r.x + r.width / 2, r.y + r.height / 2]; })()`);
    mouse('mouseMove', ...l); mouse('mouseDown', ...l); mouse('mouseUp', ...l); await pause(500);
    live.card = await js(`document.querySelector('.lv-card h3')?.innerText ?? ''`);
    mouse('mouseMove', innerCenter[0], innerCenter[1]); mouse('mouseDown', ...innerCenter, 'right'); mouse('mouseUp', ...innerCenter, 'right'); await pause(500);
    live.menu = await js(`document.querySelectorAll('.lv-menu button').length`);
    await shot('live_card.png');
    // inside the machine: every view, a real click on a gear, an emergency stop and the nacelle turning to the wind
    const inside = live.inside = {};
    await js(`__lab.live.hold('controller'); __lab.live.change({ wind: 12 }); __lab.live.go('nacelle'); 1`); await pause(3500);
    for (const v of ['three', 'front', 'gearbox', 'generator', 'yaw', 'oil', 'power', 'roof']) { await js(`__lab.live.home('${v}'); 1`); await pause(2200); await shot(`nacelle_${v}.png`); }
    await js(`__lab.live.home('gearbox'); 1`); await pause(2000);
    const c = [innerCenter[0] - 40, innerCenter[1] + 20];
    mouse('mouseMove', ...c); mouse('mouseDown', ...c); mouse('mouseUp', ...c); await pause(500);
    inside.card = await js(`document.querySelector('.lv-card h3')?.innerText ?? ''`);
    inside.fpsNacelle = await js('__lab.stats.fps'); inside.triangles = await js('__lab.stats.tris');
    await js(`__lab.live.view.layers.apart = 1; __lab.live.home('three'); 1`); await pause(2000); await shot('nacelle_apart.png');
    await js(`__lab.live.view.layers.apart = 0; __lab.live.change({ dir: 12 }); __lab.live.align(); 1`); await pause(5000);
    inside.yaw = await js('({ heading: __lab.live.ses.heading, left: __lab.live.ses.p.dir })');
    await js(`__lab.live.go('hub'); __lab.live.view.layers.machineLoads = true; __lab.live.home('front'); 1`); await pause(2500); await shot('hub_front.png');
    await js(`__lab.live.home('three'); __lab.live.halt(); 1`); await pause(14000); await shot('hub_stopped.png');
    inside.fpsHub = await js('__lab.stats.fps');
    inside.stop = await js('({ pitch: __lab.live.value("pitch"), rpm: __lab.live.value("rpm") })');
    inside.ok = inside.card !== '' && inside.yaw.heading > 0.5 && inside.stop.pitch > 80 && inside.stop.rpm < 4;
    live.withoutCard = (await js('__lab.live.report()')).filter((d) => !d.name).length;
    live.ok = live.windAfter > live.windBefore + 2 && live.attached < 0.8 && live.card.startsWith('Lift') && live.menu > 3 && live.withoutCard === 0 && inside.ok;
    // 1.7: wind at a point, cylinder and nacelle moved by hand, gauge
    const hand = live.hand = {}, drag = async (p, dx, dy) => { mouse('mouseMove', ...p); mouse('mouseDown', ...p); for (let k = 1; k <= 12; k++) { mouse('mouseMove', p[0] + dx * k / 12, p[1] + dy * k / 12); await pause(30); } mouse('mouseUp', p[0] + dx, p[1] + dy); };
    await js(`__lab.live.halt(); __lab.live.view.layers.machineLoads = false; __lab.live.go('rotor'); __lab.live.ses.fresh(); __lab.live.view.layers.map = true; __lab.live.change({ shear: 0.4, shearH: 0.2 }); 1`); await pause(5000); await shot('wind_map.png');
    const w = await js(`(() => { const r = document.querySelector('.label[data-id^="windPt|2"]').getBoundingClientRect(); return [r.x + r.width / 2, r.y + r.height / 2]; })()`);
    mouse('mouseMove', ...w); mouse('mouseDown', ...w); mouse('mouseUp', ...w); await pause(500);
    hand.windCard = await js(`[...document.querySelectorAll('.lv-card')].map((e) => e.innerText.slice(0, 60)).join(' | ')`); await shot('wind_card.png');
    await js(`__lab.live.go('hub'); 1`); await pause(3000); await js(`__lab.live.home('front'); 1`); await pause(3000);
    await js(`__lab.live.ses.playing = false; 1`); await pause(400);
    await drag(await handle('Cylinder of blade 1'), 45, 0); await js(`__lab.live.ses.playing = true; 1`); await pause(6000); await shot('hub_cylinder.png');
    hand.ipc = await js('__lab.live.ses.p.ipc[0]'); hand.pitch = await js('__lab.live.value("pitch")'); hand.stroke = await js('__lab.live.value("mPitchCyl")');
    await js(`__lab.live.home('gauge'); 1`); await pause(2500); await shot('hub_gauge.png'); hand.oil = await js('__lab.live.value("oil")');
    await js(`__lab.live.change({ ipc: [0, 0, 0] }); __lab.live.go('nacelle'); 1`); await pause(4000);
    const h0 = await js('__lab.live.ses.heading'); await drag(await handle('Turn the nacelle'), -40, 0); await pause(1500); hand.turned = await js('__lab.live.ses.heading') - h0; await shot('nacelle_turned.png');
    hand.ok = hand.windCard.startsWith('Wind at this point') && hand.ipc > 5 && hand.pitch > 5 && hand.stroke > 50 && hand.oil > 190 && Math.abs(hand.turned) > 1;
    live.ok = live.ok && hand.ok;
    await js('__lab.live.close(); 1');
    while (!(await js('!!window.__lab?.ready'))) {
      if (Date.now() - t0 > 120000) throw new Error('timeout waiting for the simulation');
      await new Promise((r) => setTimeout(r, 500));
    }
    report.loadSeconds = (Date.now() - t0) / 1000;
    for (const t of [10, 150, 239]) {
      await js(`window.__lab.renderAt(${t}, 1/30, 40)`);
      await new Promise((r) => setTimeout(r, 600));
      await writeFile(path.join(selftest, `film_${t}.png`), (await win.webContents.capturePage()).toPNG());
    }
    await js(`window.__lab.resume(); window.__lab.setMode('interactive')`);
    await new Promise((r) => setTimeout(r, 6000));
    Object.assign(report, await js('({ fps: __lab.stats.fps, quality: __lab.quality, gpu: __lab.gpuName, size: [innerWidth, innerHeight] })'));
    await writeFile(path.join(selftest, 'interactive.png'), (await win.webContents.capturePage()).toPNG());
    // audio guide: every listed file must load, and playback must really advance
    report.guide = await js(`(async () => {
      const topics = await (await fetch('narration/manifest.json')).json();
      let loaded = 0, seconds = 0;
      for (const s of topics.flatMap((t) => t.segments)) {
        const a = new Audio('narration/' + s.file);
        await new Promise((ok) => { a.onloadedmetadata = () => { loaded++; seconds += a.duration; ok(); }; a.onerror = ok; });
      }
      document.getElementById('guideBtn').click();
      document.querySelector('.guide-panel select').dispatchEvent(new Event('change'));
      await new Promise((r) => setTimeout(r, 3000));
      const button = [...document.querySelectorAll('.guide-bar button')][1].textContent;
      return { segments: topics.flatMap((t) => t.segments).length, loaded, minutes: seconds / 60, playing: button.includes('Pause') };
    })()`);
    await writeFile(path.join(selftest, 'guide.png'), (await win.webContents.capturePage()).toPNG());
    // experiments screen: one capture per tab
    await js(`document.querySelector('.guide-bar button:last-of-type').click(); document.getElementById('expBtn').click(); 1`);
    report.experiments = [];
    for (let i = 0; i < 4; i++) {
      await js(`document.querySelectorAll('.exp-tabs button')[${i}].click(); 1`);
      await new Promise((r) => setTimeout(r, 2500));
      report.experiments.push(await js(`document.querySelector('.exp-readout').innerText`));
      await writeFile(path.join(selftest, 'exp' + (i + 1) + '.png'), (await win.webContents.capturePage()).toPNG());
    }
    report.ok = errors.length === 0 && report.live.ok && report.guide.playing && report.guide.loaded === report.guide.segments;
  } catch (e) { errors.push(String(e.message || e)); }
  await writeFile(path.join(selftest, 'selftest.json'), JSON.stringify(report, null, 2));
  app.exit(report.ok ? 0 : 1);
}

app.whenReady().then(() => {
  protocol.handle('app', handle);
  const win = new BrowserWindow({
    width: 1600, height: 900, minWidth: 1100, minHeight: 650, backgroundColor: '#050b16', autoHideMenuBar: false,
    title: 'Wind Turbine Aerodynamics Lab',
    webPreferences: { contextIsolation: true, sandbox: true, nodeIntegration: false, backgroundThrottling: !selftest },
  });
  Menu.setApplicationMenu(menu(win));
  win.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  win.webContents.on('will-navigate', (e, url) => { if (!url.startsWith('app://lab/')) e.preventDefault(); });
  const errors = [];
  win.webContents.on('console-message', (e) => { if (e.level === 'error') errors.push(e.message); });
  win.webContents.on('render-process-gone', (_e, d) => errors.push(`renderer gone: ${d.reason}`));
  if (!selftest) win.maximize();
  win.loadURL(HOME);
  if (selftest) runSelftest(win, errors);
  else initUpdates(win);
});
app.on('window-all-closed', () => app.quit());
