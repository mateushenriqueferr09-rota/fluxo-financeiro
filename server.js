import { createServer } from 'node:http';
import { readFile, stat } from 'node:fs/promises';
import { extname, join, normalize } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createHmac, randomBytes, timingSafeEqual } from 'node:crypto';

const root = fileURLToPath(new URL('.', import.meta.url));
const port = Number(process.env.PORT || 3000);
const types = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.json': 'application/json; charset=utf-8', '.svg': 'image/svg+xml' };
const appRoutes = new Set(['/', '/lancamentos', '/historico', '/relatorios']);
const sessionSecret = process.env.SESSION_SECRET || randomBytes(32).toString('hex');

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
  const value = parseCookies(req).fluxo_google_session || '';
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
  const flags = cookieFlags(req);
  const cookies = parseCookies(req);
  const state = url.searchParams.get('state') || '';
  const savedState = cookies.fluxo_google_oauth_state || '';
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
    const user = { id: googleUser.sub, name: googleUser.name || googleUser.email.split('@')[0], email: googleUser.email, picture: googleUser.picture || '' };
    setCookie(res, 'fluxo_google_session', signSession(user), 7 * 24 * 60 * 60, flags);
    redirect(res, '/');
  } catch (error) {
    console.error('Google OAuth callback failed:', error.message);
    redirect(res, '/?auth_error=exchange');
  }
}
function handleAuthStatus(req, res) { const user = readSession(req); writeJson(res, 200, { authenticated: Boolean(user), user: user ? { name: user.name, email: user.email, picture: user.picture } : null }); }
function handleLogout(req, res) { clearCookie(res, 'fluxo_google_session', cookieFlags(req)); writeJson(res, 200, { ok: true }); }
function pdfText(value) { return String(value ?? '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[^\x20-\x7E]/g, ''); }
function pdfMoney(value) { return `R$ ${Number(value || 0).toFixed(2).replace('.', ',')}`; }
function makePdf(lines) {
  const pages = [];
  for (let i = 0; i < lines.length; i += 42) pages.push(lines.slice(i, i + 42));
  if (!pages.length) pages.push([]);
  const objects = [];
  const pageIds = [];
  const fontId = 3;
  objects.push('<< /Type /Catalog /Pages 2 0 R >>');
  objects.push('');
  objects.push('<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>');
  pages.forEach((pageLines, index) => {
    const content = ['BT', '/F1 18 Tf', '50 790 Td', '(Fluxo - Relatorio financeiro) Tj', '/F1 10 Tf', '0 -28 Td'];
    pageLines.forEach((line, lineIndex) => { if (lineIndex > 0) content.push('0 -17 Td'); content.push(`(${pdfText(line).replace(/[\\()]/g, '\\$&')}) Tj`); });
    content.push('ET');
    const contentId = objects.length + 1;
    objects.push(`<< /Length ${Buffer.byteLength(content.join('\n'))} >>\nstream\n${content.join('\n')}\nendstream`);
    const pageId = objects.length + 1;
    pageIds.push(pageId);
    objects.push(`<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] /Resources << /Font << /F1 ${fontId} 0 R >> >> /Contents ${contentId} 0 R >>`);
  });
  objects[1] = `<< /Type /Pages /Kids [${pageIds.map(id => `${id} 0 R`).join(' ')}] /Count ${pageIds.length} >>`;
  let output = '%PDF-1.4\n';
  const offsets = [0];
  objects.forEach((object, index) => { offsets[index + 1] = Buffer.byteLength(output); output += `${index + 1} 0 obj\n${object}\nendobj\n`; });
  const xref = Buffer.byteLength(output);
  output += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n${offsets.slice(1).map(offset => `${String(offset).padStart(10, '0')} 00000 n `).join('\n')}\ntrailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF`;
  return Buffer.from(output, 'binary');
}
async function handleReportPdf(req, res) {
  let raw = '';
  for await (const chunk of req) { raw += chunk; if (raw.length > 1_000_000) { writeJson(res, 413, { error: 'Relatorio muito grande.' }); return; } }
  try {
    const data = JSON.parse(raw || '{}');
    const lines = [`Gerado em: ${pdfText(data.generatedAt || new Date().toLocaleDateString('pt-BR'))}`, '', `Receitas realizadas: ${pdfMoney(data.received)}`, `Despesas realizadas: ${pdfMoney(data.paid)}`, `Resultado financeiro: ${pdfMoney(data.balance)}`, `Valores em aberto: ${pdfMoney(data.open)}`, '', 'Lancamentos'];
    (Array.isArray(data.entries) ? data.entries : []).forEach(entry => lines.push(`${pdfText(entry.date)} - ${pdfText(entry.title)} - ${entry.type === 'receber' ? 'Receber' : 'Pagar'} - ${pdfMoney(entry.amount)} - ${pdfText(entry.status)}`));
    const pdf = makePdf(lines);
    res.statusCode = 200; res.setHeader('Cache-Control', 'no-store'); res.setHeader('Content-Type', 'application/pdf'); res.setHeader('Content-Disposition', 'attachment; filename="relatorio-fluxo.pdf"'); res.setHeader('Content-Length', pdf.length); res.end(pdf);
  } catch { writeJson(res, 400, { error: 'Nao foi possivel gerar o PDF.' }); }
}

createServer(async (req, res) => {
  const url = new URL(req.url, `http://${req.headers.host}`);
  const pathname = url.pathname;
  if (pathname === '/auth/google/start' && req.method === 'GET') return handleGoogleStart(req, res);
  if (pathname === '/auth/google/callback' && req.method === 'GET') return handleGoogleCallback(req, res, url);
  if (pathname === '/auth/status' && req.method === 'GET') return handleAuthStatus(req, res);
  if (pathname === '/auth/logout' && (req.method === 'POST' || req.method === 'GET')) return handleLogout(req, res);
  if (pathname === '/api/report.pdf' && req.method === 'POST') return handleReportPdf(req, res);
  if (pathname === '/manus-routes.json') { res.setHeader('Content-Type', types['.json']); res.end(await readFile(join(root, 'public/manus-routes.json'))); return; }
  const requested = normalize(join(root, pathname === '/' ? 'index.html' : pathname.slice(1)));
  let file = requested.startsWith(root) ? requested : join(root, 'index.html');
  try { const info = await stat(file); if (!info.isFile()) throw new Error('not file'); } catch {
    if (appRoutes.has(pathname)) file = join(root, 'index.html');
    else { res.statusCode = 404; res.setHeader('Content-Type', 'text/plain; charset=utf-8'); res.end('Not found'); return; }
  }
  res.setHeader('Content-Type', types[extname(file)] || 'application/octet-stream');
  res.end(await readFile(file));
}).listen(port, '0.0.0.0', () => console.log(`Fluxo running on ${port}`));
