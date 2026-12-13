/**
 * Trusted extension popup UI for the A-Worlds Personal Client.
 * All browser host permissions are requested strictly on explicit user click.
 */

import {
  originToHostPattern,
  parseExactOrigin,
  sanitizeName,
  validateHttpsUrl
} from './lib/protocol.js';

const $ = (id) => document.getElementById(id);

let currentState = null;
let activeTab = null;
let activeOrigin = null;
let activePageInfo = null;
let identityInfo = { exists: false, keyId: null, fingerprint: null, createdAt: null };
let pendingRequests = [];
let activeTabPeers = [];
let confirmDeleteArmed = false;
let confirmDeleteKeyArmed = false;
let toastTimer = null;

function showToast(message, kind = 'info') {
  const el = $('toast');
  el.textContent = message;
  el.className = `toast ${kind === 'error' ? 'error' : kind === 'ok' ? 'ok' : ''}`;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => {
    el.classList.add('hidden');
  }, 3600);
}

async function send(type, payload = {}) {
  return chrome.runtime.sendMessage({ type, ...payload });
}

async function refresh() {
  const tabs = await chrome.tabs.query({ active: true, currentWindow: true });
  activeTab = tabs && tabs[0] ? tabs[0] : null;
  activeOrigin = activeTab && activeTab.url ? parseExactOrigin(activeTab.url) : null;

  const res = await send('aw-ext:get-state', {
    tabId: activeTab ? activeTab.id : -1
  });
  if (!res || !res.ok) {
    showToast((res && res.error) || 'Failed to load client state.', 'error');
    return;
  }
  currentState = res.state;
  activePageInfo = res.pageInfo || null;
  identityInfo = res.identity || { exists: false, keyId: null, fingerprint: null, createdAt: null };
  pendingRequests = Array.isArray(res.pendingRequests) ? res.pendingRequests : [];
  activeTabPeers = Array.isArray(res.activeTabPeers) ? res.activeTabPeers : [];
  render();
}

function renderSiteCard() {
  const originEl = $('site-origin');
  const badgeEl = $('site-badge');
  const detailEl = $('site-detail');
  const connectPanel = $('site-connect-panel');
  const grantedPanel = $('site-granted-panel');

  if (!activeOrigin) {
    originEl.textContent = activeTab && activeTab.url ? activeTab.url : 'No active webpage';
    badgeEl.textContent = 'HTTPS only';
    badgeEl.className = 'badge badge-muted';
    detailEl.textContent = 'Open an https:// A-Worlds site to connect.';
    connectPanel.classList.add('hidden');
    grantedPanel.classList.add('hidden');
    return;
  }

  originEl.textContent = activeOrigin;
  const grant = currentState.grants[activeOrigin];

  if (!grant) {
    badgeEl.textContent = 'Not connected';
    badgeEl.className = 'badge badge-muted';
    detailEl.textContent = 'This site has no access until you click Allow.';
    connectPanel.classList.remove('hidden');
    grantedPanel.classList.add('hidden');
    return;
  }

  connectPanel.classList.add('hidden');
  grantedPanel.classList.remove('hidden');

  if (currentState.guestMode) {
    badgeEl.textContent = 'Guest mode';
    badgeEl.className = 'badge badge-warn';
    detailEl.textContent = 'Paused while Guest session is active.';
  } else {
    badgeEl.textContent = 'Connected';
    badgeEl.className = 'badge badge-ok';
    if (activePageInfo && activePageInfo.hasRequested) {
      const caps = activePageInfo.capabilities.length
        ? activePageInfo.capabilities.join(', ')
        : 'none';
      detailEl.textContent = `Page requested: ${caps}.`;
    } else {
      detailEl.textContent = 'Approved. Waiting for an A-Worlds client request (inert on regular pages).';
    }
  }

  $('grant-cap-avatar').checked = Boolean(grant.capabilities.avatar);
  $('grant-cap-preferences').checked = Boolean(grant.capabilities.preferences);
  $('grant-cap-destination').checked = Boolean(grant.capabilities.destination);
  $('grant-cap-identity').checked = Boolean(grant.capabilities.identity);

  const select = $('site-avatar-select');
  select.textContent = '';
  const defaultOpt = document.createElement('option');
  defaultOpt.value = '';
  const activeAv = currentState.wardrobe.find((a) => a.id === currentState.activeAvatarId);
  defaultOpt.textContent = activeAv ? `Active (${activeAv.name})` : 'Active (Guest robot)';
  select.appendChild(defaultOpt);

  for (const avatar of currentState.wardrobe) {
    const opt = document.createElement('option');
    opt.value = avatar.id;
    opt.textContent = avatar.name;
    select.appendChild(opt);
  }
  select.value = grant.avatarId || '';
}

