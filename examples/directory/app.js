(function () {
  'use strict';

  const AW = window.AWDirectory;
  if (!AW) return;

  const DEFAULT_SOURCES = [
    { label: 'Orbital Index (example 1)', url: './directories/orbital-index.json' },
    { label: 'Community Atlas (example 2)', url: './directories/community-atlas.json' }
  ];

  const state = {
    sources: DEFAULT_SOURCES.slice(),
    supportedMenuVersion: '1.0',
    viewMode: 'unique',
    result: null
  };

  const isLoopbackPage =
    window.location.protocol === 'http:' &&
    (window.location.hostname === 'localhost' ||
      window.location.hostname === '127.0.0.1' ||
      window.location.hostname === '[::1]');

  const elSourceList = document.getElementById('source-list');
  const elDirForm = document.getElementById('add-directory-form');
  const elDirInput = document.getElementById('directory-url-input');
  const elDirMsg = document.getElementById('directory-form-msg');
  const elDirectForm = document.getElementById('direct-link-form');
  const elDirectInput = document.getElementById('direct-url-input');
  const elDirectResult = document.getElementById('direct-link-result');
  const elMenuSelect = document.getElementById('menu-version-select');
  const elViewSelect = document.getElementById('view-mode-select');
  const elSummaryBadge = document.getElementById('summary-badge');
  const elDirStatus = document.getElementById('directory-status');
  const elSitesCount = document.getElementById('sites-count');
  const elSitesGrid = document.getElementById('sites-grid');

  function clear(node) {
    while (node.firstChild) node.removeChild(node.firstChild);
  }

  function makeEl(tag, className, text) {
    const el = document.createElement(tag);
    if (className) el.className = className;
    if (text !== undefined && text !== null) el.textContent = text;
    return el;
  }

  function makeSafeLink(url, text, className) {
    const a = document.createElement('a');
    a.href = url;
    a.target = '_blank';
    a.rel = 'noopener noreferrer';
    if (className) a.className = className;
    a.textContent = text;
    return a;
  }

  function renderSources() {
    clear(elSourceList);
    for (let i = 0; i < state.sources.length; i++) {
      (function (idx) {
        const src = state.sources[idx];
        const li = makeEl('li', 'source-item');
        const left = makeEl('div');
        left.appendChild(makeEl('strong', null, src.label + ' '));
        left.appendChild(makeEl('code', null, src.url));
        li.appendChild(left);

        const rmBtn = makeEl('button', 'btn-secondary', 'Remove');
        rmBtn.type = 'button';
        rmBtn.addEventListener('click', function () {
          state.sources.splice(idx, 1);
          renderSources();
          refresh();
        });
        li.appendChild(rmBtn);
        elSourceList.appendChild(li);
      })(i);
    }
  }

  function renderDirectoryHealth(directories, summary) {
    clear(elDirStatus);
    elSummaryBadge.textContent =
      summary.directoriesOk +
      '/' +
      summary.directoriesTotal +
      ' directories · ' +
      summary.openable +
      ' openable · ' +
      summary.versionMismatch +
      ' version mismatch · ' +
      summary.malformed +
      ' malformed';
    elSummaryBadge.className = 'pill ' + (summary.directoriesOk === summary.directoriesTotal ? 'ok' : 'warn');

    if (directories.length === 0) {
      elDirStatus.appendChild(makeEl('p', 'muted', 'No directory sources configured. Direct links above still work.'));
      return;
    }

    for (let i = 0; i < directories.length; i++) {
      const dir = directories[i];
      const card = makeEl('article', 'dir-card');
      const top = makeEl('div', 'card-top');
      const title = (dir.directory && dir.directory.name) || dir.sourceUrl || 'Directory';
      top.appendChild(makeEl('h3', 'card-title', title));

      const badgeText = dir.ok ? 'Loaded' : dir.status === 'version-mismatch' ? 'Version mismatch' : 'Error';
      const badgeClass = dir.ok ? 'pill ok' : dir.status === 'version-mismatch' ? 'pill warn' : 'pill bad';
      top.appendChild(makeEl('span', badgeClass, badgeText));
      card.appendChild(top);

      if (dir.directory && dir.directory.description) {
        card.appendChild(makeEl('p', 'muted', dir.directory.description));
      }

      const meta = makeEl('p', 'muted');
      const parts = [];
      if (dir.directory && dir.directory.curator) parts.push('Curator: ' + dir.directory.curator);
      if (dir.directory && dir.directory.directoryVersion) parts.push('Schema v' + dir.directory.directoryVersion);
      parts.push(
        dir.stats.total +
          ' entries (' +
          dir.stats.valid +
          ' valid, ' +
          dir.stats.versionMismatch +
          ' mismatch, ' +
          dir.stats.malformed +
          ' malformed)'
      );
      meta.textContent = parts.join(' · ');
      card.appendChild(meta);

      if (dir.errors && dir.errors.length > 0) {
        const errUl = makeEl('ul', 'notice-list errors');
        for (let e = 0; e < dir.errors.length; e++) {
          errUl.appendChild(makeEl('li', null, dir.errors[e].message));
        }
        card.appendChild(errUl);
      }

      if (dir.warnings && dir.warnings.length > 0) {
        const warnUl = makeEl('ul', 'notice-list');
        for (let w = 0; w < dir.warnings.length; w++) {
          warnUl.appendChild(makeEl('li', null, dir.warnings[w].message));
        }
        card.appendChild(warnUl);
      }

      elDirStatus.appendChild(card);
    }
  }

  function statusPresentation(entry) {
    if (!entry.canOpenDirectly) {
      return { label: 'Blocked (unsafe URL)', pillClass: 'pill bad', cardClass: 'site-card is-bad' };
    }
    if (entry.status === 'valid') {
      return { label: 'Compatible', pillClass: 'pill ok', cardClass: 'site-card' };
    }
    if (entry.status === 'version-mismatch') {
      return { label: 'Version mismatch', pillClass: 'pill warn', cardClass: 'site-card is-warn' };
    }
    return { label: 'Malformed (direct link ok)', pillClass: 'pill warn', cardClass: 'site-card is-warn' };
  }

  function renderSiteCard(entry, listedBy) {
    const pres = statusPresentation(entry);
    const card = makeEl('article', pres.cardClass);
    const manifest = entry.manifest || {};

    const top = makeEl('div', 'card-top');
    top.appendChild(makeEl('h3', 'card-title', manifest.name || 'Untitled site'));
    top.appendChild(makeEl('span', pres.pillClass, pres.label));
    card.appendChild(top);

    if (entry.origin) {
      card.appendChild(makeEl('div', 'origin-line', entry.origin));
    }

    if (manifest.description) {
      card.appendChild(makeEl('p', 'muted', manifest.description));
    }

    const pills = makeEl('div', 'pill-row');
    if (manifest.manifestVersion) {
      pills.appendChild(makeEl('span', 'pill', 'manifest v' + manifest.manifestVersion));
    }
    if (manifest.compatibility && manifest.compatibility.menu) {
      pills.appendChild(makeEl('span', 'pill', 'menu v' + manifest.compatibility.menu));
    }
    if (Array.isArray(manifest.capabilities)) {
      for (let c = 0; c < manifest.capabilities.length; c++) {
        pills.appendChild(makeEl('span', 'pill', manifest.capabilities[c]));
      }
    }
    if (pills.childNodes.length > 0) {
      card.appendChild(pills);
    }

    if (listedBy && listedBy.length > 0) {
      const names = listedBy
        .map(function (item) {
          return item.name;
        })
        .join(', ');
      card.appendChild(makeEl('p', 'muted', 'Listed in: ' + names));
    } else if (entry.sourceName) {
      card.appendChild(makeEl('p', 'muted', 'From: ' + entry.sourceName));
    }

    if (entry.errors && entry.errors.length > 0) {
      const errList = makeEl('ul', 'notice-list errors');
      for (let e = 0; e < entry.errors.length; e++) {
        errList.appendChild(makeEl('li', null, entry.errors[e].message));
      }
      card.appendChild(errList);
    }
    if (entry.warnings && entry.warnings.length > 0) {
      const warnList = makeEl('ul', 'notice-list');
      for (let w = 0; w < entry.warnings.length; w++) {
        warnList.appendChild(makeEl('li', null, entry.warnings[w].message));
      }
      card.appendChild(warnList);
    }

    const actions = makeEl('div', 'card-actions');
    if (entry.canOpenDirectly && entry.directUrl) {
      const linkText = entry.status === 'valid' ? 'Open site ↗' : 'Open direct link anyway ↗';
      actions.appendChild(makeSafeLink(entry.directUrl, linkText, 'btn-link primary'));

      if (manifest.manifestUrl) {
        actions.appendChild(makeSafeLink(manifest.manifestUrl, 'world.json', 'btn-link btn-secondary'));
      }
    } else {
      actions.appendChild(makeEl('span', 'muted', 'No safe destination URL — link suppressed.'));
    }
    card.appendChild(actions);

    return card;
  }

  function renderSites(result) {
    clear(elSitesGrid);
    if (!result) return;

    if (state.viewMode === 'unique') {
      const openableUnique = result.uniqueSites;
      const blockedEntries = result.entries.filter(function (e) {
        return !e.canOpenDirectly;
      });
      elSitesCount.textContent =
        openableUnique.length +
        ' unique openable sites' +
        (blockedEntries.length ? ' · ' + blockedEntries.length + ' blocked' : '');

      for (let i = 0; i < openableUnique.length; i++) {
        elSitesGrid.appendChild(renderSiteCard(openableUnique[i].primary, openableUnique[i].listedBy));
      }
      for (let b = 0; b < blockedEntries.length; b++) {
        elSitesGrid.appendChild(renderSiteCard(blockedEntries[b], null));
      }
    } else {
      elSitesCount.textContent =
        result.entries.length + ' total entries across ' + result.directories.length + ' directories';
      for (let j = 0; j < result.entries.length; j++) {
        elSitesGrid.appendChild(renderSiteCard(result.entries[j], null));
      }
    }

    if (elSitesGrid.childNodes.length === 0) {
      elSitesGrid.appendChild(makeEl('p', 'muted', 'No entries loaded.'));
    }
  }

  function refresh() {
    elSummaryBadge.textContent = 'Loading…';
    const urls = state.sources.map(function (s) {
      return s.url;
    });
    AW.loadDirectories(urls, {
      baseUrl: window.location.href,
      allowLocalhostSource: isLoopbackPage,
      allowLocalhost: false,
      supportedMenuVersion: state.supportedMenuVersion
    }).then(function (result) {
      state.result = result;
      renderDirectoryHealth(result.directories, result.summary);
      renderSites(result);
    });
  }

  elDirForm.addEventListener('submit', function (ev) {
    ev.preventDefault();
    const raw = elDirInput.value.trim();
    const check = AW.validateSiteUrl(raw, { allowLocalhost: false });
    if (!check.ok) {
      elDirMsg.textContent = 'Rejected directory URL: ' + check.message;
      return;
    }
    for (let i = 0; i < state.sources.length; i++) {
      if (state.sources[i].url === check.url) {
        elDirMsg.textContent = 'That directory is already in your list.';
        return;
      }
    }
    state.sources.push({ label: check.host, url: check.url });
    elDirInput.value = '';
    elDirMsg.textContent = 'Added ' + check.url;
    renderSources();
    refresh();
  });

  elDirectForm.addEventListener('submit', function (ev) {
    ev.preventDefault();
    clear(elDirectResult);
    const check = AW.validateSiteUrl(elDirectInput.value, { allowLocalhost: false });
    if (!check.ok) {
      elDirectResult.appendChild(makeEl('span', 'pill bad', 'Blocked'));
      elDirectResult.appendChild(document.createTextNode(' ' + check.message));
      return;
    }
    elDirectResult.appendChild(makeEl('span', 'pill ok', 'Safe HTTPS'));
    elDirectResult.appendChild(document.createTextNode(' ' + check.origin + ' · '));
    elDirectResult.appendChild(makeSafeLink(check.url, 'Open ' + check.host + ' directly ↗', 'btn-link primary'));
  });

  elMenuSelect.addEventListener('change', function () {
    state.supportedMenuVersion = elMenuSelect.value;
    refresh();
  });

  elViewSelect.addEventListener('change', function () {
    state.viewMode = elViewSelect.value;
    renderSites(state.result);
  });

  renderSources();
  refresh();
})();
