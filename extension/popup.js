import {
  originToHostPattern,
  parseExactOrigin
} from './lib/protocol.js';

const ui = {
  toggleGuest: document.getElementById('toggle-guest'),
  guestBanner: document.getElementById('guest-banner'),
  toast: document.getElementById('toast'),

  siteOrigin: document.getElementById('site-origin'),
  siteBadge: document.getElementById('site-badge'),
  siteDetail: document.getElementById('site-detail'),
  siteConnectPanel: document.getElementById('site-connect-panel'),
  siteTrustedPanel: document.getElementById('site-trusted-panel'),
  btnTrustSite: document.getElementById('btn-trust-site'),
  btnRemoveTrust: document.getElementById('btn-remove-trust'),

  pendingRequestsCard: document.getElementById('pending-requests-card'),
  pendingRequestsList: document.getElementById('pending-requests-list'),

  trustedCount: document.getElementById('trusted-count'),
  grantsList: document.getElementById('grants-list'),
  btnRevokeAll: document.getElementById('btn-revoke-all'),

  identityBadge: document.getElementById('identity-badge'),
  accountStatus: document.getElementById('account-status'),
  identityFingerprint: document.getElementById('identity-fingerprint'),
  accountDetails: document.getElementById('account-details'),
  btnGenerateIdentity: document.getElementById('btn-generate-identity'),
  btnAccountSession: document.getElementById('account-session'),
  contactsList: document.getElementById('contacts-list'),

  btnExport: document.getElementById('btn-export'),
  btnImport: document.getElementById('btn-import'),
  fileImport: document.getElementById('file-import'),
  btnDeleteIdentity: document.getElementById('btn-delete-identity'),
  btnDeleteAll: document.getElementById('btn-delete-all'),
  deleteDialog: document.getElementById('delete-confirmation'),
  deleteTitle: document.getElementById('delete-title'),
  deleteLoss: document.getElementById('delete-loss')
};

let currentState = null;
let currentIdentity = { exists: false, keyId: null, fingerprint: null, createdAt: null };
let currentPendingRequests = [];
let currentTab = { id: null, url: null, origin: null };
let toastTimer = null;

function showToast(text, kind = 'ok') {
  ui.toast.textContent = text;
  ui.toast.classList.remove('hidden', 'toast-ok', 'toast-error');
  ui.toast.classList.add(kind === 'error' ? 'toast-error' : 'toast-ok');
  if (toastTimer) clearTimeout(toastTimer);
  toastTimer = setTimeout(() => {
    ui.toast.classList.add('hidden');
  }, 3600);
}

async function sendCommand(payload) {
  const reply = await chrome.runtime.sendMessage(payload);
  if (!reply || !reply.ok) {
    throw new Error(reply && reply.error ? reply.error : 'Request failed.');
  }
  return reply;
}

async function confirmDeletion(title, loss) {
  ui.deleteTitle.textContent = title;
  ui.deleteLoss.textContent = loss;
  return new Promise((resolve) => {
    ui.deleteDialog.addEventListener(
      'close',
      () => resolve(ui.deleteDialog.returnValue === 'delete'),
      { once: true }
    );
    ui.deleteDialog.showModal();
  });
}

async function detectActiveTab() {
  try {
    const tabs = await chrome.tabs.query({ active: true, currentWindow: true });
    const tab = tabs && tabs[0];
    if (!tab || typeof tab.id !== 'number') {
      return { id: null, url: null, origin: null };
    }
    const origin = parseExactOrigin(tab.url);
    return {
      id: tab.id,
      url: typeof tab.url === 'string' ? tab.url : null,
      origin
    };
  } catch {
    return { id: null, url: null, origin: null };
  }
}

async function refresh() {
  currentTab = await detectActiveTab();
  const reply = await sendCommand({
    type: 'aw-ext:get-state',
    tabId: currentTab.id
  });
  currentState = reply.state;
  currentIdentity = reply.identity || { exists: false, keyId: null, fingerprint: null, createdAt: null };
  currentPendingRequests = Array.isArray(reply.pendingRequests) ? reply.pendingRequests : [];
  render();
}

function render() {
  if (!currentState) return;
  renderHeader();
  renderCurrentSite();
  renderPendingRequests();
  renderTrustedSites();
  renderAccount();
}

