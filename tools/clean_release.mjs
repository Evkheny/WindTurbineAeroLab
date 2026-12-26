/** Keep only the installer of the current version in release/. Runs after every installer build. */
import { readdirSync, readFileSync, rmSync, existsSync } from 'node:fs';
const v = JSON.parse(readFileSync('package.json', 'utf8')).version, keep = `AeroLab-Setup-${v}.exe`;
if (!existsSync(`release/${keep}`)) { console.log(`${keep} not found: nothing removed`); process.exit(0); }
for (const f of readdirSync('release')) if (/^AeroLab-Setup-\d+\.\d+\.\d+\.exe(\.blockmap)?$/.test(f) && f !== keep && f !== `${keep}.blockmap`) { rmSync(`release/${f}`); console.log('removed', f); }
