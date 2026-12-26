/**
 * Updates from the public GitHub releases (electron-updater). Nothing is downloaded or installed without the user's
 * click, and without network the start-up check fails silently: the laboratory itself works offline.
 */
import { app, dialog } from 'electron';
import { appendFileSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import updater from 'electron-updater';

const { autoUpdater } = updater;
/** --update-test=<log file>: automated check of the whole update path; accepts every question and logs */
const testLog = process.argv.find((a) => a.startsWith('--update-test='))?.slice(14);
const log = (t) => { if (testLog) appendFileSync(testLog, `${new Date().toISOString()} ${app.getVersion()} ${t}\n`); };

let win, busy = false, manual = false;
const title = () => `Wind Turbine Aerodynamics Lab ${app.getVersion()}`;

async function ask(message, detail, buttons) {
  if (testLog) return 0;
  return (await dialog.showMessageBox(win, { type: 'info', message, detail, buttons, defaultId: 0, cancelId: buttons.length - 1 })).response;
}

/** the installer replaces the previous version; the installers it was downloaded with are of no more use (about 130 MB each) */
function removeOldInstallers() {
  const dir = process.env.LOCALAPPDATA && join(process.env.LOCALAPPDATA, 'wind-turbine-aero-lab-updater');
  if (!dir) return;
  for (const f of ['pending', 'installer.exe', 'current.blockmap']) try { rmSync(join(dir, f), { recursive: true, force: true }); } catch { /* in use: next start */ }
  log('old installers removed');
}

export function initUpdates(window) {
  win = window;
  win.on('page-title-updated', (e) => e.preventDefault());
  win.setTitle(title());
  if (!app.isPackaged) return;
  removeOldInstallers();
  autoUpdater.autoDownload = false;
  autoUpdater.autoInstallOnAppQuit = false;
  autoUpdater.on('update-not-available', async () => {
    busy = false;
    log('up to date');
    if (testLog) app.quit();
    else if (manual) await ask('You have the latest version', `Version ${app.getVersion()}.`, ['OK']);
  });
  autoUpdater.on('update-available', async (info) => {
    log(`available ${info.version}`);
    const choice = await ask(`Version ${info.version} is available`, `You have ${app.getVersion()}. Download it now? You can keep working meanwhile.`, ['Download', 'Later']);
    if (choice === 0) autoUpdater.downloadUpdate().catch(() => {});
    else busy = false;
  });
  autoUpdater.on('download-progress', (p) => { win.setTitle(`${title()} — downloading update ${Math.round(p.percent)} %`); win.setProgressBar(p.percent / 100); });
  autoUpdater.on('update-downloaded', async (info) => {
    busy = false;
    win.setTitle(title()); win.setProgressBar(-1);
    log(`downloaded ${info.version}`);
    const choice = await ask(`Version ${info.version} is ready`, 'Restart now to install it?', ['Restart and install', 'Later']);
    if (choice === 0) { log('installing'); autoUpdater.quitAndInstall(!!testLog, !testLog); }
    else autoUpdater.autoInstallOnAppQuit = true;
  });
  autoUpdater.on('error', async (e) => {
    const downloading = busy && !manual;
    busy = false;
    win.setTitle(title()); win.setProgressBar(-1);
    log(`error ${e.message}`);
    if (testLog) app.quit();
    else if (manual || downloading) await ask('The update could not be completed', `${String(e.message).split('\n')[0]}\nCheck your internet connection and try again.`, ['OK']);
  });
  setTimeout(() => checkForUpdates(false), testLog ? 500 : 5000);
}

export function checkForUpdates(byUser) {
  manual = byUser;
  if (!app.isPackaged) { if (byUser) void ask('Updates work only in the installed application', '', ['OK']); return; }
  if (busy) return;
  busy = true;
  autoUpdater.checkForUpdates().catch(() => {}); // reported by the 'error' event
}