function renderHeader() {
  ui.toggleGuest.checked = Boolean(currentState.guestMode);
  ui.guestBanner.classList.toggle('hidden', !currentState.guestMode);
}

function renderCurrentSite() {
  const origin = currentTab.origin;
  if (!origin) {
    ui.siteOrigin.textContent = 'Unavailable on this page';
    ui.siteBadge.textContent = 'Unavailable';
    ui.siteBadge.className = 'badge badge-muted';
    ui.siteDetail.textContent = 'Only https:// sites can be trusted.';
    ui.siteConnectPanel.classList.add('hidden');
    ui.siteTrustedPanel.classList.add('hidden');
    return;
  }

  ui.siteOrigin.textContent = origin;
  const grant = currentState.grants[origin];

  if (!grant) {
    ui.siteBadge.textContent = 'Guest';
    ui.siteBadge.className = 'badge badge-muted';
    ui.siteDetail.textContent = 'Visiting as guest. No account, friends, avatar or saved sites are disclosed.';
    ui.siteConnectPanel.classList.remove('hidden');
    ui.siteTrustedPanel.classList.add('hidden');
    return;
  }

  ui.siteConnectPanel.classList.add('hidden');
  ui.siteTrustedPanel.classList.remove('hidden');

  if (currentState.guestMode) {
    ui.siteBadge.textContent = 'Guest override';
    ui.siteBadge.className = 'badge badge-warn';
    ui.siteDetail.textContent = 'Trusted, but Guest mode is on. Turn Guest off to return as yourself.';
  } else {
    ui.siteBadge.textContent = 'Trusted';
    ui.siteBadge.className = 'badge badge-ok';
    ui.siteDetail.textContent = 'Your avatar, account, saved sites and preferences apply automatically. Microphone stays off until you enable it.';
  }
}

function renderPendingRequests() {
  ui.pendingRequestsList.textContent = '';
  const hasPending = currentPendingRequests.length > 0;
  ui.pendingRequestsCard.classList.toggle('hidden', !hasPending);
  if (!hasPending) return;

  for (const req of currentPendingRequests) {
    const li = document.createElement('li');
    li.className = 'item-row';

    const main = document.createElement('div');
    main.className = 'item-main';
    const title = document.createElement('span');
    title.className = 'item-title';
    title.textContent = req.label ? `${req.label} (${req.direction})` : `Friend request (${req.direction})`;
    const sub = document.createElement('span');
    sub.className = 'item-sub mono';
    sub.textContent = `${req.fingerprint} · ${req.origin}`;
    main.append(title, sub);

    const actions = document.createElement('div');
    actions.className = 'item-actions';

    const btnAccept = document.createElement('button');
    btnAccept.type = 'button';
    btnAccept.className = 'btn btn-xs btn-primary';
    btnAccept.textContent = 'Accept';
    btnAccept.addEventListener('click', () => acceptFriendRequest(req));

    const btnDismiss = document.createElement('button');
    btnDismiss.type = 'button';
    btnDismiss.className = 'btn btn-xs btn-ghost';
    btnDismiss.textContent = 'Ignore';
    btnDismiss.addEventListener('click', () => dismissFriendRequest(req.id));

    actions.append(btnAccept, btnDismiss);
    li.append(main, actions);
    ui.pendingRequestsList.append(li);
  }
}

function renderTrustedSites() {
  ui.grantsList.textContent = '';
  const origins = Object.keys(currentState.grants || {});
  ui.trustedCount.textContent = String(origins.length);
  ui.btnRevokeAll.disabled = origins.length === 0;

  if (origins.length === 0) {
    const empty = document.createElement('li');
    empty.className = 'empty-row';
    empty.textContent = 'No trusted sites yet.';
    ui.grantsList.append(empty);
    return;
  }

  for (const origin of origins) {
    const li = document.createElement('li');
    li.className = 'item-row';

    const main = document.createElement('div');
    main.className = 'item-main';
    const title = document.createElement('span');
    title.className = 'item-title mono';
    title.textContent = origin;
    main.append(title);

    const actions = document.createElement('div');
    actions.className = 'item-actions';
    const btnRevoke = document.createElement('button');
    btnRevoke.type = 'button';
    btnRevoke.className = 'btn btn-xs btn-danger';
    btnRevoke.textContent = 'Remove';
    btnRevoke.addEventListener('click', () => revokeOrigin(origin));
    actions.append(btnRevoke);

    li.append(main, actions);
    ui.grantsList.append(li);
  }
}

