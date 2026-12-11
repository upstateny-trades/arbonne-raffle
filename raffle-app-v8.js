import { createClient } from 'https://esm.sh/@supabase/supabase-js@2';

const config = window.APP_CONFIG || {};
const inviteEmailEnabled = true; // Production endpoint checks each signed-in admin.
const demoMode = Boolean(config.demoMode);
const configured = Boolean(config.supabaseUrl && config.supabaseAnonKey && !config.supabaseUrl.includes('YOUR_') && !config.supabaseAnonKey.includes('YOUR_'));
const supabase = configured ? createClient(config.supabaseUrl, config.supabaseAnonKey, {auth:{detectSessionInUrl:false}}) : null;
let currentUser = null;
let raffleRole = null;
let inviteAdmin = false;
let accounts = [];
let setupRequested = new URLSearchParams(location.search).get('setup') === '1';
let setupSession = false;
let requestingAccess = false;

const isOwner = () => raffleRole === 'owner';
const canInvite = () => inviteAdmin && (isOwner() || raffleRole === 'member');
let leads = [];
let boxes = [];
let team = [];
let currentPage = 'overview';
let toastTimer;
let duplicateWarningKey = '';
let inviteLead = null;

const SITE_URL = config.siteUrl || (location.origin + location.pathname.replace(/[^/]*$/, ''));
const ENTRY_URL = SITE_URL + 'enter.html';

const $ = (id) => document.getElementById(id);
const escapeHtml = (value = '') => String(value).replace(/[&<>"']/g, (c) => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const digits = (value = '') => String(value).replace(/\D/g, '');
const formatDate = (date) => {
  if (!date) return '—';
  const d = new Date(`${date}T12:00:00`);
  return Number.isNaN(d.getTime()) ? date : d.toLocaleDateString(undefined, {month:'short', day:'numeric', year:'numeric'});
};
const formatDT = (iso) => iso ? new Date(iso).toLocaleDateString(undefined, {month:'short', day:'numeric'}) : '—';
const interestLabels = {not_set:'Not set', very_interested:'Very interested', interested:'Interested', follow_up:'Follow up', not_interested:'Not interested'};
const typeLabels = {customer:'Potential customer', team:'Potential team member', unsure:'Not sure yet'};
const todayISO = () => new Date().toISOString().slice(0,10);

function showToast(message, isError = false) {
  const toast = $('toast');
  toast.textContent = message;
  toast.classList.toggle('error', isError);
  toast.classList.add('show');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => toast.classList.remove('show'), 3200);
}
function setLoginError(message) { $('loginError').textContent = message || ''; }
function setFormError(id, message) { $(id).textContent = message || ''; }
function openModal(id) { $(id).classList.remove('hidden'); document.body.style.overflow = 'hidden'; }
function closeModal(id) { $(id).classList.add('hidden'); if (document.querySelectorAll('.modal-backdrop:not(.hidden)').length === 0) document.body.style.overflow = ''; }
function initials(name = '') { return name.trim().split(/\s+/).slice(0,2).map(s => s[0] || '').join('').toUpperCase() || '•'; }
function getBox(id) { return boxes.find(b => b.id === id); }
function boxIsActive(box) { const today = todayISO(); return box.start_date <= today && (!box.end_date || box.end_date >= today); }
function copyText(text, msg) { navigator.clipboard.writeText(text).then(() => showToast(msg || 'Copied.'), () => showToast('Copy failed - long-press to copy.', true)); }

function showLogin() {
  setMenuOpen(false);
  const inSetup = setupSession || setupRequested;
  $('openAccessRequest').classList.toggle('hidden', Boolean(inSetup || requestingAccess || !configured));
  $('accessRequestForm').classList.toggle('hidden', Boolean(inSetup || !requestingAccess));
  $('loginForm').classList.toggle('hidden', Boolean(inSetup || requestingAccess));
  $('setupForm').classList.toggle('hidden', !setupSession && !setupRequested);
  $('loginTitle').textContent = setupSession || setupRequested ? 'You’re invited.' : 'Welcome back.';
  $('loginScreen').classList.remove('hidden');
  $('appShell').classList.add('hidden');
  if (!configured) {
    setLoginError('Website setup is not finished yet. Add your Supabase URL and anon key in config.js, then refresh.');
    $('loginForm').querySelector('button[type="submit"]').disabled = true;
  }
}
function showApp() {
  document.querySelectorAll('[data-owner-only]').forEach(el => el.classList.toggle('hidden', !isOwner()));
  document.querySelector('[data-page=team]').classList.toggle('hidden', !(isOwner() || canInvite()));
  const label = isOwner() ? 'Admin' : (team[0]?.name || 'Teammate');
  $('accountAvatar').textContent = initials(label);
  $('accountName').textContent = label;
  $('accountRole').textContent = isOwner() ? 'Owner account' : canInvite() ? 'Invite admin' : 'Team account';
  $('loginScreen').classList.add('hidden');
  $('appShell').classList.remove('hidden');
  $('todayLabel').textContent = new Date().toLocaleDateString(undefined, {weekday:'short', month:'short', day:'numeric'});
  $('navLeadCount').textContent = leads.length;
  renderAll();
}

async function loadData() {
  const sessionVersion = sessionLoad;
  const [boxResult, leadResult, teamResult, accountResult] = await Promise.all([
    supabase.from('raffle_boxes').select('*').order('start_date', {ascending:false}),
    supabase.from('leads').select('*, raffle_boxes(box_number, location), team_members(name)').order('created_at', {ascending:false}),
    supabase.from('team_members').select('*').order('name'),
    isOwner() ? supabase.rpc('raffle_accounts') : Promise.resolve({data:[]})
  ]);
  if (sessionVersion !== sessionLoad) return;
  if (boxResult.error) throw boxResult.error;
  if (leadResult.error) throw leadResult.error;
  if (teamResult.error) throw teamResult.error;
  if (accountResult.error) throw accountResult.error;
  accounts = accountResult.data || [];
  boxes = boxResult.data || [];
  leads = leadResult.data || [];
  team = teamResult.data || [];
  $('navLeadCount').textContent = leads.length;
}
const mobileMenu = $('mobileMenuButton');
const sidebar = document.querySelector('.sidebar');
const mobileViewport = matchMedia('(max-width: 1024px)');
function setMenuOpen(open, restoreFocus = false) {
  const isOpen = open && mobileViewport.matches;
  sidebar.classList.toggle('open', isOpen);
  mobileMenu.setAttribute('aria-expanded', String(isOpen));
  mobileMenu.setAttribute('aria-label', isOpen ? 'Close menu' : 'Open menu');
  mobileMenu.textContent = isOpen ? '×' : '☰';
  if (!isOpen && restoreFocus && mobileViewport.matches) mobileMenu.focus();
}

function setPage(page) {
  if (sidebar.classList.contains('open')) setMenuOpen(false, true);
  if (page === 'team' && !(isOwner() || canInvite())) page = 'overview';
  if (page !== 'team') clearInviteResult();
  currentPage = page;
  const titles = {overview:'Overview', leads:'All leads', boxes:'Raffle boxes', parties:'Parties', team:'Team', settings:'Settings'};
  Object.keys(titles).forEach(key => $(`${key}Page`).classList.toggle('hidden', key !== page));
  document.querySelectorAll('.nav-item').forEach(btn => btn.classList.toggle('active', btn.dataset.page === page));
  $('pageTitle').textContent = titles[page];
  $('breadcrumb').textContent = `WORKSPACE / ${titles[page].toUpperCase()}`;
  if (page === 'leads') renderLeads();
  if (page === 'boxes') renderBoxes();
  if (page === 'parties') renderParties();
  if (page === 'team') renderTeam();
  if (page === 'settings') { if (isOwner()) refreshPdfStatus(); $('entryLinkInput').value = ENTRY_URL; void loadAccessRequests(); }
}

function renderAll() {
  $('statTotal').textContent = leads.length;
  $('statToCall').textContent = leads.filter(l => !l.called).length;
  $('statInterested').textContent = leads.filter(l => ['very_interested','interested'].includes(l.interest_status)).length;
  $('statBoxes').textContent = boxes.filter(boxIsActive).length;
  renderRecentLeads();
  renderSecondTouch();
  renderOverviewBoxes();
  populateBoxSelects();
  populateTeamSelects();
  renderLeads();
  renderBoxes();
  renderParties();
  renderTeam();
}
function personCell(lead) {
  const teamName = lead.team_members ? lead.team_members.name : '';
  const sub = [typeLabels[lead.lead_type] || 'Lead', teamName ? `via ${teamName}` : '', lead.source === 'qr' ? 'QR entry' : ''].filter(Boolean).join(' · ');
  return `<div class="person-cell"><div class="person-avatar">${escapeHtml(initials(lead.full_name))}</div><div><div class="person-name">${escapeHtml(lead.full_name)}${lead.is_winner ? '<span class="winner-crown" title="Raffle winner">♛</span>' : ''}</div><div class="person-sub">${escapeHtml(sub)}</div></div></div>`;
}
function contactCell(lead) {
  const smsHref = `sms:${escapeHtml(lead.phone)}`;
  return `<a class="phone-link" href="tel:${escapeHtml(lead.phone)}">${escapeHtml(lead.phone)}</a><a class="sms-link" href="${smsHref}">TEXT</a><div class="person-sub">${lead.email ? escapeHtml(lead.email) : 'No email added'}</div>`;
}
function renderRecentLeads() {
  const recent = leads.slice(0,5);
  $('recentLeadsBody').innerHTML = recent.map(lead => `
    <tr><td>${personCell(lead)}</td>
    <td><a class="phone-link" href="tel:${escapeHtml(lead.phone)}">${escapeHtml(lead.phone)}</a></td>
    <td>${escapeHtml(lead.raffle_boxes ? `#${lead.raffle_boxes.box_number} ${lead.raffle_boxes.location}` : '—')}</td>
    <td>${formatDate(lead.collected_at)}</td><td>${interestPill(lead.interest_status)}</td><td><button class="row-action" data-action="edit-lead" data-id="${lead.id}" aria-label="Edit lead">···</button></td></tr>`).join('');
  $('recentEmpty').classList.toggle('hidden', recent.length > 0);
  $('recentLeadsBody').closest('.table-wrap').classList.toggle('hidden', recent.length === 0);
}
function interestPill(status) {
  const color = status === 'very_interested' ? 'very_interested' : status;
  return `<span class="person-sub interest-text ${escapeHtml(color || '')}">${escapeHtml(interestLabels[status] || 'Not set')}</span>`;
}
function renderOverviewBoxes() {
  const active = boxes.filter(boxIsActive).slice(0,4);
  $('overviewBoxes').innerHTML = active.length ? active.map(box => {
    const bl = leads.filter(l => l.box_id === box.id);
    const called = bl.filter(l => l.called).length;
    const interested = bl.filter(l => ['very_interested','interested'].includes(l.interest_status)).length;
    return `<div class="mini-list-item"><span class="mini-box-icon">▤</span><strong>${escapeHtml(box.location)}</strong><span class="box-stat">${bl.length} leads · ${called} called · ${interested} interested</span><span>#${escapeHtml(box.box_number)}</span></div>`;
  }).join('') : '<p class="muted small">No active boxes yet. Add a location to get started.</p>';
}
function populateBoxSelects() {
  const options = boxes.map(b => `<option value="${b.id}">#${escapeHtml(b.box_number)} · ${escapeHtml(b.location)}</option>`).join('');
  const filter = $('filterBox').value;
  $('filterBox').innerHTML = '<option value="">All locations</option>' + options;
  if (filter && boxes.some(b => b.id === filter)) $('filterBox').value = filter;
  const leadBox = $('leadBox').value;
  $('leadBox').innerHTML = '<option value="">Not linked to a box</option>' + options;
  if (leadBox && boxes.some(b => b.id === leadBox)) $('leadBox').value = leadBox;
}
function populateTeamSelects() {
  const options = team.filter(t => t.active && (!isOwner() || !accounts.some(a => a.member_id === t.id))).map(t => `<option value="${t.id}">${escapeHtml(t.name)}</option>`).join('');
  const cur = $('leadTeam').value;
  $('leadTeam').innerHTML = '<option value="">—</option>' + options;
  if (!isOwner()) $('leadTeam').value = team[0]?.id || '';
  else if (cur && team.some(t => t.id === cur)) $('leadTeam').value = cur;
}

