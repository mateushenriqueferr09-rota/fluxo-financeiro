import { createServer } from 'node:http';
import { readFile, stat } from 'node:fs/promises';
import { extname, join, normalize } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createHash, createHmac, randomBytes, randomUUID, scrypt as scryptCallback, timingSafeEqual } from 'node:crypto';
import { promisify } from 'node:util';
import mysql from 'mysql2/promise';

const root = fileURLToPath(new URL('.', import.meta.url));
const port = Number(process.env.PORT || 3000);
const types = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.json': 'application/json; charset=utf-8', '.svg': 'image/svg+xml', '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg' };
const appRoutes = new Set(['/', '/lancamentos', '/relatorios']);
const sessionSecret = process.env.SESSION_SECRET || randomBytes(32).toString('hex');
const scrypt = promisify(scryptCallback);
let pool;

function parseCookies(req) {
  return Object.fromEntries((req.headers.cookie || '').split(';').map(part => part.trim()).filter(Boolean).map(part => {
    const index = part.indexOf('=');
    return index === -1 ? [part, ''] : [part.slice(0, index), decodeURIComponent(part.slice(index + 1))];
  }));
}
function cookieFlags(req) {
  const isPreviewHttps = String(req.headers['x-forwarded-proto'] || '').split(',')[0].trim() === 'https';
  return isPreviewHttps ? 'Path=/; HttpOnly; SameSite=None; Secure' : 'Path=/; HttpOnly; SameSite=Lax';
}
function setCookie(res, name, value, maxAge, flags) { const line = `${name}=${encodeURIComponent(value)}; Max-Age=${maxAge}; ${flags}`; const current = res.getHeader('Set-Cookie'); res.setHeader('Set-Cookie', current ? (Array.isArray(current) ? [...current, line] : [current, line]) : line); }
function clearCookie(res, name, flags) { setCookie(res, name, '', 0, flags); }
function writeJson(res, status, body) { res.statusCode = status; res.setHeader('Cache-Control', 'no-store'); res.setHeader('Content-Type', 'application/json; charset=utf-8'); res.end(JSON.stringify(body)); }
function redirect(res, location) { res.statusCode = 302; res.setHeader('Location', location); res.end(); }
function publicOrigin(req) {
  const forwardedProto = String(req.headers['x-forwarded-proto'] || '').split(',')[0].trim();
  const forwardedHost = String(req.headers['x-forwarded-host'] || '').split(',')[0].trim();
  if (forwardedHost) return `${forwardedProto || 'https'}://${forwardedHost}`;
  const origin = String(req.headers.origin || '');
  if (origin.startsWith('https://') || origin.startsWith('http://')) return origin;
  return `${forwardedProto || 'http'}://${req.headers.host}`;
}
function signSession(user) {
  const payload = Buffer.from(JSON.stringify({ user, iat: Date.now() })).toString('base64url');
  const signature = createHmac('sha256', sessionSecret).update(payload).digest('base64url');
  return `${payload}.${signature}`;
}
function readSession(req) {
  const value = parseCookies(req).fluxo_session || parseCookies(req).fluxo_google_session || '';
  const [payload, signature] = value.split('.');
  if (!payload || !signature) return null;
  const expected = createHmac('sha256', sessionSecret).update(payload).digest();
  const received = Buffer.from(signature, 'base64url');
  if (expected.length !== received.length || !timingSafeEqual(expected, received)) return null;
  try {
    const data = JSON.parse(Buffer.from(payload, 'base64url').toString('utf8'));
    if (!data.user || Date.now() - data.iat > 7 * 24 * 60 * 60 * 1000) return null;
    return data.user;
  } catch { return null; }
}
function dbPool() {
  if (pool) return pool;
  if (!process.env.DATABASE_URL) throw new Error('DATABASE_URL ausente');
  const url = new URL(process.env.DATABASE_URL);
  const ssl = url.searchParams.get('ssl');
  pool = mysql.createPool({
    host: url.hostname,
    port: Number(url.port || 3306),
    user: decodeURIComponent(url.username),
    password: decodeURIComponent(url.password),
    database: decodeURIComponent(url.pathname.slice(1)),
    ssl: ssl ? JSON.parse(ssl) : undefined,
    waitForConnections: true,
    connectionLimit: 8,
    maxIdle: 4,
    idleTimeout: 240000,
    queueLimit: 0,
    enableKeepAlive: true
  });
  return pool;
}
async function query(sql, values = []) { const [result] = await dbPool().execute(sql, values); return result; }
async function initDb() {
  await query(`CREATE TABLE IF NOT EXISTS fluxo_users (
    id CHAR(36) NOT NULL PRIMARY KEY,
    name VARCHAR(160) NOT NULL,
    email VARCHAR(254) NOT NULL UNIQUE,
    password_hash VARCHAR(255) NULL,
    picture TEXT NULL,
    created_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    updated_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3) ON UPDATE CURRENT_TIMESTAMP(3)
  ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`);
  await query(`CREATE TABLE IF NOT EXISTS fluxo_entries (
    id CHAR(36) NOT NULL PRIMARY KEY,
    user_id CHAR(36) NOT NULL,
    type ENUM('pagar','receber') NOT NULL,
    status ENUM('pendente','pago','recebido') NOT NULL DEFAULT 'pendente',
    title VARCHAR(180) NOT NULL,
    description VARCHAR(500) NOT NULL DEFAULT '',
    amount DECIMAL(15,2) NOT NULL,
    entry_date DATE NOT NULL,
    category VARCHAR(80) NOT NULL DEFAULT 'Operacional',
    method VARCHAR(80) NOT NULL DEFAULT 'Pix',
    notes TEXT NOT NULL,
    created_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    updated_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3) ON UPDATE CURRENT_TIMESTAMP(3),
    CONSTRAINT fk_fluxo_entries_user FOREIGN KEY (user_id) REFERENCES fluxo_users(id) ON DELETE CASCADE,
    INDEX idx_fluxo_entries_user_date (user_id, entry_date),
    INDEX idx_fluxo_entries_user_status (user_id, status)
  ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`);
  await query(`CREATE TABLE IF NOT EXISTS fluxo_recurrences (
    id CHAR(36) NOT NULL PRIMARY KEY,
    user_id CHAR(36) NOT NULL,
    frequency ENUM('semanal','mensal','anual') NOT NULL,
    next_date DATE NOT NULL,
    end_date DATE NULL,
    max_occurrences INT NULL,
    occurrence_count INT NOT NULL DEFAULT 1,
    active TINYINT(1) NOT NULL DEFAULT 1,
    created_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    updated_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3) ON UPDATE CURRENT_TIMESTAMP(3),
    CONSTRAINT fk_fluxo_recurrences_user FOREIGN KEY (user_id) REFERENCES fluxo_users(id) ON DELETE CASCADE,
    INDEX idx_fluxo_recurrences_next (user_id, active, next_date)
  ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`);
  for (const statement of [
    'ALTER TABLE fluxo_entries ADD COLUMN recurrence_id CHAR(36) NULL',
    'ALTER TABLE fluxo_entries ADD COLUMN recurrence_index INT NULL',
    'ALTER TABLE fluxo_entries ADD UNIQUE KEY uq_fluxo_recurrence_occurrence (recurrence_id, recurrence_index)'
  ]) {
    try { await query(statement); } catch (error) {
      if (!['ER_DUP_FIELDNAME', 'ER_DUP_KEYNAME'].includes(error.code)) throw error;
    }
  }
  console.log('Fluxo database ready');
}
const dbReady = initDb().catch(error => { console.error('Database initialization failed:', error.message); throw error; });