function renderWardrobe() {
  const list = $('wardrobe-list');
  const summary = $('active-avatar-summary');
  list.textContent = '';

  const activeAv = currentState.wardrobe.find((a) => a.id === currentState.activeAvatarId);
  summary.textContent = activeAv ? `Active: ${activeAv.name}` : 'Active: Guest robot';
  $('btn-use-robot').disabled = !activeAv;

  if (currentState.wardrobe.length === 0) {
    const empty = document.createElement('li');
    empty.className = 'empty-state';
    empty.textContent = 'No public avatars saved yet. Add an HTTPS .glb or .vrm URL below.';
    list.appendChild(empty);
    return;
  }

  for (const avatar of currentState.wardrobe) {
    const isActive = avatar.id === currentState.activeAvatarId;
    const li = document.createElement('li');
    li.className = `item${isActive ? ' active' : ''}`;

    const text = document.createElement('div');
    text.className = 'item-text';
    const title = document.createElement('span');
    title.className = 'item-title truncate';
    title.textContent = avatar.name;
    const sub = document.createElement('span');
    sub.className = 'item-sub mono truncate';
    sub.textContent = avatar.url;
    text.append(title, sub);

    const actions = document.createElement('div');
    actions.className = 'item-actions';

    const selectBtn = document.createElement('button');
    selectBtn.type = 'button';
    selectBtn.className = `btn btn-xs ${isActive ? 'btn-primary' : 'btn-ghost'}`;
    selectBtn.textContent = isActive ? 'Selected' : 'Use';
    selectBtn.disabled = isActive;
    selectBtn.addEventListener('click', async () => {
      const res = await send('aw-ext:select-avatar', { id: avatar.id });
      if (!res.ok) return showToast(res.error, 'error');
      currentState = res.state;
      render();
      showToast(`Selected ${avatar.name}.`, 'ok');
    });

    const delBtn = document.createElement('button');
    delBtn.type = 'button';
    delBtn.className = 'btn btn-xs btn-danger';
    delBtn.textContent = 'Del';
    delBtn.addEventListener('click', async () => {
      const res = await send('aw-ext:remove-avatar', { id: avatar.id });
      if (!res.ok) return showToast(res.error, 'error');
      currentState = res.state;
      render();
      showToast(`Removed ${avatar.name}.`);
    });

    actions.append(selectBtn, delBtn);
    li.append(text, actions);
    list.appendChild(li);
  }
}

function renderComfort() {
  const speed = currentState.preferences.speed;
  const snapAngle = currentState.preferences.snapAngle;
  $('pref-speed').value = String(speed);
  $('pref-speed-value').textContent = `${speed.toFixed(1)} m/s`;

  for (const btn of document.querySelectorAll('.seg-btn')) {
    const angle = Number(btn.dataset.angle);
    btn.classList.toggle('active', angle === snapAngle);
  }
}

