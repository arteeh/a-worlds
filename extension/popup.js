import { formatFingerprint } from './lib/identity.js';
import {
  originToHostPattern,
  parseExactOrigin
} from './lib/protocol.js';
import { effectiveTrustForOrigin } from './lib/state.js';
import { isListExpired } from './lib/trusted-lists.js';

const ui = {
  toggleGuest: document.getElementById('toggle-guest'),
  guestBanner: document.getElementById('guest-banner'),
  toast: document.getElementById('toast'),

  siteOrigin: document.getElementById('site-origin'),
  siteBadge: document.getElementById('site-badge'),
  siteDetail: document.getElementById('site-detail'),
  siteConnectPanel: document.getElementById('site-connect-panel'),
  siteActivatePanel: document.getElementById('site-activate-panel'),
  siteTrustedPanel: document.getElementById('site-trusted-panel'),
  btnTrustSite: document.getElementById('btn-trust-site'),
  btnActivateSite: document.getElementById('btn-activate-site'),
  btnBlockListedSite: document.getElementById('btn-block-listed-site'),
  btnRemoveTrust: document.getElementById('btn-remove-trust'),

  pendingRequestsCard: document.getElementById('pending-requests-card'),
  pendingRequestsList: document.getElementById('pending-requests-list'),

  trustedCount: document.getElementById('trusted-count'),
  grantsList: document.getElementById('grants-list'),
  btnRevokeAll: document.getElementById('btn-revoke-all'),

  listsCount: document.getElementById('lists-count'),
  listPreviewForm: document.getElementById('list-preview-form'),
  listUrlInput: document.getElementById('list-url-input'),
  btnPreviewList: document.getElementById('btn-preview-list'),
  listPreviewCard: document.getElementById('list-preview-card'),
  previewPublisherName: document.getElementById('preview-publisher-name'),
  previewOriginCount: document.getElementById('preview-origin-count'),
  previewPublisherFp: document.getElementById('preview-publisher-fp'),
  previewExpiry: document.getElementById('preview-expiry'),
  previewOriginsList: document.getElementById('preview-origins-list'),
  btnSubscribeList: document.getElementById('btn-subscribe-list'),
  btnCancelPreview: document.getElementById('btn-cancel-preview'),
  btnRefreshAllLists: document.getElementById('btn-refresh-all-lists'),
  subscribedLists: document.getElementById('subscribed-lists'),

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
let currentOriginHasPermission = false;
let pendingListPreview = null;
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

function formatShortDate(iso) {
  const ms = Date.parse(iso);
  if (!Number.isFinite(ms)) return iso || '';
  return new Date(ms).toISOString().slice(0, 10);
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

async function syncCurrentOriginPermission() {
  if (!currentTab.origin) {
    currentOriginHasPermission = false;
    return;
  }
  const pattern = originToHostPattern(currentTab.origin);
  if (!pattern) {
    currentOriginHasPermission = false;
    return;
  }
  try {
    currentOriginHasPermission = Boolean(await chrome.permissions.contains({ origins: [pattern] }));
  } catch {
    currentOriginHasPermission = false;
  }
}

async function refresh() {
  currentTab = await detectActiveTab();
  const reply = await sendCommand({
    type: 'aw-ext:get-state',
    tabId: currentTab.id,
    origin: currentTab.origin
  });
  currentState = reply.state;
  currentIdentity = reply.identity || { exists: false, keyId: null, fingerprint: null, createdAt: null };
  currentPendingRequests = Array.isArray(reply.pendingRequests) ? reply.pendingRequests : [];
  currentOriginHasPermission = Boolean(reply.currentOriginHasPermission);
  render();
}

function render() {
  if (!currentState) return;
  renderHeader();
  renderCurrentSite();
  renderPendingRequests();
  renderTrustedSites();
  renderTrustedLists();
  renderAccount();
}

function renderHeader() {
  ui.toggleGuest.checked = Boolean(currentState.guestMode);
  ui.guestBanner.classList.toggle('hidden', !currentState.guestMode);
}

function renderCurrentSite() {
  const origin = currentTab.origin;
  ui.siteConnectPanel.classList.add('hidden');
  ui.siteActivatePanel.classList.add('hidden');
  ui.siteTrustedPanel.classList.add('hidden');

  if (!origin) {
    ui.siteOrigin.textContent = 'Unavailable on this page';
    ui.siteBadge.textContent = 'Unavailable';
    ui.siteBadge.className = 'badge badge-muted';
    ui.siteDetail.textContent = 'Only https:// sites can be trusted.';
    return;
  }

  ui.siteOrigin.textContent = origin;
  const trust = effectiveTrustForOrigin(currentState, origin);

  if (trust.source === 'denied') {
    const overridesList = Array.isArray(trust.publisherNames) && trust.publisherNames.length > 0;
    ui.siteBadge.textContent = overridesList ? 'Blocked' : 'Guest';
    ui.siteBadge.className = overridesList ? 'badge badge-warn' : 'badge badge-muted';
    ui.siteDetail.textContent = overridesList
      ? `Blocked locally (overrides subscribed list: ${trust.publisherNames.join(', ')}).`
      : 'Removed locally. Visiting as guest.';
    ui.siteConnectPanel.classList.remove('hidden');
    return;
  }

  if (!trust.trusted) {
    ui.siteBadge.textContent = 'Guest';
    ui.siteBadge.className = 'badge badge-muted';
    ui.siteDetail.textContent = 'Visiting as guest. No account, friends, avatar or saved sites are shared.';
    ui.siteConnectPanel.classList.remove('hidden');
    return;
  }

  if (trust.source === 'subscription' && !currentOriginHasPermission) {
    const publishers = trust.publisherNames.join(', ');
    ui.siteBadge.textContent = 'Access needed';
    ui.siteBadge.className = 'badge badge-warn';
    ui.siteDetail.textContent = `In subscribed list (${publishers}) — grant browser access to activate.`;
    ui.siteActivatePanel.classList.remove('hidden');
    return;
  }

  if (trust.source === 'local' && !currentOriginHasPermission) {
    ui.siteBadge.textContent = 'Access needed';
    ui.siteBadge.className = 'badge badge-warn';
    ui.siteDetail.textContent = 'Trusted directly — grant browser access to activate.';
    ui.siteConnectPanel.classList.remove('hidden');
    return;
  }

  ui.siteBadge.textContent = currentState.guestMode ? 'Guest mode' : 'Trusted';
  ui.siteBadge.className = currentState.guestMode ? 'badge badge-warn' : 'badge badge-ok';
  const sourceLabel =
    trust.source === 'subscription'
      ? `Trusted via ${trust.publisherNames.join(', ')}.`
      : 'Trusted directly.';
  ui.siteDetail.textContent = currentState.guestMode
    ? `${sourceLabel} Guest mode is pausing sharing right now.`
    : `${sourceLabel} Loads your avatar, saved sites, settings and account automatically.`;
  ui.siteTrustedPanel.classList.remove('hidden');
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
    title.textContent = req.unverifiedLabel ? `${req.unverifiedLabel} (${req.direction})` : `Friend request (${req.direction})`;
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
    empty.textContent = 'No directly trusted sites yet.';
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

function renderListPreview() {
  if (!pendingListPreview) {
    ui.listPreviewCard.classList.add('hidden');
    ui.previewOriginsList.textContent = '';
    return;
  }

  ui.listPreviewCard.classList.remove('hidden');
  ui.previewPublisherName.textContent = pendingListPreview.publisherName;
  const count = pendingListPreview.origins.length;
  ui.previewOriginCount.textContent = `${count} site${count === 1 ? '' : 's'}`;
  ui.previewPublisherFp.textContent = pendingListPreview.publisherFingerprint;
  ui.previewExpiry.textContent = `Expires ${formatShortDate(pendingListPreview.expiresAt)} · seq ${pendingListPreview.sequence}`;
  ui.btnSubscribeList.textContent = pendingListPreview.alreadySubscribed ? 'Update subscription' : 'Subscribe';

  ui.previewOriginsList.textContent = '';
  if (count === 0) {
    const li = document.createElement('li');
    li.className = 'muted';
    li.textContent = 'No sites in this list.';
    ui.previewOriginsList.append(li);
    return;
  }

  const deniedSet = new Set(pendingListPreview.deniedOrigins || []);
  for (const origin of pendingListPreview.origins) {
    const li = document.createElement('li');
    li.textContent = deniedSet.has(origin) ? `${origin} (blocked locally)` : origin;
    ui.previewOriginsList.append(li);
  }
}

function renderTrustedLists() {
  renderListPreview();
  ui.subscribedLists.textContent = '';
  const lists = Object.values((currentState && currentState.trustedLists) || {});
  ui.listsCount.textContent = String(lists.length);
  ui.btnRefreshAllLists.disabled = lists.length === 0;

  if (lists.length === 0) {
    const empty = document.createElement('li');
    empty.className = 'empty-row';
    empty.textContent = 'No subscribed lists yet.';
    ui.subscribedLists.append(empty);
    return;
  }

  for (const list of lists) {
    const expired = isListExpired(list);
    const li = document.createElement('li');
    li.className = 'item-row item-row-stacked';

    const top = document.createElement('div');
    top.className = 'item-row-top';

    const main = document.createElement('div');
    main.className = 'item-main';
    const title = document.createElement('span');
    title.className = 'item-title';
    title.textContent = list.publisherName;

    const meta = document.createElement('span');
    meta.className = 'item-sub';
    const siteCount = Array.isArray(list.origins) ? list.origins.length : 0;
    meta.textContent = `${siteCount} site${siteCount === 1 ? '' : 's'} · seq ${list.sequence} · ${expired ? 'expired' : 'expires'} ${formatShortDate(list.expiresAt)}`;

    const fp = document.createElement('span');
    fp.className = 'item-sub mono';
    fp.textContent = formatFingerprint(list.publisherId);

    const urlLine = document.createElement('span');
    urlLine.className = 'item-sub mono';
    urlLine.textContent = list.url;

    main.append(title, meta, fp, urlLine);

    if (list.lastError) {
      const errLine = document.createElement('span');
      errLine.className = 'item-error';
      errLine.textContent = `Refresh error: ${list.lastError}`;
      main.append(errLine);
    }

    top.append(main);
    if (expired) {
      const badge = document.createElement('span');
      badge.className = 'badge badge-warn';
      badge.textContent = 'Expired';
      top.append(badge);
    }

    const actions = document.createElement('div');
    actions.className = 'item-actions';

    const btnRefresh = document.createElement('button');
    btnRefresh.type = 'button';
    btnRefresh.className = 'btn btn-xs btn-ghost';
    btnRefresh.textContent = 'Refresh';
    btnRefresh.addEventListener('click', () => refreshSingleList(list.url));

    const btnUnsub = document.createElement('button');
    btnUnsub.type = 'button';
    btnUnsub.className = 'btn btn-xs btn-danger';
    btnUnsub.textContent = 'Unsubscribe';
    btnUnsub.addEventListener('click', () => unsubscribeList(list.url, list.publisherName));

    actions.append(btnRefresh, btnUnsub);
    li.append(top, actions);
    ui.subscribedLists.append(li);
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
    await syncCurrentOriginPermission();
    render();
    showToast(`Trusted ${currentTab.origin}.`);
  } catch (err) {
    showToast(err.message, 'error');
  }
}

async function activateListedCurrentSite() {
  if (!currentTab.origin) return;
  const pattern = originToHostPattern(currentTab.origin);
  if (!pattern) return;

  try {
    const granted = await chrome.permissions.request({ origins: [pattern] });
    if (!granted) {
      showToast('Browser access declined. Staying as guest.', 'error');
      return;
    }
    const reply = await sendCommand({
      type: 'aw-ext:activate-origin',
      origin: currentTab.origin,
      tabId: currentTab.id
    });
    currentState = reply.state;
    await syncCurrentOriginPermission();
    render();
    showToast(`Activated ${currentTab.origin}.`);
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
    await syncCurrentOriginPermission();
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
    await syncCurrentOriginPermission();
    render();
    showToast('Removed trust for all directly trusted sites.');
  } catch (err) {
    showToast(err.message, 'error');
  }
}

async function previewTrustedList(event) {
  event.preventDefault();
  const rawUrl = ui.listUrlInput.value.trim();
  if (!rawUrl) return;

  ui.btnPreviewList.disabled = true;
  try {
    const reply = await sendCommand({
      type: 'aw-ext:preview-trusted-list',
      url: rawUrl
    });
    pendingListPreview = reply.preview;
    renderTrustedLists();
    showToast(`Verified list from ${reply.preview.publisherName}.`);
  } catch (err) {
    pendingListPreview = null;
    renderTrustedLists();
    showToast(err.message, 'error');
  } finally {
    ui.btnPreviewList.disabled = false;
  }
}

async function subscribePreviewedList() {
  if (!pendingListPreview) return;
  const preview = pendingListPreview;
  ui.btnSubscribeList.disabled = true;

  try {
    const patterns = Array.from(
      new Set(
        (preview.missingPermissionOrigins || [])
          .map((origin) => originToHostPattern(origin))
          .filter(Boolean)
      )
    );

    if (patterns.length > 0) {
      await chrome.permissions.request({ origins: patterns });
    }

    const reply = await sendCommand({
      type: 'aw-ext:subscribe-trusted-list',
      url: preview.url,
      signedList: preview.signedList,
      tabId: currentTab.id
    });

    currentState = reply.state;
    pendingListPreview = null;
    ui.listUrlInput.value = '';
    await syncCurrentOriginPermission();
    render();

    const pendingCount = Array.isArray(reply.pendingPermissionOrigins)
      ? reply.pendingPermissionOrigins.length
      : 0;
    if (pendingCount > 0) {
      showToast(
        `Subscribed to ${preview.publisherName}. Grant browser access on ${pendingCount} site${pendingCount === 1 ? '' : 's'} to activate.`
      );
    } else {
      showToast(`Subscribed to ${preview.publisherName}.`);
    }
  } catch (err) {
    showToast(err.message, 'error');
  } finally {
    ui.btnSubscribeList.disabled = false;
  }
}

async function refreshSingleList(url) {
  try {
    const reply = await sendCommand({
      type: 'aw-ext:refresh-trusted-lists',
      url,
      force: true
    });
    currentState = reply.state;
    await syncCurrentOriginPermission();
    render();
    const outcome = Array.isArray(reply.results) ? reply.results[0] : null;
    if (outcome && !outcome.ok) {
      showToast(outcome.error || 'Refresh failed. Cached list kept.', 'error');
    } else {
      showToast('Trusted list refreshed.');
    }
  } catch (err) {
    showToast(err.message, 'error');
  }
}

async function refreshAllLists() {
  ui.btnRefreshAllLists.disabled = true;
  try {
    const reply = await sendCommand({
      type: 'aw-ext:refresh-trusted-lists',
      force: true
    });
    currentState = reply.state;
    await syncCurrentOriginPermission();
    render();
    const failed = (reply.results || []).filter((item) => !item.ok);
    if (failed.length > 0) {
      showToast(`${failed.length} list refresh${failed.length === 1 ? '' : 'es'} failed. Cached data kept.`, 'error');
    } else {
      showToast('All trusted lists refreshed.');
    }
  } catch (err) {
    showToast(err.message, 'error');
  } finally {
    ui.btnRefreshAllLists.disabled = Object.keys((currentState && currentState.trustedLists) || {}).length === 0;
  }
}

async function unsubscribeList(url, publisherName) {
  try {
    const reply = await sendCommand({
      type: 'aw-ext:unsubscribe-trusted-list',
      url
    });
    currentState = reply.state;
    await syncCurrentOriginPermission();
    render();
    showToast(`Unsubscribed from ${publisherName}.`);
  } catch (err) {
    showToast(err.message, 'error');
  }
}

async function acceptFriendRequest(req) {
  try {
    const reply = await sendCommand({
      type: 'aw-ext:accept-contact',
      requestId: req.id,
      nickname: req.unverifiedLabel || ''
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
ui.btnActivateSite.addEventListener('click', activateListedCurrentSite);
ui.btnBlockListedSite.addEventListener('click', () => {
  if (currentTab.origin) revokeOrigin(currentTab.origin);
});
ui.btnRemoveTrust.addEventListener('click', () => {
  if (currentTab.origin) revokeOrigin(currentTab.origin);
});
ui.btnRevokeAll.addEventListener('click', revokeAllSites);

ui.listPreviewForm.addEventListener('submit', previewTrustedList);
ui.btnSubscribeList.addEventListener('click', subscribePreviewedList);
ui.btnCancelPreview.addEventListener('click', () => {
  pendingListPreview = null;
  renderTrustedLists();
});
ui.btnRefreshAllLists.addEventListener('click', refreshAllLists);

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
    const reply = await sendCommand({ type: 'aw-ext:import-state', payload: parsed });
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
    'This permanently removes your account, friends, trusted sites, trusted lists, saved sites and preferences from this browser.'
  );
  if (!confirmed) return;
  try {
    const reply = await sendCommand({ type: 'aw-ext:delete-all' });
    currentState = reply.state;
    currentIdentity = reply.identity;
    currentPendingRequests = reply.pendingRequests || [];
    pendingListPreview = null;
    await syncCurrentOriginPermission();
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
