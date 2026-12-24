// Offline-first IndexedDB storage layer.
// Stores trips, expenses, compressed bill photos, and simple app settings locally.
// Later in Phase 3, each record already carries updatedAt + tripId so Supabase sync plugs in cleanly.

const DB_NAME = 'TripSpendDB';
const DB_VERSION = 1;

const DEFAULT_CATEGORIES = [
  { id: 'food', name: 'Food', icon: 'food' },
  { id: 'transport', name: 'Transport', icon: 'transport' },
  { id: 'stay', name: 'Stay', icon: 'stay' },
  { id: 'tickets', name: 'Tickets', icon: 'tickets' },
  { id: 'shopping', name: 'Shopping', icon: 'shopping' },
  { id: 'medical', name: 'Medical', icon: 'medical' },
  { id: 'tips', name: 'Tips', icon: 'tips' },
  { id: 'misc', name: 'Misc', icon: 'misc' }
];

const PAYMENT_MODES = ['UPI', 'Cash', 'Card'];

const DEFAULT_TRIP_STOPS = ['Agra', 'Kota', 'Jaipur', 'Transit'];

function generateId(prefix = 'id') {
  if (typeof crypto !== 'undefined' && crypto.randomUUID) {
    return `${prefix}_${crypto.randomUUID()}`;
  }
  return `${prefix}_${Date.now()}_${Math.random().toString(36).slice(2, 9)}`;
}

function generateTripCode() {
  const chars = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  let code = '';
  for (let i = 0; i < 6; i++) {
    code += chars[Math.floor(Math.random() * chars.length)];
  }
  return code;
}

const DB = (() => {
  let dbInstance = null;

  function open() {
    if (dbInstance) return Promise.resolve(dbInstance);

    return new Promise((resolve, reject) => {
      const request = indexedDB.open(DB_NAME, DB_VERSION);

      request.onupgradeneeded = (event) => {
        const db = event.target.result;

        if (!db.objectStoreNames.contains('trips')) {
          db.createObjectStore('trips', { keyPath: 'id' });
        }

        if (!db.objectStoreNames.contains('expenses')) {
          const store = db.createObjectStore('expenses', { keyPath: 'id' });
          store.createIndex('tripId', 'tripId', { unique: false });
          store.createIndex('timestamp', 'timestamp', { unique: false });
        }

        // Bill photos kept in a separate store so list queries stay super fast.
        if (!db.objectStoreNames.contains('photos')) {
          db.createObjectStore('photos', { keyPath: 'id' });
        }

        if (!db.objectStoreNames.contains('meta')) {
          db.createObjectStore('meta', { keyPath: 'key' });
        }
      };

      request.onsuccess = (event) => {
        dbInstance = event.target.result;
        resolve(dbInstance);
      };

      request.onerror = () => reject(request.error);
    });
  }

  function runTx(storeName, mode, operation) {
    return open().then(
      (db) =>
        new Promise((resolve, reject) => {
          const tx = db.transaction(storeName, mode);
          const store = tx.objectStore(storeName);
          const request = operation(store);

          tx.oncomplete = () => resolve(request ? request.result : undefined);
          tx.onerror = () => reject(tx.error || (request && request.error));
        })
    );
  }

  // --- Meta / Preferences ---
  async function getMeta(key, fallback = null) {
    const row = await runTx('meta', 'readonly', (s) => s.get(key));
    return row ? row.value : fallback;
  }

  function setMeta(key, value) {
    return runTx('meta', 'readwrite', (s) => s.put({ key, value }));
  }

  // --- Trips ---
  function getAllTrips() {
    return runTx('trips', 'readonly', (s) => s.getAll()).then((rows) =>
      rows.sort((a, b) => (a.createdAt || 0) - (b.createdAt || 0))
    );
  }

  function getTrip(id) {
    return runTx('trips', 'readonly', (s) => s.get(id));
  }

  function saveTrip(trip) {
    const now = Date.now();
    const record = {
      ...trip,
      createdAt: trip.createdAt || now,
      updatedAt: now
    };
    return runTx('trips', 'readwrite', (s) => s.put(record)).then(() => record);
  }

  async function deleteTripAndData(tripId) {
    const expenses = await getExpensesByTrip(tripId);
    for (const exp of expenses) {
      await deletePhoto(exp.id);
      await runTx('expenses', 'readwrite', (s) => s.delete(exp.id));
    }
    await runTx('trips', 'readwrite', (s) => s.delete(tripId));
  }

  // --- Expenses ---
  function getExpensesByTrip(tripId) {
    return runTx('expenses', 'readonly', (s) =>
      s.index('tripId').getAll(tripId)
    ).then((rows) =>
      rows.sort((a, b) => (b.timestamp || 0) - (a.timestamp || 0))
    );
  }

  function saveExpense(expense) {
    const now = Date.now();
    const record = {
      ...expense,
      createdAt: expense.createdAt || now,
      updatedAt: now
    };
    return runTx('expenses', 'readwrite', (s) => s.put(record)).then(() => record);
  }

  function deleteExpense(id) {
    return runTx('expenses', 'readwrite', (s) => s.delete(id));
  }

  // --- Bill Photos ---
  function getPhoto(expenseId) {
    return runTx('photos', 'readonly', (s) => s.get(expenseId));
  }

  function savePhoto(expenseId, dataUrl, sizeBytes) {
    return runTx('photos', 'readwrite', (s) =>
      s.put({
        id: expenseId,
        dataUrl,
        size: sizeBytes,
        updatedAt: Date.now()
      })
    );
  }

  function deletePhoto(expenseId) {
    return runTx('photos', 'readwrite', (s) => s.delete(expenseId));
  }

  // --- First-launch Seed ---
  async function ensureSeeded() {
    const trips = await getAllTrips();
    if (trips.length > 0) return trips;

    const starterTrip = await saveTrip({
      id: generateId('trip'),
      name: 'Agra · Kota · Jaipur',
      startDate: '',
      endDate: '',
      budget: 0,
      stops: [...DEFAULT_TRIP_STOPS],
      categories: DEFAULT_CATEGORIES.map((c) => ({ ...c })),
      tripCode: generateTripCode()
    });

    await setMeta('activeTripId', starterTrip.id);
    await setMeta('activeStop', starterTrip.stops[0] || '');
    await setMeta('lastPaymentMode', 'UPI');

    return [starterTrip];
  }

  return {
    getMeta,
    setMeta,
    getAllTrips,
    getTrip,
    saveTrip,
    deleteTripAndData,
    getExpensesByTrip,
    saveExpense,
    deleteExpense,
    getPhoto,
    savePhoto,
    deletePhoto,
    ensureSeeded
  };
})();
