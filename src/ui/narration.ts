/** Audio guide: plays the recorded narration with subtitles. Files come from narration/ (tools/pack_narration.py). */
interface Segment { text: string; file: string }
interface Topic { key: string; title: string; segments: Segment[] }

export async function mountAudioGuide(): Promise<(topic: string) => void> {
  const none = () => {};
  let topics: Topic[];
  try {
    const r = await fetch('narration/manifest.json');
    if (!r.ok) return none;
    topics = await r.json();
  } catch { return none; } // opened as a plain file, or packaged without audio

  const el = <K extends keyof HTMLElementTagNameMap>(tag: K, cls = '', text = '') => {
    const e = document.createElement(tag);
    e.className = cls; e.textContent = text;
    return e;
  };
  const open = el('button', '', 'Audio guide');
  open.id = 'guideBtn';
  document.getElementById('hideBtn')!.before(open);

  const panel = el('div', 'guide-panel');
  const list = el('select');
  topics.forEach((t, i) => list.add(new Option(t.title, String(i))));
  const prev = el('button', '', '⏮'), play = el('button', '', '▶ Play'), next = el('button', '', '⏭'), close = el('button', '', '✕');
  const count = el('span', 'guide-count'), subtitle = el('p', 'guide-text');
  const note = el('div', 'guide-note', 'Explanation only: this narration is not yet synchronised with the 3D view, and several experiments it mentions are still being built.');
  const bar = el('div', 'guide-bar');
  bar.append(list, prev, play, next, count, close);
  panel.append(bar, subtitle, note);
  panel.hidden = true;
  document.body.append(panel);

  const audio = new Audio();
  let topic = 0, segment = 0;
  const show = () => {
    const t = topics[topic];
    subtitle.textContent = t.segments[segment].text;
    count.textContent = `${segment + 1} / ${t.segments.length}`;
    audio.src = `narration/${t.segments[segment].file}`;
  };
  const start = () => void audio.play().catch(() => { subtitle.textContent += '  (audio could not be played)'; });
  const go = (step: number, andPlay: boolean) => {
    segment = Math.min(Math.max(segment + step, 0), topics[topic].segments.length - 1);
    show();
    if (andPlay) start();
  };
  audio.onplay = () => { play.textContent = '❚❚ Pause'; };
  audio.onpause = () => { play.textContent = '▶ Play'; };
  audio.onended = () => { if (segment < topics[topic].segments.length - 1) go(1, true); };
  play.onclick = () => (audio.paused ? start() : audio.pause());
  prev.onclick = () => go(-1, !audio.paused);
  next.onclick = () => go(1, !audio.paused);
  list.onchange = () => { topic = Number(list.value); segment = 0; show(); start(); };
  const toggle = (on: boolean) => { panel.hidden = !on; if (on) show(); else audio.pause(); };
  open.onclick = () => toggle(panel.hidden === true);
  close.onclick = () => toggle(false);
  return (key: string) => {
    const i = topics.findIndex((t) => t.key === key);
    if (i < 0) return;
    topic = i; segment = 0; list.value = String(i);
    toggle(true);
    start();
  };
}
