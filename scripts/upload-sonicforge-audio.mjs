// Upload audition takes to private Blob for the staff Sound Suite player.
// usage: node --env-file=.env.local scripts/upload-sonicforge-audio.mjs <ID>=<file.mp3> ...
import fs from 'node:fs';
import { put } from '@vercel/blob';

for (const arg of process.argv.slice(2)) {
  const [id, file] = arg.split('=');
  if (!/^[A-Z0-9]{3,8}$/.test(id) || !fs.existsSync(file)) { console.error(`skip ${arg}`); process.exitCode = 1; continue; }
  await put(`missioncontrol/sonicforge/audio/${id}.mp3`, fs.readFileSync(file), { access: 'private', contentType: 'audio/mpeg', addRandomSuffix: false, allowOverwrite: true });
  console.log(`missioncontrol/sonicforge/audio/${id}.mp3 <- ${file}`);
}