function renderSavedSites() {
  const list = $('saved-sites-list');
  list.textContent = '';

  const grant = activeOrigin ? currentState.grants[activeOrigin] : null;
  const canSendDestination = Boolean(
    activeOrigin && activeTab && grant && grant.capabilities.destination && !currentState.guestMode
  );
  $('btn-save-current').disabled = !activeOrigin;

  if (currentState.savedSites.length === 0) {
    const empty = document.createElement('li');
    empty.className = 'empty-state';
    empty.textContent = 'No saved sites yet. Bookmark the current tab or add an HTTPS world.';
    list.appendChild(empty);
    return;
  }

  for (const site of currentState.savedSites) {
    const li = document.createElement('li');
    li.className = 'item';

    const text = document.createElement('div');
    text.className = 'item-text';
    const title = document.createElement('span');
    title.className = 'item-title truncate';
    title.textContent = site.name;
    const sub = document.createElement('span');
    sub.className = 'item-sub mono truncate';
    sub.textContent = site.url;
    text.append(title, sub);

    const actions = document.createElement('div');
    actions.className = 'item-actions';

    const sendBtn = document.createElement('button');
    sendBtn.type = 'button';
    sendBtn.className = 'btn btn-xs btn-primary';
    sendBtn.textContent = 'Send';
    sendBtn.disabled = !canSendDestination;
    sendBtn.title = canSendDestination
      ? `Send only "${site.name}" to ${activeOrigin}`
      : 'Approve this site with "Send site" enabled to share one destination';
    sendBtn.addEventListener('click', async () => {
      const res = await send('aw-ext:send-destination', {
        tabId: activeTab.id,
        origin: activeOrigin,
        siteId: site.id
      });
      if (!res.ok) return showToast(res.error, 'error');
      showToast(`Sent "${site.name}" to ${activeOrigin}.`, 'ok');
    });

    const delBtn = document.createElement('button');
    delBtn.type = 'button';
    delBtn.className = 'btn btn-xs btn-danger';
    delBtn.textContent = 'Del';
    delBtn.addEventListener('click', async () => {
      const res = await send('aw-ext:remove-saved-site', { id: site.id });
      if (!res.ok) return showToast(res.error, 'error');
      currentState = res.state;
      render();
      showToast(`Removed ${site.name}.`);
    });

    actions.append(sendBtn, delBtn);
    li.append(text, actions);
    list.appendChild(li);
  }
}

function renderPrivacyPanel() {
  const grantsList = $('grants-list');
  grantsList.textContent = '';
  const grants = Object.values(currentState.grants);
  $('btn-revoke-all').disabled = grants.length === 0;

  if (grants.length === 0) {
    const empty = document.createElement('li');
    empty.className = 'empty-state';
    empty.textContent = 'No approved sites. The extension has zero site access.';
    grantsList.appendChild(empty);
  } else {
    for (const grant of grants) {
      const li = document.createElement('li');
      li.className = 'item';

      const text = document.createElement('div');
      text.className = 'item-text';
      const title = document.createElement('span');
      title.className = 'item-title mono truncate';
      title.textContent = grant.origin;
      const enabledCaps = Object.entries(grant.capabilities)
        .filter(([, v]) => v)
        .map(([k]) => k);
      const sub = document.createElement('span');
      sub.className = 'item-sub';
      sub.textContent = enabledCaps.length ? `Grants: ${enabledCaps.join(', ')}` : 'All grants off';
      text.append(title, sub);

      const revokeBtn = document.createElement('button');
      revokeBtn.type = 'button';
      revokeBtn.className = 'btn btn-xs btn-danger';
      revokeBtn.textContent = 'Revoke';
      revokeBtn.addEventListener('click', async () => {
        const res = await send('aw-ext:revoke-origin', { origin: grant.origin });
        if (!res.ok) return showToast(res.error, 'error');
        currentState = res.state;
        render();
        showToast(`Revoked ${grant.origin}.`);
      });

      li.append(text, revokeBtn);
      grantsList.appendChild(li);
    }
  }

  $('toggle-history').checked = Boolean(currentState.historyEnabled);
  const histList = $('history-list');
  histList.textContent = '';
  const count = currentState.history.length;
  $('btn-clear-history').disabled = count === 0;

  if (!currentState.historyEnabled) {
    $('history-summary').textContent = 'Off (opt-in only). Never shared with webpages.';
    histList.classList.add('hidden');
  } else if (count === 0) {
    $('history-summary').textContent = 'On. No approved A-Worlds visits recorded yet. Never shared.';
    histList.classList.add('hidden');
  } else {
    $('history-summary').textContent = `${count} local visit${count === 1 ? '' : 's'}. Never shared with webpages.`;
    histList.classList.remove('hidden');
    for (const entry of currentState.history.slice(0, 8)) {
      const li = document.createElement('li');
      li.className = 'item';
      const text = document.createElement('div');
      text.className = 'item-text';
      const title = document.createElement('span');
      title.className = 'item-title truncate';
      title.textContent = entry.title;
      const sub = document.createElement('span');
      sub.className = 'item-sub mono truncate';
      sub.textContent = entry.origin;
      text.append(title, sub);
      li.appendChild(text);
      histList.appendChild(li);
    }
  }

  const delBtn = $('btn-delete-all');
  delBtn.textContent = confirmDeleteArmed ? 'Click again to confirm deletion' : 'Delete all local data';
}


