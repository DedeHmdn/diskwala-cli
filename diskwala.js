#!/usr/bin/env node
'use strict';

const fs = require('node:fs');
const fsp = require('node:fs/promises');
const http = require('node:http');
const https = require('node:https');
const os = require('node:os');
const path = require('node:path');
const { pipeline } = require('node:stream/promises');

const API = (process.env.DISKWALA_API || 'https://udapi.diskwala.com/api/v1').replace(/\/+$/, '');
const WEB = (process.env.DISKWALA_WEB || 'https://www.diskwala.com').replace(/\/+$/, '');
const CONFIG_DIR = path.join(process.env.XDG_CONFIG_HOME || path.join(os.homedir(), '.config'), 'diskwala');
const COOKIE_FILE = path.join(CONFIG_DIR, 'cookie');
const INDEX_FILE = path.join(CONFIG_DIR, 'index.json');
const MAX_UPLOAD = 4 * 1024 * 1024 * 1024;

const MIME = {
  mp4: 'video/mp4', mkv: 'video/x-matroska', webm: 'video/webm', mov: 'video/quicktime',
  avi: 'video/x-msvideo', m4v: 'video/x-m4v', ts: 'video/mp2t', flv: 'video/x-flv',
  mp3: 'audio/mpeg', m4a: 'audio/mp4', wav: 'audio/wav', ogg: 'audio/ogg', flac: 'audio/flac',
  jpg: 'image/jpeg', jpeg: 'image/jpeg', png: 'image/png', gif: 'image/gif',
  webp: 'image/webp', svg: 'image/svg+xml', avif: 'image/avif', bmp: 'image/bmp',
  pdf: 'application/pdf', zip: 'application/zip', rar: 'application/vnd.rar',
  '7z': 'application/x-7z-compressed', tar: 'application/x-tar', gz: 'application/gzip',
  txt: 'text/plain', csv: 'text/csv', json: 'application/json', html: 'text/html',
  epub: 'application/epub+zip', apk: 'application/vnd.android.package-archive',
  doc: 'application/msword', docx: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  xls: 'application/vnd.ms-excel', xlsx: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
};

class CliError extends Error {
  constructor(message, exitCode = 1) {
    super(message);
    this.exitCode = exitCode;
  }
}

function usage() {
  return `diskwala - upload dan unduh file lewat DiskWala

Pemakaian:
  node diskwala.js upload <file> [opsi]
  node diskwala.js info <url|id>
  node diskwala.js resolve <url|id> [opsi]
  node diskwala.js download <url|id> [opsi]
  node diskwala.js auth [opsi]

Opsi:
  --cookie <string>       Header Cookie mentah dari browser
  --cookie-file <path>    File cookie: header mentah, cookies.txt, atau JSON export
  --out, -o <path>        Path hasil unduhan
  --name <nama>           Ganti nama file yang diunggah
  --key <s3Key>           Object key S3 untuk file yang bukan milik sendiri
  --force                 Timpa file hasil unduhan
  --json                  Keluaran JSON
  -h, --help              Bantuan

Lingkungan:
  DISKWALA_COOKIE         Sama dengan --cookie
  DISKWALA_API            Override base API (default ${API})
  DISKWALA_WEB            Override base web (default ${WEB})

Cookie disimpan di ${COOKIE_FILE} setelah dipakai, dan object key
hasil upload dicatat di ${INDEX_FILE}.`;
}

function parseArgs(argv) {
  const opts = { _: [] };
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    const take = () => {
      const value = argv[++i];
      if (value === undefined) throw new CliError(`${arg} butuh nilai`, 2);
      return value;
    };
    switch (arg) {
      case '-h': case '--help': opts.help = true; break;
      case '--cookie': opts.cookie = take(); break;
      case '--cookie-file': opts.cookieFile = take(); break;
      case '-o': case '--out': opts.out = take(); break;
      case '--name': opts.name = take(); break;
      case '--key': opts.key = take(); break;
      case '--force': opts.force = true; break;
      case '--json': opts.json = true; break;
      default:
        if (arg.startsWith('-')) throw new CliError(`opsi tidak dikenal: ${arg}`, 2);
        opts._.push(arg);
    }
  }
  return opts;
}

