const http = require('node:http');
const fs = require('node:fs');
const fsp = require('node:fs/promises');
const path = require('node:path');
const crypto = require('node:crypto');
const { DatabaseSync } = require('node:sqlite');

const ROOT_DIR = __dirname;
const PUBLIC_DIR = path.join(ROOT_DIR, 'public');
const ADMIN_DIR = path.join(ROOT_DIR, 'admin-static');
const DATA_DIR = path.join(ROOT_DIR, 'data');
const UPLOADS_DIR = path.join(PUBLIC_DIR, 'uploads');
const DB_PATH = path.join(DATA_DIR, 'app.db');
const MANIFEST_PATH = path.join(PUBLIC_DIR, 'cms-manifest.json');
const PORT = Number(process.env.PORT || 3000);
const SESSION_TTL_MS = 1000 * 60 * 60 * 24 * 7;
const COOKIE_NAME = 'greenes_cms_sid';
const DEFAULT_ADMIN_EMAIL = process.env.DEFAULT_ADMIN_EMAIL || 'admin@greenes.local';
const DEFAULT_ADMIN_PASSWORD = process.env.DEFAULT_ADMIN_PASSWORD || 'Admin123!';
const MAX_UPLOAD_BYTES = 200 * 1024 * 1024;

fs.mkdirSync(DATA_DIR, { recursive: true });
fs.mkdirSync(UPLOADS_DIR, { recursive: true });

const db = new DatabaseSync(DB_PATH);
db.exec(`
  PRAGMA journal_mode = WAL;
  CREATE TABLE IF NOT EXISTS users (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    email TEXT NOT NULL UNIQUE,
    password_hash TEXT NOT NULL,
    salt TEXT NOT NULL,
    created_at INTEGER NOT NULL,
    updated_at INTEGER NOT NULL
  );
  CREATE TABLE IF NOT EXISTS sessions (
    id TEXT PRIMARY KEY,
    user_id INTEGER NOT NULL,
    expires_at INTEGER NOT NULL,
    created_at INTEGER NOT NULL,
    FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
  );
  CREATE TABLE IF NOT EXISTS overrides (
    element_id TEXT PRIMARY KEY,
    payload_json TEXT NOT NULL,
    updated_at INTEGER NOT NULL
  );
  CREATE TABLE IF NOT EXISTS files (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    filename TEXT NOT NULL UNIQUE,
    original_name TEXT NOT NULL,
    mime_type TEXT NOT NULL,
    size_bytes INTEGER NOT NULL,
    public_path TEXT NOT NULL,
    created_at INTEGER NOT NULL
  );
`);

db.prepare('DELETE FROM sessions WHERE expires_at < ?').run(Date.now());
bootstrapAdmin();

let manifest = loadManifest();
let manifestMap = new Map(manifest.map((item) => [item.id, item]));

function loadManifest() {
  return JSON.parse(fs.readFileSync(MANIFEST_PATH, 'utf8'));
}

function bootstrapAdmin() {
  const row = db.prepare('SELECT COUNT(*) AS total FROM users').get();
  if (row.total > 0) return;
  const now = Date.now();
  const salt = crypto.randomBytes(16).toString('hex');
  const passwordHash = hashPassword(DEFAULT_ADMIN_PASSWORD, salt);
  db.prepare(
    'INSERT INTO users (email, password_hash, salt, created_at, updated_at) VALUES (?, ?, ?, ?, ?)'
  ).run(DEFAULT_ADMIN_EMAIL.toLowerCase(), passwordHash, salt, now, now);
}

function hashPassword(password, salt) {
  return crypto.scryptSync(password, salt, 64).toString('hex');
}

function verifyPassword(password, user) {
  const derived = hashPassword(password, user.salt);
  return crypto.timingSafeEqual(Buffer.from(derived, 'hex'), Buffer.from(user.password_hash, 'hex'));
}

function parseCookies(req) {
  const raw = req.headers.cookie || '';
  return raw.split(';').reduce((acc, chunk) => {
    const [name, ...rest] = chunk.trim().split('=');
    if (!name) return acc;
    acc[name] = decodeURIComponent(rest.join('='));
    return acc;
  }, {});
}

function setCookie(res, name, value, options = {}) {
  const parts = [`${name}=${encodeURIComponent(value)}`];
  parts.push(`Path=${options.path || '/'}`);
  if (options.httpOnly !== false) parts.push('HttpOnly');
  parts.push(`SameSite=${options.sameSite || 'Lax'}`);
  if (options.maxAge) parts.push(`Max-Age=${Math.floor(options.maxAge / 1000)}`);
  if (options.expires) parts.push(`Expires=${options.expires.toUTCString()}`);
  if (options.secure) parts.push('Secure');
  res.setHeader('Set-Cookie', parts.join('; '));
}

