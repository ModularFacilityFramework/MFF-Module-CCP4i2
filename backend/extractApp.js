// Child process: node extractApp.js <app.asar> <dest>. Unpacks into a
// temporary folder beside dest and renames it when complete, so a half
// unpacked copy is never used. Run apart from the MFF backend because it
// takes about half a minute of disk work.
const fs = require('fs');
const path = require('path');
const { extract } = require('./lib/asarExtract');

const [asarPath, dest] = process.argv.slice(2);
if (!asarPath || !dest) {
  console.error('usage: node extractApp.js <app.asar> <dest>');
  process.exit(2);
}
if (fs.existsSync(dest)) process.exit(0);
const tmp = `${dest}.partial-${process.pid}`;
try {
  fs.mkdirSync(path.dirname(dest), { recursive: true });
  const result = extract(asarPath, tmp);
  fs.writeFileSync(path.join(tmp, '.mff-ccp4i2-extracted.json'), JSON.stringify({ from: asarPath, ...result }));
  fs.renameSync(tmp, dest);
  console.log(JSON.stringify(result));
} catch (err) {
  console.error(err && err.message ? err.message : String(err));
  try {
    fs.rmSync(tmp, { recursive: true, force: true });
  } catch {
    // nothing more to do
  }
  process.exit(1);
}