function loadCookie(opts) {
  if (opts.cookie) return opts.cookie.trim();
  if (process.env.DISKWALA_COOKIE) return process.env.DISKWALA_COOKIE.trim();
  const file = opts.cookieFile || COOKIE_FILE;
  if (!fs.existsSync(file)) return null;
  const raw = fs.readFileSync(file, 'utf8').trim();
  if (!raw) return null;
  if (raw.startsWith('[') || raw.startsWith('{')) {
    let parsed;
    try { parsed = JSON.parse(raw); } catch { throw new CliError(`JSON cookie tidak valid: ${file}`); }
    const list = Array.isArray(parsed) ? parsed : (parsed.cookies || []);
    const parts = list
      .filter((c) => c && typeof c.name === 'string' && typeof c.value === 'string')
      .filter((c) => !c.domain || /(^|\.)diskwala\.(com|net)$/i.test(String(c.domain).replace(/^\./, '')))
      .map((c) => `${c.name}=${c.value}`);
    if (!parts.length) throw new CliError(`tidak ada cookie diskwala di ${file}`);
    return parts.join('; ');
  }
  const lines = raw.split(/\r?\n/).filter((line) => line && !line.startsWith('#'));
  const hasTabs = lines.some((line) => line.split('\t').length >= 7);
  if (!hasTabs) return raw.replace(/^cookie:\s*/i, '');
  const parts = [];
  for (const line of lines) {
    const cols = line.split('\t');
    if (cols.length < 7) continue;
    const domain = cols[0].replace(/^\./, '');
    if (!/(^|\.)diskwala\.(com|net)$/i.test(domain)) continue;
    parts.push(`${cols[5]}=${cols[6]}`);
  }
  if (!parts.length) throw new CliError(`tidak ada cookie diskwala di ${file}`);
  return parts.join('; ');
}

function saveCookie(cookie) {
  fs.mkdirSync(CONFIG_DIR, { recursive: true, mode: 0o700 });
  fs.writeFileSync(COOKIE_FILE, `${cookie}\n`, { mode: 0o600 });
}

function readIndex() {
  try { return JSON.parse(fs.readFileSync(INDEX_FILE, 'utf8')); } catch { return {}; }
}

function writeIndex(index) {
  fs.mkdirSync(CONFIG_DIR, { recursive: true, mode: 0o700 });
  fs.writeFileSync(INDEX_FILE, `${JSON.stringify(index, null, 2)}\n`, { mode: 0o600 });
}

function messageOf(data, fallback) {
  if (!data) return fallback;
  if (typeof data === 'string') return data.slice(0, 300) || fallback;
  return data.message || data.error || data.msg || data.detail || fallback;
}

async function apiRaw(route, { method = 'POST', body, cookie, signal } = {}) {
  const headers = { accept: 'application/json', origin: WEB, referer: `${WEB}/` };
  if (body !== undefined) headers['content-type'] = 'application/json';
  if (cookie) headers.cookie = cookie;
  const res = await fetch(`${API}${route}`, {
    method,
    headers,
    body: body === undefined ? undefined : JSON.stringify(body),
    signal,
  });
  const text = await res.text();
  let data = null;
  if (text) { try { data = JSON.parse(text); } catch { data = text; } }
  return { ok: res.ok, status: res.status, data };
}

async function api(route, options) {
  const { ok, status, data } = await apiRaw(route, options);
  if (!ok) {
    const hint = status === 401 ? ' (butuh cookie sesi DiskWala yang valid)' : '';
    throw new CliError(`${route}: HTTP ${status} ${messageOf(data, '')}${hint}`.trim());
  }
  return data;
}