function renderAccount() {
  const exists = Boolean(currentIdentity && currentIdentity.exists);
  const signedIn = exists && !currentState.guestMode;
  ui.identityBadge.textContent = signedIn ? 'Signed in' : exists ? 'Signed out' : 'Guest';
  ui.identityBadge.className = signedIn ? 'badge badge-ok' : exists ? 'badge badge-warn' : 'badge badge-muted';
  ui.accountStatus.textContent = signedIn
    ? 'Signed in automatically on trusted sites.'
    : exists
      ? 'Account saved on this browser. Turn Guest off to sign back in.'
      : 'No account yet. Create one to add mutual friends across trusted sites.';

  ui.btnGenerateIdentity.classList.toggle('hidden', exists);
  ui.btnAccountSession.classList.toggle('hidden', !exists);
  ui.btnAccountSession.textContent = currentState.guestMode ? 'Sign in' : 'Sign out';
  ui.btnDeleteIdentity.classList.toggle('hidden', !exists);
  ui.accountDetails.classList.toggle('hidden', !exists);
  ui.identityFingerprint.textContent = exists ? currentIdentity.fingerprint || '' : '';

  ui.contactsList.textContent = '';
  const contacts = Object.values(currentState.contacts || {});
  if (contacts.length === 0) {
    const empty = document.createElement('li');
    empty.className = 'empty-row';
    empty.textContent = 'No friends yet.';
    ui.contactsList.append(empty);
    return;
  }

  for (const contact of contacts) {
    const li = document.createElement('li');
    li.className = 'item-row';

    const main = document.createElement('div');
    main.className = 'item-main';
    const title = document.createElement('span');
    title.className = 'item-title';
    title.textContent = contact.nickname || contact.fingerprint;
    const sub = document.createElement('span');
    sub.className = 'item-sub mono';
    sub.textContent = contact.fingerprint;
    main.append(title, sub);

    const actions = document.createElement('div');
    actions.className = 'item-actions';
    const btnRemove = document.createElement('button');
    btnRemove.type = 'button';
    btnRemove.className = 'btn btn-xs btn-danger';
    btnRemove.textContent = 'Remove';
    btnRemove.addEventListener('click', () => removeFriend(contact));
    actions.append(btnRemove);

    li.append(main, actions);
    ui.contactsList.append(li);
  }
}

async function trustCurrentSite() {
  if (!currentTab.origin) return;
  const pattern = originToHostPattern(currentTab.origin);
  if (!pattern) return;

  try {
    const granted = await chrome.permissions.request({ origins: [pattern] });
    if (!granted) {
      showToast('Permission declined. Staying as guest.', 'error');
      return;
    }
    const reply = await sendCommand({
      type: 'aw-ext:grant-origin',
      origin: currentTab.origin,
      tabId: currentTab.id
    });
    currentState = reply.state;
    render();
    showToast(`Trusted ${currentTab.origin}.`);
  } catch (err) {
    showToast(err.message, 'error');
  }
}

async function revokeOrigin(origin) {
  try {
    const reply = await sendCommand({
      type: 'aw-ext:revoke-origin',
      origin
    });
    currentState = reply.state;
    render();
    showToast(`Removed trust for ${origin}.`);
  } catch (err) {
    showToast(err.message, 'error');
  }
}

async function revokeAllSites() {
  try {
    const reply = await sendCommand({ type: 'aw-ext:revoke-all' });
    currentState = reply.state;
    render();
    showToast('Removed trust for all sites.');
  } catch (err) {
    showToast(err.message, 'error');
  }
}

async function acceptFriendRequest(req) {
  try {
    const reply = await sendCommand({
      type: 'aw-ext:accept-contact',
      requestId: req.id,
      nickname: req.label || ''
    });
    currentState = reply.state;
    currentPendingRequests = reply.pendingRequests || [];
    render();
    showToast('Friend added.');
  } catch (err) {
    showToast(err.message, 'error');
  }
}