function renderIdentityPanel() {
  const badge = $('identity-badge');
  const fpEl = $('identity-fingerprint');
  const genBtn = $('btn-generate-identity');
  const delBtn = $('btn-delete-identity');

  if (identityInfo && identityInfo.exists) {
    badge.textContent = currentState.guestMode ? 'Paused (Guest)' : 'Key ready';
    badge.className = `badge ${currentState.guestMode ? 'badge-warn' : 'badge-ok'}`;
    fpEl.textContent = identityInfo.fingerprint || '';
    genBtn.classList.add('hidden');
    delBtn.classList.remove('hidden');
    delBtn.textContent = confirmDeleteKeyArmed ? 'Click again to delete key' : 'Delete key';
  } else {
    badge.textContent = 'Anonymous';
    badge.className = 'badge badge-muted';
    fpEl.textContent = 'No local key generated. Visiting anonymously.';
    genBtn.classList.remove('hidden');
    delBtn.classList.add('hidden');
  }

  // Pending friend requests
  const pendingBlock = $('pending-requests-block');
  const pendingList = $('pending-requests-list');
  pendingList.textContent = '';
  pendingBlock.classList.toggle('hidden', pendingRequests.length === 0);

  for (const req of pendingRequests) {
    const li = document.createElement('li');
    li.className = 'item';

    const text = document.createElement('div');
    text.className = 'item-text';
    const title = document.createElement('span');
    title.className = 'item-title mono truncate';
    title.textContent = req.fingerprint;
    const sub = document.createElement('span');
    sub.className = 'item-sub truncate';
    const dirText = req.direction === 'outgoing' ? 'Confirm add' : 'Incoming request';
    const labelPart = req.unverifiedLabel ? ` · unverified name "${req.unverifiedLabel}"` : '';
    sub.textContent = `${dirText} on ${req.origin}${labelPart}`;
    text.append(title, sub);

    const actions = document.createElement('div');
    actions.className = 'item-actions';

    const acceptBtn = document.createElement('button');
    acceptBtn.type = 'button';
    acceptBtn.className = 'btn btn-xs btn-primary';
    acceptBtn.textContent = 'Accept';
    acceptBtn.addEventListener('click', async () => {
      const res = await send('aw-ext:accept-contact', {
        requestId: req.id,
        keyId: req.keyId,
        nickname: req.unverifiedLabel || req.fingerprint.slice(0, 9)
      });
      if (!res.ok) return showToast(res.error, 'error');
      currentState = res.state;
      pendingRequests = res.pendingRequests || [];
      await refresh();
      showToast('Contact accepted.', 'ok');
    });

    const dismissBtn = document.createElement('button');
    dismissBtn.type = 'button';
    dismissBtn.className = 'btn btn-xs btn-ghost';
    dismissBtn.textContent = 'Dismiss';
    dismissBtn.addEventListener('click', async () => {
      const res = await send('aw-ext:dismiss-request', { requestId: req.id });
      if (!res.ok) return showToast(res.error, 'error');
      pendingRequests = res.pendingRequests || [];
      renderIdentityPanel();
    });

    actions.append(acceptBtn, dismissBtn);
    li.append(text, actions);
    pendingList.appendChild(li);
  }

  // Verified peers in current tab (not yet contacts)
  const peerBlock = $('tab-peers-block');
  const peerList = $('tab-peers-list');
  peerList.textContent = '';
  const nonContactPeers = activeTabPeers.filter((p) => !p.isContact);
  peerBlock.classList.toggle('hidden', nonContactPeers.length === 0);

  for (const peer of nonContactPeers) {
    const li = document.createElement('li');
    li.className = 'item';

    const text = document.createElement('div');
    text.className = 'item-text';
    const title = document.createElement('span');
    title.className = 'item-title mono truncate';
    title.textContent = peer.fingerprint;
    const sub = document.createElement('span');
    sub.className = 'item-sub truncate';
    sub.textContent = `Verified peer ${peer.peerId}`;
    text.append(title, sub);

    const actions = document.createElement('div');
    actions.className = 'item-actions';

    const addBtn = document.createElement('button');
    addBtn.type = 'button';
    addBtn.className = 'btn btn-xs btn-primary';
    addBtn.textContent = 'Add friend';
    addBtn.addEventListener('click', async () => {
      const res = await send('aw-ext:accept-contact', {
        keyId: peer.keyId,
        nickname: peer.fingerprint.slice(0, 9)
      });
      if (!res.ok) return showToast(res.error, 'error');
      await refresh();
      showToast('Friend key saved.', 'ok');
    });

    actions.append(addBtn);
    li.append(text, actions);
    peerList.appendChild(li);
  }

  // Accepted contacts
  const contactsList = $('contacts-list');
  contactsList.textContent = '';
  const contacts = Object.values(currentState.contacts || {});
  if (contacts.length === 0) {
    const empty = document.createElement('li');
    empty.className = 'empty-state';
    empty.textContent = 'No accepted friends yet.';
    contactsList.appendChild(empty);
    return;
  }

  for (const contact of contacts) {
    const li = document.createElement('li');
    li.className = 'item';

    const text = document.createElement('div');
    text.className = 'item-text';
    const title = document.createElement('span');
    title.className = 'item-title truncate';
    title.textContent = contact.nickname;
    const sub = document.createElement('span');
    sub.className = 'item-sub mono truncate';
    sub.textContent = contact.fingerprint;
    text.append(title, sub);

    const actions = document.createElement('div');
    actions.className = 'item-actions';

    const delContactBtn = document.createElement('button');
    delContactBtn.type = 'button';
    delContactBtn.className = 'btn btn-xs btn-danger';
    delContactBtn.textContent = 'Remove';
    delContactBtn.addEventListener('click', async () => {
      const res = await send('aw-ext:remove-contact', { keyId: contact.keyId });
      if (!res.ok) return showToast(res.error, 'error');
      currentState = res.state;
      await refresh();
      showToast(`Removed ${contact.nickname}.`);
    });

    actions.append(delContactBtn);
    li.append(text, actions);
    contactsList.appendChild(li);
  }
}

