(function (root) {
  'use strict';

  const MANIFEST_VERSION = '1.0';
  const DIRECTORY_VERSION = '1.0';
  const DEFAULT_MENU_VERSION = '1.0';
  const MAX_URL_LENGTH = 2048;
  const MAX_NAME_LENGTH = 120;
  const MAX_DESCRIPTION_LENGTH = 280;
  const MAX_AUTHOR_LENGTH = 80;
  const MAX_CAPABILITIES = 32;
  const MAX_TAGS = 16;
  const MAX_DIRECTORY_SITES = 500;
  const DEFAULT_MAX_BYTES = 262144;
  const DEFAULT_TIMEOUT_MS = 8000;

  const VERSION_RE = /^(0|[1-9]\d*)\.(0|[1-9]\d*)$/;
  const SLUG_RE = /^[a-z0-9][a-z0-9-]{0,31}$/;
  const CONTROL_CHARS_RE = /[\p{Cc}]/u;
  const WHITESPACE_RE = /\s/;

  const LOOPBACK_HOSTS = Object.freeze({
    localhost: true,
    '127.0.0.1': true,
    '[::1]': true,
    '::1': true
  });

  const KNOWN_CAPABILITIES = Object.freeze([
    'vr',
    'desktop',
    'mobile',
    'controls',
    'avatar',
    'mirror',
    'menu',
    'portals',
    'presence',
    'voice'
  ]);

  function isPlainObject(value) {
    return value !== null && typeof value === 'object' && !Array.isArray(value);
  }

  function cleanText(value, maxLen) {
    if (typeof value !== 'string') return null;
    const trimmed = value.trim();
    if (!trimmed) return '';
    if (CONTROL_CHARS_RE.test(trimmed)) return null;
    if (maxLen && trimmed.length > maxLen) {
      return trimmed.slice(0, maxLen);
    }
    return trimmed;
  }

  function parseVersion(raw) {
    if (typeof raw !== 'string') return null;
    const trimmed = raw.trim();
    const match = VERSION_RE.exec(trimmed);
    if (!match) return null;
    return {
      major: parseInt(match[1], 10),
      minor: parseInt(match[2], 10),
      raw: trimmed
    };
  }

  function compareVersions(a, b) {
    const va = typeof a === 'string' ? parseVersion(a) : a;
    const vb = typeof b === 'string' ? parseVersion(b) : b;
    if (!va || !vb) return null;
    if (va.major !== vb.major) return va.major < vb.major ? -1 : 1;
    if (va.minor !== vb.minor) return va.minor < vb.minor ? -1 : 1;
    return 0;
  }

  function checkCompatibility(versionStr, options) {
    const opts = options || {};
    const supportedStr = typeof opts.supported === 'string' ? opts.supported : DEFAULT_MENU_VERSION;
    const minStr = typeof opts.min === 'string' ? opts.min : null;
    const label = opts.label || 'version';

    const parsed = parseVersion(versionStr);
    let supported = parseVersion(supportedStr);
    if (!supported) {
      supported = { major: 1, minor: 0, raw: '1.0' };
    }
    const minVer = minStr ? parseVersion(minStr) : null;

    if (!parsed) {
      return {
        status: 'invalid',
        compatible: false,
        warning: false,
        parsed: null,
        message: 'Invalid ' + label + ' format (expected MAJOR.MINOR, e.g. "1.0").'
      };
    }

    if (parsed.major !== supported.major) {
      return {
        status: 'major-mismatch',
        compatible: false,
        warning: true,
        parsed,
        message: 'Incompatible ' + label + ' ' + parsed.raw + ' (reader supports ' + supported.major + '.x).'
      };
    }

    if (minVer && minVer.major === parsed.major && parsed.minor < minVer.minor) {
      return {
        status: 'below-minimum',
        compatible: false,
        warning: true,
        parsed,
        message: 'Declared ' + label + ' ' + parsed.raw + ' is below reader minimum ' + minVer.raw + '.'
      };
    }

    if (parsed.minor > supported.minor) {
      return {
        status: 'newer-minor',
        compatible: true,
        warning: true,
        parsed,
        message:
          'Declared ' +
          label +
          ' ' +
          parsed.raw +
          ' is newer than reader ' +
          supported.raw +
          '; unknown fields may be ignored.'
      };
    }

    return {
      status: 'compatible',
      compatible: true,
      warning: false,
      parsed,
      message: 'Compatible ' + label + ' ' + parsed.raw + '.'
    };
  }

  function validateSiteUrl(rawUrl, options) {
    const opts = options || {};
    const allowLocalhost = opts.allowLocalhost === true;
    const baseUrl = typeof opts.baseUrl === 'string' && opts.baseUrl ? opts.baseUrl : null;

    if (typeof rawUrl !== 'string') {
      return { ok: false, url: null, origin: '', host: '', code: 'invalid-url', message: 'URL must be a string.' };
    }
    const trimmed = rawUrl.trim();
    if (!trimmed) {
      return { ok: false, url: null, origin: '', host: '', code: 'empty-url', message: 'URL cannot be empty.' };
    }
    if (trimmed.length > MAX_URL_LENGTH) {
      return {
        ok: false,
        url: null,
        origin: '',
        host: '',
        code: 'url-too-long',
        message: 'URL exceeds maximum length.'
      };
    }
    if (CONTROL_CHARS_RE.test(trimmed) || WHITESPACE_RE.test(trimmed)) {
      return {
        ok: false,
        url: null,
        origin: '',
        host: '',
        code: 'invalid-url',
        message: 'URL contains whitespace or control characters.'
      };
    }

    let parsed;
    try {
      parsed = baseUrl ? new URL(trimmed, baseUrl) : new URL(trimmed);
    } catch (_err) {
      return { ok: false, url: null, origin: '', host: '', code: 'invalid-url', message: 'URL is not a valid URL.' };
    }

    if (parsed.username || parsed.password) {
      return {
        ok: false,
        url: null,
        origin: '',
        host: '',
        code: 'credentials-not-allowed',
        message: 'URL must not contain embedded credentials.'
      };
    }

    const proto = parsed.protocol.toLowerCase();
    const host = (parsed.hostname || '').toLowerCase();

    if (proto === 'http:') {
      if (!allowLocalhost || LOOPBACK_HOSTS[host] !== true) {
        return {
          ok: false,
          url: null,
          origin: '',
          host: '',
          code: 'insecure-protocol',
          message: 'Only HTTPS URLs are allowed.'
        };
      }
    } else if (proto !== 'https:') {
      return {
        ok: false,
        url: null,
        origin: '',
        host: '',
        code: 'unsafe-protocol',
        message: 'Unsafe URL protocol (' + proto + ') rejected.'
      };
    }

    if (!host) {
      return {
        ok: false,
        url: null,
        origin: '',
        host: '',
        code: 'invalid-url',
        message: 'URL must include a hostname.'
      };
    }

    return {
      ok: true,
      url: parsed.href,
      origin: parsed.origin,
      host,
      code: 'ok',
      message: ''
    };
  }

  function validateAssetUrl(rawUrl, baseUrl, options) {
    if (rawUrl === undefined || rawUrl === null || rawUrl === '') {
      return { ok: true, url: null, code: 'empty', message: '' };
    }
    const opts = {
      allowLocalhost: Boolean(options && options.allowLocalhost === true),
      baseUrl: baseUrl || undefined
    };
    return validateSiteUrl(rawUrl, opts);
  }

  function normalizeSlugList(input, maxItems, fieldName, warnings, errors) {
    if (!Array.isArray(input)) {
      errors.push({
        code: 'invalid-' + fieldName,
        field: fieldName,
        message: fieldName + ' must be an array of lowercase slugs.'
      });
      return [];
    }
    const out = [];
    const seen = Object.create(null);
    for (let i = 0; i < input.length; i++) {
      const item = input[i];
      if (typeof item !== 'string' || !SLUG_RE.test(item)) {
        warnings.push({
          code: 'invalid-' + fieldName + '-item',
          field: fieldName + '[' + i + ']',
          message: 'Ignored invalid ' + fieldName + ' entry at index ' + i + '.'
        });
        continue;
      }
      if (!seen[item]) {
        seen[item] = true;
        out.push(item);
        if (out.length >= maxItems) {
          if (i < input.length - 1) {
            warnings.push({
              code: fieldName + '-truncated',
              field: fieldName,
              message: fieldName + ' truncated to ' + maxItems + ' entries.'
            });
          }
          break;
        }
      }
    }
    return out;
  }

  function validateManifest(input, options) {
    const opts = options || {};
    const allowLocalhost = opts.allowLocalhost === true;
    const supportedManifest =
      typeof opts.supportedManifestVersion === 'string' ? opts.supportedManifestVersion : MANIFEST_VERSION;
    const supportedMenu =
      typeof opts.supportedMenuVersion === 'string' ? opts.supportedMenuVersion : DEFAULT_MENU_VERSION;
    const minMenu = typeof opts.minMenuVersion === 'string' ? opts.minMenuVersion : null;

    const errors = [];
    const warnings = [];

    if (!isPlainObject(input)) {
      errors.push({ code: 'not-an-object', field: '', message: 'Manifest must be a JSON object.' });
      return {
        ok: false,
        status: 'malformed',
        canOpenDirectly: false,
        directUrl: null,
        origin: '',
        manifest: null,
        compatibility: {
          manifest: {
            status: 'invalid',
            compatible: false,
            warning: false,
            parsed: null,
            message: 'Missing manifest.'
          },
          menu: {
            status: 'invalid',
            compatible: false,
            warning: false,
            parsed: null,
            message: 'Missing compatibility.'
          }
        },
        errors,
        warnings
      };
    }

    const urlCheck = validateSiteUrl(input.url, { allowLocalhost });
    const directUrl = urlCheck.ok ? urlCheck.url : null;
    const origin = urlCheck.ok ? urlCheck.origin : '';
    if (!urlCheck.ok) {
      errors.push({ code: urlCheck.code, field: 'url', message: urlCheck.message });
    }

    const manifestCompat = checkCompatibility(input.manifestVersion, {
      supported: supportedManifest,
      label: 'manifestVersion'
    });
    if (manifestCompat.status === 'invalid') {
      errors.push({ code: 'invalid-manifest-version', field: 'manifestVersion', message: manifestCompat.message });
    } else if (manifestCompat.status === 'major-mismatch') {
      warnings.push({ code: 'manifest-version-mismatch', field: 'manifestVersion', message: manifestCompat.message });
    } else if (manifestCompat.status === 'newer-minor') {
      warnings.push({ code: 'manifest-newer-minor', field: 'manifestVersion', message: manifestCompat.message });
    }

    const rawName = cleanText(input.name, MAX_NAME_LENGTH);
    let name;
    if (rawName === null || rawName === '') {
      errors.push({
        code: 'invalid-name',
        field: 'name',
        message: 'Manifest requires a non-empty name without control characters.'
      });
      name = urlCheck.ok ? urlCheck.host : 'Untitled site';
    } else {
      if (typeof input.name === 'string' && input.name.trim().length > MAX_NAME_LENGTH) {
        warnings.push({
          code: 'name-truncated',
          field: 'name',
          message: 'Site name truncated to ' + MAX_NAME_LENGTH + ' characters.'
        });
      }
      name = rawName;
    }

    let capabilities = [];
    if (input.capabilities === undefined) {
      errors.push({
        code: 'missing-capabilities',
        field: 'capabilities',
        message: 'Manifest requires a capabilities array.'
      });
    } else {
      capabilities = normalizeSlugList(input.capabilities, MAX_CAPABILITIES, 'capabilities', warnings, errors);
    }

    const compatOut = {};
    let menuCompat;
    if (!isPlainObject(input.compatibility)) {
      errors.push({
        code: 'missing-compatibility',
        field: 'compatibility',
        message: 'Manifest requires a compatibility object with a menu version.'
      });
      menuCompat = {
        status: 'invalid',
        compatible: false,
        warning: false,
        parsed: null,
        message: 'Missing compatibility.menu version.'
      };
    } else {
      menuCompat = checkCompatibility(input.compatibility.menu, {
        supported: supportedMenu,
        min: minMenu,
        label: 'compatibility.menu'
      });
      if (menuCompat.status === 'invalid') {
        errors.push({ code: 'invalid-menu-version', field: 'compatibility.menu', message: menuCompat.message });
      } else if (menuCompat.warning) {
        warnings.push({ code: 'menu-' + menuCompat.status, field: 'compatibility.menu', message: menuCompat.message });
      }

      const compatKeys = Object.keys(input.compatibility);
      for (let ck = 0; ck < compatKeys.length; ck++) {
        const key = compatKeys[ck];
        if (!SLUG_RE.test(key)) continue;
        const parsedSub = parseVersion(input.compatibility[key]);
        if (parsedSub) {
          compatOut[key] = parsedSub.raw;
        } else if (key !== 'menu') {
          warnings.push({
            code: 'invalid-compatibility-entry',
            field: 'compatibility.' + key,
            message: 'Ignored invalid version for compatibility.' + key + '.'
          });
        }
      }
    }

    let description = '';
    if (input.description !== undefined && input.description !== null) {
      const cleanDesc = cleanText(input.description, MAX_DESCRIPTION_LENGTH);
      if (cleanDesc === null) {
        warnings.push({ code: 'invalid-description', field: 'description', message: 'Ignored invalid description.' });
      } else {
        description = cleanDesc;
      }
    }

    let author = '';
    if (input.author !== undefined && input.author !== null) {
      const cleanAuthor = cleanText(input.author, MAX_AUTHOR_LENGTH);
      if (cleanAuthor === null) {
        warnings.push({ code: 'invalid-author', field: 'author', message: 'Ignored invalid author.' });
      } else {
        author = cleanAuthor;
      }
    }

    const baseForAssets = opts.manifestUrl || directUrl || undefined;
    let icon = null;
    if (input.icon !== undefined && input.icon !== null && input.icon !== '') {
      const iconCheck = validateAssetUrl(input.icon, baseForAssets, { allowLocalhost });
      if (iconCheck.ok) {
        icon = iconCheck.url;
      } else {
        warnings.push({
          code: 'invalid-icon',
          field: 'icon',
          message: 'Ignored unsafe icon URL: ' + iconCheck.message
        });
      }
    }

    let thumbnail = null;
    if (input.thumbnail !== undefined && input.thumbnail !== null && input.thumbnail !== '') {
      const thumbCheck = validateAssetUrl(input.thumbnail, baseForAssets, { allowLocalhost });
      if (thumbCheck.ok) {
        thumbnail = thumbCheck.url;
      } else {
        warnings.push({
          code: 'invalid-thumbnail',
          field: 'thumbnail',
          message: 'Ignored unsafe thumbnail URL: ' + thumbCheck.message
        });
      }
    }

    let manifestUrl = null;
    if (input.manifestUrl !== undefined && input.manifestUrl !== null && input.manifestUrl !== '') {
      const mUrlCheck = validateSiteUrl(input.manifestUrl, {
        allowLocalhost,
        baseUrl: opts.sourceUrl || directUrl || undefined
      });
      if (mUrlCheck.ok) {
        manifestUrl = mUrlCheck.url;
      } else {
        warnings.push({
          code: 'invalid-manifest-url',
          field: 'manifestUrl',
          message: 'Ignored unsafe manifestUrl: ' + mUrlCheck.message
        });
      }
    }

    let tags = [];
    if (input.tags !== undefined && input.tags !== null) {
      const tagWarnings = [];
      const tagErrors = [];
      tags = normalizeSlugList(input.tags, MAX_TAGS, 'tags', tagWarnings, tagErrors);
      for (let tw = 0; tw < tagWarnings.length; tw++) warnings.push(tagWarnings[tw]);
      for (let te = 0; te < tagErrors.length; te++) {
        warnings.push({ code: tagErrors[te].code, field: tagErrors[te].field, message: tagErrors[te].message });
      }
    }

    let updatedAt = null;
    if (typeof input.updatedAt === 'string' && input.updatedAt.trim()) {
      const ts = Date.parse(input.updatedAt.trim());
      if (!isNaN(ts)) {
        updatedAt = input.updatedAt.trim();
      } else {
        warnings.push({
          code: 'invalid-updated-at',
          field: 'updatedAt',
          message: 'Ignored invalid updatedAt timestamp.'
        });
      }
    }

    const hasVersionMismatch =
      manifestCompat.status === 'major-mismatch' ||
      menuCompat.status === 'major-mismatch' ||
      menuCompat.status === 'below-minimum';

    let status = 'valid';
    if (errors.length > 0) {
      status = 'malformed';
    } else if (hasVersionMismatch) {
      status = 'version-mismatch';
    }

    return {
      ok: status === 'valid',
      status,
      canOpenDirectly: directUrl !== null,
      directUrl,
      origin,
      manifest: {
        manifestVersion: manifestCompat.parsed ? manifestCompat.parsed.raw : null,
        name,
        description,
        url: directUrl,
        author,
        icon,
        thumbnail,
        manifestUrl,
        capabilities,
        compatibility: compatOut,
        tags,
        updatedAt
      },
      compatibility: {
        manifest: manifestCompat,
        menu: menuCompat
      },
      errors,
      warnings
    };
  }

  function validateDirectory(input, options) {
    const opts = options || {};
    const allowLocalhost = opts.allowLocalhost === true;
    const supportedDirectory =
      typeof opts.supportedDirectoryVersion === 'string' ? opts.supportedDirectoryVersion : DIRECTORY_VERSION;
    const maxSites =
      typeof opts.maxSites === 'number' && opts.maxSites > 0 ? Math.min(opts.maxSites, 2000) : MAX_DIRECTORY_SITES;
    const sourceUrl = typeof opts.sourceUrl === 'string' ? opts.sourceUrl : '';
    let sourceOrigin = '';
    if (sourceUrl) {
      try {
        sourceOrigin = new URL(sourceUrl).origin;
      } catch (_err) {
        sourceOrigin = '';
      }
    }

    const errors = [];
    const warnings = [];

    if (!isPlainObject(input)) {
      errors.push({ code: 'not-an-object', field: '', message: 'Directory document must be a JSON object.' });
      return {
        ok: false,
        status: 'malformed',
        sourceUrl,
        sourceOrigin,
        directory: null,
        entries: [],
        stats: { total: 0, valid: 0, versionMismatch: 0, malformed: 0, openable: 0 },
        errors,
        warnings
      };
    }

    const dirCompat = checkCompatibility(input.directoryVersion, {
      supported: supportedDirectory,
      label: 'directoryVersion'
    });
    if (dirCompat.status === 'invalid') {
      errors.push({ code: 'invalid-directory-version', field: 'directoryVersion', message: dirCompat.message });
    } else if (dirCompat.status === 'major-mismatch') {
      warnings.push({ code: 'directory-version-mismatch', field: 'directoryVersion', message: dirCompat.message });
    } else if (dirCompat.status === 'newer-minor') {
      warnings.push({ code: 'directory-newer-minor', field: 'directoryVersion', message: dirCompat.message });
    }

    let name = cleanText(input.name, MAX_NAME_LENGTH);
    if (name === null || name === '') {
      errors.push({ code: 'invalid-name', field: 'name', message: 'Directory requires a non-empty name.' });
      name = sourceOrigin || 'Unnamed directory';
    }

    let description = '';
    if (input.description !== undefined && input.description !== null) {
      const cleanDesc = cleanText(input.description, MAX_DESCRIPTION_LENGTH);
      if (cleanDesc === null) {
        warnings.push({
          code: 'invalid-description',
          field: 'description',
          message: 'Ignored invalid directory description.'
        });
      } else {
        description = cleanDesc;
      }
    }

    let curator = '';
    if (input.curator !== undefined && input.curator !== null) {
      const cleanCurator = cleanText(input.curator, MAX_AUTHOR_LENGTH);
      if (cleanCurator === null) {
        warnings.push({ code: 'invalid-curator', field: 'curator', message: 'Ignored invalid curator field.' });
      } else {
        curator = cleanCurator;
      }
    }

    let homepage = null;
    if (input.homepage !== undefined && input.homepage !== null && input.homepage !== '') {
      const hpCheck = validateSiteUrl(input.homepage, { allowLocalhost });
      if (hpCheck.ok) {
        homepage = hpCheck.url;
      } else {
        warnings.push({
          code: 'invalid-homepage',
          field: 'homepage',
          message: 'Ignored unsafe homepage URL: ' + hpCheck.message
        });
      }
    }

    let updatedAt = null;
    if (typeof input.updatedAt === 'string' && input.updatedAt.trim()) {
      if (!isNaN(Date.parse(input.updatedAt.trim()))) {
        updatedAt = input.updatedAt.trim();
      } else {
        warnings.push({
          code: 'invalid-updated-at',
          field: 'updatedAt',
          message: 'Ignored invalid updatedAt timestamp.'
        });
      }
    }

    const entries = [];
    const stats = { total: 0, valid: 0, versionMismatch: 0, malformed: 0, openable: 0 };

    if (!Array.isArray(input.sites)) {
      errors.push({ code: 'missing-sites', field: 'sites', message: 'Directory requires a sites array.' });
    } else {
      const limit = Math.min(input.sites.length, maxSites);
      if (input.sites.length > maxSites) {
        warnings.push({
          code: 'sites-truncated',
          field: 'sites',
          message: 'Directory exceeded ' + maxSites + ' entries; remaining entries were skipped.'
        });
      }
      for (let i = 0; i < limit; i++) {
        const res = validateManifest(input.sites[i], {
          allowLocalhost,
          supportedManifestVersion: opts.supportedManifestVersion,
          supportedMenuVersion: opts.supportedMenuVersion,
          minMenuVersion: opts.minMenuVersion,
          sourceUrl
        });
        res.index = i;
        res.sourceName = name;
        res.sourceUrl = sourceUrl;
        entries.push(res);

        stats.total++;
        if (res.status === 'valid') stats.valid++;
        else if (res.status === 'version-mismatch') stats.versionMismatch++;
        else stats.malformed++;
        if (res.canOpenDirectly) stats.openable++;
      }
    }

    let status = 'valid';
    if (errors.length > 0) {
      status = 'malformed';
    } else if (dirCompat.status === 'major-mismatch') {
      status = 'version-mismatch';
    }

    return {
      ok: status === 'valid',
      status,
      sourceUrl,
      sourceOrigin,
      compatibility: dirCompat,
      directory: {
        directoryVersion: dirCompat.parsed ? dirCompat.parsed.raw : null,
        name,
        description,
        curator,
        homepage,
        updatedAt
      },
      entries,
      stats,
      errors,
      warnings
    };
  }

  function discoverManifestUrl(doc, baseUrl, options) {
    if (!doc || typeof doc.querySelector !== 'function') {
      return { ok: false, url: null, code: 'no-document', message: 'No document provided.' };
    }
    const link = doc.querySelector('link[rel~="a-worlds"][href]');
    if (!link) {
      return { ok: false, url: null, code: 'not-found', message: 'No <link rel="a-worlds"> tag found.' };
    }
    const href = typeof link.getAttribute === 'function' ? link.getAttribute('href') : link.href;
    const resolvedBase = baseUrl || (doc.location && doc.location.href) || undefined;
    return validateSiteUrl(href, {
      allowLocalhost: Boolean(options && options.allowLocalhost === true),
      baseUrl: resolvedBase
    });
  }

  function fetchJson(rawUrl, options) {
    const opts = options || {};
    const fetchImpl = opts.fetch || (typeof root.fetch === 'function' ? root.fetch.bind(root) : null);
    const maxBytes = typeof opts.maxBytes === 'number' && opts.maxBytes > 0 ? opts.maxBytes : DEFAULT_MAX_BYTES;
    const timeoutMs = typeof opts.timeoutMs === 'number' && opts.timeoutMs > 0 ? opts.timeoutMs : DEFAULT_TIMEOUT_MS;

    const urlCheck = validateSiteUrl(rawUrl, {
      allowLocalhost: opts.allowLocalhost === true,
      baseUrl: opts.baseUrl
    });
    if (!urlCheck.ok) {
      return Promise.resolve({
        ok: false,
        url: null,
        data: null,
        error: { code: urlCheck.code, message: urlCheck.message }
      });
    }

    if (!fetchImpl) {
      return Promise.resolve({
        ok: false,
        url: urlCheck.url,
        data: null,
        error: { code: 'no-fetch', message: 'Fetch API is unavailable in this environment.' }
      });
    }

    const controller = typeof root.AbortController === 'function' ? new root.AbortController() : null;
    let timer = null;
    if (controller) {
      timer = setTimeout(function () {
        controller.abort();
      }, timeoutMs);
    }

    const fetchOpts = {
      method: 'GET',
      mode: 'cors',
      credentials: 'omit',
      referrerPolicy: 'no-referrer',
      headers: { Accept: 'application/json' }
    };
    if (controller) {
      fetchOpts.signal = controller.signal;
    }

    return Promise.resolve()
      .then(function () {
        return fetchImpl(urlCheck.url, fetchOpts);
      })
      .then(function (resp) {
        if (!resp || !resp.ok) {
          const statusCode = resp ? resp.status : 0;
          return {
            ok: false,
            url: urlCheck.url,
            data: null,
            error: { code: 'http-error', message: 'HTTP ' + statusCode + ' loading ' + urlCheck.url }
          };
        }
        if (resp.headers && typeof resp.headers.get === 'function') {
          const contentLength = parseInt(resp.headers.get('content-length') || '', 10);
          if (!isNaN(contentLength) && contentLength > maxBytes) {
            return {
              ok: false,
              url: urlCheck.url,
              data: null,
              error: { code: 'payload-too-large', message: 'Response exceeds ' + maxBytes + ' byte limit.' }
            };
          }
        }
        return resp.text().then(function (text) {
          if (typeof text !== 'string') {
            return {
              ok: false,
              url: urlCheck.url,
              data: null,
              error: { code: 'invalid-json', message: 'Response body was not text.' }
            };
          }

          const byteLen =
            typeof root.TextEncoder === 'function' ? new root.TextEncoder().encode(text).length : text.length * 2;
          if (byteLen > maxBytes) {
            return {
              ok: false,
              url: urlCheck.url,
              data: null,
              error: { code: 'payload-too-large', message: 'Response exceeds ' + maxBytes + ' byte limit.' }
            };
          }
          let parsed;
          try {
            parsed = JSON.parse(text);
          } catch (_parseErr) {
            return {
              ok: false,
              url: urlCheck.url,
              data: null,
              error: { code: 'invalid-json', message: 'Document is not valid JSON.' }
            };
          }
          return { ok: true, url: urlCheck.url, data: parsed, error: null };
        });
      })
      .catch(function (err) {
        const isAbort = err && err.name === 'AbortError';
        return {
          ok: false,
          url: urlCheck.url,
          data: null,
          error: {
            code: isAbort ? 'timeout' : 'network-error',
            message: isAbort
              ? 'Request timed out after ' + timeoutMs + ' ms.'
              : err && err.message
                ? err.message
                : 'Network request failed.'
          }
        };
      })
      .then(function (result) {
        if (timer) clearTimeout(timer);
        return result;
      });
  }

  function fetchManifest(rawUrl, options) {
    const opts = options || {};
    const fetchOpts = Object.assign({}, opts, {
      allowLocalhost: opts.allowLocalhost === true || opts.allowLocalhostSource === true
    });
    return fetchJson(rawUrl, fetchOpts).then(function (res) {
      if (!res.ok) {
        return {
          ok: false,
          status: 'fetch-error',
          canOpenDirectly: false,
          directUrl: null,
          origin: '',
          manifest: null,
          compatibility: null,
          errors: [res.error],
          warnings: []
        };
      }
      return validateManifest(res.data, Object.assign({}, opts, { manifestUrl: res.url }));
    });
  }

  function fetchDirectory(rawUrl, options) {
    const opts = options || {};
    const fetchOpts = Object.assign({}, opts, {
      allowLocalhost: opts.allowLocalhost === true || opts.allowLocalhostSource === true
    });
    return fetchJson(rawUrl, fetchOpts).then(function (res) {
      if (!res.ok) {
        return {
          ok: false,
          status: 'fetch-error',
          sourceUrl: res.url || String(rawUrl || ''),
          sourceOrigin: '',
          directory: null,
          entries: [],
          stats: { total: 0, valid: 0, versionMismatch: 0, malformed: 0, openable: 0 },
          errors: [res.error],
          warnings: []
        };
      }
      return validateDirectory(res.data, Object.assign({}, opts, { sourceUrl: res.url }));
    });
  }

  function statusRank(status) {
    if (status === 'valid') return 3;
    if (status === 'version-mismatch') return 2;
    return 1;
  }

  function loadDirectories(sources, options) {
    const list = Array.isArray(sources) ? sources : [];
    const opts = options || {};

    const tasks = list.map(function (src) {
      if (typeof src === 'string') {
        return fetchDirectory(src, opts);
      }
      if (isPlainObject(src) && src.data !== undefined) {
        return Promise.resolve(validateDirectory(src.data, Object.assign({}, opts, { sourceUrl: src.url || '' })));
      }
      if (isPlainObject(src) && typeof src.url === 'string') {
        return fetchDirectory(src.url, opts);
      }
      return Promise.resolve({
        ok: false,
        status: 'malformed',
        sourceUrl: '',
        sourceOrigin: '',
        directory: null,
        entries: [],
        stats: { total: 0, valid: 0, versionMismatch: 0, malformed: 0, openable: 0 },
        errors: [
          {
            code: 'invalid-source',
            field: '',
            message: 'Directory source must be a URL string or { url, data } object.'
          }
        ],
        warnings: []
      });
    });

    return Promise.all(tasks).then(function (directories) {
      const entries = [];
      const byUrl = Object.create(null);
      const uniqueSites = [];
      const summary = {
        directoriesTotal: directories.length,
        directoriesOk: 0,
        entriesTotal: 0,
        valid: 0,
        versionMismatch: 0,
        malformed: 0,
        openable: 0
      };

      for (let d = 0; d < directories.length; d++) {
        const dir = directories[d];
        if (dir.ok) summary.directoriesOk++;

        for (let e = 0; e < dir.entries.length; e++) {
          const entry = dir.entries[e];
          entries.push(entry);
          summary.entriesTotal++;
          if (entry.status === 'valid') summary.valid++;
          else if (entry.status === 'version-mismatch') summary.versionMismatch++;
          else summary.malformed++;
          if (entry.canOpenDirectly) summary.openable++;

          if (entry.directUrl) {
            const key = entry.directUrl;
            if (!byUrl[key]) {
              byUrl[key] = {
                directUrl: entry.directUrl,
                origin: entry.origin,
                primary: entry,
                listedBy: [{ name: entry.sourceName, url: entry.sourceUrl, status: entry.status }]
              };
              uniqueSites.push(byUrl[key]);
            } else {
              byUrl[key].listedBy.push({ name: entry.sourceName, url: entry.sourceUrl, status: entry.status });
              if (statusRank(entry.status) > statusRank(byUrl[key].primary.status)) {
                byUrl[key].primary = entry;
              }
            }
          }
        }
      }

      return {
        directories,
        entries,
        uniqueSites,
        summary
      };
    });
  }

  const api = Object.freeze({
    MANIFEST_VERSION,
    DIRECTORY_VERSION,
    DEFAULT_MENU_VERSION,
    KNOWN_CAPABILITIES,
    parseVersion,
    compareVersions,
    checkCompatibility,
    validateSiteUrl,
    validateAssetUrl,
    validateManifest,
    validateDirectory,
    discoverManifestUrl,
    fetchJson,
    fetchManifest,
    fetchDirectory,
    loadDirectories
  });

  root.AWDirectory = api;
  if (typeof module === 'object' && module && module.exports) {
    module.exports = api;
  }
})(typeof globalThis !== 'undefined' ? globalThis : window);