async function dismissFriendRequest(requestId) {
  try {
    const reply = await sendCommand({
      type: 'aw-ext:dismiss-request',
      requestId
    });
    currentPendingRequests = reply.pendingRequests || [];
    render();
  } catch (err) {
    showToast(err.message, 'error');
  }
}

async function removeFriend(contact) {
  try {
    const reply = await sendCommand({
      type: 'aw-ext:remove-contact',
      keyId: contact.keyId
    });
    currentState = reply.state;
    render();
    showToast('Friend removed.');
  } catch (err) {
    showToast(err.message, 'error');
  }
}

ui.toggleGuest.addEventListener('change', async () => {
  try {
    const reply = await sendCommand({
      type: 'aw-ext:set-guest-mode',
      enabled: ui.toggleGuest.checked
    });
    currentState = reply.state;
    render();
    showToast(currentState.guestMode ? 'Guest mode on.' : 'Guest mode off.');
  } catch (err) {
    showToast(err.message, 'error');
  }
});

ui.btnTrustSite.addEventListener('click', trustCurrentSite);
ui.btnRemoveTrust.addEventListener('click', () => {
  if (currentTab.origin) revokeOrigin(currentTab.origin);
});
ui.btnRevokeAll.addEventListener('click', revokeAllSites);

ui.btnGenerateIdentity.addEventListener('click', async () => {
  try {
    const reply = await sendCommand({ type: 'aw-ext:generate-identity' });
    currentState = reply.state;
    currentIdentity = reply.identity;
    render();
    showToast('Account created in this browser.');
  } catch (err) {
    showToast(err.message, 'error');
  }
});

ui.btnAccountSession.addEventListener('click', async () => {
  try {
    const reply = await sendCommand({
      type: 'aw-ext:set-guest-mode',
      enabled: !currentState.guestMode
    });
    currentState = reply.state;
    render();
    showToast(currentState.guestMode ? 'Signed out. Visiting as guest.' : 'Signed back in.');
  } catch (err) {
    showToast(err.message, 'error');
  }
});

ui.btnDeleteIdentity.addEventListener('click', async () => {
  const confirmed = await confirmDeletion(
    'Delete this account permanently?',
    'This removes your account from this browser. It cannot be restored and friends will need to add you again.'
  );
  if (!confirmed) return;
  try {
    const reply = await sendCommand({ type: 'aw-ext:delete-identity' });
    currentState = reply.state;
    currentIdentity = reply.identity;
    currentPendingRequests = reply.pendingRequests || [];
    render();
    showToast('Account deleted.');
  } catch (err) {
    showToast(err.message, 'error');
  }
});

ui.btnExport.addEventListener('click', async () => {
  try {
    const reply = await sendCommand({ type: 'aw-ext:export-state' });
    const blob = new Blob([JSON.stringify(reply.data, null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = 'a-worlds-backup.json';
    link.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
    showToast('Backup exported.');
  } catch (err) {
    showToast(err.message, 'error');
  }
});

ui.btnImport.addEventListener('click', () => {
  ui.fileImport.value = '';
  ui.fileImport.click();
});

ui.fileImport.addEventListener('change', async () => {
  const file = ui.fileImport.files && ui.fileImport.files[0];
  if (!file) return;
  try {
    const text = await file.text();
    const parsed = JSON.parse(text);
    const reply = await sendCommand({ type: 'aw-ext:import-state', data: parsed });
    currentState = reply.state;
    render();
    showToast('Backup imported.');
  } catch (err) {
    showToast(err.message || 'Could not import backup.', 'error');
  }
});

ui.btnDeleteAll.addEventListener('click', async () => {
  const confirmed = await confirmDeletion(
    'Delete all local A-Worlds data?',
    'This permanently removes your account, friends, trusted sites, saved sites and preferences from this browser.'
  );
  if (!confirmed) return;
  try {
    const reply = await sendCommand({ type: 'aw-ext:delete-all' });
    currentState = reply.state;
    currentIdentity = reply.identity;
    currentPendingRequests = reply.pendingRequests || [];
    render();
    showToast('All local data deleted.');
  } catch (err) {
    showToast(err.message, 'error');
  }
});

refresh().catch((err) => {
  ui.siteOrigin.textContent = 'Error';
  ui.siteDetail.textContent = err.message;
});