function leadMatchesFilters(lead) {
  const query = $('leadSearch').value.trim().toLowerCase();
  const selectedBox = $('filterBox').value;
  const selectedInterest = $('filterInterest').value;
  const from = $('filterFrom').value;
  const to = $('filterTo').value;
  const box = lead.raffle_boxes ? `${lead.raffle_boxes.box_number} ${lead.raffle_boxes.location}` : '';
  const queryMatch = !query || [lead.full_name, lead.phone, lead.email, lead.notes, box].some(v => String(v || '').toLowerCase().includes(query));
  return queryMatch && (!selectedBox || lead.box_id === selectedBox) && (!selectedInterest || lead.interest_status === selectedInterest) && (!from || lead.collected_at >= from) && (!to || lead.collected_at <= to);
}
function renderLeads() {
  if (!$('leadsBody')) return;
  const filtered = leads.filter(leadMatchesFilters);
  $('leadResultCount').textContent = `${filtered.length} ${filtered.length === 1 ? 'lead' : 'leads'}`;
  $('leadsEmpty').classList.toggle('hidden', filtered.length > 0);
  $('leadsBody').closest('.table-wrap').classList.toggle('hidden', filtered.length === 0);
  $('leadsBody').innerHTML = filtered.map(lead => {
    const box = lead.raffle_boxes;
    const canEmail = Boolean(lead.email && lead.email_consent);
    const sent = Boolean(lead.info_email_sent_at);
    return `<tr>
      <td>${personCell(lead)}</td>
      <td>${contactCell(lead)}</td>
      <td>${escapeHtml(box ? `#${box.box_number} ${box.location}` : '—')}</td><td>${formatDate(lead.collected_at)}</td>
      <td><select class="interest-select" data-action="interest" data-id="${lead.id}" data-status="${escapeHtml(lead.interest_status || 'not_set')}" aria-label="Interest level for ${escapeHtml(lead.full_name)}">${Object.entries(interestLabels).map(([value,label]) => `<option value="${value}" ${lead.interest_status === value ? 'selected' : ''}>${label}</option>`).join('')}</select></td>
      <td><button class="call-toggle ${lead.called ? 'called' : ''}" data-action="toggle-called" data-id="${lead.id}">${lead.called ? '✓ Called' : '○ Mark called'}</button></td>
      <td><button class="send-button ${sent ? 'sent' : ''}" data-action="send-pdf" data-id="${lead.id}" ${!isOwner() || !canEmail || sent ? 'disabled' : ''} title="${!isOwner() ? 'Email setup is not enabled for team accounts' : !lead.email ? 'Add an email address first' : !lead.email_consent ? 'Email permission is not recorded' : sent ? 'Already sent' : 'Send Arbonne PDF'}">${sent ? '✓ Sent' : 'Send PDF'}</button></td>
      <td><button class="row-action" data-action="edit-lead" data-id="${lead.id}" aria-label="Edit ${escapeHtml(lead.full_name)}">···</button></td>
    </tr>`;
  }).join('');
}
function renderSecondTouch() {
  const fiveDaysAgo = Date.now() - 5 * 24 * 60 * 60 * 1000;
  const due = leads.filter(l => l.called && l.called_at && !l.second_touch_at && ['very_interested','interested','follow_up'].includes(l.interest_status) && new Date(l.called_at).getTime() < fiveDaysAgo);
  $('secondTouchCard').classList.toggle('hidden', due.length === 0);
  $('secondTouchCount').textContent = due.length ? `${due.length} waiting` : '';
  $('secondTouchBody').innerHTML = due.map(lead => `<tr>
    <td>${personCell(lead)}</td><td>${contactCell(lead)}</td><td>${interestPill(lead.interest_status)}</td><td>${formatDT(lead.called_at)}</td>
    <td><button class="call-toggle" data-action="second-touch" data-id="${lead.id}">Mark 2nd touch</button></td></tr>`).join('');
}
function renderBoxes() {
  $('boxesEmpty').classList.toggle('hidden', boxes.length > 0);
  $('boxesGrid').classList.toggle('hidden', boxes.length === 0);
  $('boxesGrid').innerHTML = boxes.map(box => {
    const bl = leads.filter(l => l.box_id === box.id);
    const called = bl.filter(l => l.called).length;
    const interested = bl.filter(l => ['very_interested','interested'].includes(l.interest_status)).length;
    const winners = bl.filter(l => l.is_winner).length;
    const active = boxIsActive(box);
    return `<article class="box-card"><div class="box-card-top"><div class="box-number">#${escapeHtml(box.box_number)}</div><span class="box-status ${active ? '' : 'ended'}">${active ? 'ACTIVE PLACEMENT' : 'NOT ACTIVE'}</span></div><h3>${escapeHtml(box.location)}</h3><div class="box-meta"><span>↗</span><b>From</b> ${formatDate(box.start_date)}</div><div class="box-meta"><span>↙</span><b>Until</b> ${box.end_date ? formatDate(box.end_date) : 'Ongoing'}</div>${box.notes ? `<div class="box-meta">${escapeHtml(box.notes)}</div>` : ''}<div class="box-lead-count"><span>${bl.length} ${bl.length === 1 ? 'lead' : 'leads'} · ${called} called · ${interested} interested${winners ? ` · ♛ ${winners}` : ''}</span><span>${active ? 'Currently placed' : 'Placement ended'}</span></div><div class="box-card-actions"><button data-action="edit-box" data-id="${box.id}">Edit details</button><button data-action="filter-box-leads" data-id="${box.id}">View leads →</button><button data-action="qr-box" data-id="${box.id}">QR code</button><button data-action="pick-winner" data-id="${box.id}">Pick winner</button></div></article>`;
  }).join('');
}
function renderParties() {
  const winners = leads.filter(l => l.is_winner);
  $('partyResultCount').textContent = `${winners.length} ${winners.length === 1 ? 'winner' : 'winners'}`;
  $('partiesEmpty').classList.toggle('hidden', winners.length > 0);
  $('partiesBody').closest('.table-wrap').classList.toggle('hidden', winners.length === 0);
  $('partiesBody').innerHTML = winners.map(lead => {
    const box = lead.raffle_boxes;
    return `<tr>
      <td>${personCell(lead)}</td><td>${contactCell(lead)}</td>
      <td>${escapeHtml(box ? `#${box.box_number} ${box.location}` : '—')}</td>
      <td>${lead.party_date ? formatDate(lead.party_date) + (lead.party_time ? ' ' + escapeHtml(lead.party_time) : '') : '—'}</td>
      <td><button class="call-toggle ${lead.party_booked ? 'called' : ''}" data-action="party-booked" data-id="${lead.id}">${lead.party_booked ? '✓ Booked' : '○ Book'}</button></td>
      <td><button class="call-toggle ${lead.party_done ? 'called' : ''}" data-action="party-done" data-id="${lead.id}">${lead.party_done ? '✓ Done' : '○ Done'}</button></td>
      <td><button class="send-button" data-action="invite-card" data-id="${lead.id}">Invite card</button></td>
      <td><button class="row-action" data-action="unwinner" data-id="${lead.id}" title="Remove winner status" aria-label="Remove winner status">✕</button></td>
    </tr>`;
  }).join('');
}
function renderTeam() {
  const ready = inviteEmailEnabled && canInvite();
  $('accountInviteForm').classList.toggle('hidden', !ready);
  $('accountInviteHeld').classList.toggle('hidden', ready);
  $('teamResultCount').parentElement.classList.toggle('hidden', !isOwner());
  if (!isOwner()) {
    $('teamBody').replaceChildren();
    $('teamBody').closest('.table-wrap').classList.add('hidden');
    $('teamEmpty').classList.add('hidden');
    $('teamPage').querySelector('.page-intro-row p.muted').textContent = 'Invite teammates to their own workspace.';
    return;
  }
  $('teamResultCount').textContent = `${team.length} ${team.length === 1 ? 'team member' : 'team members'}`;
  $('teamEmpty').classList.toggle('hidden', team.length > 0);
  $('teamBody').closest('.table-wrap').classList.toggle('hidden', team.length === 0);
  $('teamBody').innerHTML = team.map(t => {
    const a = accounts.find(x => x.member_id === t.id);
    return `<tr><td><div class="person-cell"><div class="person-avatar">${escapeHtml(initials(t.name))}</div><div class="person-name">${escapeHtml(t.name)}${a ? `<small class="muted team-member-email">${escapeHtml(a.email)}</small>` : ''}</div></div></td>
    <td>${a ? escapeHtml(a.status) : `<button class="call-toggle ${t.active ? 'called' : ''}" data-action="team-active" data-id="${t.id}">${t.active ? '✓ Active' : '○ Inactive'}</button> <small class="muted">Roster only</small>`}</td>
    <td>${a ? `<button class="text-button" data-action="account-access" data-id="${t.id}">${a.active ? 'Disable' : 'Enable'}</button>` : `<button class="row-action" data-action="team-remove" data-id="${t.id}" title="Remove" aria-label="Remove team member">✕</button>`}</td></tr>`;
  }).join('');
}

function resetLeadForm() {
  $('leadForm').reset(); $('leadId').value = ''; $('leadDate').value = todayISO(); $('leadType').value = 'customer';
  $('duplicateWarning').classList.add('hidden'); $('saveDuplicateAnyway').checked = false; duplicateWarningKey = ''; setFormError('leadFormError','');
  $('leadModalTitle').textContent = 'Add a lead'; $('saveLeadButton').textContent = 'Save lead';
  $('photoField').classList.add('hidden'); $('photoExisting').textContent = ''; $('deleteLeadButton').classList.add('hidden');
}
function openNewLead() { resetLeadForm(); populateBoxSelects(); populateTeamSelects(); openModal('leadModal'); }
function openEditLead(id) {
  const lead = leads.find(l => l.id === id); if (!lead) return;
  resetLeadForm(); $('leadId').value = lead.id; $('leadName').value = lead.full_name || ''; $('leadPhone').value = lead.phone || ''; $('leadEmail').value = lead.email || ''; $('leadBox').value = lead.box_id || ''; $('leadDate').value = lead.collected_at || todayISO(); $('leadType').value = lead.lead_type || 'customer'; $('leadNotes').value = lead.notes || ''; $('leadEmailConsent').checked = Boolean(lead.email_consent);
  if (lead.team_id && team.some(t => t.id === lead.team_id)) $('leadTeam').value = lead.team_id;
  $('photoField').classList.remove('hidden'); $('deleteLeadButton').classList.remove('hidden');
  $('photoExisting').innerHTML = lead.photo_path ? `Current photo: <a href="#" data-action="view-photo" data-id="${lead.id}">view</a> (choosing a new file replaces it)` : '';
  $('leadModalTitle').textContent = 'Edit lead'; $('saveLeadButton').textContent = 'Save changes'; openModal('leadModal');
}
function resetBoxForm() { $('boxForm').reset(); $('boxId').value = ''; $('boxStart').value = todayISO(); $('boxModalTitle').textContent = 'Add a raffle box'; setFormError('boxFormError',''); $('deleteBoxButton').classList.add('hidden'); }
function openNewBox() { resetBoxForm(); openModal('boxModal'); }
function openEditBox(id) {
  const box = boxes.find(b => b.id === id); if (!box) return;
  resetBoxForm(); $('boxId').value = id; $('boxNumber').value = box.box_number; $('boxLocation').value = box.location; $('boxStart').value = box.start_date; $('boxEnd').value = box.end_date || ''; $('boxNotes').value = box.notes || ''; $('boxModalTitle').textContent = 'Edit raffle box';
  $('deleteBoxButton').classList.remove('hidden'); openModal('boxModal');
}

async function checkDuplicatePhone() {
  const phoneDigits = digits($('leadPhone').value);
  const editingId = $('leadId').value;
  if (phoneDigits.length < 7) { $('duplicateWarning').classList.add('hidden'); $('saveDuplicateAnyway').checked = false; duplicateWarningKey = ''; return; }
  const duplicate = leads.find(l => l.phone_digits === phoneDigits && l.id !== editingId);
  if (duplicate) {
    const nextKey = `${duplicate.id}:${phoneDigits}`;
    if (duplicateWarningKey !== nextKey) $('saveDuplicateAnyway').checked = false;
    duplicateWarningKey = nextKey;
    $('duplicateText').textContent = `This number is already saved for ${duplicate.full_name}${duplicate.raffle_boxes ? ` (box #${duplicate.raffle_boxes.box_number} · ${duplicate.raffle_boxes.location})` : ''}.`;
    $('duplicateWarning').classList.remove('hidden');
  } else {
    $('duplicateWarning').classList.add('hidden'); $('saveDuplicateAnyway').checked = false; duplicateWarningKey = '';
  }
}
async function saveLead(event) {
  event.preventDefault(); setFormError('leadFormError','');
  const id = $('leadId').value;
  const phone = $('leadPhone').value.trim();
  const phoneDigits = digits(phone);
  if (phoneDigits.length < 7) { setFormError('leadFormError','Please enter a valid phone number.'); return; }
  await checkDuplicatePhone();
  if (!$('duplicateWarning').classList.contains('hidden') && !$('saveDuplicateAnyway').checked) { setFormError('leadFormError','Please confirm the duplicate warning before saving.'); return; }
  const payload = {
    full_name: $('leadName').value.trim(), phone, phone_digits: phoneDigits,
    email: $('leadEmail').value.trim() || null, box_id: $('leadBox').value || null,
    team_id: (isOwner() ? $('leadTeam').value : team[0]?.id) || null,
    collected_at: $('leadDate').value, lead_type: $('leadType').value,
    notes: $('leadNotes').value.trim() || null, email_consent: $('leadEmailConsent').checked
  };
  if (!payload.full_name || !payload.collected_at) { setFormError('leadFormError','Please complete the required fields.'); return; }
  const button = $('saveLeadButton'); button.disabled = true; button.textContent = 'Saving…';
  const result = id ? await supabase.from('leads').update(payload).eq('id', id).select().single() : await supabase.from('leads').insert(payload).select().single();
  if (result.error) { button.disabled = false; button.textContent = id ? 'Save changes' : 'Save lead'; setFormError('leadFormError', result.error.message); return; }
  const savedId = result.data.id;
  const photoFile = $('leadPhoto').files?.[0];
  if (id && photoFile) {
    const path = `${savedId}/${Date.now()}.jpg`;
    const up = await supabase.storage.from('raffle-forms').upload(path, photoFile, {upsert:true});
    if (!up.error) await supabase.from('leads').update({photo_path: path}).eq('id', savedId);
  }
  button.disabled = false; button.textContent = id ? 'Save changes' : 'Save lead';
  closeModal('leadModal'); await loadData(); renderAll(); showToast(id ? 'Lead updated.' : 'Lead saved.');
}
async function saveBox(event) {
  event.preventDefault(); setFormError('boxFormError','');
  const id = $('boxId').value;
  const start = $('boxStart').value, end = $('boxEnd').value;
  if (end && end < start) { setFormError('boxFormError','The end date must be on or after the start date.'); return; }
  const payload = {box_number:$('boxNumber').value.trim(), location:$('boxLocation').value.trim(), start_date:start, end_date:end || null, notes:$('boxNotes').value.trim() || null};
  const duplicateNumber = boxes.find(b => b.box_number.toLowerCase() === payload.box_number.toLowerCase() && b.id !== id);
  if (duplicateNumber) { setFormError('boxFormError',`Box number ${payload.box_number} is already being used. Choose a different number.`); return; }
  const result = id ? await supabase.from('raffle_boxes').update(payload).eq('id',id).select().single() : await supabase.from('raffle_boxes').insert(payload).select().single();
  if (result.error) { setFormError('boxFormError',result.error.message); return; }
  closeModal('boxModal'); await loadData(); renderAll(); showToast(id ? 'Raffle box updated.' : 'Raffle box saved.');
}
async function updateLead(id, changes, toastMsg) {
  const result = await supabase.from('leads').update(changes).eq('id',id);
  if (result.error) { showToast(result.error.message,true); return false; }
  await loadData(); renderAll(); if (toastMsg) showToast(toastMsg);
  return true;
}
async function toggleCalled(id) {
  const lead = leads.find(l => l.id === id); if (!lead) return;
  const next = !lead.called;
  await updateLead(id, {called:next, called_at:next ? new Date().toISOString() : null}, next ? 'Marked as called.' : 'Call status cleared.');
}
async function changeInterest(id, value) { await updateLead(id, {interest_status:value}, 'Interest level updated.'); }
async function sendPdf(id) {
  if (!isOwner()) return;
  const lead = leads.find(l => l.id === id); if (!lead) return;
  if (!lead.email || !lead.email_consent) { showToast('Add an email and record permission before sending.', true); return; }
  if (lead.info_email_sent_at) { showToast('The information email was already sent.'); return; }
  const button = document.querySelector(`[data-action="send-pdf"][data-id="${id}"]`);
  if (button) { button.disabled = true; button.textContent = 'Sending…'; }
  const {data,error} = await supabase.functions.invoke('send-arbonne-info', {body:{leadId:id}});
  if (error || data?.error) {
    if (button) {button.disabled = false; button.textContent = 'Send PDF';}
    showToast(data?.error || error?.message || 'Email could not be sent. Check the email setup.', true); return;
  }
  await loadData(); renderAll(); showToast(`Email sent to ${lead.email}.`);
}

function boxEntryUrl(box) { return `${ENTRY_URL}?box=${encodeURIComponent(box.id)}`; }
function openQrModal(boxId) {
  const box = getBox(boxId); if (!box) return;
  const url = boxEntryUrl(box);
  $('qrBoxLabel').textContent = `Box #${box.box_number} · ${box.location} — anyone who scans this enters the raffle and lands in your leads list.`;
  $('qrLinkInput').value = url;
  try {
    const qr = qrcode(0, 'M'); qr.addData(url); qr.make();
    $('qrImage').src = qr.createDataURL(8, 8);
  } catch (e) { showToast('Could not build the QR code.', true); return; }
  openModal('qrModal');
}
async function pickWinner(boxId) {
  const box = getBox(boxId); if (!box) return;
  const pool = leads.filter(l => l.box_id === boxId && !l.is_winner);
  if (pool.length === 0) { showToast('No entries left to draw from for this box.', true); return; }
  const winner = pool[Math.floor(Math.random() * pool.length)];
  if (!confirm(`Draw a random winner from ${pool.length} entries at ${box.location}?`)) return;
  const ok = await updateLead(winner.id, {is_winner:true});
  if (ok) { setPage('parties'); showToast(`♛ ${winner.full_name} won the ${box.location} drawing!`); }
}
function exportCsv() {
  const filtered = leads.filter(leadMatchesFilters);
  if (!filtered.length) { showToast('Nothing to export with the current filters.', true); return; }
  const esc = (v) => { const raw=String(v ?? ''); return `"${(/^[\s\u0000-\u001f]*[=+@-]|^[\t\r\n]/.test(raw) ? "'"+raw : raw).replace(/"/g,'""')}"`; };
  const rows = [['Name','Phone','Email','Box','Date entered','Type','Interest','Called','Winner','Party date','Consent to email','Info email sent','Entered by','Notes'].map(esc).join(',')];
  filtered.forEach(l => rows.push([l.full_name, l.phone, l.email || '', l.raffle_boxes ? `#${l.raffle_boxes.box_number} ${l.raffle_boxes.location}` : '', l.collected_at, typeLabels[l.lead_type] || '', interestLabels[l.interest_status] || '', l.called ? 'Yes' : 'No', l.is_winner ? 'Yes' : 'No', l.party_date || '', l.email_consent ? 'Yes' : 'No', l.info_email_sent_at ? 'Yes' : 'No', l.team_members ? l.team_members.name : '', l.notes || ''].map(esc).join(',')));
  const blob = new Blob([rows.join('\n')], {type:'text/csv'});
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = `arbonne-leads-${todayISO()}.csv`;
  a.click(); URL.revokeObjectURL(a.href);
  showToast(`Exported ${filtered.length} leads (opens in Excel).`);
}

// ---------- Invite card ----------
const CARD_W = 864, CARD_H = 1080;
function invField(id, fallback) { return $(id).value.trim() || fallback; }
function drawInviteCard() {
  const cv = $('inviteCanvas'); const ctx = cv.getContext('2d');
  const host = invField('invHost', 'Gitty Rapaport');
  const dateStr = $('invDate').value;
  const time = invField('invTime', '');
  const venue1 = invField('invVenue', '');
  const venue2 = invField('invVenue2', '');
  const tagline = invField('invTagline', 'An Evening of Pampering & Clean Beauty');
  let dateLine = '';
  if (dateStr) {
    const d = new Date(dateStr + 'T12:00:00');
    dateLine = d.toLocaleDateString('en-US', {weekday:'long', month:'long', day:'numeric'}).toUpperCase() + (time ? '  ·  ' + time.toUpperCase() : '');
  } else if (time) dateLine = time.toUpperCase();
  // background: soft blush gradient
  const g = ctx.createLinearGradient(0, 0, 0, CARD_H);
  g.addColorStop(0, '#f8efec'); g.addColorStop(0.55, '#f2e2df'); g.addColorStop(1, '#ecd9d6');
  ctx.fillStyle = g; ctx.fillRect(0, 0, CARD_W, CARD_H);
  // soft bokeh
  const circles = [[80,120,90,.16],[760,90,110,.13],[700,300,70,.10],[140,880,100,.12],[780,950,120,.12],[430,80,60,.09],[60,520,70,.08],[820,620,80,.09]];
  circles.forEach(([x,y,r,a]) => { const rg = ctx.createRadialGradient(x,y,0,x,y,r); rg.addColorStop(0,`rgba(255,255,255,${a+0.18})`); rg.addColorStop(1,'rgba(255,255,255,0)'); ctx.fillStyle = rg; ctx.beginPath(); ctx.arc(x,y,r,0,7); ctx.fill(); });
  // bottom spa band
  ctx.fillStyle = 'rgba(255,253,252,0.55)'; ctx.fillRect(0, CARD_H-250, CARD_W, 250);
  ctx.strokeStyle = 'rgba(160,120,110,0.25)'; ctx.lineWidth = 1;
  ctx.beginPath(); ctx.moveTo(0, CARD_H-250); ctx.lineTo(CARD_W, CARD_H-250); ctx.stroke();
  const cx = CARD_W/2;
  ctx.textAlign = 'center';
  // monogram
  ctx.strokeStyle = '#4a6b52'; ctx.lineWidth = 3;
  ctx.beginPath(); ctx.arc(cx, 96, 34, 0, 7); ctx.stroke();
  ctx.fillStyle = '#4a6b52'; ctx.font = '600 34px "Playfair Display", serif';
  ctx.fillText('a', cx, 107);
  ctx.font = '600 15px "DM Sans", sans-serif';
  ctx.save(); ctx.letterSpacing = '6px'; ctx.fillText('ARBONNE', cx, 152); ctx.restore();
  // script heading
  ctx.fillStyle = '#8a5f52'; ctx.font = '400 62px "Great Vibes", cursive';
  ctx.fillText("You're Invited", cx, 236);
  // SPA PARTY
  ctx.fillStyle = '#40312e'; ctx.font = '600 84px "Playfair Display", serif';
  ctx.save(); ctx.letterSpacing = '10px'; ctx.fillText('SPA PARTY', cx, 336); ctx.restore();
  // divider with diamond
  ctx.strokeStyle = '#a9886f'; ctx.lineWidth = 1.5;
  ctx.beginPath(); ctx.moveTo(cx-140, 386); ctx.lineTo(cx-16, 386); ctx.moveTo(cx+16, 386); ctx.lineTo(cx+140, 386); ctx.stroke();
  ctx.save(); ctx.translate(cx, 386); ctx.rotate(Math.PI/4); ctx.fillStyle = '#a9886f'; ctx.fillRect(-6,-6,12,12); ctx.restore();
  // tagline
  ctx.fillStyle = '#5d4a44'; ctx.font = 'italic 500 30px "Playfair Display", serif';
  ctx.fillText(tagline, cx, 452);
  // host
  ctx.fillStyle = '#40312e'; ctx.font = '600 34px "Playfair Display", serif';
  ctx.fillText(`Hosted by ${host}`, cx, 522);
  // date/time
  if (dateLine) { ctx.fillStyle = '#6b544c'; ctx.font = '600 26px "DM Sans", sans-serif'; ctx.save(); ctx.letterSpacing = '4px'; ctx.fillText(dateLine, cx, 586); ctx.restore(); }
  // small ornament
  ctx.fillStyle = '#a9886f'; ctx.font = '24px "Playfair Display", serif';
  ctx.fillText('❦', cx, 648);
  // venue block on band
  let vy = CARD_H - 190;
  if (venue1) { ctx.fillStyle = '#4a3b37'; ctx.font = '600 26px "DM Sans", sans-serif'; ctx.save(); ctx.letterSpacing = '4px'; ctx.fillText(venue1.toUpperCase(), cx, vy); ctx.restore(); vy += 48; }
  if (venue2) { ctx.fillStyle = '#5d4a44'; ctx.font = 'italic 500 28px "Playfair Display", serif'; ctx.fillText(venue2, cx, vy); vy += 52; }
  ctx.fillStyle = '#8a5f52'; ctx.font = '400 40px "Great Vibes", cursive';
  ctx.fillText('Come relax, refresh and discover!', cx, Math.max(vy + 14, CARD_H - 66));
}
function inviteText() {
  const host = invField('invHost', 'Gitty Rapaport');
  const dateStr = $('invDate').value;
  const time = invField('invTime', '');
  const venue = [invField('invVenue',''), invField('invVenue2','')].filter(Boolean).join(', ');
  const tagline = invField('invTagline', 'An Evening of Pampering & Clean Beauty');
  let when = '';
  if (dateStr) { const d = new Date(dateStr + 'T12:00:00'); when = d.toLocaleDateString('en-US', {weekday:'long', month:'long', day:'numeric'}) + (time ? ` at ${time}` : ''); } else if (time) when = time;
  return `You're invited to an Arbonne Spa Party!\n\n${tagline}\nHosted by ${host}\n${when ? 'When: ' + when + '\n' : ''}${venue ? 'Where: ' + venue + '\n' : ''}\nCome relax, refresh and discover! Save the date and bring a friend.`;
}
function openInviteModal(leadId) {
  const lead = leads.find(l => l.id === leadId); if (!lead) return;
  inviteLead = lead;
  $('invHost').value = $('invHost').value || 'Gitty Rapaport';
  $('invDate').value = lead.party_date || '';
  $('invTime').value = lead.party_time || '';
  $('invVenue').value = lead.party_venue || '';
  if (!$('invTagline').value) $('invTagline').value = 'An Evening of Pampering & Clean Beauty';
  openModal('inviteModal');
  document.fonts.load('400 62px "Great Vibes"').then(() => document.fonts.load('600 84px "Playfair Display"')).then(drawInviteCard);
  drawInviteCard();
}
async function saveInviteDetails() {
  if (!inviteLead) return;
  const changes = {party_date: $('invDate').value || null, party_time: $('invTime').value.trim() || null, party_venue: [$('invVenue').value.trim(), $('invVenue2').value.trim()].filter(Boolean).join(', ') || null, party_booked: Boolean($('invDate').value)};
  await supabase.from('leads').update(changes).eq('id', inviteLead.id);
}

async function refreshPdfStatus() {
  const {data,error} = await supabase.storage.from('arbonne-assets').list('', {search:'arbonne-business-info.pdf'});
  const found = !error && (data || []).some(file => file.name === 'arbonne-business-info.pdf');
  $('pdfStatus').textContent = found ? '✓ Arbonne PDF is uploaded and ready.' : 'No PDF uploaded yet.';
  $('pdfStatus').style.color = found ? '#6f8a70' : '#a18b91';
  $('pdfUploadLabel').textContent = found ? 'Replace your Arbonne PDF' : 'Choose your Arbonne PDF';
}
async function uploadPdf(file) {
  if (!isOwner()) return;
  if (!file) return;
  if (file.type !== 'application/pdf') { showToast('Please choose a PDF file.',true); return; }
  $('pdfStatus').textContent = 'Uploading PDF…';
  const {error} = await supabase.storage.from('arbonne-assets').upload('arbonne-business-info.pdf',file,{contentType:'application/pdf',upsert:true});
  if (error) { $('pdfStatus').textContent = 'Upload failed. ' + error.message; $('pdfStatus').style.color = '#b3485a'; return; }
  $('pdfStatus').textContent = '✓ Arbonne PDF uploaded and ready.'; $('pdfStatus').style.color = '#6f8a70'; $('pdfUploadLabel').textContent = 'Replace your Arbonne PDF'; showToast('PDF uploaded.');
}

// ---------- Events ----------
document.addEventListener('click', async (event) => {
  const pageButton = event.target.closest('[data-page]');
  if (pageButton) { setPage(pageButton.dataset.page); return; }
  const actionEl = event.target.closest('[data-action]');
  if (actionEl) {
    const {action,id} = actionEl.dataset;
    if (action === 'new-lead') openNewLead();
    if (action === 'new-box') openNewBox();
    if (action === 'edit-lead') openEditLead(id);
    if (action === 'edit-box') openEditBox(id);
    if (action === 'toggle-called') await toggleCalled(id);
    if (action === 'send-pdf') await sendPdf(id);
    if (action === 'second-touch') await updateLead(id, {second_touch_at: new Date().toISOString()}, 'Second touch recorded.');
    if (action === 'qr-box') openQrModal(id);
    if (action === 'pick-winner') await pickWinner(id);
    if (action === 'party-booked') { const l = leads.find(x => x.id === id); if (l) await updateLead(id, {party_booked: !l.party_booked}, !l.party_booked ? 'Party marked as booked.' : 'Booking cleared.'); }
    if (action === 'party-done') { const l = leads.find(x => x.id === id); if (l) await updateLead(id, {party_done: !l.party_done}, !l.party_done ? 'Party marked as done. Mazel tov!' : 'Done status cleared.'); }
    if (action === 'invite-card') openInviteModal(id);
    if (action === 'unwinner') { if (confirm('Remove winner status from this person?')) await updateLead(id, {is_winner:false, party_booked:false, party_done:false, party_date:null, party_time:null, party_venue:null}, 'Winner status removed.'); }
    if (action === 'account-access' && isOwner()) {
      const account = accounts.find(a => a.member_id === id);
      if (!account || !confirm(`${account.active ? 'Disable' : 'Enable'} this account? Its workspace stays saved.`)) return;
      const {error} = await supabase.rpc('raffle_set_access',{p_member:id,p_active:!account.active});
      if (error) { showToast('Could not change access.',true); return; }
      await loadData(); renderAll();
    }
    if (action === 'team-active' && isOwner()) { const t = team.find(x => x.id === id); if (t) { await supabase.from('team_members').update({active: !t.active}).eq('id', id); await loadData(); renderAll(); } }
    if (action === 'team-remove' && isOwner()) { const t = team.find(x => x.id === id); if (t && confirm(`Remove ${t.name} from the team? Their past leads stay saved.`)) { await supabase.from('team_members').delete().eq('id', id); await loadData(); renderAll(); showToast('Team member removed.'); } }
    if (action === 'filter-box-leads') { setPage('leads'); $('filterBox').value = id; renderLeads(); }
    if (action === 'view-photo') { event.preventDefault(); const l = leads.find(x => x.id === id); if (l?.photo_path) { const {data} = await supabase.storage.from('raffle-forms').createSignedUrl(l.photo_path, 300); if (data?.signedUrl) window.open(data.signedUrl, '_blank'); } }
    return;
  }
  const close = event.target.closest('[data-close]'); if (close) closeModal(close.dataset.close);
  if (event.target.classList.contains('modal-backdrop')) closeModal(event.target.id);
});
document.addEventListener('change', async (event) => {
  const target = event.target;
  if (target.matches('[data-action="interest"]')) await changeInterest(target.dataset.id,target.value);
  if (target.id === 'filterBox' || target.id === 'filterInterest' || target.id === 'filterFrom' || target.id === 'filterTo') renderLeads();
  if (target.id === 'pdfUpload') await uploadPdf(target.files?.[0]);
});
document.addEventListener('input', (event) => {
  if (event.target.id === 'leadSearch') renderLeads();
  if (event.target.closest('.invite-form')) drawInviteCard();
});
$('leadPhone').addEventListener('blur', checkDuplicatePhone);
$('leadForm').addEventListener('submit', saveLead);
$('boxForm').addEventListener('submit', saveBox);
$('clearFilters').addEventListener('click', () => { $('leadSearch').value=''; $('filterBox').value=''; $('filterInterest').value=''; $('filterFrom').value=''; $('filterTo').value=''; renderLeads(); });
$('exportButton').addEventListener('click', exportCsv);
mobileMenu.addEventListener('click', () => setMenuOpen(!sidebar.classList.contains('open')));
$('navScrim')?.addEventListener('click', () => setMenuOpen(false, true));
document.addEventListener("click", e => { if (sidebar.classList.contains("open") && !sidebar.contains(e.target) && !mobileMenu.contains(e.target)) setMenuOpen(false); });
document.addEventListener("touchstart", e => { if (sidebar.classList.contains("open") && !sidebar.contains(e.target) && !mobileMenu.contains(e.target)) setMenuOpen(false); }, { passive: true });
mobileViewport.addEventListener('change', () => setMenuOpen(false));
document.addEventListener('keydown', (event) => {
  if (event.key === 'Escape' && sidebar.classList.contains('open')) setMenuOpen(false, true);
});
$('logoutButton').addEventListener('click', async () => { await supabase.auth.signOut(); });
$('copyEntryLink').addEventListener('click', () => copyText(ENTRY_URL, 'Entry link copied.'));
$('copyQrLink').addEventListener('click', () => copyText($('qrLinkInput').value, 'Box link copied.'));
$('downloadQr').addEventListener('click', () => { const a = document.createElement('a'); a.href = $('qrImage').src; a.download = 'raffle-box-qr.png'; a.click(); });
$('printQr').addEventListener('click', () => {
  const w = window.open('', '_blank');
  w.document.write(`<html><body style="text-align:center;font-family:Georgia,serif;padding:40px"><h2 style="letter-spacing:2px">ARBONNE RAFFLE</h2><p style="font-size:18px">${escapeHtml($('qrBoxLabel').textContent.split('—')[0])}</p><img src="${$('qrImage').src}" style="width:320px"><p style="font-size:20px;margin-top:20px">Scan to enter the raffle!</p><p style="color:#888;font-size:13px">Free to enter · winner gets a spa party</p></body></html>`);
  w.document.close(); w.print();
});
$('downloadInvite').addEventListener('click', async () => {
  await saveInviteDetails();
  $('inviteCanvas').toBlob((blob) => {
    const a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = 'spa-party-invite.png'; a.click(); URL.revokeObjectURL(a.href);
  });
  await loadData(); renderAll(); showToast('Invite card downloaded and party details saved.');
});
$('copyInviteText').addEventListener('click', () => copyText(inviteText(), 'Invite text copied - paste it into a text or WhatsApp with the card.'));
$('deleteLeadButton').addEventListener('click', async () => {
  const id = $('leadId').value; const lead = leads.find(l => l.id === id); if (!lead) return;
  if (!confirm(`Delete ${lead.full_name}? This cannot be undone.`)) return;
  const {error} = await supabase.from('leads').delete().eq('id', id);
  if (error) { setFormError('leadFormError', error.message); return; }
  closeModal('leadModal'); await loadData(); renderAll(); showToast('Lead deleted.');
});
$('deleteBoxButton').addEventListener('click', async () => {
  const id = $('boxId').value; const box = getBox(id); if (!box) return;
  if (!confirm(`Delete box #${box.box_number} ${box.location}? Its leads stay saved but lose the box link.`)) return;
  const {error} = await supabase.from('raffle_boxes').delete().eq('id', id);
  if (error) { setFormError('boxFormError', error.message); return; }
  closeModal('boxModal'); await loadData(); renderAll(); showToast('Box deleted.');
});
$('loginForm').addEventListener('submit', async (event) => {
  event.preventDefault(); if (!supabase) return;
  setLoginError(''); const button = $('loginForm').querySelector('button[type="submit"]'); button.disabled = true; button.textContent = 'Signing in…';
  const {error} = await supabase.auth.signInWithPassword({email:$('loginEmail').value.trim(),password:$('loginPassword').value});
  button.disabled = false; button.innerHTML = 'Sign in <span>↗</span>';
  $('loginPassword').value = '';
  if (error) setLoginError('Sign-in failed. Check your email and password.');
});
$('leadEmail').addEventListener('input', () => { if (!$('leadEmail').value.trim()) $('leadEmailConsent').checked = false; });

function clearInviteResult() {
  $('accountInviteResult').classList.add('hidden');
  $('accountInviteResult').textContent = '';
  $('accountInviteError').textContent = '';
}
$('accountInviteForm').addEventListener('submit', async e => {
  e.preventDefault(); if (!canInvite() || !inviteEmailEnabled) return;
  try {
    clearInviteResult(); setFormError('accountInviteError','');
    const button = e.target.querySelector('button'); button.disabled = true;
    const email = $('inviteMemberEmail').value.trim();
    const {data,error} = await supabase.functions.invoke('raffle-team-invite', {body:{name:$('inviteMemberName').value,email}});
    if (!canInvite() || currentPage !== 'team') return;
    if (error || data?.status !== 'submitted') {
      let readable;
      try { readable = (await error?.context?.json())?.error; } catch {}
      setFormError('accountInviteError',readable || 'Could not confirm the invite. Check its status before trying again.');
    } else {
      $('accountInviteResult').textContent = `Setup invite submitted for delivery to ${email}.`;
      $('accountInviteResult').classList.remove('hidden');
      e.target.reset();
    }
    try { await loadData(); renderAll(); }
    catch { showToast('Could not refresh the team list. Reload to see the latest status.', true); }
  } catch { setFormError('accountInviteError', 'Could not confirm the invite. Check its status before trying again.'); }
  finally { e.target.querySelector('button').disabled = false; }
});

$('leaveSetup').addEventListener('click', async () => {
  setupRequested = false;
  if (setupSession) await supabase.auth.signOut({scope:'local'});
  setupSession = false;
  showLogin();
  const {data:{session}} = await supabase.auth.getSession();
  if (session) await loadSession(session);
});
$('setupForm').addEventListener('submit', async e => {
  e.preventDefault();
  if (!setupRequested && !setupSession) return;
  const password = $('setupPassword').value;
  if (password.length < 12 || password !== $('setupConfirm').value) { setFormError('setupError','Use at least 12 characters and enter the same password twice.'); return; }
  const button = e.target.querySelector('[type=submit]'); button.disabled = true;
  setFormError('setupError','');
  try {
    if (!setupSession) {
      const {data:{session}} = await supabase.auth.getSession();
      if (session) { setFormError('setupError','Open the setup page in a private tab or sign out of your other account first.'); return; }
      const email = $('setupEmail').value.trim().toLowerCase();
      const token = $('setupCode').value.trim();
      if (!/^\d{6,10}$/.test(token)) { setFormError('setupError','Enter the one-time code from your invite.'); return; }
      const {error} = await supabase.auth.verifyOtp({email,token,type:'invite'});
      if (error) { setFormError('setupError','This code is invalid, expired, or already used. Ask the owner for help.'); return; }
      setupSession = true; setupRequested = false;
    }
    const {data:updated,error} = await supabase.auth.updateUser({password});
    if (error) { setFormError('setupError','Password was not saved. Try a longer, unique password.'); return; }
    const {data:login,error:signInError} = await supabase.auth.signInWithPassword({email:updated.user.email,password});
    setupSession = false; e.target.reset();
    if (signInError) { showLogin(); setLoginError('Password saved. Sign in with your new password.'); return; }
    await loadSession(login.session);
  } catch { setFormError('setupError','Could not finish setup. Try again.'); }
  finally { button.disabled = false; }
});

let sessionLoad = 0;
async function loadSession(session) {
  if (setupRequested || setupSession) return;
  const load = ++sessionLoad;
  $('appShell').classList.add('hidden');
  raffleRole = null; inviteAdmin = false; currentUser = null; leads = []; boxes = []; team = []; accounts = [];
  clearInviteResult();
  $('accessRequestList').replaceChildren();
  $('accessReview').classList.add('hidden');
  document.querySelectorAll('.modal-backdrop:not(.hidden)').forEach(el => closeModal(el.id));
  if (!session?.user) { showLogin(); return; }
  try {
    const {data:role,error} = await supabase.rpc('raffle_role');
    if (load !== sessionLoad) return;
    if (error) throw error;
    if (!['owner','member'].includes(role)) {
      await supabase.auth.signOut({scope:'local'});
      showLogin(); setLoginError('This account does not have access to the raffle workspace.');
      return;
    }
    if (role === 'member') {
      const {error:setupError} = await supabase.rpc('raffle_complete_setup');
      if (load !== sessionLoad) return;
      if (setupError) throw setupError;
    }
    const {data:invitePermission} = await supabase.rpc('raffle_can_invite');
    if (load !== sessionLoad) return;
    inviteAdmin = invitePermission === true;
    raffleRole = role; currentUser = session.user;
    await loadData();
    if (load === sessionLoad) { setLoginError(''); showApp(); setPage('overview'); }
  } catch { if (load === sessionLoad) { showLogin(); setLoginError('Could not load your workspace. Try signing in again.'); } }
}

async function initialize() {
  if (!configured) { showLogin(); return; }
  if (setupRequested) showLogin();
  supabase.auth.onAuthStateChange((event, session) => {
    if (event === 'TOKEN_REFRESHED' || event === 'USER_UPDATED') return;
    setTimeout(() => { if (!(event === 'SIGNED_IN' && currentUser?.id === session?.user?.id)) void loadSession(session); },0);
  });
}
$('openAccessRequest').addEventListener('click', () => {
  requestingAccess = true; $('accessRequestStatus').textContent = ''; showLogin(); $('requestName').focus();
});
$('backToRaffleLogin').addEventListener('click', () => {
  requestingAccess = false; $('accessRequestForm').reset(); showLogin(); $('loginEmail').focus();
});
$('accessRequestForm').addEventListener('submit', async e => {
  e.preventDefault();
  if (!requestingAccess || !configured || currentUser) return;
  const button = e.currentTarget.querySelector('button[type=submit]');
  if (button.disabled) return;
  button.disabled = true;
  try {
    const {error} = await supabase.rpc('raffle_request_access',{
      p_name:$('requestName').value.trim(), p_email:$('requestEmail').value.trim()
    });
    if (!requestingAccess) return;
    $('accessRequestStatus').textContent = error ? (error.code === '22023' ? 'Check your name and email address.' : 'Could not submit your request. Try again later.') : 'Request received. An admin can review it. You do not have access yet.';
    if (!error) $('accessRequestForm').reset();
  } catch { if (requestingAccess) $('accessRequestStatus').textContent = 'Could not submit your request. Try again later.'; }
  finally { button.disabled = false; }
});
async function loadAccessRequests() {
  const version = sessionLoad;
  const list = $('accessRequestList'), status = $('accessReviewStatus');
  $('accessReview').classList.toggle('hidden', !canInvite()); list.replaceChildren();
  if (!canInvite()) return;
  status.textContent = 'Loading requests…';
  try {
    const {data,error} = await supabase.rpc('raffle_list_access_requests');
    if (version !== sessionLoad || !canInvite() || currentPage !== 'settings') return;
    if (error) throw error;
    status.textContent = data.length ? '' : 'No pending requests.';
    for (const request of data) {
      const item = document.createElement('li'); item.style.cssText = 'padding:12px 0;border-bottom:1px solid #e2d9df;overflow-wrap:anywhere';
      const who = document.createElement('p'); who.textContent = `${request.name} (${request.email})`;
      const review = document.createElement('button'); review.type='button'; review.className='button button-primary'; review.textContent='Review and invite';
      const dismiss = document.createElement('button'); dismiss.type='button'; dismiss.className='text-button'; dismiss.textContent='Dismiss';
      review.addEventListener('click', () => {
        if (!canInvite() || currentPage !== 'settings' || version !== sessionLoad) return;
        setPage('team'); $('inviteMemberName').value=request.name; $('inviteMemberEmail').value=request.email;
        $('inviteMemberEmail').focus();
      });
      dismiss.addEventListener('click', async () => {
        if (!canInvite() || version !== sessionLoad || !window.confirm(`Dismiss the access request from ${request.email}?`)) return;
        dismiss.disabled=true;
        try {
          const {error} = await supabase.rpc('raffle_dismiss_access_request',{p_id:request.id});
          if (error) throw error;
          if (version === sessionLoad && currentPage === 'settings') void loadAccessRequests();
        } catch { if (version === sessionLoad) status.textContent='Could not dismiss the request. Try again.'; }
        finally { dismiss.disabled=false; }
      });
      item.append(who,review,dismiss); list.append(item);
    }
  } catch { if (version === sessionLoad && currentPage === 'settings') status.textContent='Could not load access requests. Try again.'; }
}
initialize();
