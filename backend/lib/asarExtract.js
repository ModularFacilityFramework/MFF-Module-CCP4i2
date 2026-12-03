// Extracts an Electron app.asar archive to a folder, so plain Node can run the
// CCP4i2 web app's Next.js server (only Electron's own Node reads asar files).
//
// Format (electron/asar): uint32 4, uint32 headerSize, then a Chromium pickle
// holding the JSON header (uint32 payloadSize, uint32 jsonLength, json).
// File bytes start at 8 + headerSize; each file entry has { offset, size },
// or { unpacked: true } (the file is in app.asar.unpacked/ beside it), or
// { link } (a symlink inside the archive).
const fs = require('fs');
const path = require('path');

function readHeader(fd) {
  const head = Buffer.alloc(16);
  fs.readSync(fd, head, 0, 16, 0);
  const headerSize = head.readUInt32LE(4);
  const jsonLength = head.readUInt32LE(12);
  const json = Buffer.alloc(jsonLength);
  fs.readSync(fd, json, 0, jsonLength, 16);
  return { header: JSON.parse(json.toString('utf8')), base: 8 + headerSize };
}

// Never write outside dest, whatever names the archive holds.
function safeJoin(dest, rel) {
  const target = path.resolve(dest, rel);
  if (target !== dest && !target.startsWith(dest + path.sep)) {
    throw new Error(`asar entry escapes the destination: ${rel}`);
  }
  return target;
}

function copyRange(fd, out, start, size) {
  const chunk = Buffer.alloc(Math.min(size, 8 * 1024 * 1024) || 1);
  const ofd = fs.openSync(out, 'w');
  try {
    let done = 0;
    while (done < size) {
      const n = fs.readSync(fd, chunk, 0, Math.min(chunk.length, size - done), start + done);
      if (n <= 0) throw new Error(`short read in ${out}`);
      fs.writeSync(ofd, chunk, 0, n);
      done += n;
    }
  } finally {
    fs.closeSync(ofd);
  }
}

// extract(asarPath, dest) -> { files, links }. dest must not exist yet; the
// caller extracts into a temporary sibling and renames it when complete.
function extract(asarPath, dest) {
  const unpackedRoot = `${asarPath}.unpacked`;
  dest = path.resolve(dest);
  fs.mkdirSync(dest, { recursive: true });
  const fd = fs.openSync(asarPath, 'r');
  let files = 0;
  let links = 0;
  try {
    const { header, base } = readHeader(fd);
    const walk = (node, rel) => {
      for (const [name, entry] of Object.entries(node.files || {})) {
        if (!name || name === '.' || name === '..' || name.includes('/') || name.includes('\\')) {
          throw new Error(`bad asar entry name: ${JSON.stringify(name)}`);
        }
        const childRel = rel ? `${rel}/${name}` : name;
        const target = safeJoin(dest, childRel);
        if (entry.files) {
          fs.mkdirSync(target, { recursive: true });
          walk(entry, childRel);
        } else if (entry.link) {
          const linkTarget = safeJoin(dest, entry.link);
          fs.symlinkSync(path.relative(path.dirname(target), linkTarget), target);
          links += 1;
        } else if (entry.unpacked) {
          const source = path.join(unpackedRoot, childRel);
          fs.copyFileSync(source, target);
          if (entry.executable) fs.chmodSync(target, 0o755);
          files += 1;
        } else {
          copyRange(fd, target, base + Number(entry.offset), Number(entry.size));
          if (entry.executable) fs.chmodSync(target, 0o755);
          files += 1;
        }
      }
    };
    walk(header, '');
  } finally {
    fs.closeSync(fd);
  }
  return { files, links };
}

module.exports = { extract, readHeader };
