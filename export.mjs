/** Frame-by-frame film export, shared by the local server and the desktop application. */
import { writeFile, mkdir, rm } from 'node:fs/promises';
import { execFile } from 'node:child_process';
import path from 'node:path';

export async function exportRoute(url, readBody, outDir) {
  const frames = path.join(outDir, 'aerolab_frames');
  if (url.pathname === '/export/begin') {
    await rm(frames, { recursive: true, force: true });
    await mkdir(frames, { recursive: true });
    return 'ready';
  }
  if (url.pathname === '/export/frame') {
    const i = Number(url.searchParams.get('i'));
    if (!Number.isInteger(i) || i < 0 || i > 1e6) throw new Error('bad index');
    await writeFile(path.join(frames, `f${String(i).padStart(6, '0')}.jpg`), await readBody());
    return 'ok';
  }
  if (url.pathname === '/export/encode') {
    const fps = Math.min(60, Math.max(1, Number(url.searchParams.get('fps')) || 30));
    const out = path.join(outDir, 'aerolab_film.mp4');
    const ffmpeg = process.env.FFMPEG || 'ffmpeg';
    return new Promise((resolve) => execFile(ffmpeg, ['-y', '-framerate', String(fps), '-i', path.join(frames, 'f%06d.jpg'),
      '-vf', 'pad=ceil(iw/2)*2:ceil(ih/2)*2', '-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-crf', '18', out],
      (err) => resolve(err ? `Frames saved in ${frames}. FFmpeg not available (set the FFMPEG variable) to build the MP4.` : `Video written to ${out}`)));
  }
  throw new Error('unknown route');
}