function clearCookie(res, name) {
  setCookie(res, name, '', { expires: new Date(0) });
}

function createSession(userId) {
  const id = crypto.randomUUID();
  const now = Date.now();
  const expiresAt = now + SESSION_TTL_MS;
  db.prepare('INSERT INTO sessions (id, user_id, expires_at, created_at) VALUES (?, ?, ?, ?)').run(
    id,
    userId,
    expiresAt,
    now
  );
  return { id, expiresAt };
}

function getCurrentUser(req) {
  const cookies = parseCookies(req);
  const sid = cookies[COOKIE_NAME];
  if (!sid) return null;
  const row = db
    .prepare(
      `SELECT users.id, users.email, sessions.id AS session_id, sessions.expires_at
       FROM sessions
       INNER JOIN users ON users.id = sessions.user_id
       WHERE sessions.id = ? AND sessions.expires_at > ?`
    )
    .get(sid, Date.now());
  return row || null;
}

function requireAuth(req, res) {
  const user = getCurrentUser(req);
  if (!user) {
    sendJson(res, 401, { ok: false, error: 'Unauthorized' });
    return null;
  }
  return user;
}

function readBody(req) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let total = 0;
    req.on('data', (chunk) => {
      total += chunk.length;
      if (total > MAX_UPLOAD_BYTES + 1024 * 1024) {
        reject(new Error('Payload too large'));
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });
    req.on('end', () => resolve(Buffer.concat(chunks)));
    req.on('error', reject);
  });
}

async function parseJsonBody(req) {
  const buffer = await readBody(req);
  const text = buffer.toString('utf8');
  return text ? JSON.parse(text) : {};
}

async function parseFormData(req) {
  const body = await readBody(req);
  const request = new Request(`http://localhost${req.url}`, {
    method: req.method,
    headers: req.headers,
    body,
  });
  return request.formData();
}

function sendJson(res, statusCode, payload) {
  const body = JSON.stringify(payload);
  res.writeHead(statusCode, {
    'Content-Type': 'application/json; charset=utf-8',
    'Content-Length': Buffer.byteLength(body),
  });
  res.end(body);
}

function redirect(res, location) {
  res.writeHead(302, { Location: location });
  res.end();
}

function escapeHtml(value) {
  return String(value)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#039;');
}

function sanitizeString(value, maxLength = 5000) {
  if (value === undefined || value === null) return '';
  return String(value).trim().slice(0, maxLength);
}

