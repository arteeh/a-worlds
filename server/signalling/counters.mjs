import { createHmac, randomBytes } from 'node:crypto';
import { readFileSync, renameSync, writeFileSync } from 'node:fs';

const MAX_ROLLING_DAYS = 30;
const DAY_MS = 86_400_000;

export function formatDayInTimeZone(date, timeZone = 'UTC') {
  return date.toLocaleDateString('sv-SE', { timeZone });
}

export function recentDayKeys(todayKey, count) {
  const [y, m, d] = todayKey.split('-').map(Number);
  const baseMs = Date.UTC(y, m - 1, d);
  const keys = [];
  for (let i = count - 1; i >= 0; i -= 1) {
    keys.push(new Date(baseMs - i * DAY_MS).toISOString().slice(0, 10));
  }
  return keys;
}

function sumLegacyDay(dayEntry) {
  let visits = 0;
  let unique = 0;
  if (!dayEntry || typeof dayEntry !== 'object') return { visits, unique };
  for (const roomStats of Object.values(dayEntry)) {
    if (!roomStats || typeof roomStats !== 'object') continue;
    visits += Number(roomStats.visits) || 0;
    unique += Number(roomStats.unique) || 0;
  }
  return { visits, unique };
}

export function createCounterStore({
  file = '',
  timeZone = 'UTC',
  maxUniquePerDay = 100000,
  now = () => new Date(),
  writeDelayMs = 10000,
  randomKey = () => randomBytes(32),
  onError = () => {}
} = {}) {
  const persisted = Boolean(file);
  let counts = { total: {}, days: {}, daily: {} };
  if (persisted) {
    try {
      const parsed = JSON.parse(readFileSync(file, 'utf8'));
      if (parsed && typeof parsed === 'object') {
        counts = {
          total: parsed.total && typeof parsed.total === 'object' ? parsed.total : {},
          days: parsed.days && typeof parsed.days === 'object' ? parsed.days : {},
          daily: parsed.daily && typeof parsed.daily === 'object' ? parsed.daily : {}
        };
      }
    } catch (err) {
      if (err.code !== 'ENOENT') throw err;
    }
  }

  let saveTimer = null;
  let dirty = false;
  let lastSavedAt = null;
  let writeErrors = 0;

  const startedAtDate = now();
  const startedDay = formatDayInTimeZone(startedAtDate, timeZone);
  const initialDailyToday = counts.daily[startedDay]
    ? Number(counts.daily[startedDay].unique) || 0
    : sumLegacyDay(counts.days[startedDay]).unique;
  const initialRoomToday = new Map();
  if (counts.days[startedDay] && typeof counts.days[startedDay] === 'object') {
    for (const [room, stats] of Object.entries(counts.days[startedDay])) {
      initialRoomToday.set(room, Number(stats?.unique) || 0);
    }
  }

  const rollingSecret = randomKey();
  const buckets = new Map();

  function today() {
    return formatDayInTimeZone(now(), timeZone);
  }

  function pruneBuckets(todayKey) {
    const cutoff = recentDayKeys(todayKey, MAX_ROLLING_DAYS)[0];
    for (const dayKey of buckets.keys()) {
      if (dayKey < cutoff) buckets.delete(dayKey);
    }
    if (!persisted) {
      for (const dayKey of Object.keys(counts.days)) {
        if (dayKey < cutoff) delete counts.days[dayKey];
      }
      for (const dayKey of Object.keys(counts.daily)) {
        if (dayKey < cutoff) delete counts.daily[dayKey];
      }
    }
  }

  function getBucket(dayKey) {
    pruneBuckets(dayKey);
    let bucket = buckets.get(dayKey);
    if (!bucket) {
      bucket = { all: new Set(), rooms: new Map() };
      buckets.set(dayKey, bucket);
    }
    return bucket;
  }

  function ensureDailyEntry(dayKey) {
    if (!counts.daily[dayKey]) {
      const legacy = sumLegacyDay(counts.days[dayKey]);
      counts.daily[dayKey] = { visits: legacy.visits, unique: legacy.unique };
    }
    return counts.daily[dayKey];
  }

  function flush() {
    if (saveTimer) {
      clearTimeout(saveTimer);
      saveTimer = null;
    }
    if (!persisted || !dirty) return;
    try {
      writeFileSync(file + '.tmp', JSON.stringify(counts, null, 1) + '\n', { mode: 0o600 });
      renameSync(file + '.tmp', file);
      dirty = false;
      lastSavedAt = now().toISOString();
    } catch (err) {
      writeErrors += 1;
      onError(err);
    }
  }

  function scheduleSave() {
    if (!persisted) return;
    dirty = true;
    if (!saveTimer) {
      saveTimer = setTimeout(flush, writeDelayMs);
      if (typeof saveTimer.unref === 'function') saveTimer.unref();
    }
  }

  function incrementRoom(dayKey, room, key) {
    const scopes = key === 'unique' ? [(counts.days[dayKey] ??= {})] : [counts.total, (counts.days[dayKey] ??= {})];
    for (const scope of scopes) {
      const site = (scope[room] ??= {});
      site[key] = (site[key] ?? 0) + 1;
    }
  }

  function hashVisitor(scopeKey, address) {
    return createHmac('sha256', rollingSecret).update(`${scopeKey}\n${address}`).digest('base64url').slice(0, 16);
  }

  function computeWindow(dayKeys, roomName = null) {
    let visits = 0;
    let dailyUniqueSum = 0;
    const dedupSet = new Set();

    for (const dayKey of dayKeys) {
      if (roomName === null) {
        const daily = counts.daily[dayKey] || sumLegacyDay(counts.days[dayKey]);
        visits += Number(daily.visits) || 0;
        dailyUniqueSum += Number(daily.unique) || 0;
        const bucket = buckets.get(dayKey);
        if (bucket) {
          for (const code of bucket.all) dedupSet.add(code);
        }
      } else {
        const roomDay = counts.days[dayKey]?.[roomName];
        visits += Number(roomDay?.visits) || 0;
        dailyUniqueSum += Number(roomDay?.unique) || 0;
        const roomSet = buckets.get(dayKey)?.rooms.get(roomName);
        if (roomSet) {
          for (const code of roomSet) dedupSet.add(code);
        }
      }
    }

    const startKey = dayKeys[0];
    let hasPreStartupData = false;
    for (const dayKey of dayKeys) {
      if (dayKey < startedDay) {
        const dayHasData =
          roomName === null
            ? Boolean(counts.daily[dayKey] || counts.days[dayKey])
            : Boolean(counts.days[dayKey]?.[roomName]);
        if (dayHasData) {
          hasPreStartupData = true;
          break;
        }
      }
    }
    if (!hasPreStartupData && startKey <= startedDay) {
      const priorToday = roomName === null ? initialDailyToday : initialRoomToday.get(roomName) || 0;
      if (priorToday > 0) hasPreStartupData = true;
    }

    const dedupSinceStart = dedupSet.size;
    const exact = !hasPreStartupData;
    const unique = exact ? dedupSinceStart : Math.max(dailyUniqueSum, dedupSinceStart);

    return {
      visits,
      unique,
      exact,
      dailyUniqueSum,
      dedupSinceStart
    };
  }

  function summarize({ configuredRooms = [], dailySeriesDays = 14 } = {}) {
    const todayKey = today();
    pruneBuckets(todayKey);

    const keysToday = [todayKey];
    const keys7d = recentDayKeys(todayKey, 7);
    const keys30d = recentDayKeys(todayKey, 30);
    const keysSeries = recentDayKeys(todayKey, dailySeriesDays);

    const roomNames = new Set(configuredRooms);
    for (const name of Object.keys(counts.total)) roomNames.add(name);
    for (const dayObj of Object.values(counts.days)) {
      if (dayObj && typeof dayObj === 'object') {
        for (const name of Object.keys(dayObj)) roomNames.add(name);
      }
    }

    let allTimeVisits = 0;
    const rooms = {};
    const portalClicks = {};

    for (const roomName of roomNames) {
      const totalObj = counts.total[roomName] || {};
      const roomAllTimeVisits = Number(totalObj.visits) || 0;
      allTimeVisits += roomAllTimeVisits;
      rooms[roomName] = {
        today: computeWindow(keysToday, roomName),
        last7d: computeWindow(keys7d, roomName),
        last30d: computeWindow(keys30d, roomName),
        allTimeVisits: roomAllTimeVisits
      };

      for (const [k, v] of Object.entries(totalObj)) {
        if (!k.startsWith('portal:')) continue;
        const target = k.slice('portal:'.length);
        let todayCount = 0;
        let last7dCount = 0;
        for (const d of keys7d) {
          const dayVal = Number(counts.days[d]?.[roomName]?.[k]) || 0;
          last7dCount += dayVal;
          if (d === todayKey) todayCount += dayVal;
        }
        portalClicks[target] = {
          today: (portalClicks[target]?.today || 0) + todayCount,
          last7d: (portalClicks[target]?.last7d || 0) + last7dCount,
          allTime: (portalClicks[target]?.allTime || 0) + (Number(v) || 0)
        };
      }
    }

    const dailySeries = keysSeries
      .slice()
      .reverse()
      .map((dayKey) => {
        const entry = counts.daily[dayKey] || sumLegacyDay(counts.days[dayKey]);
        return {
          day: dayKey,
          visits: Number(entry.visits) || 0,
          unique: Number(entry.unique) || 0
        };
      });

    return {
      todayKey,
      timeZone,
      today: computeWindow(keysToday),
      last7d: computeWindow(keys7d),
      last30d: computeWindow(keys30d),
      allTimeVisits,
      rooms,
      portalClicks,
      dailySeries,
      storage: {
        persisted,
        dirty,
        lastSavedAt,
        writeErrors,
        startedDay,
        dedupDaysInMemory: buckets.size
      }
    };
  }

  return {
    enabled: persisted,
    recordVisit(room, address) {
      const dayKey = today();
      const daily = ensureDailyEntry(dayKey);
      daily.visits = (daily.visits || 0) + 1;
      incrementRoom(dayKey, room, 'visits');

      if (address) {
        const bucket = getBucket(dayKey);
        if (bucket.all.size < maxUniquePerDay) {
          const allDigest = hashVisitor('all', address);
          if (!bucket.all.has(allDigest)) {
            bucket.all.add(allDigest);
            daily.unique = (daily.unique || 0) + 1;
          }
        }
        let roomSet = bucket.rooms.get(room);
        if (!roomSet) {
          roomSet = new Set();
          bucket.rooms.set(room, roomSet);
        }
        if (roomSet.size < maxUniquePerDay) {
          const roomDigest = hashVisitor(`room:${room}`, address);
          if (!roomSet.has(roomDigest)) {
            roomSet.add(roomDigest);
            incrementRoom(dayKey, room, 'unique');
          }
        }
      }
      scheduleSave();
    },
    recordEvent(room, key) {
      const dayKey = today();
      incrementRoom(dayKey, room, key);
      scheduleSave();
    },
    snapshot() {
      return structuredClone(counts);
    },
    summarize,
    flush
  };
}
