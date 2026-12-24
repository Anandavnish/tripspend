// Offline-first Supabase REST sync layer (zero external SDK).
// Uses simple Trip Code sharing so you can sync across devices now
// and share a trip with family later without complicated signup.
//
// Default public Supabase client config (safe to expose in browser apps).
// Only the public publishable key is included here — never a secret/service_role key.
const DEFAULT_SUPABASE_CONFIG = {
  url: 'https://lieckszgurlqcujmyrjw.supabase.co',
  anonKey: 'sb_publishable_9zg42Wb3J6rUuQL5MdmdyA_PjF2gqze'
};

const SUPABASE_BUCKET = 'trip-bills';
const TRIPS_TABLE = 'ts_trips';
const EXPENSES_TABLE = 'ts_expenses';

const SyncService = (() => {
  let isSyncing = false;

  async function getConfig() {
    // Use a string sentinel because JS replaces `undefined` with `fallback = null` in DB.getMeta()
    const saved = await DB.getMeta('supabaseConfig', '__UNSET__');
    // Explicitly disconnected by user
    if (saved === null) return null;
    // User provided custom config
    if (saved && typeof saved === 'object' && saved.url && saved.anonKey) {
      return {
        url: saved.url.trim().replace(/\/+$/, ''),
        anonKey: saved.anonKey.trim()
      };
    }
    // Otherwise default to the pre-configured project
    return { ...DEFAULT_SUPABASE_CONFIG };
  }

  async function saveConfig(url, anonKey) {
    const cleanUrl = (url || '').trim().replace(/\/+$/, '');
    const cleanKey = (anonKey || '').trim();
    if (!cleanUrl || !cleanKey) {
      await DB.setMeta('supabaseConfig', null);
      return null;
    }
    const cfg = { url: cleanUrl, anonKey: cleanKey };
    await DB.setMeta('supabaseConfig', cfg);
    return cfg;
  }

  async function getPendingDeletes() {
    return (await DB.getMeta('pendingDeletes', [])) || [];
  }

  async function queueDeletion(expenseId, tripCode) {
    const list = await getPendingDeletes();
    if (!list.some((d) => d.id === expenseId)) {
      list.push({ id: expenseId, tripCode: tripCode || '', updatedAt: Date.now() });
      await DB.setMeta('pendingDeletes', list);
    }
  }

  async function removePendingDeletion(expenseId) {
    const list = await getPendingDeletes();
    const next = list.filter((d) => d.id !== expenseId);
    await DB.setMeta('pendingDeletes', next);
  }

  function makeHeaders(cfg, extra = {}) {
    const headers = {
      apikey: cfg.anonKey,
      'Content-Type': 'application/json',
      ...extra
    };
    // Only send Authorization Bearer for JWT anon keys (not sb_publishable_ keys)
    if (cfg.anonKey && cfg.anonKey.startsWith('eyJ')) {
      headers.Authorization = `Bearer ${cfg.anonKey}`;
    }
    return headers;
  }

  async function restFetch(cfg, path, options = {}) {
    const res = await fetch(`${cfg.url}/rest/v1/${path}`, {
      ...options,
      headers: makeHeaders(cfg, options.headers || {})
    });
    if (!res.ok) {
      const text = await res.text().catch(() => '');
      throw new Error(`Supabase ${res.status}: ${text.slice(0, 140)}`);
    }
    const ct = res.headers.get('content-type') || '';
    return ct.includes('application/json') ? res.json() : null;
  }

  function dataUrlToBlob(dataUrl) {
    const [meta, b64] = dataUrl.split(',');
    const mimeMatch = meta.match(/:(.*?);/);
    const mime = mimeMatch ? mimeMatch[1] : 'image/jpeg';
    const bin = atob(b64);
    const arr = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) arr[i] = bin.charCodeAt(i);
    return new Blob([arr], { type: mime });
  }

  async function uploadBillPhoto(cfg, tripCode, expenseId, dataUrl) {
    const objectPath = `${encodeURIComponent(tripCode)}/${encodeURIComponent(expenseId)}.jpg`;
    const blob = dataUrlToBlob(dataUrl);
    const headers = {
      apikey: cfg.anonKey,
      'Content-Type': 'image/jpeg',
      'x-upsert': 'true'
    };
    if (cfg.anonKey && cfg.anonKey.startsWith('eyJ')) {
      headers.Authorization = `Bearer ${cfg.anonKey}`;
    }
    const res = await fetch(
      `${cfg.url}/storage/v1/object/${SUPABASE_BUCKET}/${objectPath}`,
      {
        method: 'POST',
        headers,
        body: blob
      }
    );
    if (!res.ok) return null; // Non-fatal if Storage bucket isn't created yet
    return `${tripCode}/${expenseId}.jpg`;
  }

  async function downloadBillPhoto(cfg, photoPath) {
    if (!photoPath) return null;
    const headers = { apikey: cfg.anonKey };
    if (cfg.anonKey && cfg.anonKey.startsWith('eyJ')) {
      headers.Authorization = `Bearer ${cfg.anonKey}`;
    }
    const pubRes = await fetch(
      `${cfg.url}/storage/v1/object/public/${SUPABASE_BUCKET}/${photoPath}`,
      { headers }
    );
    if (!pubRes.ok) return null;
    return blobToDataUrl(await pubRes.blob());
  }

  function blobToDataUrl(blob) {
    return new Promise((resolve) => {
      const reader = new FileReader();
      reader.onload = () => resolve({ dataUrl: reader.result, size: blob.size });
      reader.onerror = () => resolve(null);
      reader.readAsDataURL(blob);
    });
  }

  function tripToRow(trip) {
    return {
      id: trip.id,
      trip_code: (trip.tripCode || '').toUpperCase(),
      name: trip.name,
      start_date: trip.startDate || '',
      end_date: trip.endDate || '',
      budget: Number(trip.budget) || 0,
      stops: trip.stops || [],
      categories: trip.categories || [],
      created_at: trip.createdAt || Date.now(),
      updated_at: trip.updatedAt || Date.now(),
      deleted: false
    };
  }

  function rowToTrip(row) {
    return {
      id: row.id,
      tripCode: (row.trip_code || '').toUpperCase(),
      name: row.name,
      startDate: row.start_date || '',
      endDate: row.end_date || '',
      budget: Number(row.budget) || 0,
      stops: Array.isArray(row.stops) ? row.stops : [],
      categories: Array.isArray(row.categories) ? row.categories : [],
      createdAt: Number(row.created_at) || Date.now(),
      updatedAt: Number(row.updated_at) || Date.now()
    };
  }

  function expenseToRow(exp, tripCode, photoPath = null) {
    return {
      id: exp.id,
      trip_id: exp.tripId,
      trip_code: (tripCode || '').toUpperCase(),
      amount: Number(exp.amount) || 0,
      category_id: exp.categoryId,
      category_name: exp.categoryName,
      category_icon: exp.categoryIcon,
      payment_mode: exp.paymentMode || 'UPI',
      stop: exp.stop || '',
      note: exp.note || '',
      date: exp.date,
      time: exp.time,
      timestamp: Number(exp.timestamp) || Date.now(),
      has_photo: Boolean(exp.hasPhoto),
      photo_path: photoPath || exp.photoPath || null,
      created_at: exp.createdAt || Date.now(),
      updated_at: exp.updatedAt || Date.now(),
      deleted: false
    };
  }

  function rowToExpense(row) {
    return {
      id: row.id,
      tripId: row.trip_id,
      amount: Number(row.amount) || 0,
      categoryId: row.category_id,
      categoryName: row.category_name,
      categoryIcon: row.category_icon,
      paymentMode: row.payment_mode || 'UPI',
      stop: row.stop || '',
      note: row.note || '',
      date: row.date,
      time: row.time,
      timestamp: Number(row.timestamp) || Date.now(),
      hasPhoto: Boolean(row.has_photo),
      photoPath: row.photo_path || null,
      createdAt: Number(row.created_at) || Date.now(),
      updatedAt: Number(row.updated_at) || Date.now()
    };
  }

  /**
   * Two-way last-write-wins sync for one trip (by trip.tripCode).
   */
  async function syncTrip(trip) {
    if (isSyncing) return { skipped: true, reason: 'already_syncing' };
    if (!navigator.onLine) return { skipped: true, reason: 'offline' };

    const cfg = await getConfig();
    if (!cfg) return { skipped: true, reason: 'not_configured' };

    const tripCode = (trip.tripCode || '').toUpperCase();
    if (!tripCode) return { skipped: true, reason: 'no_trip_code' };

    isSyncing = true;
    try {
      // 1. Push any queued expense deletions (soft-delete tombstones)
      const pendingDeletes = await getPendingDeletes();
      const remainingDeletes = [];
      for (const del of pendingDeletes) {
        try {
          await restFetch(cfg, `${EXPENSES_TABLE}?id=eq.${encodeURIComponent(del.id)}`, {
            method: 'PATCH',
            body: JSON.stringify({ deleted: true, updated_at: del.updatedAt || Date.now() })
          });
        } catch {
          remainingDeletes.push(del);
        }
      }
      await DB.setMeta('pendingDeletes', remainingDeletes);

      // 2. Pull remote trip metadata and merge (last write wins)
      const remoteTrips = await restFetch(
        cfg,
        `${TRIPS_TABLE}?trip_code=eq.${encodeURIComponent(tripCode)}&select=*`
      );
      let mergedTrip = trip;
      if (remoteTrips && remoteTrips.length > 0 && !remoteTrips[0].deleted) {
        const remoteTrip = rowToTrip(remoteTrips[0]);
        if ((remoteTrip.updatedAt || 0) > (trip.updatedAt || 0)) {
          mergedTrip = await DB.saveTrip({ ...remoteTrip, id: trip.id });
        } else {
          await restFetch(cfg, `${TRIPS_TABLE}?on_conflict=trip_code`, {
            method: 'POST',
            headers: { Prefer: 'resolution=merge-duplicates' },
            body: JSON.stringify(tripToRow(trip))
          });
        }
      } else {
        await restFetch(cfg, `${TRIPS_TABLE}?on_conflict=trip_code`, {
          method: 'POST',
          headers: { Prefer: 'resolution=merge-duplicates' },
          body: JSON.stringify(tripToRow(trip))
        });
      }

      // 3. Pull remote expenses for this trip_code
      const remoteRows =
        (await restFetch(
          cfg,
          `${EXPENSES_TABLE}?trip_code=eq.${encodeURIComponent(tripCode)}&select=*`
        )) || [];

      const localExpenses = await DB.getExpensesByTrip(mergedTrip.id);
      const localMap = new Map(localExpenses.map((e) => [e.id, e]));
      const remoteMap = new Map(remoteRows.map((r) => [r.id, r]));

      let pulled = 0;
      let pushed = 0;
      let deleted = 0;

      // Apply remote -> local
      for (const row of remoteRows) {
        const local = localMap.get(row.id);
        const remoteUpdated = Number(row.updated_at) || 0;
        const localUpdated = local ? Number(local.updatedAt) || 0 : 0;

        if (row.deleted) {
          if (local && remoteUpdated >= localUpdated) {
            await DB.deleteExpense(local.id);
            await DB.deletePhoto(local.id);
            deleted++;
          }
          continue;
        }

        if (!local || remoteUpdated > localUpdated) {
          const nextExp = rowToExpense(row);
          nextExp.tripId = mergedTrip.id;
          await DB.saveExpense(nextExp);
          pulled++;

          // Best-effort download of bill photo if missing locally
          if (nextExp.hasPhoto && nextExp.photoPath) {
            const existingPhoto = await DB.getPhoto(nextExp.id);
            if (!existingPhoto) {
              const downloaded = await downloadBillPhoto(cfg, nextExp.photoPath);
              if (downloaded) {
                await DB.savePhoto(nextExp.id, downloaded.dataUrl, downloaded.size);
              }
            }
          }
        }
      }

      // Push local -> remote (new or newer)
      for (const local of localExpenses) {
        const remote = remoteMap.get(local.id);
        const remoteUpdated = remote ? Number(remote.updated_at) || 0 : -1;
        const localUpdated = Number(local.updatedAt) || 0;

        if (!remote || localUpdated > remoteUpdated) {
          let photoPath = local.photoPath || null;
          if (local.hasPhoto && !photoPath) {
            const localPhoto = await DB.getPhoto(local.id);
            if (localPhoto && localPhoto.dataUrl) {
              photoPath = await uploadBillPhoto(cfg, tripCode, local.id, localPhoto.dataUrl);
              if (photoPath) {
                local.photoPath = photoPath;
                await DB.saveExpense(local);
              }
            }
          }
          await restFetch(cfg, `${EXPENSES_TABLE}?on_conflict=id`, {
            method: 'POST',
            headers: { Prefer: 'resolution=merge-duplicates' },
            body: JSON.stringify(expenseToRow(local, tripCode, photoPath))
          });
          pushed++;
        }
      }

      const lastSyncedAt = Date.now();
      await DB.setMeta('lastSyncedAt', lastSyncedAt);
      return { ok: true, pulled, pushed, deleted, lastSyncedAt };
    } finally {
      isSyncing = false;
    }
  }

  /**
   * Join an existing shared trip using its 6-character Trip Code.
   */
  async function joinTripByCode(rawCode) {
    const code = (rawCode || '').trim().toUpperCase();
    if (!code) throw new Error('Enter a trip code');
    if (!navigator.onLine) throw new Error('You are offline. Connect to join a trip.');

    const cfg = await getConfig();
    if (!cfg) throw new Error('Configure Supabase URL & Key first.');

    const remoteTrips = await restFetch(
      cfg,
      `${TRIPS_TABLE}?trip_code=eq.${encodeURIComponent(code)}&deleted=eq.false&select=*`
    );
    if (!remoteTrips || remoteTrips.length === 0) {
      throw new Error(`No trip found with code "${code}"`);
    }

    const remoteTrip = rowToTrip(remoteTrips[0]);
    const existingTrips = await DB.getAllTrips();
    const match = existingTrips.find(
      (t) => (t.tripCode || '').toUpperCase() === code
    );

    const localTrip = match
      ? await DB.saveTrip({ ...remoteTrip, id: match.id })
      : await DB.saveTrip(remoteTrip);

    await DB.setMeta('activeTripId', localTrip.id);
    await syncTrip(localTrip);
    return localTrip;
  }

  return {
    getConfig,
    saveConfig,
    queueDeletion,
    removePendingDeletion,
    syncTrip,
    joinTripByCode
  };
})();