function render() {
  if (!currentState) return;
  $('toggle-guest').checked = Boolean(currentState.guestMode);
  $('guest-banner').classList.toggle('hidden', !currentState.guestMode);
  renderSiteCard();
  renderWardrobe();
  renderComfort();
  renderIdentityPanel();
  renderSavedSites();
  renderPrivacyPanel();
}

async function saveCurrentTabBookmark() {
  if (!activeTab || !activeTab.url) return;
  const urlCheck = validateHttpsUrl(activeTab.url);
  if (!urlCheck.ok) return showToast(urlCheck.error, 'error');
  const rawName = (activeTab.title || '').slice(0, 48);
  const name = sanitizeName(rawName) || sanitizeName(urlCheck.hostname) || 'Saved site';
  const res = await send('aw-ext:add-saved-site', { name, url: urlCheck.url });
  if (!res.ok) return showToast(res.error, 'error');
  currentState = res.state;
  render();
  showToast(`Bookmarked "${res.site.name}".`, 'ok');
}

function wireEvents() {
  // Navigation tabs
  for (const tabBtn of document.querySelectorAll('.tab')) {
    tabBtn.addEventListener('click', () => {
      const target = tabBtn.dataset.tab;
      for (const btn of document.querySelectorAll('.tab')) {
        const active = btn.dataset.tab === target;
        btn.classList.toggle('active', active);
        btn.setAttribute('aria-selected', String(active));
      }
      for (const panel of document.querySelectorAll('.panel')) {
        panel.classList.toggle('hidden', panel.id !== `panel-${target}`);
      }
    });
  }

  // Guest mode toggle
  $('toggle-guest').addEventListener('change', async (e) => {
    const res = await send('aw-ext:set-guest-mode', { enabled: e.target.checked });
    if (!res.ok) return showToast(res.error, 'error');
    currentState = res.state;
    render();
    showToast(e.target.checked ? 'Guest mode enabled.' : 'Guest mode disabled.');
  });

  // Explicit click-only site approval: MUST call chrome.permissions.request before any await.
  $('btn-allow-site').addEventListener('click', async () => {
    if (!activeOrigin || !activeTab) return;
    const pattern = originToHostPattern(activeOrigin);
    if (!pattern) return showToast('Unsupported origin.', 'error');

    const capabilities = {
      avatar: $('new-cap-avatar').checked,
      preferences: $('new-cap-preferences').checked,
      destination: $('new-cap-destination').checked,
      identity: $('new-cap-identity').checked
    };

    let granted = false;
    try {
      granted = await chrome.permissions.request({ origins: [pattern] });
    } catch (err) {
      showToast(err && err.message ? err.message : 'Permission request failed.', 'error');
      return;
    }

    if (!granted) {
      showToast('Permission declined. Site remains disconnected.');
      return;
    }

    const res = await send('aw-ext:grant-origin', {
      origin: activeOrigin,
      capabilities,
      tabId: activeTab.id
    });
    if (!res.ok) return showToast(res.error, 'error');
    currentState = res.state;
    await refresh();
    showToast(`Connected ${activeOrigin}.`, 'ok');
  });

  // Live per-site capability toggles
  async function updateCurrentGrant() {
    if (!activeOrigin) return;
    const res = await send('aw-ext:update-grant', {
      origin: activeOrigin,
      capabilities: {
        avatar: $('grant-cap-avatar').checked,
        preferences: $('grant-cap-preferences').checked,
        destination: $('grant-cap-destination').checked,
        identity: $('grant-cap-identity').checked
      },
      avatarId: $('site-avatar-select').value || null
    });
    if (!res.ok) return showToast(res.error, 'error');
    currentState = res.state;
    render();
  }

  $('grant-cap-avatar').addEventListener('change', updateCurrentGrant);
  $('grant-cap-preferences').addEventListener('change', updateCurrentGrant);
  $('grant-cap-destination').addEventListener('change', updateCurrentGrant);
  $('grant-cap-identity').addEventListener('change', updateCurrentGrant);
  $('site-avatar-select').addEventListener('change', updateCurrentGrant);

  $('btn-revoke-site').addEventListener('click', async () => {
    if (!activeOrigin) return;
    const res = await send('aw-ext:revoke-origin', { origin: activeOrigin });
    if (!res.ok) return showToast(res.error, 'error');
    currentState = res.state;
    activePageInfo = null;
    render();
    showToast(`Revoked ${activeOrigin}.`);
  });

  $('btn-save-tab-top').addEventListener('click', saveCurrentTabBookmark);
  $('btn-save-tab-granted').addEventListener('click', saveCurrentTabBookmark);
  $('btn-save-current').addEventListener('click', saveCurrentTabBookmark);

  // Wardrobe
  $('btn-use-robot').addEventListener('click', async () => {
    const res = await send('aw-ext:select-avatar', { id: null });
    if (!res.ok) return showToast(res.error, 'error');
    currentState = res.state;
    render();
    showToast('Switched to guest robot.');
  });

  $('form-add-avatar').addEventListener('submit', async (e) => {
    e.preventDefault();
    const name = $('avatar-name').value;
    const url = $('avatar-url').value;
    const res = await send('aw-ext:add-avatar', { name, url, select: true });
    if (!res.ok) return showToast(res.error, 'error');
    $('avatar-name').value = '';
    $('avatar-url').value = '';
    currentState = res.state;
    render();
    showToast(`Added and selected "${res.avatar.name}".`, 'ok');
  });

  // Comfort preferences
  $('pref-speed').addEventListener('input', (e) => {
    $('pref-speed-value').textContent = `${Number(e.target.value).toFixed(1)} m/s`;
  });

  $('pref-speed').addEventListener('change', async (e) => {
    const res = await send('aw-ext:update-preferences', {
      preferences: { speed: Number(e.target.value) }
    });
    if (!res.ok) return showToast(res.error, 'error');
    currentState = res.state;
    render();
    showToast('Walk speed updated.', 'ok');
  });

  for (const btn of document.querySelectorAll('.seg-btn')) {
    btn.addEventListener('click', async () => {
      const snapAngle = Number(btn.dataset.angle);
      const res = await send('aw-ext:update-preferences', {
        preferences: { snapAngle }
      });
      if (!res.ok) return showToast(res.error, 'error');
      currentState = res.state;
      render();
      showToast(`Snap turn set to ${snapAngle}°.`, 'ok');
    });
  }


  // Identity key controls
  $('btn-generate-identity').addEventListener('click', async () => {
    const res = await send('aw-ext:generate-identity');
    if (!res.ok) return showToast(res.error, 'error');
    currentState = res.state;
    identityInfo = res.identity;
    render();
    showToast('Local ECDSA P-256 key generated.', 'ok');
  });

  $('btn-delete-identity').addEventListener('click', async () => {
    if (!confirmDeleteKeyArmed) {
      confirmDeleteKeyArmed = true;
      renderIdentityPanel();
      setTimeout(() => {
        confirmDeleteKeyArmed = false;
        renderIdentityPanel();
      }, 5000);
      return;
    }
    confirmDeleteKeyArmed = false;
    const res = await send('aw-ext:delete-identity');
    if (!res.ok) return showToast(res.error, 'error');
    currentState = res.state;
    identityInfo = res.identity;
    pendingRequests = res.pendingRequests || [];
    activeTabPeers = [];
    render();
    showToast('Local identity key deleted.');
  });

  // Saved sites
  $('form-add-site').addEventListener('submit', async (e) => {
    e.preventDefault();
    const url = $('saved-url').value;
    const check = validateHttpsUrl(url);
    if (!check.ok) return showToast(check.error, "error");
    const name = sanitizeName(check.hostname.slice(0, 48)) || "Saved site";
    const res = await send('aw-ext:add-saved-site', { name, url });
    if (!res.ok) return showToast(res.error, 'error');
    $('saved-url').value = '';
    currentState = res.state;
    render();
    showToast(`Saved "${res.site.name}".`, 'ok');
  });

  // Privacy & Data
  $('btn-revoke-all').addEventListener('click', async () => {
    const res = await send('aw-ext:revoke-all');
    if (!res.ok) return showToast(res.error, 'error');
    currentState = res.state;
    activePageInfo = null;
    render();
    showToast('Revoked all approved sites.');
  });

  $('toggle-history').addEventListener('change', async (e) => {
    const res = await send('aw-ext:set-history-enabled', { enabled: e.target.checked });
    if (!res.ok) return showToast(res.error, 'error');
    currentState = res.state;
    render();
  });

  $('btn-clear-history').addEventListener('click', async () => {
    const res = await send('aw-ext:clear-history');
    if (!res.ok) return showToast(res.error, 'error');
    currentState = res.state;
    render();
    showToast('Visit history cleared.');
  });

  $('btn-export').addEventListener('click', async () => {
    const res = await send('aw-ext:export-state');
    if (!res.ok) return showToast(res.error, 'error');
    const blob = new Blob([JSON.stringify(res.data, null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = 'a-worlds-client-backup.json';
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
    showToast('Exported local data.', 'ok');
  });

  $('btn-import').addEventListener('click', () => {
    $('file-import').click();
  });

  $('file-import').addEventListener('change', async (e) => {
    const file = e.target.files && e.target.files[0];
    e.target.value = '';
    if (!file) return;
    try {
      const text = await file.text();
      const payload = JSON.parse(text);
      const res = await send('aw-ext:import-state', { payload });
      if (!res.ok) return showToast(res.error, 'error');
      currentState = res.state;
      render();
      showToast('Imported wardrobe, comfort, and saved sites.', 'ok');
    } catch {
      showToast('Invalid JSON backup file.', 'error');
    }
  });

  $('btn-delete-all').addEventListener('click', async () => {
    if (!confirmDeleteArmed) {
      confirmDeleteArmed = true;
      renderPrivacyPanel();
      setTimeout(() => {
        confirmDeleteArmed = false;
        renderPrivacyPanel();
      }, 5000);
      return;
    }
    confirmDeleteArmed = false;
    const res = await send('aw-ext:delete-all');
    if (!res.ok) return showToast(res.error, 'error');
    currentState = res.state;
    activePageInfo = null;
    identityInfo = res.identity || { exists: false, keyId: null, fingerprint: null, createdAt: null };
    pendingRequests = [];
    activeTabPeers = [];
    render();
    showToast('All local extension data deleted.');
  });
}

wireEvents();
refresh();
