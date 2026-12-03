/* Shared persistence helper: syncs staffConfig & realisasi with Cloudflare D1 via Flask API,
   keeping localStorage as a fast local cache / offline fallback. */
(function (global) {
  'use strict';

  const STAFF_STORAGE_KEY = 'tar_engineering_staff_config_v3';
  const REALISASI_PREFIX = 'tar_realisasi_v1_';

  function realisasiKey(year, month) {
    return `${REALISASI_PREFIX}${year}_${month}`;
  }

  function readLocalJson(key) {
    try {
      const raw = localStorage.getItem(key);
      return raw ? JSON.parse(raw) : null;
    } catch (e) {
      return null;
    }
  }

  function writeLocalJson(key, value) {
    try {
      localStorage.setItem(key, JSON.stringify(value));
    } catch (e) {
      console.warn('localStorage write failed:', e);
    }
  }

  async function loadStaffConfig() {
    // 1. Try Cloudflare D1 via backend
    try {
      const res = await fetch('/api/db/staff');
      if (res.ok) {
        const json = await res.json();
        if (json && json.success && json.staff_data) {
          // If D1 is still empty (is_default) and localStorage already has custom data, keep local or D1 default
          const localSaved = readLocalJson(STAFF_STORAGE_KEY);
          if (json.is_default && localSaved) {
            await saveStaffConfig(localSaved);
            return localSaved;
          }
          writeLocalJson(STAFF_STORAGE_KEY, json.staff_data);
          return json.staff_data;
        }
      }
    } catch (e) {
      console.warn('D1 staff load fallback to localStorage:', e);
    }

    // 2. Fallback to localStorage
    const localSaved = readLocalJson(STAFF_STORAGE_KEY);
    if (localSaved) return localSaved;

    // 3. Fallback to backend defaults
    const defRes = await fetch('/api/schedule/defaults');
    const defJson = await defRes.json();
    if (defJson && defJson.default_data) {
      writeLocalJson(STAFF_STORAGE_KEY, defJson.default_data);
      return defJson.default_data;
    }
    return null;
  }

  async function saveStaffConfig(staffConfig) {
    writeLocalJson(STAFF_STORAGE_KEY, staffConfig);
    try {
      await fetch('/api/db/staff', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ staff_data: staffConfig })
      });
    } catch (e) {
      console.warn('D1 staff save failed (cached locally):', e);
    }
  }

  async function resetStaffConfig() {
    localStorage.removeItem(STAFF_STORAGE_KEY);
    try {
      await fetch('/api/db/staff', { method: 'DELETE' });
    } catch (e) {
      console.warn('D1 staff reset failed:', e);
    }
  }

  async function loadRealisasiMonth(year, month) {
    const key = realisasiKey(year, month);
    try {
      const res = await fetch(`/api/db/realisasi/${year}/${month}`);
      if (res.ok) {
        const json = await res.json();
        if (json && json.success) {
          const store = {
            overrides: json.overrides || {},
            rollingLogs: Array.isArray(json.rollingLogs) ? json.rollingLogs : []
          };
          const hasD1Data = Object.keys(store.overrides).length > 0 || store.rollingLogs.length > 0;
          const localSaved = readLocalJson(key);
          if (!hasD1Data && localSaved && (Object.keys(localSaved.overrides || {}).length > 0 || (localSaved.rollingLogs || []).length > 0)) {
            await saveRealisasiMonth(year, month, localSaved);
            return localSaved;
          }
          writeLocalJson(key, store);
          return store;
        }
      }
    } catch (e) {
      console.warn('D1 realisasi load fallback to localStorage:', e);
    }

    const localSaved = readLocalJson(key);
    if (localSaved) {
      return {
        overrides: localSaved.overrides || {},
        rollingLogs: Array.isArray(localSaved.rollingLogs) ? localSaved.rollingLogs : []
      };
    }
    return { overrides: {}, rollingLogs: [] };
  }

  async function saveRealisasiMonth(year, month, store) {
    writeLocalJson(realisasiKey(year, month), store);
    try {
      await fetch(`/api/db/realisasi/${year}/${month}`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          overrides: store.overrides || {},
          rollingLogs: store.rollingLogs || []
        })
      });
    } catch (e) {
      console.warn('D1 realisasi save failed (cached locally):', e);
    }
  }

  async function deleteRealisasiMonth(year, month) {
    localStorage.removeItem(realisasiKey(year, month));
    try {
      await fetch(`/api/db/realisasi/${year}/${month}`, { method: 'DELETE' });
    } catch (e) {
      console.warn('D1 realisasi delete failed:', e);
    }
  }

  async function exportBackup(staffConfig) {
    try {
      const res = await fetch('/api/db/backup');
      if (res.ok) {
        const json = await res.json();
        if (json && json.success) {
          return {
            exportedAt: json.exportedAt,
            app: json.app || 'ShiftMaster-TAR',
            staffConfig: json.staffConfig,
            realisasi: json.realisasi || {}
          };
        }
      }
    } catch (e) {
      console.warn('D1 backup fallback to localStorage:', e);
    }

    const payload = {
      exportedAt: new Date().toISOString(),
      app: 'ShiftMaster-TAR',
      staffConfig,
      realisasi: {}
    };
    for (let i = 0; i < localStorage.length; i++) {
      const k = localStorage.key(i);
      if (k && k.startsWith(REALISASI_PREFIX)) {
        const parsed = readLocalJson(k);
        if (parsed) payload.realisasi[k] = parsed;
      }
    }
    return payload;
  }

  async function restoreBackup(parsed) {
    if (parsed.staffConfig) {
      writeLocalJson(STAFF_STORAGE_KEY, parsed.staffConfig);
    }
    if (parsed.realisasi && typeof parsed.realisasi === 'object') {
      Object.entries(parsed.realisasi).forEach(([k, val]) => {
        if (k.startsWith(REALISASI_PREFIX)) {
          writeLocalJson(k, val);
        }
      });
    }
    try {
      await fetch('/api/db/restore', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(parsed)
      });
    } catch (e) {
      console.warn('D1 restore failed (cached locally):', e);
    }
  }

  global.ShiftMasterDB = {
    loadStaffConfig,
    saveStaffConfig,
    resetStaffConfig,
    loadRealisasiMonth,
    saveRealisasiMonth,
    deleteRealisasiMonth,
    exportBackup,
    restoreBackup
  };
})(window);