function sanitizeUrl(value) {
  const trimmed = sanitizeString(value, 2000);
  if (!trimmed) return '';
  if (/^(https?:|mailto:|tel:|\/|#)/i.test(trimmed)) return trimmed;
  return trimmed.startsWith('www.') ? `https://${trimmed}` : trimmed;
}

function sanitizeFilename(filename) {
  const base = path.basename(filename || 'file');
  const safe = base.replace(/[^a-zA-Z0-9._-]/g, '-');
  return safe || 'file';
}

function inferMimeType(filename) {
  const ext = path.extname(filename).toLowerCase();
  const map = {
    '.html': 'text/html; charset=utf-8',
    '.css': 'text/css; charset=utf-8',
    '.js': 'application/javascript; charset=utf-8',
    '.json': 'application/json; charset=utf-8',
    '.svg': 'image/svg+xml',
    '.png': 'image/png',
    '.jpg': 'image/jpeg',
    '.jpeg': 'image/jpeg',
    '.webp': 'image/webp',
    '.gif': 'image/gif',
    '.ico': 'image/x-icon',
    '.woff': 'font/woff',
    '.woff2': 'font/woff2',
    '.ttf': 'font/ttf',
    '.mp4': 'video/mp4',
    '.webm': 'video/webm',
    '.mov': 'video/quicktime',
    '.pdf': 'application/pdf',
    '.txt': 'text/plain; charset=utf-8',
  };
  return map[ext] || 'application/octet-stream';
}

async function serveStaticFile(res, absolutePath) {
  const safePath = path.normalize(absolutePath);
  const allowedRoots = [PUBLIC_DIR, ADMIN_DIR];
  if (!allowedRoots.some((root) => safePath.startsWith(root))) {
    sendJson(res, 403, { ok: false, error: 'Forbidden' });
    return;
  }
  try {
    const stat = await fsp.stat(safePath);
    if (!stat.isFile()) {
      sendJson(res, 404, { ok: false, error: 'Not found' });
      return;
    }
    res.writeHead(200, { 'Content-Type': inferMimeType(safePath) });
    fs.createReadStream(safePath).pipe(res);
  } catch {
    sendJson(res, 404, { ok: false, error: 'Not found' });
  }
}

function getOverridesMap() {
  const rows = db.prepare('SELECT element_id, payload_json, updated_at FROM overrides').all();
  const map = new Map();
  for (const row of rows) {
    try {
      map.set(row.element_id, { ...JSON.parse(row.payload_json), updatedAt: row.updated_at });
    } catch {
      map.set(row.element_id, { updatedAt: row.updated_at });
    }
  }
  return map;
}

function mergeElement(element, override) {
  const current = { ...element.original, ...(override || {}) };
  return {
    ...element,
    hasOverride: Boolean(override),
    updatedAt: override?.updatedAt || null,
    current,
  };
}

function saveOverride(elementId, payload) {
  const now = Date.now();
  db.prepare(
    `INSERT INTO overrides (element_id, payload_json, updated_at)
     VALUES (?, ?, ?)
     ON CONFLICT(element_id) DO UPDATE SET payload_json = excluded.payload_json, updated_at = excluded.updated_at`
  ).run(elementId, JSON.stringify(payload), now);
}

function deleteOverride(elementId) {
  db.prepare('DELETE FROM overrides WHERE element_id = ?').run(elementId);
}

function normalizeOverridePayload(element, body) {
  const payload = {};
  payload.hide = Boolean(body.hide);
  payload.linkUrl = sanitizeUrl(body.linkUrl || '');
  payload.linkTarget = body.linkTarget === '_blank' ? '_blank' : '_self';

  if (element.type === 'text') {
    payload.text = sanitizeString(body.text, 20000);
  } else if (element.type === 'link') {
    if (element.editableText) {
      payload.text = sanitizeString(body.text, 5000);
    }
    payload.href = sanitizeUrl(body.href || '');
    payload.target = body.target === '_blank' ? '_blank' : '_self';
  } else if (element.type === 'image') {
    payload.src = sanitizeUrl(body.src || '');
    payload.alt = sanitizeString(body.alt, 1000);
    payload.title = sanitizeString(body.title, 1000);
  } else if (element.type === 'video') {
    payload.src = sanitizeUrl(body.src || '');
    payload.mimeType = sanitizeString(body.mimeType, 255);
    payload.poster = sanitizeUrl(body.poster || '');
    payload.autoplay = Boolean(body.autoplay);
    payload.controls = Boolean(body.controls);
    payload.muted = Boolean(body.muted);
    payload.loop = Boolean(body.loop);
  }

  return payload;
}

function listFiles() {
  return db
    .prepare('SELECT id, filename, original_name, mime_type, size_bytes, public_path, created_at FROM files ORDER BY created_at DESC')
    .all();
}

async function handleUpload(req, res) {
  const user = requireAuth(req, res);
  if (!user) return;

  try {
    const form = await parseFormData(req);
    const uploaded = form.get('file');
    if (!uploaded || typeof uploaded === 'string') {
      sendJson(res, 400, { ok: false, error: 'No file provided' });
      return;
    }

    const safeOriginal = sanitizeFilename(uploaded.name || 'upload');
    const fileBuffer = Buffer.from(await uploaded.arrayBuffer());
    if (fileBuffer.length > MAX_UPLOAD_BYTES) {
      sendJson(res, 400, { ok: false, error: 'File is too large' });
      return;
    }

    const uniqueName = `${Date.now()}-${crypto.randomBytes(4).toString('hex')}-${safeOriginal}`;
    const publicPath = `/uploads/${uniqueName}`;
    const fullPath = path.join(UPLOADS_DIR, uniqueName);
    await fsp.writeFile(fullPath, fileBuffer);

    db.prepare(
      'INSERT INTO files (filename, original_name, mime_type, size_bytes, public_path, created_at) VALUES (?, ?, ?, ?, ?, ?)'
    ).run(uniqueName, safeOriginal, uploaded.type || inferMimeType(uniqueName), fileBuffer.length, publicPath, Date.now());

    sendJson(res, 201, {
      ok: true,
      file: db.prepare('SELECT id, filename, original_name, mime_type, size_bytes, public_path, created_at FROM files WHERE filename = ?').get(uniqueName),
    });
  } catch (error) {
    sendJson(res, 500, { ok: false, error: error.message || 'Upload failed' });
  }
}

async function handleApi(req, res, pathname) {
  if (pathname === '/api/admin/login' && req.method === 'POST') {
    try {
      const body = await parseJsonBody(req);
      const email = sanitizeString(body.email, 255).toLowerCase();
      const password = String(body.password || '');
      const user = db.prepare('SELECT * FROM users WHERE email = ?').get(email);
      if (!user || !verifyPassword(password, user)) {
        sendJson(res, 401, { ok: false, error: 'Email yoki parol noto‘g‘ri.' });
        return;
      }
      const session = createSession(user.id);
      setCookie(res, COOKIE_NAME, session.id, { maxAge: SESSION_TTL_MS });
      sendJson(res, 200, { ok: true, user: { email: user.email } });
    } catch (error) {
      sendJson(res, 400, { ok: false, error: error.message || 'Login failed' });
    }
    return;
  }

  if (pathname === '/api/admin/logout' && req.method === 'POST') {
    const current = getCurrentUser(req);
    if (current) {
      db.prepare('DELETE FROM sessions WHERE id = ?').run(current.session_id);
    }
    clearCookie(res, COOKIE_NAME);
    sendJson(res, 200, { ok: true });
    return;
  }

  if (pathname === '/api/admin/session' && req.method === 'GET') {
    const user = getCurrentUser(req);
    sendJson(res, 200, { ok: true, authenticated: Boolean(user), user: user ? { email: user.email } : null });
    return;
  }

  if (pathname === '/api/public/overrides' && req.method === 'GET') {
    const rows = db.prepare('SELECT element_id, payload_json FROM overrides').all();
    const payload = {};
    for (const row of rows) {
      try {
        payload[row.element_id] = JSON.parse(row.payload_json);
      } catch {
        payload[row.element_id] = {};
      }
    }
    sendJson(res, 200, { ok: true, overrides: payload });
    return;
  }

  if (pathname === '/api/admin/elements' && req.method === 'GET') {
    const user = requireAuth(req, res);
    if (!user) return;
    manifest = loadManifest();
    manifestMap = new Map(manifest.map((item) => [item.id, item]));
    const overridesMap = getOverridesMap();
    const elements = manifest.map((item) => mergeElement(item, overridesMap.get(item.id)));
    sendJson(res, 200, {
      ok: true,
      summary: {
        total: elements.length,
        text: elements.filter((item) => item.type === 'text').length,
        links: elements.filter((item) => item.type === 'link').length,
        images: elements.filter((item) => item.type === 'image').length,
        videos: elements.filter((item) => item.type === 'video').length,
        overridden: elements.filter((item) => item.hasOverride).length,
      },
      elements,
    });
    return;
  }

  if (pathname.startsWith('/api/admin/elements/') && req.method === 'PUT') {
    const user = requireAuth(req, res);
    if (!user) return;
    const elementId = decodeURIComponent(pathname.split('/').pop());
    const element = manifestMap.get(elementId);
    if (!element) {
      sendJson(res, 404, { ok: false, error: 'Element topilmadi' });
      return;
    }
    try {
      const body = await parseJsonBody(req);
      const payload = normalizeOverridePayload(element, body);
      saveOverride(elementId, payload);
      const merged = mergeElement(element, { ...payload, updatedAt: Date.now() });
      sendJson(res, 200, { ok: true, element: merged });
    } catch (error) {
      sendJson(res, 400, { ok: false, error: error.message || 'Saqlashda xato yuz berdi' });
    }
    return;
  }

  if (pathname.startsWith('/api/admin/elements/') && req.method === 'DELETE') {
    const user = requireAuth(req, res);
    if (!user) return;
    const elementId = decodeURIComponent(pathname.split('/').pop());
    const element = manifestMap.get(elementId);
    if (!element) {
      sendJson(res, 404, { ok: false, error: 'Element topilmadi' });
      return;
    }
    deleteOverride(elementId);
    sendJson(res, 200, { ok: true, element: mergeElement(element, null) });
    return;
  }

  if (pathname === '/api/admin/files' && req.method === 'GET') {
    const user = requireAuth(req, res);
    if (!user) return;
    sendJson(res, 200, { ok: true, files: listFiles() });
    return;
  }

  if (pathname === '/api/admin/files' && req.method === 'POST') {
    await handleUpload(req, res);
    return;
  }

  if (pathname.startsWith('/api/admin/files/') && req.method === 'DELETE') {
    const user = requireAuth(req, res);
    if (!user) return;
    const filename = decodeURIComponent(pathname.split('/').pop());
    const row = db.prepare('SELECT * FROM files WHERE filename = ?').get(filename);
    if (!row) {
      sendJson(res, 404, { ok: false, error: 'Fayl topilmadi' });
      return;
    }
    try {
      await fsp.unlink(path.join(UPLOADS_DIR, row.filename));
    } catch {
      // ignore missing files
    }
    db.prepare('DELETE FROM files WHERE filename = ?').run(filename);
    sendJson(res, 200, { ok: true });
    return;
  }

  if (pathname === '/api/admin/change-credentials' && req.method === 'POST') {
    const authUser = requireAuth(req, res);
    if (!authUser) return;
    try {
      const body = await parseJsonBody(req);
      const currentPassword = String(body.currentPassword || '');
      const newEmail = sanitizeString(body.newEmail, 255).toLowerCase();
      const newPassword = String(body.newPassword || '');
      const user = db.prepare('SELECT * FROM users WHERE id = ?').get(authUser.id);

      if (!verifyPassword(currentPassword, user)) {
        sendJson(res, 400, { ok: false, error: 'Joriy parol noto‘g‘ri.' });
        return;
      }

      const updates = [];
      if (newEmail) {
        updates.push({ field: 'email', value: newEmail });
      }
      if (newPassword) {
        const salt = crypto.randomBytes(16).toString('hex');
        const passwordHash = hashPassword(newPassword, salt);
        updates.push({ field: 'password_hash', value: passwordHash });
        updates.push({ field: 'salt', value: salt });
      }
      if (!updates.length) {
        sendJson(res, 400, { ok: false, error: 'Yangi email yoki parol kiriting.' });
        return;
      }

      const finalEmail = newEmail || user.email;
      const finalSalt = updates.find((item) => item.field === 'salt')?.value || user.salt;
      const finalHash = updates.find((item) => item.field === 'password_hash')?.value || user.password_hash;

      db.prepare('UPDATE users SET email = ?, password_hash = ?, salt = ?, updated_at = ? WHERE id = ?').run(
        finalEmail,
        finalHash,
        finalSalt,
        Date.now(),
        authUser.id
      );
      sendJson(res, 200, { ok: true, user: { email: finalEmail } });
    } catch (error) {
      sendJson(res, 400, { ok: false, error: error.message || 'Sozlamalarni saqlab bo‘lmadi' });
    }
    return;
  }

  sendJson(res, 404, { ok: false, error: 'API route topilmadi' });
}

const server = http.createServer(async (req, res) => {
  const requestUrl = new URL(req.url, `http://${req.headers.host || 'localhost'}`);
  const pathname = decodeURIComponent(requestUrl.pathname);

  try {
    if (pathname.startsWith('/api/')) {
      await handleApi(req, res, pathname);
      return;
    }

    if (pathname === '/admin/login') {
      const user = getCurrentUser(req);
      if (user) {
        redirect(res, '/admin');
        return;
      }
      await serveStaticFile(res, path.join(ADMIN_DIR, 'login.html'));
      return;
    }

    if (pathname === '/admin') {
      const user = getCurrentUser(req);
      if (!user) {
        redirect(res, '/admin/login');
        return;
      }
      await serveStaticFile(res, path.join(ADMIN_DIR, 'index.html'));
      return;
    }

    if (pathname.startsWith('/admin-static/')) {
      await serveStaticFile(res, path.join(ADMIN_DIR, pathname.replace('/admin-static/', '')));
      return;
    }

    if (pathname === '/' || pathname === '/index.html') {
      await serveStaticFile(res, path.join(PUBLIC_DIR, 'index.html'));
      return;
    }

    const targetFile = path.join(PUBLIC_DIR, pathname.replace(/^\//, ''));
    await serveStaticFile(res, targetFile);
  } catch (error) {
    res.writeHead(500, { 'Content-Type': 'text/html; charset=utf-8' });
    res.end(`<h1>Server error</h1><pre>${escapeHtml(error.message || 'Unknown error')}</pre>`);
  }
});

server.listen(PORT, () => {
  console.log(`Greene's CMS server running on http://localhost:${PORT}`);
  console.log(`Default admin: ${DEFAULT_ADMIN_EMAIL} / ${DEFAULT_ADMIN_PASSWORD}`);
});