function userFromRequest(req) { return readSession(req); }
function userPayload(row) { return { id: row.id, name: row.name, email: row.email, picture: row.picture || '' }; }
function sqlDate(value) {
  if (value instanceof Date && !Number.isNaN(value.getTime())) return value.toISOString().slice(0, 10);
  const raw = String(value || '');
  if (/^\d{4}-\d{2}-\d{2}/.test(raw)) return raw.slice(0, 10);
  const parsed = new Date(raw);
  return Number.isNaN(parsed.getTime()) ? raw.slice(0, 10) : parsed.toISOString().slice(0, 10);
}
function addFrequency(dateValue, frequency) {
  const date = new Date(`${sqlDate(dateValue)}T12:00:00Z`);
  if (frequency === 'semanal') date.setUTCDate(date.getUTCDate() + 7);
  else if (frequency === 'anual') date.setUTCFullYear(date.getUTCFullYear() + 1);
  else date.setUTCMonth(date.getUTCMonth() + 1);
  return date.toISOString().slice(0, 10);
}
function validRecurrence(data) {
  if (!data) return null;
  const frequency = String(data.frequency || '');
  if (!['semanal', 'mensal', 'anual'].includes(frequency)) return null;
  const count = data.count === '' || data.count == null ? null : Number(data.count);
  const endDate = data.endDate ? String(data.endDate) : null;
  if (count !== null && (!Number.isInteger(count) || count < 2 || count > 120)) throw new Error('A repetição deve ter entre 2 e 120 ocorrências.');
  if (endDate && !/^\d{4}-\d{2}-\d{2}$/.test(endDate)) throw new Error('Data final da recorrência inválida.');
  if (count === null && !endDate) throw new Error('Informe a quantidade ou a data final da recorrência.');
  return { frequency, count, endDate };
}
async function ensureRecurrences(userId) {
  const recurrences = await query('SELECT r.*, e.type, e.title, e.description, e.amount, e.category, e.method, e.notes FROM fluxo_recurrences r JOIN fluxo_entries e ON e.recurrence_id = r.id AND e.recurrence_index = 1 WHERE r.user_id = ? AND r.active = 1 ORDER BY r.next_date', [userId]);
  for (const recurrence of recurrences) {
    let nextDate = sqlDate(recurrence.next_date);
    let occurrence = Number(recurrence.occurrence_count || 1);
    while ((!recurrence.end_date || nextDate <= sqlDate(recurrence.end_date)) && (!recurrence.max_occurrences || occurrence < recurrence.max_occurrences)) {
      const nextIndex = occurrence + 1;
      const existing = await query('SELECT id FROM fluxo_entries WHERE recurrence_id = ? AND recurrence_index = ? LIMIT 1', [recurrence.id, nextIndex]);
      if (!existing.length) await query('INSERT IGNORE INTO fluxo_entries (id,user_id,type,status,title,description,amount,entry_date,category,method,notes,recurrence_id,recurrence_index) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?)', [randomUUID(), userId, recurrence.type, 'pendente', recurrence.title, recurrence.description || '', Number(recurrence.amount), nextDate, recurrence.category, recurrence.method, recurrence.notes || '', recurrence.id, nextIndex]);
      occurrence = nextIndex;
      nextDate = addFrequency(nextDate, recurrence.frequency);
    }
    const active = (!recurrence.max_occurrences || occurrence < recurrence.max_occurrences) && (!recurrence.end_date || nextDate <= sqlDate(recurrence.end_date));
    await query('UPDATE fluxo_recurrences SET occurrence_count = ?, next_date = ?, active = ? WHERE id = ? AND user_id = ?', [occurrence, nextDate, active ? 1 : 0, recurrence.id, userId]);
  }
}
function serializeEntry(row) { return { id: row.id, type: row.type, status: row.status, title: row.title, description: row.description || '', amount: Number(row.amount), date: row.entry_date instanceof Date ? row.entry_date.toISOString().slice(0, 10) : String(row.entry_date).slice(0, 10), category: row.category, method: row.method, notes: row.notes || '', recurrenceId: row.recurrence_id || '', recurrenceIndex: row.recurrence_index || null, recurrenceFrequency: row.recurrence_frequency || '', recurrenceEnd: row.recurrence_end || '', recurrenceActive: Boolean(row.recurrence_active) }; }
function validEmail(email) { return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email); }
function validEntry(data) { return data && ['pagar', 'receber'].includes(data.type) && Number.isFinite(Number(data.amount)) && Number(data.amount) > 0 && /^\d{4}-\d{2}-\d{2}$/.test(String(data.date || '')) && String(data.title || '').trim().length > 0; }
async function hashPassword(password) { const salt = randomBytes(16); const derived = await scrypt(String(password), salt, 64); return `scrypt$${salt.toString('hex')}$${Buffer.from(derived).toString('hex')}`; }
async function verifyPassword(password, stored) {
  if (!stored) return false;
  if (stored.startsWith('scrypt$')) {
    const [, saltHex, hashHex] = stored.split('$');
    const derived = await scrypt(String(password), Buffer.from(saltHex, 'hex'), 64);
    const expected = Buffer.from(hashHex, 'hex');
    return expected.length === derived.length && timingSafeEqual(expected, derived);
  }
  const legacy = createHash('sha256').update(String(password)).digest('hex');
  return legacy === stored;
}
async function createUser({ id = randomUUID(), name, email, password, picture = '' }) {
  const passwordHash = await hashPassword(password);
  await query('INSERT INTO fluxo_users (id, name, email, password_hash, picture) VALUES (?, ?, ?, ?, ?)', [id, name.trim(), email.toLowerCase(), passwordHash, picture]);
  return { id, name: name.trim(), email: email.toLowerCase(), picture: picture || '' };
}
async function loginUser(email, password) {
  const rows = await query('SELECT id, name, email, password_hash, picture FROM fluxo_users WHERE email = ? LIMIT 1', [email.toLowerCase()]);
  const row = rows[0];
  if (!row || !(await verifyPassword(password, row.password_hash))) return null;
  return userPayload(row);
}
async function setSession(res, req, user) { setCookie(res, 'fluxo_session', signSession(user), 7 * 24 * 60 * 60, cookieFlags(req)); }
async function parseBody(req) {
  let raw = '';
  for await (const chunk of req) { raw += chunk; if (raw.length > 2_000_000) throw new Error('payload_too_large'); }
  return JSON.parse(raw || '{}');
}
async function handleAuthStatus(req, res) {
  const sessionUser = userFromRequest(req);
  if (!sessionUser) return writeJson(res, 200, { authenticated: false, user: null, database: true });
  const rows = await query('SELECT id, name, email, picture FROM fluxo_users WHERE id = ? LIMIT 1', [sessionUser.id]);
  if (!rows[0]) return writeJson(res, 200, { authenticated: false, user: null, database: true });
  writeJson(res, 200, { authenticated: true, user: userPayload(rows[0]), database: true });
}
async function handleRegister(req, res, body) {
  const name = String(body.name || '').trim();
  const email = String(body.email || '').trim().toLowerCase();
  const password = String(body.password || '');
  if (name.length < 2 || !validEmail(email) || password.length < 4) return writeJson(res, 400, { error: 'Informe nome, e-mail válido e senha com pelo menos 4 caracteres.' });
  try {
    const user = await createUser({ name, email, password });
    await setSession(res, req, user);
    writeJson(res, 201, { user });
  } catch (error) { writeJson(res, error.code === 'ER_DUP_ENTRY' ? 409 : 500, { error: error.code === 'ER_DUP_ENTRY' ? 'Este e-mail já possui uma conta.' : 'Não foi possível criar a conta.' }); }
}
async function handleLogin(req, res, body) {
  const email = String(body.email || '').trim().toLowerCase();
  const password = String(body.password || '');
  const user = await loginUser(email, password);
  if (!user) return writeJson(res, 401, { error: 'E-mail ou senha incorretos.' });
  await setSession(res, req, user);
  writeJson(res, 200, { user });
}
async function handleImportLocal(req, res, body) {
  const name = String(body.name || '').trim();
  const email = String(body.email || '').trim().toLowerCase();
  const password = String(body.password || '');
  if (name.length < 2 || !validEmail(email) || password.length < 4 || !Array.isArray(body.entries)) return writeJson(res, 400, { error: 'Dados de migração inválidos.' });
  try {
    const user = await createUser({ name, email, password });
    for (const item of body.entries.slice(0, 500)) {
      if (!validEntry(item)) continue;
      await query('INSERT IGNORE INTO fluxo_entries (id, user_id, type, status, title, description, amount, entry_date, category, method, notes) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)', [String(item.id || randomUUID()), user.id, item.type, ['pendente', 'pago', 'recebido'].includes(item.status) ? item.status : 'pendente', String(item.title).slice(0, 180), String(item.description || '').slice(0, 500), Number(item.amount), item.date, String(item.category || 'Operacional').slice(0, 80), String(item.method || 'Pix').slice(0, 80), String(item.notes || '')]);
    }
    await setSession(res, req, user);
    writeJson(res, 201, { user, migrated: true });
  } catch (error) { writeJson(res, error.code === 'ER_DUP_ENTRY' ? 409 : 500, { error: error.code === 'ER_DUP_ENTRY' ? 'Esta conta já foi migrada.' : 'Não foi possível migrar os dados locais.' }); }
}
async function handleEntries(req, res) {
  const user = userFromRequest(req);
  if (!user) return writeJson(res, 401, { error: 'Não autenticado.' });
  await ensureRecurrences(user.id);
  const rows = await query(`SELECT e.id, e.type, e.status, e.title, e.description, e.amount, e.entry_date, e.category, e.method, e.notes, e.recurrence_id, e.recurrence_index, r.frequency AS recurrence_frequency, r.end_date AS recurrence_end, r.active AS recurrence_active FROM fluxo_entries e LEFT JOIN fluxo_recurrences r ON r.id = e.recurrence_id WHERE e.user_id = ? ORDER BY e.entry_date DESC, e.created_at DESC`, [user.id]);
  writeJson(res, 200, { entries: rows.map(serializeEntry) });
}
async function handleCreateEntry(req, res, body) {
  const user = userFromRequest(req);
  if (!user) return writeJson(res, 401, { error: 'Não autenticado.' });
  if (!validEntry(body)) return writeJson(res, 400, { error: 'Informe descrição, data e um valor positivo.' });
  let recurrence = null;
  try { recurrence = validRecurrence(body.recurrence); } catch (error) { return writeJson(res, 400, { error: error.message }); }
  const id = randomUUID();
  const recurrenceId = recurrence ? randomUUID() : null;
  await query('INSERT INTO fluxo_entries (id, user_id, type, status, title, description, amount, entry_date, category, method, notes, recurrence_id, recurrence_index) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)', [id, user.id, body.type, 'pendente', String(body.title).trim().slice(0, 180), String(body.description || '').slice(0, 500), Number(body.amount), body.date, String(body.category || 'Operacional').slice(0, 80), String(body.method || 'Pix').slice(0, 80), String(body.notes || ''), recurrenceId, recurrence ? 1 : null]);
  if (recurrence) await query('INSERT INTO fluxo_recurrences (id,user_id,frequency,next_date,end_date,max_occurrences,occurrence_count) VALUES (?,?,?,?,?,?,?)', [recurrenceId, user.id, recurrence.frequency, addFrequency(body.date, recurrence.frequency), recurrence.endDate, recurrence.count, 1]);
  await ensureRecurrences(user.id);
  const rows = await query('SELECT e.id, e.type, e.status, e.title, e.description, e.amount, e.entry_date, e.category, e.method, e.notes, e.recurrence_id, e.recurrence_index, r.frequency AS recurrence_frequency, r.end_date AS recurrence_end, r.active AS recurrence_active FROM fluxo_entries e LEFT JOIN fluxo_recurrences r ON r.id = e.recurrence_id WHERE e.id = ? AND e.user_id = ?', [id, user.id]);
  writeJson(res, 201, { entry: serializeEntry(rows[0]) });
}
async function handleUpdateEntry(req, res, id, body) {
  const user = userFromRequest(req);
  if (!user) return writeJson(res, 401, { error: 'Não autenticado.' });
  if (body.status && !['pendente', 'pago', 'recebido'].includes(body.status)) return writeJson(res, 400, { error: 'Status inválido.' });
  if (body.type && !['pagar', 'receber'].includes(body.type)) return writeJson(res, 400, { error: 'Tipo inválido.' });
  if (body.amount !== undefined && (!Number.isFinite(Number(body.amount)) || Number(body.amount) <= 0)) return writeJson(res, 400, { error: 'Valor inválido.' });
  if (body.date !== undefined && !/^\d{4}-\d{2}-\d{2}$/.test(String(body.date))) return writeJson(res, 400, { error: 'Data inválida.' });
  const currentRows = await query('SELECT id, recurrence_id, recurrence_index FROM fluxo_entries WHERE id = ? AND user_id = ? LIMIT 1', [id, user.id]);
  if (!currentRows[0]) return writeJson(res, 404, { error: 'Lançamento não encontrado.' });
  const fields = []; const values = []; const futureFields = []; const futureValues = [];
  for (const [column, value] of [['type', body.type], ['status', body.status], ['title', body.title], ['description', body.description], ['amount', body.amount], ['entry_date', body.date], ['category', body.category], ['method', body.method], ['notes', body.notes]]) {
    if (value !== undefined) {
      const normalized = column === 'title' ? String(value).trim().slice(0, 180) : value;
      fields.push(`${column} = ?`); values.push(normalized);
      if (!['status', 'entry_date'].includes(column)) { futureFields.push(`${column} = ?`); futureValues.push(normalized); }
    }
  }
  if (!fields.length) return writeJson(res, 400, { error: 'Nenhuma alteração informada.' });
  values.push(id, user.id);
  await query(`UPDATE fluxo_entries SET ${fields.join(', ')} WHERE id = ? AND user_id = ?`, values);
  const recurrence = currentRows[0];
  if (recurrence.recurrence_id && Number(recurrence.recurrence_index) === 1 && futureFields.length) {
    await query(`UPDATE fluxo_entries SET ${futureFields.join(', ')} WHERE recurrence_id = ? AND recurrence_index > 1 AND status = 'pendente' AND user_id = ?`, [...futureValues, recurrence.recurrence_id, user.id]);
  }
  const rows = await query('SELECT e.id, e.type, e.status, e.title, e.description, e.amount, e.entry_date, e.category, e.method, e.notes, e.recurrence_id, e.recurrence_index, r.frequency AS recurrence_frequency, r.end_date AS recurrence_end, r.active AS recurrence_active FROM fluxo_entries e LEFT JOIN fluxo_recurrences r ON r.id = e.recurrence_id WHERE e.id = ? AND e.user_id = ?', [id, user.id]);
  writeJson(res, 200, { entry: serializeEntry(rows[0]) });
}
async function handleCancelRecurrence(req, res, id) {
  const user = userFromRequest(req); if (!user) return writeJson(res, 401, { error: 'Não autenticado.' });
  const result = await query('UPDATE fluxo_recurrences SET active = 0 WHERE id = ? AND user_id = ?', [id, user.id]);
  if (!result.affectedRows) return writeJson(res, 404, { error: 'Recorrência não encontrada.' });
  writeJson(res, 200, { ok: true });
}
async function handleDeleteEntry(req, res, id) {
  const user = userFromRequest(req);
  if (!user) return writeJson(res, 401, { error: 'Não autenticado.' });
  const result = await query('DELETE FROM fluxo_entries WHERE id = ? AND user_id = ?', [id, user.id]);
  if (!result.affectedRows) return writeJson(res, 404, { error: 'Lançamento não encontrado.' });
  writeJson(res, 200, { ok: true });
}
function googleConfigured() { return Boolean(process.env.GOOGLE_CLIENT_ID && process.env.GOOGLE_CLIENT_SECRET); }
function callbackUrl(req) { return `${publicOrigin(req)}/auth/google/callback`; }
async function handleGoogleStart(req, res) {
  if (!googleConfigured()) { writeJson(res, 503, { error: 'Google OAuth ainda não foi configurado.' }); return; }
  const state = randomBytes(32).toString('base64url');
  setCookie(res, 'fluxo_google_oauth_state', state, 600, cookieFlags(req));
  const params = new URLSearchParams({ client_id: process.env.GOOGLE_CLIENT_ID, redirect_uri: callbackUrl(req), response_type: 'code', scope: 'openid email profile', state, access_type: 'offline', prompt: 'select_account' });
  redirect(res, `https://accounts.google.com/o/oauth2/v2/auth?${params}`);
}
async function handleGoogleCallback(req, res, url) {
  const flags = cookieFlags(req); const cookies = parseCookies(req); const state = url.searchParams.get('state') || ''; const savedState = cookies.fluxo_google_oauth_state || '';
  clearCookie(res, 'fluxo_google_oauth_state', flags);
  if (!state || !savedState || state !== savedState) { redirect(res, '/?auth_error=state'); return; }
  if (url.searchParams.get('error')) { redirect(res, '/?auth_error=cancelled'); return; }
  const code = url.searchParams.get('code');
  if (!code || !googleConfigured()) { redirect(res, '/?auth_error=unavailable'); return; }
  try {
    const tokenResponse = await fetch('https://oauth2.googleapis.com/token', { method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, body: new URLSearchParams({ code, client_id: process.env.GOOGLE_CLIENT_ID, client_secret: process.env.GOOGLE_CLIENT_SECRET, redirect_uri: callbackUrl(req), grant_type: 'authorization_code' }) });
    const token = await tokenResponse.json();
    if (!tokenResponse.ok || !token.access_token) throw new Error('token_exchange_failed');
    const userResponse = await fetch('https://openidconnect.googleapis.com/v1/userinfo', { headers: { Authorization: `Bearer ${token.access_token}` } });
    const googleUser = await userResponse.json();
    if (!userResponse.ok || !googleUser.email) throw new Error('userinfo_failed');
    await dbReady;
    const existing = await query('SELECT id, name, email, picture FROM fluxo_users WHERE email = ? LIMIT 1', [googleUser.email.toLowerCase()]);
    const user = existing[0] ? userPayload(existing[0]) : await createUser({ id: googleUser.sub, name: googleUser.name || googleUser.email.split('@')[0], email: googleUser.email, password: randomUUID(), picture: googleUser.picture || '' });
    setCookie(res, 'fluxo_session', signSession(user), 7 * 24 * 60 * 60, flags);
    redirect(res, '/');
  } catch (error) { console.error('Google OAuth callback failed:', error.message); redirect(res, '/?auth_error=exchange'); }
}
function pdfText(value) { return String(value ?? '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[^\x20-\x7E]/g, ''); }
function pdfMoney(value) { return `R$ ${Number(value || 0).toFixed(2).replace('.', ',')}`; }
function makePdf(lines) {
  const pages = []; for (let i = 0; i < lines.length; i += 42) pages.push(lines.slice(i, i + 42)); if (!pages.length) pages.push([]);
  const objects = []; const pageIds = []; const fontId = 3; objects.push('<< /Type /Catalog /Pages 2 0 R >>'); objects.push(''); objects.push('<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>');
  pages.forEach((pageLines) => { const content = ['BT', '/F1 18 Tf', '50 790 Td', '(Fluxo - Relatorio financeiro) Tj', '/F1 10 Tf', '0 -28 Td']; pageLines.forEach((line, lineIndex) => { if (lineIndex > 0) content.push('0 -17 Td'); content.push(`(${pdfText(line).replace(/[\\()]/g, '\\$&')}) Tj`); }); content.push('ET'); const contentId = objects.length + 1; objects.push(`<< /Length ${Buffer.byteLength(content.join('\n'))} >>\nstream\n${content.join('\n')}\nendstream`); const pageId = objects.length + 1; pageIds.push(pageId); objects.push(`<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] /Resources << /Font << /F1 ${fontId} 0 R >> >> /Contents ${contentId} 0 R >>`); });
  objects[1] = `<< /Type /Pages /Kids [${pageIds.map(id => `${id} 0 R`).join(' ')}] /Count ${pageIds.length} >>`; let output = '%PDF-1.4\n'; const offsets = [0]; objects.forEach((object, index) => { offsets[index + 1] = Buffer.byteLength(output); output += `${index + 1} 0 obj\n${object}\nendobj\n`; }); const xref = Buffer.byteLength(output); output += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n${offsets.slice(1).map(offset => `${String(offset).padStart(10, '0')} 00000 n `).join('\n')}\ntrailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF`; return Buffer.from(output, 'binary');
}
async function handleReportPdf(req, res) {
  const user = userFromRequest(req); if (!user) return writeJson(res, 401, { error: 'Não autenticado.' });
  const data = await parseBody(req); const rows = await query('SELECT type, status, title, amount, entry_date FROM fluxo_entries WHERE user_id = ? ORDER BY entry_date DESC, created_at DESC', [user.id]);
  const lines = [`Gerado em: ${pdfText(data.generatedAt || new Date().toLocaleDateString('pt-BR'))}`, '', `Receitas realizadas: ${pdfMoney(data.received)}`, `Despesas realizadas: ${pdfMoney(data.paid)}`, `Resultado financeiro: ${pdfMoney(data.balance)}`, `Valores em aberto: ${pdfMoney(data.open)}`, '', 'Lancamentos'];
  rows.forEach(entry => lines.push(`${pdfText(entry.entry_date)} - ${pdfText(entry.title)} - ${entry.type === 'receber' ? 'Receber' : 'Pagar'} - ${pdfMoney(entry.amount)} - ${pdfText(entry.status)}`));
  const pdf = makePdf(lines); res.statusCode = 200; res.setHeader('Cache-Control', 'no-store'); res.setHeader('Content-Type', 'application/pdf'); res.setHeader('Content-Disposition', 'attachment; filename="relatorio-fluxo.pdf"'); res.setHeader('Content-Length', pdf.length); res.end(pdf);
}
async function handleRequest(req, res) {
  const url = new URL(req.url, `http://${req.headers.host}`); const pathname = url.pathname;
  if (pathname === '/auth/google/start' && req.method === 'GET') return handleGoogleStart(req, res);
  if (pathname === '/auth/google/callback' && req.method === 'GET') return handleGoogleCallback(req, res, url);
  if (pathname === '/auth/status' && req.method === 'GET') { await dbReady; return handleAuthStatus(req, res); }
  if (pathname === '/auth/logout' && (req.method === 'POST' || req.method === 'GET')) { const flags = cookieFlags(req); clearCookie(res, 'fluxo_session', flags); clearCookie(res, 'fluxo_google_session', flags); return writeJson(res, 200, { ok: true }); }
  if (pathname === '/api/auth/register' && req.method === 'POST') { await dbReady; return handleRegister(req, res, await parseBody(req)); }
  if (pathname === '/api/auth/login' && req.method === 'POST') { await dbReady; return handleLogin(req, res, await parseBody(req)); }
  if (pathname === '/api/auth/import-local' && req.method === 'POST') { await dbReady; return handleImportLocal(req, res, await parseBody(req)); }
  if (pathname === '/api/entries' && req.method === 'GET') { await dbReady; return handleEntries(req, res); }
  if (pathname === '/api/entries' && req.method === 'POST') { await dbReady; return handleCreateEntry(req, res, await parseBody(req)); }
  const recurrenceMatch = pathname.match(/^\/api\/recurrences\/([a-f0-9-]{36})$/i);
  if (recurrenceMatch && req.method === 'DELETE') { await dbReady; return handleCancelRecurrence(req, res, recurrenceMatch[1]); }
  const entryMatch = pathname.match(/^\/api\/entries\/([a-f0-9-]{36})$/i);
  if (entryMatch && req.method === 'PATCH') { await dbReady; return handleUpdateEntry(req, res, entryMatch[1], await parseBody(req)); }
  if (entryMatch && req.method === 'DELETE') { await dbReady; return handleDeleteEntry(req, res, entryMatch[1]); }
  if (pathname === '/api/report.pdf' && req.method === 'POST') { await dbReady; return handleReportPdf(req, res); }
  if (pathname === '/manus-routes.json') { res.setHeader('Content-Type', types['.json']); res.end(await readFile(join(root, 'public/manus-routes.json'))); return; }
  const requested = normalize(join(root, pathname === '/' ? 'index.html' : pathname.slice(1))); let file = requested.startsWith(root) ? requested : join(root, 'index.html');
  try { const info = await stat(file); if (!info.isFile()) throw new Error('not file'); } catch { if (appRoutes.has(pathname)) file = join(root, 'index.html'); else { res.statusCode = 404; res.setHeader('Content-Type', 'text/plain; charset=utf-8'); res.end('Not found'); return; } }
  res.setHeader('Content-Type', types[extname(file)] || 'application/octet-stream'); res.end(await readFile(file));
}
createServer((req, res) => handleRequest(req, res).catch(error => { console.error('Request failed:', error.message); if (!res.headersSent) writeJson(res, error.message === 'payload_too_large' ? 413 : 503, { error: 'Serviço temporariamente indisponível.' }); })).listen(port, '0.0.0.0', () => console.log(`Fluxo running on ${port}`));