function urlIn(data) {
  if (!data || typeof data !== 'object') return null;
  const fields = ['url', 'downloadURL', 'download_url', 'signedUrl', 'signed_url', 'fileUrl', 'file_url', 'link'];
  for (const field of fields) {
    const value = data[field];
    if (typeof value === 'string' && /^https?:\/\//i.test(value)) return value;
  }
  for (const value of Object.values(data)) {
    if (typeof value === 'string' && /^https?:\/\//i.test(value) && !value.startsWith(WEB)) return value;
    if (value && typeof value === 'object') {
      const nested = urlIn(value);
      if (nested) return nested;
    }
  }
  return null;
}

function extractId(input) {
  const raw = String(input || '').trim();
  const match = raw.match(/\/app\/([A-Za-z0-9]+)/) || raw.match(/\/creator\/([A-Za-z0-9]+)/);
  if (match) return match[1];
  if (/^[A-Za-z0-9]{8,64}$/.test(raw)) return raw;
  throw new CliError(`ID tidak valid: ${input}`, 2);
}

function keyOf(obj) {
  if (!obj || typeof obj !== 'object') return null;
  for (const name of ['s3Key', 's3_key', 'fileKey']) {
    if (typeof obj[name] === 'string' && obj[name]) return obj[name];
  }
  return null;
}

function findFile(node, id, depth = 0) {
  if (!node || typeof node !== 'object' || depth > 8) return null;
  if (Array.isArray(node)) {
    for (const item of node) {
      const found = findFile(item, id, depth + 1);
      if (found) return found;
    }
    return null;
  }
  if ((node._id === id || node.id === id) && keyOf(node)) return node;
  for (const value of Object.values(node)) {
    const found = findFile(value, id, depth + 1);
    if (found) return found;
  }
  return null;
}

function fileNameOf(meta, id) {
  const ext = String((meta && (meta.extension || '')) || '');
  let name = meta && (meta.name || meta.fileName || meta.filename);
  if (name && typeof name === 'string') {
    name = path.basename(name);
    if (ext && !name.toLowerCase().endsWith(`.${ext.toLowerCase()}`)) name += `.${ext}`;
  } else {
    name = `${id}.${ext || 'bin'}`;
  }
  return name.replace(/[<>:"/\\|?*\x00-\x1f]/g, '_');
}

function humanSize(bytes) {
  if (!Number.isFinite(bytes) || bytes < 0) return '?';
  const units = ['B', 'KB', 'MB', 'GB', 'TB'];
  let value = bytes;
  let unit = 0;
  while (value >= 1024 && unit < units.length - 1) { value /= 1024; unit++; }
  return `${value >= 10 || unit === 0 ? Math.round(value) : value.toFixed(1)} ${units[unit]}`;
}

function request(url, { method = 'GET', headers = {}, bodyPath, bodySize, bodyBuffer } = {}) {
  return new Promise((resolve, reject) => {
    let target;
    try { target = new URL(url); } catch { reject(new CliError(`URL tidak valid: ${url}`)); return; }
    const mod = target.protocol === 'http:' ? http : https;
    const req = mod.request(target, { method, headers }, resolve);
    req.on('error', reject);
    if (bodyBuffer !== undefined) {
      req.end(bodyBuffer);
    } else if (bodyPath !== undefined) {
      const stream = fs.createReadStream(bodyPath);
      stream.on('error', (err) => req.destroy(err));
      stream.pipe(req);
    } else {
      req.end();
    }
  });
}

async function requestFollowing(url, options, max = 6) {
  let current = url;
  for (let hop = 0; hop <= max; hop++) {
    const res = await request(current, options);
    if (![301, 302, 303, 307, 308].includes(res.statusCode)) return { res, url: current };
    const location = res.headers.location;
    res.resume();
    if (!location) return { res, url: current };
    current = new URL(location, current).toString();
    if (res.statusCode === 303 || ((res.statusCode === 301 || res.statusCode === 302) && options.method === 'POST')) {
      options = { ...options, method: 'GET', bodyPath: undefined, bodyBuffer: undefined };
    }
  }
  throw new CliError(`terlalu banyak redirect: ${url}`);
}

async function readBody(res, limit = 1 << 20) {
  const chunks = [];
  let size = 0;
  for await (const chunk of res) {
    size += chunk.length;
    if (size > limit) throw new CliError('respons terlalu besar');
    chunks.push(chunk);
  }
  return Buffer.concat(chunks).toString('utf8');
}

async function upload(file, opts) {
  const stat = await fsp.stat(file).catch(() => null);
  if (!stat || !stat.isFile()) throw new CliError(`file tidak ditemukan: ${file}`, 2);
  if (stat.size === 0) throw new CliError('file kosong tidak bisa diunggah', 2);
  if (stat.size > MAX_UPLOAD) throw new CliError(`file ${humanSize(stat.size)} melebihi batas 4 GB`, 2);

  const cookie = loadCookie(opts);
  if (!cookie) {
    throw new CliError(
      'upload butuh cookie sesi DiskWala. Login lewat Google di https://www.diskwala.com, ' +
      'lalu jalankan: node diskwala.js upload file --cookie "token=..."'
    );
  }
  saveCookie(cookie);

  const name = path.basename(opts.name || file);
  if (!name || name === '.' || name === '..') throw new CliError('nama file tidak valid', 2);
  const extension = path.extname(name).slice(1).toLowerCase();
  const type = MIME[extension] || 'application/octet-stream';

  const presign = await api('/file/s3/presign', { body: { method: 'PUT', key: name }, cookie });
  if (!presign || typeof presign.url !== 'string') throw new CliError('presign tidak mengembalikan URL');
  const objectKey = (typeof presign.key === 'string' && presign.key) ||
    decodeURIComponent(presign.url.split('?')[0].split('.com/')[1] || name);

  const put = await requestFollowing(presign.url, {
    method: 'PUT',
    headers: { 'content-length': String(stat.size), 'content-type': type },
    bodyPath: file,
  });
  const putBody = await readBody(put.res).catch(() => '');
  if (put.res.statusCode < 200 || put.res.statusCode >= 300) {
    throw new CliError(`upload ke storage gagal: HTTP ${put.res.statusCode} ${putBody.slice(0, 200)}`.trim());
  }

  const added = await api('/file/add_file', {
    cookie,
    body: {
      type,
      name,
      s3Key: objectKey,
      size: stat.size,
      extension,
      s3Company: 'cloudflare',
      source: 'dashboard',
    },
  });
  const id = (added && (added._id || added.id)) ||
    (added && added.file && (added.file._id || added.file.id)) ||
    (added && added.data && (added.data._id || added.data.id));
  if (!id) throw new CliError(`add_file tidak mengembalikan ID: ${JSON.stringify(added).slice(0, 200)}`);

  const index = readIndex();
  index[id] = { key: objectKey, name, size: stat.size, type, uploadedAt: new Date().toISOString() };
  writeIndex(index);

  return { id, url: `${WEB}/app/${id}`, key: objectKey, name, size: stat.size, type };
}

async function metadata(id, cookie) {
  const data = await api('/file/temp_info', { body: { id }, cookie });
  const fileInfo = (data && (data.fileInfo || data.file)) || {};
  return { fileInfo, uploader: (data && data.uploader) || null, raw: data };
}

async function lookupKey(id, name, cookie) {
  const cached = readIndex()[id];
  if (cached && cached.key) return cached.key;
  if (!cookie) return null;

  const bodies = [{ page: 1, limit: 1000 }, { page: 1, size: 1000 }];
  for (const body of bodies) {
    let data;
    try { data = await api('/file/get_files', { body, cookie }); } catch { continue; }
    const found = findFile(data, id);
    if (found) {
      const key = keyOf(found);
      if (key) return key;
    }
  }
  return null;
}

async function candidates(id, opts, cookie) {
  const meta = await metadata(id, cookie);
  const fileInfo = meta.fileInfo;
  if (!fileInfo || (!fileInfo.name && !fileInfo.size && !fileInfo.extension)) {
    throw new CliError(`file ${id} tidak ditemukan di DiskWala`);
  }

  const list = [];
  const seen = new Set();
  const push = (url, source) => {
    if (url && !seen.has(url)) { seen.add(url); list.push({ url, source }); }
  };

  if (cookie) {
    for (const body of [{ id }, { fileId: id }]) {
      const res = await apiRaw('/file/sign', { body, cookie });
      if (res.status === 401) throw new CliError('/file/sign: HTTP 401 (cookie sesi tidak valid)');
      if (res.ok) {
        const url = urlIn(res.data);
        if (url) { push(url, 'sign'); break; }
      }
    }
  }

  let key = opts.key || keyOf(fileInfo);
  if (!key) key = await lookupKey(id, fileInfo.name, cookie);
  if (key && cookie) {
    const signed = await apiRaw('/file/s3/presign', { body: { method: 'GET', key }, cookie });
    if (signed.ok) {
      const url = urlIn(signed.data);
      if (url) push(url, 's3');
    }
  }

  if (!list.length) {
    if (!cookie) throw new CliError('resolve butuh cookie sesi DiskWala');
    if (!key) {
      throw new CliError(
        `object key untuk ${id} tidak tersedia. Key hanya diberikan ke sesi pemilik file; ` +
        'kalau ini file orang lain, sertakan --key <s3Key>.'
      );
    }
    throw new CliError(`tidak ada URL unduhan untuk ${id}`);
  }

  return {
    id,
    key: key || null,
    name: fileNameOf(fileInfo, id),
    size: Number(fileInfo.size) || 0,
    type: fileInfo.type || 'application/octet-stream',
    candidates: list,
  };
}

async function resolve(id, opts, cookie) {
  const target = await candidates(id, opts, cookie);
  return { ...target, url: target.candidates[0].url, source: target.candidates[0].source };
}

async function download(id, opts) {
  const cookie = loadCookie(opts);
  if (!cookie) throw new CliError('download butuh cookie sesi DiskWala');
  saveCookie(cookie);

  const target = await candidates(id, opts, cookie);
  const out = path.resolve(opts.out || target.name);
  if (fs.existsSync(out) && !opts.force) {
    throw new CliError(`file sudah ada: ${out} (pakai --force untuk menimpa)`);
  }
  await fsp.mkdir(path.dirname(out), { recursive: true });

  const failures = [];
  for (const candidate of target.candidates) {
    const { res } = await requestFollowing(candidate.url, {
      method: 'GET',
      headers: { 'accept-encoding': 'identity', accept: '*/*' },
    });
    if (res.statusCode !== 200 && res.statusCode !== 206) {
      const body = await readBody(res).catch(() => '');
      failures.push(`${candidate.source}: HTTP ${res.statusCode} ${body.slice(0, 160)}`.trim());
      continue;
    }

    const total = Number(res.headers['content-length']) || target.size;
    const part = `${out}.part-${process.pid}`;
    let seen = 0;
    let last = 0;
    if (process.stderr.isTTY && total) {
      res.on('data', (chunk) => {
        seen += chunk.length;
        const now = Date.now();
        if (now - last > 250) {
          last = now;
          process.stderr.write(`\r${humanSize(seen)} / ${humanSize(total)} (${Math.floor((seen / total) * 100)}%)`);
        }
      });
      res.on('end', () => process.stderr.write('\r\x1b[K'));
    }
    try {
      await pipeline(res, fs.createWriteStream(part));
      await fsp.rename(part, out);
    } catch (err) {
      await fsp.rm(part, { force: true }).catch(() => {});
      throw err;
    }
    return { ...target, url: candidate.url, source: candidate.source, path: out, bytes: seen || total };
  }

  throw new CliError(`unduh gagal:\n  ${failures.join('\n  ')}`);
}

async function main(argv) {
  const opts = parseArgs(argv);
  if (opts.help || opts._.length === 0) {
    console.log(usage());
    return 0;
  }
  const [command, ...rest] = opts._;

  if (command === 'auth') {
    const cookie = loadCookie(opts);
    if (!cookie) throw new CliError('belum ada cookie tersimpan');
    saveCookie(cookie);
    const profile = await api('/user/profile', { method: 'GET', cookie });
    console.log(opts.json ? JSON.stringify({ ok: true, profile }) : `login OK: ${profile.name || profile.email || 'DiskWala user'}`);
    return 0;
  }

  if (command === 'upload') {
    if (!rest[0]) throw new CliError('pakai: node diskwala.js upload <file>', 2);
    const result = await upload(rest[0], opts);
    if (opts.json) console.log(JSON.stringify(result, null, 2));
    else {
      console.log(result.url);
      console.error(`${result.name} - ${humanSize(result.size)} - key ${result.key}`);
    }
    return 0;
  }

  if (command === 'info') {
    if (!rest[0]) throw new CliError('pakai: node diskwala.js info <url|id>', 2);
    const id = extractId(rest[0]);
    const cookie = loadCookie(opts);
    const { fileInfo, uploader } = await metadata(id, cookie);
    if (opts.json) {
      console.log(JSON.stringify({ id, fileInfo, uploader }, null, 2));
    } else {
      console.log(`id       : ${id}`);
      console.log(`nama     : ${fileInfo.name || '-'}`);
      console.log(`ukuran   : ${humanSize(Number(fileInfo.size))}`);
      console.log(`tipe     : ${fileInfo.type || '-'}`);
      console.log(`uploader : ${uploader ? (uploader.name || uploader._id) : '-'}`);
      console.log(`share    : ${WEB}/app/${id}`);
    }
    return 0;
  }

  if (command === 'resolve') {
    if (!rest[0]) throw new CliError('pakai: node diskwala.js resolve <url|id>', 2);
    const cookie = loadCookie(opts);
    if (cookie) saveCookie(cookie);
    const result = await resolve(extractId(rest[0]), opts, cookie);
    const { candidates, ...shown } = result;
    if (opts.json) console.log(JSON.stringify(shown, null, 2));
    else {
      console.log(shown.url);
      console.error(`${shown.name} - ${humanSize(shown.size)} (${shown.source})`);
    }
    return 0;
  }

  if (command === 'download') {
    if (!rest[0]) throw new CliError('pakai: node diskwala.js download <url|id>', 2);
    const result = await download(extractId(rest[0]), opts);
    const { candidates, ...shown } = result;
    if (opts.json) console.log(JSON.stringify(shown, null, 2));
    else console.error(`tersimpan: ${shown.path} (${humanSize(shown.bytes)})`);
    return 0;
  }

  throw new CliError(`perintah tidak dikenal: ${command}`, 2);
}

main(process.argv.slice(2)).then(
  (code) => process.exit(code),
  (err) => {
    const message = err instanceof CliError ? err.message : (err && err.stack) || String(err);
    console.error(`diskwala: ${message}`);
    process.exit(err instanceof CliError ? err.exitCode : 1);
  }
);
