/**
 * A-Worlds Site Manifest & Independent Directory Reader
 *
 * Standalone classic browser script (zero dependencies, no build step).
 * Validates versioned site manifests (`world.json`) and independent static
 * directory feeds (`directory.json`) without blocking safe direct links on
 * version mismatches or partial metadata errors.
 *
 * Privacy default: this library never fetches any directory or site manifest
 * automatically. Network calls occur only when the caller explicitly invokes
 * `fetchManifest`, `fetchDirectory`, or `loadDirectories`.
 */
(function (root) {
  'use strict';

  var MANIFEST_VERSION = '1.0';
  var DIRECTORY_VERSION = '1.0';
  var DEFAULT_MENU_VERSION = '1.0';
  var MAX_URL_LENGTH = 2048;
  var MAX_NAME_LENGTH = 120;
  var MAX_DESCRIPTION_LENGTH = 280;
  var MAX_AUTHOR_LENGTH = 80;
  var MAX_CAPABILITIES = 32;
  var MAX_TAGS = 16;
  var MAX_DIRECTORY_SITES = 500;
  var DEFAULT_MAX_BYTES = 262144; // 256 KiB
  var DEFAULT_TIMEOUT_MS = 8000;

  var VERSION_RE = /^(0|[1-9]\d*)\.(0|[1-9]\d*)$/;
  var SLUG_RE = /^[a-z0-9][a-z0-9-]{0,31}$/;
  var CONTROL_CHARS_RE = /[\u0000-\u001f\u007f]/;
  var WHITESPACE_RE = /\s/;

  var LOOPBACK_HOSTS = Object.freeze({
    localhost: true,
    '127.0.0.1': true,
    '[::1]': true,
    '::1': true
  });

  var KNOWN_CAPABILITIES = Object.freeze([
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
    var trimmed = value.trim();
    if (!trimmed) return '';
    if (CONTROL_CHARS_RE.test(trimmed)) return null;
    if (maxLen && trimmed.length > maxLen) {
      return trimmed.slice(0, maxLen);
    }
    return trimmed;
  }

  function parseVersion(raw) {
    if (typeof raw !== 'string') return null;
    var trimmed = raw.trim();
    var match = VERSION_RE.exec(trimmed);
    if (!match) return null;
    return {
      major: parseInt(match[1], 10),
      minor: parseInt(match[2], 10),
      raw: trimmed
    };
  }

  function compareVersions(a, b) {
    var va = typeof a === 'string' ? parseVersion(a) : a;
    var vb = typeof b === 'string' ? parseVersion(b) : b;
    if (!va || !vb) return null;
    if (va.major !== vb.major) return va.major < vb.major ? -1 : 1;
    if (va.minor !== vb.minor) return va.minor < vb.minor ? -1 : 1;
    return 0;
  }

  /**
   * Check whether a declared MAJOR.MINOR version matches the reader's supported
   * version (and optional minimum version on the same major line).
   */
  function checkCompatibility(versionStr, options) {
    var opts = options || {};
    var supportedStr = typeof opts.supported === 'string' ? opts.supported : DEFAULT_MENU_VERSION;
    var minStr = typeof opts.min === 'string' ? opts.min : null;
    var label = opts.label || 'version';

    var parsed = parseVersion(versionStr);
    var supported = parseVersion(supportedStr);
    if (!supported) {
      supported = { major: 1, minor: 0, raw: '1.0' };
    }
    var minVer = minStr ? parseVersion(minStr) : null;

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
        parsed: parsed,
        message: 'Incompatible ' + label + ' ' + parsed.raw + ' (reader supports ' + supported.major + '.x).'
      };
    }

    if (minVer && minVer.major === parsed.major && parsed.minor < minVer.minor) {
      return {
        status: 'below-minimum',
        compatible: false,
        warning: true,
        parsed: parsed,
        message: 'Declared ' + label + ' ' + parsed.raw + ' is below reader minimum ' + minVer.raw + '.'
      };
    }

    if (parsed.minor > supported.minor) {
      return {
        status: 'newer-minor',
        compatible: true,
        warning: true,
        parsed: parsed,
        message: 'Declared ' + label + ' ' + parsed.raw + ' is newer than reader ' + supported.raw + '; unknown fields may be ignored.'
      };
    }

    return {
      status: 'compatible',
      compatible: true,
      warning: false,
      parsed: parsed,
      message: 'Compatible ' + label + ' ' + parsed.raw + '.'
    };
  }

  /**
   * Strict URL validator matching A-Worlds portal safety rules.
   * HTTPS is required by default; loopback HTTP is allowed only when
   * `options.allowLocalhost === true`.
   */
  function validateSiteUrl(rawUrl, options) {
    var opts = options || {};
    var allowLocalhost = opts.allowLocalhost === true;
    var baseUrl = typeof opts.baseUrl === 'string' && opts.baseUrl ? opts.baseUrl : null;

    if (typeof rawUrl !== 'string') {
      return { ok: false, url: null, origin: '', host: '', code: 'invalid-url', message: 'URL must be a string.' };
    }
    var trimmed = rawUrl.trim();
    if (!trimmed) {
      return { ok: false, url: null, origin: '', host: '', code: 'empty-url', message: 'URL cannot be empty.' };
    }
    if (trimmed.length > MAX_URL_LENGTH) {
      return { ok: false, url: null, origin: '', host: '', code: 'url-too-long', message: 'URL exceeds maximum length.' };
    }
    if (CONTROL_CHARS_RE.test(trimmed) || WHITESPACE_RE.test(trimmed)) {
      return { ok: false, url: null, origin: '', host: '', code: 'invalid-url', message: 'URL contains whitespace or control characters.' };
    }

    var parsed;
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

    var proto = parsed.protocol.toLowerCase();
    var host = (parsed.hostname || '').toLowerCase();

    if (proto === 'https:') {
      // Safe HTTPS URL.
    } else if (proto === 'http:') {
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
    } else {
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
      return { ok: false, url: null, origin: '', host: '', code: 'invalid-url', message: 'URL must include a hostname.' };
    }

    return {
      ok: true,
      url: parsed.href,
      origin: parsed.origin,
      host: host,
      code: 'ok',
      message: ''
    };
  }

  function validateAssetUrl(rawUrl, baseUrl, options) {
    if (rawUrl === undefined || rawUrl === null || rawUrl === '') {
      return { ok: true, url: null, code: 'empty', message: '' };
    }
    var opts = {
      allowLocalhost: Boolean(options && options.allowLocalhost === true),
      baseUrl: baseUrl || undefined
    };
    return validateSiteUrl(rawUrl, opts);
  }

  function normalizeSlugList(input, maxItems, fieldName, warnings, errors) {
    if (!Array.isArray(input)) {
      errors.push({ code: 'invalid-' + fieldName, field: fieldName, message: fieldName + ' must be an array of lowercase slugs.' });
      return [];
    }
    var out = [];
    var seen = Object.create(null);
    for (var i = 0; i < input.length; i++) {
      var item = input[i];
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

  /**
   * Validate a site manifest object (`world.json`) or inline directory site entry.
   * Always preserves `directUrl` when `input.url` is a valid safe URL, even if
   * schema/menu versions mismatch or other fields are malformed.
   */
  function validateManifest(input, options) {
    var opts = options || {};
    var allowLocalhost = opts.allowLocalhost === true;
    var supportedManifest = typeof opts.supportedManifestVersion === 'string' ? opts.supportedManifestVersion : MANIFEST_VERSION;
    var supportedMenu = typeof opts.supportedMenuVersion === 'string' ? opts.supportedMenuVersion : DEFAULT_MENU_VERSION;
    var minMenu = typeof opts.minMenuVersion === 'string' ? opts.minMenuVersion : null;

    var errors = [];
    var warnings = [];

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
          manifest: { status: 'invalid', compatible: false, warning: false, parsed: null, message: 'Missing manifest.' },
          menu: { status: 'invalid', compatible: false, warning: false, parsed: null, message: 'Missing compatibility.' }
        },
        errors: errors,
        warnings: warnings
      };
    }

    // 1. Entry URL — checked first so direct links remain usable even on other errors.
    var urlCheck = validateSiteUrl(input.url, { allowLocalhost: allowLocalhost });
    var directUrl = urlCheck.ok ? urlCheck.url : null;
    var origin = urlCheck.ok ? urlCheck.origin : '';
    if (!urlCheck.ok) {
      errors.push({ code: urlCheck.code, field: 'url', message: urlCheck.message });
    }

    // 2. Manifest schema version.
    var manifestCompat = checkCompatibility(input.manifestVersion, {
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

    // 3. Name.
    var rawName = cleanText(input.name, MAX_NAME_LENGTH);
    var name = '';
    if (rawName === null || rawName === '') {
      errors.push({ code: 'invalid-name', field: 'name', message: 'Manifest requires a non-empty name without control characters.' });
      name = urlCheck.ok ? urlCheck.host : 'Untitled site';
    } else {
      if (typeof input.name === 'string' && input.name.trim().length > MAX_NAME_LENGTH) {
        warnings.push({ code: 'name-truncated', field: 'name', message: 'Site name truncated to ' + MAX_NAME_LENGTH + ' characters.' });
      }
      name = rawName;
    }

    // 4. Capabilities.
    var capabilities = [];
    if (input.capabilities === undefined) {
      errors.push({ code: 'missing-capabilities', field: 'capabilities', message: 'Manifest requires a capabilities array.' });
    } else {
      capabilities = normalizeSlugList(input.capabilities, MAX_CAPABILITIES, 'capabilities', warnings, errors);
    }

    // 5. Compatibility object + menu interface version.
    var compatOut = {};
    var menuCompat;
    if (!isPlainObject(input.compatibility)) {
      errors.push({ code: 'missing-compatibility', field: 'compatibility', message: 'Manifest requires a compatibility object with a menu version.' });
      menuCompat = { status: 'invalid', compatible: false, warning: false, parsed: null, message: 'Missing compatibility.menu version.' };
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

      var compatKeys = Object.keys(input.compatibility);
      for (var ck = 0; ck < compatKeys.length; ck++) {
        var key = compatKeys[ck];
        if (!SLUG_RE.test(key)) continue;
        var parsedSub = parseVersion(input.compatibility[key]);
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

    // 6. Optional metadata fields (never fatal on their own).
    var description = '';
    if (input.description !== undefined && input.description !== null) {
      var cleanDesc = cleanText(input.description, MAX_DESCRIPTION_LENGTH);
      if (cleanDesc === null) {
        warnings.push({ code: 'invalid-description', field: 'description', message: 'Ignored invalid description.' });
      } else {
        description = cleanDesc;
      }
    }

    var author = '';
    if (input.author !== undefined && input.author !== null) {
      var cleanAuthor = cleanText(input.author, MAX_AUTHOR_LENGTH);
      if (cleanAuthor === null) {
        warnings.push({ code: 'invalid-author', field: 'author', message: 'Ignored invalid author.' });
      } else {
        author = cleanAuthor;
      }
    }

    var baseForAssets = opts.manifestUrl || directUrl || undefined;
    var icon = null;
    if (input.icon !== undefined && input.icon !== null && input.icon !== '') {
      var iconCheck = validateAssetUrl(input.icon, baseForAssets, { allowLocalhost: allowLocalhost });
      if (iconCheck.ok) {
        icon = iconCheck.url;
      } else {
        warnings.push({ code: 'invalid-icon', field: 'icon', message: 'Ignored unsafe icon URL: ' + iconCheck.message });
      }
    }

    var thumbnail = null;
    if (input.thumbnail !== undefined && input.thumbnail !== null && input.thumbnail !== '') {
      var thumbCheck = validateAssetUrl(input.thumbnail, baseForAssets, { allowLocalhost: allowLocalhost });
      if (thumbCheck.ok) {
        thumbnail = thumbCheck.url;
      } else {
        warnings.push({ code: 'invalid-thumbnail', field: 'thumbnail', message: 'Ignored unsafe thumbnail URL: ' + thumbCheck.message });
      }
    }

    var manifestUrl = null;
    if (input.manifestUrl !== undefined && input.manifestUrl !== null && input.manifestUrl !== '') {
      var mUrlCheck = validateSiteUrl(input.manifestUrl, {
        allowLocalhost: allowLocalhost,
        baseUrl: opts.sourceUrl || directUrl || undefined
      });
      if (mUrlCheck.ok) {
        manifestUrl = mUrlCheck.url;
      } else {
        warnings.push({ code: 'invalid-manifest-url', field: 'manifestUrl', message: 'Ignored unsafe manifestUrl: ' + mUrlCheck.message });
      }
    }

    var tags = [];
    if (input.tags !== undefined && input.tags !== null) {
      var tagWarnings = [];
      var tagErrors = [];
      tags = normalizeSlugList(input.tags, MAX_TAGS, 'tags', tagWarnings, tagErrors);
      for (var tw = 0; tw < tagWarnings.length; tw++) warnings.push(tagWarnings[tw]);
      for (var te = 0; te < tagErrors.length; te++) {
        warnings.push({ code: tagErrors[te].code, field: tagErrors[te].field, message: tagErrors[te].message });
      }
    }

    var updatedAt = null;
    if (typeof input.updatedAt === 'string' && input.updatedAt.trim()) {
      var ts = Date.parse(input.updatedAt.trim());
      if (!isNaN(ts)) {
        updatedAt = input.updatedAt.trim();
      } else {
        warnings.push({ code: 'invalid-updated-at', field: 'updatedAt', message: 'Ignored invalid updatedAt timestamp.' });
      }
    }

    var hasVersionMismatch =
      manifestCompat.status === 'major-mismatch' ||
      menuCompat.status === 'major-mismatch' ||
      menuCompat.status === 'below-minimum';

    var status = 'valid';
    if (errors.length > 0) {
      status = 'malformed';
    } else if (hasVersionMismatch) {
      status = 'version-mismatch';
    }

    return {
      ok: status === 'valid',
      status: status,
      canOpenDirectly: directUrl !== null,
      directUrl: directUrl,
      origin: origin,
      manifest: {
        manifestVersion: manifestCompat.parsed ? manifestCompat.parsed.raw : null,
        name: name,
        description: description,
        url: directUrl,
        author: author,
        icon: icon,
        thumbnail: thumbnail,
        manifestUrl: manifestUrl,
        capabilities: capabilities,
        compatibility: compatOut,
        tags: tags,
        updatedAt: updatedAt
      },
      compatibility: {
        manifest: manifestCompat,
        menu: menuCompat
      },
      errors: errors,
      warnings: warnings
    };
  }

  /**
   * Validate a static directory feed (`directory.json`).
   * Malformed or version-mismatched site entries are isolated so the remaining
   * entries and safe direct links remain usable.
   */
  function validateDirectory(input, options) {
    var opts = options || {};
    var allowLocalhost = opts.allowLocalhost === true;
    var supportedDirectory = typeof opts.supportedDirectoryVersion === 'string' ? opts.supportedDirectoryVersion : DIRECTORY_VERSION;
    var maxSites = typeof opts.maxSites === 'number' && opts.maxSites > 0 ? Math.min(opts.maxSites, 2000) : MAX_DIRECTORY_SITES;
    var sourceUrl = typeof opts.sourceUrl === 'string' ? opts.sourceUrl : '';
    var sourceOrigin = '';
    if (sourceUrl) {
      try {
        sourceOrigin = new URL(sourceUrl).origin;
      } catch (_err) {
        sourceOrigin = '';
      }
    }

    var errors = [];
    var warnings = [];

    if (!isPlainObject(input)) {
      errors.push({ code: 'not-an-object', field: '', message: 'Directory document must be a JSON object.' });
      return {
        ok: false,
        status: 'malformed',
        sourceUrl: sourceUrl,
        sourceOrigin: sourceOrigin,
        directory: null,
        entries: [],
        stats: { total: 0, valid: 0, versionMismatch: 0, malformed: 0, openable: 0 },
        errors: errors,
        warnings: warnings
      };
    }

    var dirCompat = checkCompatibility(input.directoryVersion, {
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

    var name = cleanText(input.name, MAX_NAME_LENGTH);
    if (name === null || name === '') {
      errors.push({ code: 'invalid-name', field: 'name', message: 'Directory requires a non-empty name.' });
      name = sourceOrigin || 'Unnamed directory';
    }

    var description = '';
    if (input.description !== undefined && input.description !== null) {
      var cleanDesc = cleanText(input.description, MAX_DESCRIPTION_LENGTH);
      if (cleanDesc === null) {
        warnings.push({ code: 'invalid-description', field: 'description', message: 'Ignored invalid directory description.' });
      } else {
        description = cleanDesc;
      }
    }

    var curator = '';
    if (input.curator !== undefined && input.curator !== null) {
      var cleanCurator = cleanText(input.curator, MAX_AUTHOR_LENGTH);
      if (cleanCurator === null) {
        warnings.push({ code: 'invalid-curator', field: 'curator', message: 'Ignored invalid curator field.' });
      } else {
        curator = cleanCurator;
      }
    }

    var homepage = null;
    if (input.homepage !== undefined && input.homepage !== null && input.homepage !== '') {
      var hpCheck = validateSiteUrl(input.homepage, { allowLocalhost: allowLocalhost });
      if (hpCheck.ok) {
        homepage = hpCheck.url;
      } else {
        warnings.push({ code: 'invalid-homepage', field: 'homepage', message: 'Ignored unsafe homepage URL: ' + hpCheck.message });
      }
    }

    var updatedAt = null;
    if (typeof input.updatedAt === 'string' && input.updatedAt.trim()) {
      if (!isNaN(Date.parse(input.updatedAt.trim()))) {
        updatedAt = input.updatedAt.trim();
      } else {
        warnings.push({ code: 'invalid-updated-at', field: 'updatedAt', message: 'Ignored invalid updatedAt timestamp.' });
      }
    }

    var entries = [];
    var stats = { total: 0, valid: 0, versionMismatch: 0, malformed: 0, openable: 0 };

    if (!Array.isArray(input.sites)) {
      errors.push({ code: 'missing-sites', field: 'sites', message: 'Directory requires a sites array.' });
    } else {
      var limit = Math.min(input.sites.length, maxSites);
      if (input.sites.length > maxSites) {
        warnings.push({
          code: 'sites-truncated',
          field: 'sites',
          message: 'Directory exceeded ' + maxSites + ' entries; remaining entries were skipped.'
        });
      }
      for (var i = 0; i < limit; i++) {
        var res = validateManifest(input.sites[i], {
          allowLocalhost: allowLocalhost,
          supportedManifestVersion: opts.supportedManifestVersion,
          supportedMenuVersion: opts.supportedMenuVersion,
          minMenuVersion: opts.minMenuVersion,
          sourceUrl: sourceUrl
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

    var status = 'valid';
    if (errors.length > 0) {
      status = 'malformed';
    } else if (dirCompat.status === 'major-mismatch') {
      status = 'version-mismatch';
    }

    return {
      ok: status === 'valid',
      status: status,
      sourceUrl: sourceUrl,
      sourceOrigin: sourceOrigin,
      compatibility: dirCompat,
      directory: {
        directoryVersion: dirCompat.parsed ? dirCompat.parsed.raw : null,
        name: name,
        description: description,
        curator: curator,
        homepage: homepage,
        updatedAt: updatedAt
      },
      entries: entries,
      stats: stats,
      errors: errors,
      warnings: warnings
    };
  }

  /**
   * Discover `<link rel="a-worlds" href="...">` from a Document.
   */
  function discoverManifestUrl(doc, baseUrl, options) {
    if (!doc || typeof doc.querySelector !== 'function') {
      return { ok: false, url: null, code: 'no-document', message: 'No document provided.' };
    }
    var link = doc.querySelector('link[rel~="a-worlds"][href]');
    if (!link) {
      return { ok: false, url: null, code: 'not-found', message: 'No <link rel="a-worlds"> tag found.' };
    }
    var href = typeof link.getAttribute === 'function' ? link.getAttribute('href') : link.href;
    var resolvedBase = baseUrl || (doc.location && doc.location.href) || undefined;
    return validateSiteUrl(href, {
      allowLocalhost: Boolean(options && options.allowLocalhost === true),
      baseUrl: resolvedBase
    });
  }

  function fetchJson(rawUrl, options) {
    var opts = options || {};
    var fetchImpl = opts.fetch || (typeof root.fetch === 'function' ? root.fetch.bind(root) : null);
    var maxBytes = typeof opts.maxBytes === 'number' && opts.maxBytes > 0 ? opts.maxBytes : DEFAULT_MAX_BYTES;
    var timeoutMs = typeof opts.timeoutMs === 'number' && opts.timeoutMs > 0 ? opts.timeoutMs : DEFAULT_TIMEOUT_MS;

    var urlCheck = validateSiteUrl(rawUrl, {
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

    var controller = typeof root.AbortController === 'function' ? new root.AbortController() : null;
    var timer = null;
    if (controller) {
      timer = setTimeout(function () {
        controller.abort();
      }, timeoutMs);
    }

    var fetchOpts = {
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
          var statusCode = resp ? resp.status : 0;
          return {
            ok: false,
            url: urlCheck.url,
            data: null,
            error: { code: 'http-error', message: 'HTTP ' + statusCode + ' loading ' + urlCheck.url }
          };
        }
        if (resp.headers && typeof resp.headers.get === 'function') {
          var contentLength = parseInt(resp.headers.get('content-length') || '', 10);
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
          // Approximate byte length safely (UTF-8 can be up to 3-4 bytes per code unit).
          var byteLen = typeof root.TextEncoder === 'function'
            ? new root.TextEncoder().encode(text).length
            : text.length * 2;
          if (byteLen > maxBytes) {
            return {
              ok: false,
              url: urlCheck.url,
              data: null,
              error: { code: 'payload-too-large', message: 'Response exceeds ' + maxBytes + ' byte limit.' }
            };
          }
          var parsed;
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
        var isAbort = err && err.name === 'AbortError';
        return {
          ok: false,
          url: urlCheck.url,
          data: null,
          error: {
            code: isAbort ? 'timeout' : 'network-error',
            message: isAbort ? 'Request timed out after ' + timeoutMs + ' ms.' : (err && err.message ? err.message : 'Network request failed.')
          }
        };
      })
      .then(function (result) {
        if (timer) clearTimeout(timer);
        return result;
      });
  }

  function fetchManifest(rawUrl, options) {
    var opts = options || {};
    var fetchOpts = Object.assign({}, opts, { allowLocalhost: opts.allowLocalhost === true || opts.allowLocalhostSource === true });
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
    var opts = options || {};
    var fetchOpts = Object.assign({}, opts, { allowLocalhost: opts.allowLocalhost === true || opts.allowLocalhostSource === true });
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

  /**
   * Load and validate multiple independent directories.
   * Each source may be a URL string or `{ url, data }` for preloaded data.
   * One unreachable or malformed directory never blocks the others.
   */
  function loadDirectories(sources, options) {
    var list = Array.isArray(sources) ? sources : [];
    var opts = options || {};

    var tasks = list.map(function (src) {
      if (typeof src === 'string') {
        return fetchDirectory(src, opts);
      }
      if (isPlainObject(src) && src.data !== undefined) {
        return Promise.resolve(
          validateDirectory(src.data, Object.assign({}, opts, { sourceUrl: src.url || '' }))
        );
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
        errors: [{ code: 'invalid-source', field: '', message: 'Directory source must be a URL string or { url, data } object.' }],
        warnings: []
      });
    });

    return Promise.all(tasks).then(function (directories) {
      var entries = [];
      var byUrl = Object.create(null);
      var uniqueSites = [];
      var summary = {
        directoriesTotal: directories.length,
        directoriesOk: 0,
        entriesTotal: 0,
        valid: 0,
        versionMismatch: 0,
        malformed: 0,
        openable: 0
      };

      for (var d = 0; d < directories.length; d++) {
        var dir = directories[d];
        if (dir.ok) summary.directoriesOk++;

        for (var e = 0; e < dir.entries.length; e++) {
          var entry = dir.entries[e];
          entries.push(entry);
          summary.entriesTotal++;
          if (entry.status === 'valid') summary.valid++;
          else if (entry.status === 'version-mismatch') summary.versionMismatch++;
          else summary.malformed++;
          if (entry.canOpenDirectly) summary.openable++;

          if (entry.directUrl) {
            var key = entry.directUrl;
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
        directories: directories,
        entries: entries,
        uniqueSites: uniqueSites,
        summary: summary
      };
    });
  }

  var api = Object.freeze({
    MANIFEST_VERSION: MANIFEST_VERSION,
    DIRECTORY_VERSION: DIRECTORY_VERSION,
    DEFAULT_MENU_VERSION: DEFAULT_MENU_VERSION,
    KNOWN_CAPABILITIES: KNOWN_CAPABILITIES,
    parseVersion: parseVersion,
    compareVersions: compareVersions,
    checkCompatibility: checkCompatibility,
    validateSiteUrl: validateSiteUrl,
    validateAssetUrl: validateAssetUrl,
    validateManifest: validateManifest,
    validateDirectory: validateDirectory,
    discoverManifestUrl: discoverManifestUrl,
    fetchJson: fetchJson,
    fetchManifest: fetchManifest,
    fetchDirectory: fetchDirectory,
    loadDirectories: loadDirectories
  });

  root.AWDirectory = api;
  if (typeof module === 'object' && module && module.exports) {
    module.exports = api;
  }
})(typeof globalThis !== 'undefined' ? globalThis : window);
