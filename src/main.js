const STORAGE_KEY = 'fluxo-lancamentos-v2';
const SESSION_KEY = 'fluxo-sessao-v1';
const CURRENT_USER_KEY = 'fluxo-usuario-v1';
const ACCOUNTS_KEY = 'fluxo-contas-v1';
const today = new Date();
const iso = (offset = 0) => { const d = new Date(today); d.setDate(d.getDate() + offset); return d.toISOString().slice(0, 10); };
const readJson = (key, fallback) => { try { const value = JSON.parse(localStorage.getItem(key) || 'null'); return value ?? fallback; } catch { return fallback; } };
const escapeHTML = value => String(value ?? '').replace(/[&<>"']/g, char => ({ '&':'&amp;', '<':'&lt;', '>':'&gt;', '"':'&quot;', "'":'&#39;' }[char]));
const savedUser = readJson(CURRENT_USER_KEY, null);
let currentUser = savedUser && savedUser.email ? savedUser : null;
let loggedIn = localStorage.getItem(SESSION_KEY) === '1';
const userStorageKey = user => `${STORAGE_KEY}:${encodeURIComponent(String(user?.email || user?.id || 'local').toLowerCase())}`;
function readEntries(user) { return Array.isArray(readJson(userStorageKey(user), [])) ? readJson(userStorageKey(user), []) : []; }
let entries = currentUser ? readEntries(currentUser) : [];
let authMode = 'login';
let page = 'dashboard';
let editingId = null;
let toastTimer;

const money = n => new Intl.NumberFormat('pt-BR', { style: 'currency', currency: 'BRL' }).format(n || 0);
const headerDate = () => new Intl.DateTimeFormat('pt-BR', { weekday:'long', day:'2-digit', month:'long', year:'numeric' }).format(new Date()).toUpperCase();
const monthTitle = () => { const value = new Intl.DateTimeFormat('pt-BR', { month:'long', year:'numeric' }).format(new Date()); return value.charAt(0).toUpperCase() + value.slice(1); };
function setUser(user) {
  currentUser = user ? { id: user.id || user.email, name: user.name || user.email?.split('@')[0] || 'Usuário', email: user.email, picture: user.picture || '' } : null;
  if (currentUser) {
    localStorage.setItem(CURRENT_USER_KEY, JSON.stringify(currentUser));
    entries = readEntries(currentUser);
    const legacy = readJson(STORAGE_KEY, []);
    if (!localStorage.getItem(userStorageKey(currentUser)) && Array.isArray(legacy) && legacy.length && accounts().length <= 1) { entries = legacy; save(); localStorage.removeItem(STORAGE_KEY); }
  } else { entries = []; localStorage.removeItem(CURRENT_USER_KEY); }
}
const userInitials = () => currentUser?.name ? currentUser.name.split(/\s+/).slice(0, 2).map(part => part[0]).join('').toUpperCase() : 'NA';
const dateBR = value => value ? new Date(`${value}T12:00:00`).toLocaleDateString('pt-BR') : '—';
const save = () => currentUser && localStorage.setItem(userStorageKey(currentUser), JSON.stringify(entries));
const isOverdue = e => e.status === 'pendente' && e.date < new Date().toISOString().slice(0, 10);
const statusOf = e => e.status !== 'pendente' ? e.status : isOverdue(e) ? 'vencido' : 'pendente';
const totals = () => {
  const paid = entries.filter(e => e.status === 'pago').reduce((s,e) => s + e.amount, 0);
  const received = entries.filter(e => e.status === 'recebido').reduce((s,e) => s + e.amount, 0);
  const payable = entries.filter(e => e.type === 'pagar' && e.status !== 'pago').reduce((s,e) => s + e.amount, 0);
  const receivable = entries.filter(e => e.type === 'receber' && e.status !== 'recebido').reduce((s,e) => s + e.amount, 0);
  return { paid, received, payable, receivable, balance: received - paid, overdue: entries.filter(e => isOverdue(e)).length, pending: entries.filter(e => e.status === 'pendente').length };
};
const monthSeries = () => {
  const formatter = new Intl.DateTimeFormat('pt-BR', { month: 'short' });
  return Array.from({ length: 6 }, (_, index) => {
    const date = new Date();
    date.setDate(1);
    date.setMonth(date.getMonth() - 5 + index);
    const key = `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}`;
    const monthEntries = entries.filter(entry => String(entry.date || '').slice(0, 7) === key);
    return { label: formatter.format(date).replace('.', ''), received: monthEntries.filter(entry => entry.type === 'receber' && entry.status === 'recebido').reduce((sum, entry) => sum + entry.amount, 0), paid: monthEntries.filter(entry => entry.type === 'pagar' && entry.status === 'pago').reduce((sum, entry) => sum + entry.amount, 0) };
  });
};
const chartPath = (values, max) => values.map((value, index) => `${index ? 'L' : 'M'}${index * 120} ${170 - (value / max) * 130}`).join(' ');

function icon(name) {
  const paths = { grid: '<rect x="3" y="3" width="7" height="7" rx="1"/><rect x="14" y="3" width="7" height="7" rx="1"/><rect x="3" y="14" width="7" height="7" rx="1"/><rect x="14" y="14" width="7" height="7" rx="1"/>', arrow: '<path d="M5 12h14M13 6l6 6-6 6"/>', wallet: '<path d="M4 7V5a2 2 0 0 1 2-2h12v4"/><path d="M4 7h16a1 1 0 0 1 1 1v10a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2V7Z"/><path d="M16 13h3"/>', clock: '<circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2"/>', file: '<path d="M6 3h9l3 3v15H6z"/><path d="M14 3v4h4M9 12h6M9 16h6"/>', plus: '<path d="M12 5v14M5 12h14"/>', trash: '<path d="M4 7h16M10 11v6M14 11v6M6 7l1 13h10l1-13M9 7V4h6v3"/>' };
  return `<svg viewBox="0 0 24 24" aria-hidden="true">${paths[name] || paths.grid}</svg>`;
}
function navItem(key, label, ico) { return `<button class="nav-item ${page === key ? 'active' : ''}" data-page="${key}">${icon(ico)}<span>${label}</span></button>`; }
function loginScreen() {
  const register = authMode === 'register';
  return `<main class="auth-shell"><section class="auth-card"><div class="auth-brand"><div class="brand-mark">F</div><div><strong>fluxo</strong><small>controle financeiro</small></div></div><div class="auth-copy"><span class="pill">● ${register ? 'Crie seu acesso' : 'Acesso seguro'}</span><h1>${register ? 'Comece a organizar' : 'Organize seu dinheiro'}<br><em>${register ? 'com o Fluxo.' : 'com mais clareza.'}</em></h1><p>${register ? 'Crie sua conta e tenha uma visão mais simples das suas contas e do seu saldo.' : 'Entre para acompanhar suas contas a pagar, receber e o saldo do seu negócio.'}</p></div><form id="loginForm" class="auth-form">${register ? '<label>Nome completo<input name="name" required autocomplete="name" placeholder="Como podemos chamar você?" /></label>' : ''}<label>E-mail<input name="email" type="email" required autocomplete="email" placeholder="voce@empresa.com" /></label><label>Senha<input name="password" type="password" required minlength="4" autocomplete="${register ? 'new-password' : 'current-password'}" placeholder="${register ? 'Crie uma senha' : 'Digite sua senha'}" /></label>${register ? '<label>Confirmar senha<input name="confirmPassword" type="password" required minlength="4" autocomplete="new-password" placeholder="Repita sua senha" /></label>' : ''}<button class="primary" type="submit">${register ? 'Criar minha conta' : 'Entrar no Fluxo'}</button><div class="auth-feedback" id="authFeedback" role="status" aria-live="polite"></div><small class="auth-note">${register ? 'Sua conta fica salva apenas neste dispositivo.' : 'Nesta versão econômica, o acesso é salvo apenas neste dispositivo.'}</small><div class="auth-switch">${register ? 'Já tem uma conta?' : 'Ainda não tem uma conta?'} <button type="button" id="toggleAuthMode">${register ? 'Entrar' : 'Criar conta'}</button></div></form></section><div class="auth-art"><div class="auth-orb orb-one"></div><div class="auth-orb orb-two"></div><div class="auth-preview"><span>Saldo total</span><strong>R$ 0,00</strong><small>Comece adicionando seu primeiro lançamento</small></div></div></main>`;
}
function layout(content) {
  const t = totals();
  document.querySelector('#app').innerHTML = `<div class="shell"><aside class="sidebar"><div class="brand"><div class="brand-mark">F</div><div><strong>fluxo</strong><small>controle financeiro</small></div></div><div class="nav-label">MENU PRINCIPAL</div><nav>${navItem('dashboard','Visão geral','grid')}${navItem('lancamentos','Lançamentos','arrow')}${navItem('historico','Histórico','clock')}${navItem('relatorios','Relatórios','file')}</nav><div class="sidebar-bottom"><div class="mini-card"><span class="mini-icon">${icon('wallet')}</span><div><small>Saldo realizado</small><strong>${money(t.balance)}</strong></div></div><p>Seus dados ficam salvos neste dispositivo.</p></div></aside><main class="main"><header class="topbar"><button class="mobile-menu" data-action="menu">☰</button><div><p class="eyebrow">${headerDate()}</p><h1>${page === 'dashboard' ? 'Visão geral' : page === 'lancamentos' ? 'Lançamentos' : page === 'historico' ? 'Histórico financeiro' : 'Relatórios'}</h1></div><div class="top-actions"><button class="icon-button" title="Notificações">○</button><button class="avatar" data-action="logout" title="Sair">${userInitials()}</button></div></header>${content}</main></div><div id="toast" class="toast"></div>`;
  document.querySelectorAll('[data-page]').forEach(b => b.onclick = () => { page = b.dataset.page; render(); });
  document.querySelectorAll('[data-action]').forEach(b => b.onclick = () => actions(b.dataset.action));
}
function metric(label, value, tone, note, iconName) { return `<div class="metric-card"><div class="metric-top"><span>${label}</span><span class="metric-icon ${tone}">${icon(iconName)}</span></div><strong>${value}</strong><small class="${tone}">${note}</small></div>`; }
function dashboard() {
  const t = totals();
  const recent = [...entries].sort((a,b) => b.date.localeCompare(a.date)).slice(0, 5);
  const max = Math.max(t.received, t.paid, 1);
  const series = monthSeries();
  const chartMax = Math.max(...series.flatMap(item => [item.received, item.paid]), 1);
  const receivedPath = chartPath(series.map(item => item.received), chartMax);
  const paidPath = chartPath(series.map(item => item.paid), chartMax);
  const labels = series.map(item => `<span>${item.label}</span>`).join('');
  return `<section class="welcome"><div><span class="pill">● Tudo em ordem</span><h2>Seu dinheiro, <em>sob controle.</em></h2><p>Acompanhe o fluxo financeiro do seu negócio de forma simples e clara.</p></div><button class="primary" data-action="new">${icon('plus')} Novo lançamento</button></section><section class="metrics">${metric('Saldo total', money(t.balance), 'blue', '↑ 8,4% este mês', 'wallet')}${metric('A receber', money(t.receivable), 'green', `${entries.filter(e=>e.type==='receber'&&e.status==='pendente').length} lançamentos pendentes`, 'arrow')}${metric('A pagar', money(t.payable), 'orange', `${entries.filter(e=>e.type==='pagar'&&e.status==='pendente').length} lançamentos pendentes`, 'arrow')}${metric('Vencidos', String(t.overdue).padStart(2,'0'), 'red', 'Requer atenção', 'clock')}</section><section class="dashboard-grid"><div class="panel chart-panel"><div class="panel-head"><div><h3>Fluxo de caixa</h3><p>Entradas e saídas nos últimos 6 meses</p></div><select><option>Últimos 6 meses</option></select></div><div class="chart"><div class="y-labels"><span>R$ 8k</span><span>R$ 6k</span><span>R$ 4k</span><span>R$ 2k</span><span>R$ 0</span></div><div class="chart-area"><div class="grid-lines"><i></i><i></i><i></i><i></i><i></i></div><svg viewBox="0 0 600 200" preserveAspectRatio="none" class="line-chart"><path class="line-green" d="${receivedPath}"/><path class="line-blue" d="${paidPath}"/></svg><div class="x-labels">${labels}</div></div></div><div class="legend"><span><i class="dot green"></i>Entradas</span><span><i class="dot blue"></i>Saídas</span></div></div><div class="panel status-panel"><div class="panel-head"><div><h3>Resumo do mês</h3><p>${monthTitle()}</p></div><span class="more">•••</span></div><div class="donut-wrap"><div class="donut" style="--green:${Math.round((t.received/max)*100)}%;--blue:${Math.round((t.paid/max)*100)}%"><div><strong>${money(t.received + t.paid)}</strong><small>movimentado</small></div></div></div><div class="status-list"><div><span><i class="dot green"></i>Receitas realizadas</span><strong>${money(t.received)}</strong></div><div><span><i class="dot blue"></i>Despesas pagas</span><strong>${money(t.paid)}</strong></div><div><span><i class="dot orange"></i>Em aberto</span><strong>${money(t.receivable + t.payable)}</strong></div></div></div></section><section class="panel recent-panel"><div class="panel-head"><div><h3>Movimentações recentes</h3><p>Seus últimos lançamentos</p></div><button class="link-button" data-page="historico">Ver histórico ${icon('arrow')}</button></div>${table(recent, true)}</section>`;
}
function badge(e) { const s = statusOf(e); const label = { pago:'Pago', recebido:'Recebido', pendente:'Pendente', vencido:'Vencido' }[s]; return `<span class="badge ${s}"><i></i>${label}</span>`; }
function table(rows, compact=false) {
  if (!rows.length) return `<div class="empty">Nenhum lançamento encontrado.</div>`;
  return `<div class="table-wrap"><table><thead><tr><th>Descrição</th><th>Tipo</th><th>Vencimento</th><th>Valor</th><th>Status</th><th>Ações</th></tr></thead><tbody>${rows.map(e=>{ const type=e.type==='receber'?'receber':'pagar'; const title=escapeHTML(e.title); const description=escapeHTML(e.description || e.category); const id=escapeHTML(e.id); return `<tr><td><div class="entry-name"><span class="entry-avatar ${type}">${type==='receber'?'↗':'↘'}</span><div><strong>${title}</strong><small>${description}</small></div></div></td><td><span class="type ${type}">${type==='receber'?'Entrada':'Saída'}</span></td><td>${dateBR(e.date)}</td><td class="amount ${type}">${type==='receber'?'+':'-'} ${money(e.amount)}</td><td>${badge(e)}</td><td><div class="row-actions"><button class="row-menu" title="Editar" data-action="edit" data-id="${id}">Editar</button><button class="row-menu action-main" title="${type==='receber'?'Marcar como recebido':'Marcar como pago'}" data-action="toggle" data-id="${id}">${e.status==='pendente'?(type==='receber'?'Receber':'Pagar'):'Concluído'}</button><button class="row-menu danger" type="button" aria-label="Excluir lançamento" title="Excluir lançamento" data-action="delete" data-id="${id}">${icon('trash')}</button></div></td></tr>`; }).join('')}</tbody></table></div>`;
}
function entriesPage(kind='all') { const filtered = entries.filter(e => kind === 'all' ? true : e.type === kind); return `<section class="page-tools"><div><p class="subhead">GERENCIE SUAS MOVIMENTAÇÕES</p><h2>${kind === 'all' ? 'Todos os lançamentos' : kind === 'pagar' ? 'Contas a pagar' : 'Contas a receber'}</h2></div><button class="primary" data-action="new" data-kind="${kind === 'all'?'pagar':kind}">${icon('plus')} Novo lançamento</button></section><div class="filters"><div class="search">⌕<input id="search" placeholder="Buscar por nome ou descrição..." /></div><select id="statusFilter"><option value="all">Todos os status</option><option value="pendente">Pendentes</option><option value="pago">Pagos</option><option value="recebido">Recebidos</option><option value="vencido">Vencidos</option></select><select id="typeFilter"><option value="all">Todos os tipos</option><option value="receber">Entradas</option><option value="pagar">Saídas</option></select></div><section class="panel listing-panel" id="listing">${table(filtered)}</section>`; }
function historyPage() { return entriesPage('all').replace('Todos os lançamentos','Histórico financeiro').replace('GERENCIE SUAS MOVIMENTAÇÕES','TODAS AS MOVIMENTAÇÕES'); }
function reportsPage() { const t=totals(); const series=monthSeries(); const reportMax=Math.max(...series.flatMap(item => [item.received, item.paid]), 1); const bars=series.map(item => `<div class="bar-group"><i style="height:${Math.round((item.received/reportMax)*100)}%"></i><i style="height:${Math.round((item.paid/reportMax)*100)}%"></i><span>${item.label}</span></div>`).join(''); return `<section class="page-tools"><div><p class="subhead">ANÁLISE FINANCEIRA</p><h2>Relatórios</h2><p class="muted">Uma visão clara para decisões melhores.</p></div><button class="secondary" data-action="print">⇩ Exportar PDF</button></section><div class="report-cards">${metric('Receitas realizadas',money(t.received),'green','No período atual','arrow')}${metric('Despesas realizadas',money(t.paid),'blue','No período atual','arrow')}${metric('Resultado financeiro',money(t.balance),t.balance>=0?'green':'red','Saldo líquido','wallet')}</div><section class="panel report-panel"><div class="panel-head"><div><h3>Comparativo mensal</h3><p>Receitas, despesas e resultado</p></div><select><option>${new Date().getFullYear()}</option></select></div><div class="bars">${bars}</div><div class="legend"><span><i class="dot green"></i>Receitas</span><span><i class="dot blue"></i>Despesas</span></div></section>`; }
function form(kind='pagar', id=null) {
  const e = id ? entries.find(x=>x.id===id) : {type:kind,status:'pendente',title:'',description:'',amount:'',date:iso(7),category:'Operacional',method:'Pix',notes:''};
  editingId=id;
  const selected = value => e.category === value ? ' selected' : '';
  const methodSelected = value => e.method === value ? ' selected' : '';
  return `<div class="modal-backdrop"><form class="modal" id="entryForm"><button type="button" class="modal-close" data-action="close">×</button><span class="subhead">${id?'EDITAR':'NOVO'} LANÇAMENTO</span><h2>${e.type==='pagar'?'Conta a pagar':'Conta a receber'}</h2><div class="segmented"><button type="button" class="${e.type==='pagar'?'selected':''}" data-form-type="pagar">Saída / pagar</button><button type="button" class="${e.type==='receber'?'selected':''}" data-form-type="receber">Entrada / receber</button></div><label>Nome ou origem<input name="title" required value="${escapeHTML(e.title)}" placeholder="Ex.: Fornecedor ou cliente" /></label><label>Descrição<input name="description" value="${escapeHTML(e.description)}" placeholder="Do que se trata?" /></label><div class="form-grid"><label>Valor (R$)<input name="amount" required type="text" inputmode="decimal" value="${escapeHTML(e.amount)}" placeholder="0,00" /></label><label>Data<input name="date" required type="date" value="${escapeHTML(e.date)}" /></label></div><div class="form-grid"><label>Categoria<select name="category"><option${selected('Operacional')}>Operacional</option><option${selected('Serviços')}>Serviços</option><option${selected('Marketing')}>Marketing</option><option${selected('Pessoal')}>Pessoal</option></select></label><label>Forma de pagamento<select name="method"><option${methodSelected('Pix')}>Pix</option><option${methodSelected('Cartão')}>Cartão</option><option${methodSelected('Transferência')}>Transferência</option><option${methodSelected('Boleto')}>Boleto</option></select></label></div><label>Observações <span class="optional">Opcional</span><textarea name="notes" rows="2">${escapeHTML(e.notes||'')}</textarea></label><div class="modal-actions"><button type="button" class="secondary" data-action="close">Cancelar</button><button class="primary" type="submit">${id?'Salvar alterações':'Adicionar lançamento'}</button></div></form></div>`;
}
function parseAmount(value) {
  const raw = String(value ?? '').trim().replace(/\s/g, '');
  if (!raw) return NaN;
  const comma = raw.lastIndexOf(','), dot = raw.lastIndexOf('.');
  let normalized = raw;
  if (comma > -1 && dot > -1) normalized = comma > dot ? raw.replace(/\./g, '').replace(',', '.') : raw.replace(/,/g, '');
  else if (comma > -1) normalized = raw.replace(/\./g, '').replace(',', '.');
  else if ((raw.match(/\./g) || []).length > 1) normalized = raw.replace(/\./g, '');
  return Number(normalized);
}
async function boot() {
  try {
    const response = await fetch('/auth/status', { credentials: 'same-origin' });
    const session = await response.json();
    if (session.authenticated) { loggedIn = true; setUser(session.user); localStorage.setItem(SESSION_KEY, '1'); }
    else if (loggedIn && !currentUser) { const list = accounts(); if (list.length === 1) setUser(list[0]); else { loggedIn = false; localStorage.removeItem(SESSION_KEY); } }
  } catch { if (loggedIn && !currentUser) { const list = accounts(); if (list.length === 1) setUser(list[0]); else { loggedIn = false; localStorage.removeItem(SESSION_KEY); } } }
  render();
}
async function hashPassword(value) { const data = new TextEncoder().encode(value); const digest = await crypto.subtle.digest('SHA-256', data); return [...new Uint8Array(digest)].map(byte => byte.toString(16).padStart(2, '0')).join(''); }
function accounts() { const list = readJson(ACCOUNTS_KEY, []); return Array.isArray(list) ? list : []; }
function showAuthFeedback(message) { const feedback = document.querySelector('#authFeedback'); if (feedback) { feedback.textContent = message; feedback.classList.add('show'); } }
async function submitAuth(event) {
  event.preventDefault();
  const data = Object.fromEntries(new FormData(event.currentTarget));
  const email = String(data.email || '').trim().toLowerCase();
  const list = accounts();
  if (authMode === 'register') {
    if (data.password !== data.confirmPassword) return showAuthFeedback('As senhas não conferem.');
    if (list.some(account => account.email === email)) return showAuthFeedback('Este e-mail já possui uma conta neste dispositivo.');
    const account = { id: crypto.randomUUID(), name: String(data.name || '').trim(), email, passwordHash: await hashPassword(data.password) };
    localStorage.setItem(ACCOUNTS_KEY, JSON.stringify([...list, account]));
    setUser(account); loggedIn = true; localStorage.setItem(SESSION_KEY, '1'); render(); return;
  }
  const account = list.find(item => item.email === email);
  if (!account || account.passwordHash !== await hashPassword(data.password)) return showAuthFeedback('E-mail ou senha incorretos.');
  setUser(account); loggedIn = true; localStorage.setItem(SESSION_KEY, '1'); render();
}
function bindAuth() { document.querySelector('#loginForm').onsubmit = submitAuth; document.querySelector('#toggleAuthMode').onclick = () => { authMode = authMode === 'login' ? 'register' : 'login'; render(); }; }

function render() { if (!loggedIn) { document.querySelector('#app').innerHTML = loginScreen(); bindAuth(); return; } const content = page==='dashboard' ? dashboard() : page==='historico' ? historyPage() : page==='relatorios' ? reportsPage() : entriesPage(page==='lancamentos'?'all':page); layout(content); bindPage(); }
async function exportReportPdf(button) { const original = button.textContent; button.disabled = true; button.textContent = 'Gerando PDF...'; const t = totals(); try { const response = await fetch('/api/report.pdf', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ generatedAt: new Date().toLocaleDateString('pt-BR'), received: t.received, paid: t.paid, balance: t.balance, open: t.receivable + t.payable, entries: entries.map(e => ({ date: dateBR(e.date), title: e.title, type: e.type, amount: e.amount, status: statusOf(e) })) }) }); if (!response.ok) throw new Error('pdf'); const blob = await response.blob(); const url = URL.createObjectURL(blob); const link = document.createElement('a'); link.href = url; link.download = 'relatorio-fluxo.pdf'; document.body.appendChild(link); link.click(); link.remove(); setTimeout(() => URL.revokeObjectURL(url), 1000); toast('PDF baixado com sucesso'); } catch { toast('Não foi possível gerar o PDF. Tente novamente.'); } finally { button.disabled = false; button.textContent = original; } }
function bindPage() { document.querySelectorAll('[data-page]').forEach(b => b.onclick = () => { page=b.dataset.page; render(); }); document.querySelectorAll('[data-action="new"]').forEach(b => b.onclick=()=>openForm(b.dataset.kind||'pagar')); document.querySelectorAll('[data-action="edit"]').forEach(b => b.onclick=()=>openForm(entries.find(e=>e.id===b.dataset.id)?.type, b.dataset.id)); document.querySelectorAll('[data-action="toggle"]').forEach(b=>b.onclick=()=>toggleEntry(b.dataset.id)); document.querySelectorAll('[data-action="delete"]').forEach(b=>b.onclick=()=>deleteEntry(b.dataset.id)); document.querySelectorAll('[data-action="print"]').forEach(b=>b.onclick=()=>exportReportPdf(b)); const search=document.querySelector('#search'); if(search) { const run=()=>filterRows(); search.oninput=run; document.querySelector('#statusFilter').onchange=run; document.querySelector('#typeFilter').onchange=run; } }
function filterRows(){ const q=document.querySelector('#search').value.toLowerCase(); const s=document.querySelector('#statusFilter').value; const t=document.querySelector('#typeFilter').value; const rows=entries.filter(e=>(!q||`${e.title} ${e.description}`.toLowerCase().includes(q))&&(s==='all'||statusOf(e)===s)&&(t==='all'||e.type===t)); document.querySelector('#listing').innerHTML=table(rows); bindPage(); }
function openForm(kind='pagar',id=null){ document.body.insertAdjacentHTML('beforeend',form(kind,id)); const modal=document.querySelector('.modal-backdrop'); let current=kind; document.querySelectorAll('[data-form-type]').forEach(b=>b.onclick=()=>{current=b.dataset.formType;document.querySelectorAll('[data-form-type]').forEach(x=>x.classList.toggle('selected',x===b));document.querySelector('.modal h2').textContent=current==='pagar'?'Conta a pagar':'Conta a receber';}); document.querySelectorAll('[data-action="close"]').forEach(b=>b.onclick=()=>modal.remove()); document.querySelector('#entryForm').onsubmit=(ev)=>{ev.preventDefault();const data=Object.fromEntries(new FormData(ev.currentTarget));const amount=parseAmount(data.amount);if(!Number.isFinite(amount)||amount<=0){toast('Informe um valor válido.');return;}const payload={...data,type:current,amount,status:id?(entries.find(e=>e.id===id)?.status||'pendente'):'pendente'}; if(id) entries=entries.map(e=>e.id===id?{...e,...payload}:e); else entries.unshift({id:crypto.randomUUID(),...payload}); save();modal.remove();render();toast(id?'Lançamento atualizado':'Lançamento adicionado');}; }
function toggleEntry(id){ const entry=entries.find(e=>e.id===id); if(!entry)return; entry.status=entry.type==='receber'?'recebido':'pago'; save(); render(); toast(entry.type==='receber'?'Recebimento marcado como recebido':'Conta marcada como paga'); }
function deleteEntry(id){ const entry=entries.find(e=>e.id===id); if(!entry || !window.confirm(`Excluir "${entry.title}"? Esta ação não pode ser desfeita.`))return; entries=entries.filter(e=>e.id!==id); save(); render(); toast('Lançamento excluído'); }
function actions(action){ if(action==='new') openForm('pagar'); if(action==='menu') document.querySelector('.sidebar').classList.toggle('open'); if(action==='close') document.querySelector('.modal-backdrop')?.remove(); if(action==='logout'){ fetch('/auth/logout',{method:'POST',credentials:'same-origin'}).finally(()=>{ loggedIn=false; setUser(null); localStorage.removeItem(SESSION_KEY); render(); }); } }
function toast(message){ clearTimeout(toastTimer); const el=document.querySelector('#toast'); if(!el)return; el.textContent=message;el.classList.add('show');toastTimer=setTimeout(()=>el.classList.remove('show'),2500); }
boot();
