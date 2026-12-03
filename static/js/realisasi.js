// JavaScript logic for Realisasi Schedule (Actuals, Leave, Swaps & Mid-Month Rolling)
document.addEventListener('DOMContentLoaded', () => {
  const $ = (id) => document.getElementById(id);

  // State
  const now = new Date();
  let currentYear = $('inp-year') ? parseInt($('inp-year').value, 10) : 2026;
  let currentMonth = $('sel-month') ? parseInt($('sel-month').value, 10) : 11;
  let staffConfig = null;
  let planData = null;
  let realisasiData = null;
  let realisasiStore = { overrides: {}, rollingLogs: [] };
  let activeCellMeta = null;

  const STAFF_STORAGE_KEY = 'tar_engineering_staff_config_v3';
  const REALISASI_PREFIX = 'tar_realisasi_v1_';
  const SHIFT_CYCLE = ['P', 'P', 'S', 'S', 'M', 'M', 'OFF', 'OFF'];
  const BASELINE_DATE = new Date(Date.UTC(2026, 10, 1)); // 1 Nov 2026
  const BASELINE_FIRST_SAT = new Date(Date.UTC(2026, 10, 7)); // 7 Nov 2026

  function getRealisasiKey(year, month) {
    return `${REALISASI_PREFIX}${year}_${month}`;
  }

  function cellKey(groupKey, personName, dayIdx) {
    return `${groupKey}|${personName}|${dayIdx}`;
  }

  function showToast(message, isError = false) {
    const toast = $('toast');
    if (!toast) return;
    toast.textContent = message;
    toast.style.background = isError ? '#991b1b' : '#0f172a';
    toast.hidden = false;
    setTimeout(() => { toast.hidden = true; }, 4000);
  }

  // Set today date pill
  const todayPill = $('today-pill');
  if (todayPill) {
    const textSpan = todayPill.querySelector('.today-text');
    const dateFormatted = now.toLocaleDateString('id-ID', {
      weekday: 'long', year: 'numeric', month: 'long', day: 'numeric'
    });
    if (textSpan) textSpan.textContent = dateFormatted;
    else todayPill.textContent = dateFormatted;
  }

  async function initStaffConfig() {
    try {
      staffConfig = await window.ShiftMasterDB.loadStaffConfig();
    } catch (e) {
      showToast('Gagal memuat daftar staff: ' + e.message, true);
    }
  }

  async function loadMonthStore(year, month) {
    return window.ShiftMasterDB.loadRealisasiMonth(year, month);
  }

  function saveMonthStore() {
    window.ShiftMasterDB.saveRealisasiMonth(currentYear, currentMonth, realisasiStore);
  }

  function cloneScheduleWithOverrides() {
    const cloned = JSON.parse(JSON.stringify(planData));
    cloned.is_realisasi = true;
    cloned.groups.forEach((group) => {
      group.rows.forEach((person) => {
        person.plan_schedule = [...person.schedule];
        person.schedule = person.schedule.map((val, idx) => {
          const ov = realisasiStore.overrides[cellKey(group.group_key, person.name, idx)];
          return ov ? ov.value : val;
        });
      });
    });
    return cloned;
  }

  function updateMetrics() {
    if (!realisasiData) return;
    let totalStaff = 0;
    let totalChanges = 0;
    let ctCount = 0;
    let izSkCount = 0;
    let dlCount = 0;

    realisasiData.groups.forEach((g) => {
      totalStaff += g.rows.length;
      g.rows.forEach((p) => {
        p.schedule.forEach((val, idx) => {
          const planVal = p.plan_schedule ? p.plan_schedule[idx] : val;
          if (val !== planVal) totalChanges += 1;
          if (val === 'CT') ctCount += 1;
          if (val === 'IZ' || val === 'SK') izSkCount += 1;
          if (val === 'DL') dlCount += 1;
        });
      });
    });

    const rollingCount = realisasiStore.rollingLogs.length;
    if ($('stat-total-staff')) $('stat-total-staff').textContent = totalStaff;
    if ($('stat-changes-count')) $('stat-changes-count').textContent = totalChanges;
    if ($('stat-ct-count')) $('stat-ct-count').textContent = ctCount;
    if ($('stat-iz-sk-count')) $('stat-iz-sk-count').textContent = izSkCount;
    if ($('stat-dl-rolling-count')) $('stat-dl-rolling-count').textContent = `${dlCount} / ${rollingCount}`;
  }

  function renderHolidaysBanner() {
    const holidayBanner = $('holidays-banner-container');
    if (!holidayBanner || !realisasiData) return;
    if (realisasiData.holidays && realisasiData.holidays.length > 0) {
      holidayBanner.hidden = false;
      holidayBanner.className = 'holiday-banner';
      holidayBanner.innerHTML = `
        <span style="font-weight: 700; display: flex; align-items: center; gap: 6px;">
          <svg viewBox="0 0 24 24" style="width: 14px; height: 14px; stroke: currentColor; fill: none; stroke-width: 2;"><rect x="3" y="4" width="18" height="18" rx="2" ry="2"/><line x1="16" y1="2" x2="16" y2="6"/><line x1="8" y1="2" x2="8" y2="6"/><line x1="3" y1="10" x2="21" y2="10"/></svg>
          Hari Libur Nasional:
        </span>
        ${realisasiData.holidays.map(h => `<span class="holiday-chip">${h.day} ${realisasiData.month_name.slice(0, 3)} — ${h.name}</span>`).join('')}
      `;
    } else {
      holidayBanner.hidden = true;
      holidayBanner.innerHTML = '';
    }
  }

  function renderTable() {
    const thead = $('schedule-thead');
    const tbody = $('schedule-tbody');
    if (!thead || !tbody || !realisasiData) return;

    const days = realisasiData.days || [];

    let headHtml = '<tr class="row-day-names">';
    headHtml += '<th rowspan="2" class="sticky-col col-no">NO</th>';
    headHtml += '<th rowspan="2" class="sticky-col col-title">TITLE / JABATAN</th>';
    headHtml += '<th rowspan="2" class="sticky-col col-name">NAMA PERSONIL</th>';
    days.forEach((d) => {
      const cls = d.is_holiday ? 'is-holiday-header' : (d.is_weekend ? 'is-weekend-header' : '');
      const titleAttr = d.is_holiday ? `title="${d.holiday_name}"` : '';
      headHtml += `<th class="${cls}" ${titleAttr}>${d.day_name}</th>`;
    });
    headHtml += '</tr><tr class="row-day-nums">';
    days.forEach((d) => {
      const cls = d.is_holiday ? 'is-holiday-header' : (d.is_weekend ? 'is-weekend-header' : '');
      const titleAttr = d.is_holiday ? `title="${d.holiday_name}"` : '';
      headHtml += `<th class="${cls}" ${titleAttr}>${d.day}</th>`;
    });
    headHtml += '</tr>';
    thead.innerHTML = headHtml;

    let bodyHtml = '';
    let globalNo = 1;
    realisasiData.groups.forEach((group) => {
      bodyHtml += `<tr class="group-header-row"><td colspan="${3 + days.length}" class="group-header-cell">${group.group_name}</td></tr>`;
      group.rows.forEach((person, pIdx) => {
        bodyHtml += `<tr draggable="true" data-group="${group.group_key}" data-p-idx="${pIdx}">`;
        bodyHtml += `<td class="sticky-col col-no row-drag-cell" title="Seret untuk atur urutan baris"><span class="row-drag-handle">⋮⋮</span>${globalNo++}</td>`;
        bodyHtml += `<td class="sticky-col col-title">${person.title}</td>`;
        bodyHtml += `<td class="sticky-col col-name">${person.name}</td>`;

        person.schedule.forEach((shift, dIdx) => {
          const dayInfo = days[dIdx] || {};
          const planVal = person.plan_schedule ? person.plan_schedule[dIdx] : shift;
          const ov = realisasiStore.overrides[cellKey(group.group_key, person.name, dIdx)];
          const isChanged = shift !== planVal || Boolean(ov);
          const bgClass = dayInfo.is_holiday ? 'holiday-bg' : (dayInfo.is_weekend ? 'weekend-bg' : '');
          const shiftKey = String(shift).toLowerCase().trim().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');
          const changedCls = isChanged ? 'cell-realisasi-changed' : '';
          const noteTxt = ov && ov.note ? ` — ${ov.note}` : '';
          const tooltip = isChanged
            ? `Rencana: ${planVal} → Realisasi: ${shift}${noteTxt}`
            : `${person.name} - Tgl ${dIdx + 1} (${shift})`;

          bodyHtml += `<td class="shift-cell shift-${shiftKey} ${bgClass} ${changedCls}"
            data-group="${group.group_key}"
            data-p-idx="${pIdx}"
            data-d-idx="${dIdx}"
            data-name="${encodeURIComponent(person.name)}"
            title="${tooltip.replace(/"/g, '&quot;')}">${shift}</td>`;
        });
        bodyHtml += '</tr>';
      });
    });

    tbody.innerHTML = bodyHtml;

    tbody.querySelectorAll('.shift-cell').forEach((td) => {
      td.addEventListener('click', () => openPicker(td));
    });

    // Drag-and-Drop Row Reordering within the same group
    let dragSrcRow = null;
    tbody.querySelectorAll('tr[draggable="true"]').forEach((tr) => {
      tr.addEventListener('dragstart', (e) => {
        dragSrcRow = tr;
        tr.classList.add('dragging-row');
        e.dataTransfer.effectAllowed = 'move';
        e.dataTransfer.setData('text/plain', `${tr.dataset.group}|${tr.dataset.pIdx}`);
      });
      tr.addEventListener('dragover', (e) => {
        if (!dragSrcRow || dragSrcRow === tr || dragSrcRow.dataset.group !== tr.dataset.group) return;
        e.preventDefault();
        e.dataTransfer.dropEffect = 'move';
        tr.classList.add('drag-over-row');
      });
      tr.addEventListener('dragleave', () => {
        tr.classList.remove('drag-over-row');
      });
      tr.addEventListener('drop', (e) => {
        e.preventDefault();
        tr.classList.remove('drag-over-row');
        if (!dragSrcRow || dragSrcRow === tr || dragSrcRow.dataset.group !== tr.dataset.group) return;
        const gKey = tr.dataset.group;
        const fromIdx = parseInt(dragSrcRow.dataset.pIdx, 10);
        const toIdx = parseInt(tr.dataset.pIdx, 10);
        if (staffConfig && Array.isArray(staffConfig[gKey]) && !isNaN(fromIdx) && !isNaN(toIdx)) {
          const [moved] = staffConfig[gKey].splice(fromIdx, 1);
          staffConfig[gKey].splice(toIdx, 0, moved);
          window.ShiftMasterDB.saveStaffConfig(staffConfig);
          loadSchedule();
          showToast('Urutan baris berhasil diperbarui.');
        }
      });
      tr.addEventListener('dragend', () => {
        tr.classList.remove('dragging-row');
        tbody.querySelectorAll('tr.drag-over-row').forEach(r => r.classList.remove('drag-over-row'));
        dragSrcRow = null;
      });
    });
  }

  function renderLogs() {
    const container = $('realisasi-log-list');
    if (!container || !realisasiData) return;

    const items = [];
    realisasiStore.rollingLogs.forEach((log) => {
      items.push({
        type: 'rolling',
        id: log.id,
        title: `Rolling Mulai Tgl ${log.effectiveDay}: ${log.summary}`,
        sub: log.note ? `Catatan: ${log.note}` : 'Rolling pola tengah bulan'
      });
    });

    Object.entries(realisasiStore.overrides).forEach(([key, ov]) => {
      const [gKey, name, dIdxStr] = key.split('|');
      const dIdx = parseInt(dIdxStr, 10);
      const groupObj = realisasiData.groups.find(g => g.group_key === gKey);
      const person = groupObj ? groupObj.rows.find(r => r.name === name) : null;
      const planVal = person && person.plan_schedule ? person.plan_schedule[dIdx] : '-';
      items.push({
        type: 'cell',
        key,
        title: `${name} — Tgl ${dIdx + 1}: ${planVal} → ${ov.value}`,
        sub: ov.note ? `Catatan: ${ov.note}` : 'Perubahan manual'
      });
    });

    if (items.length === 0) {
      container.innerHTML = '<div class="realisasi-log-empty">Belum ada perubahan realisasi di bulan ini.</div>';
      return;
    }

    container.innerHTML = items.map((item) => {
      if (item.type === 'rolling') {
        return `
          <div class="realisasi-log-item">
            <div class="realisasi-log-meta">
              <span class="realisasi-log-title">${item.title}</span>
              <span class="realisasi-log-sub">${item.sub}</span>
            </div>
            <button type="button" class="btn btn-outline btn-sm btn-del-rolling" data-id="${item.id}">Hapus Log</button>
          </div>`;
      }
      return `
        <div class="realisasi-log-item">
          <div class="realisasi-log-meta">
            <span class="realisasi-log-title">${item.title}</span>
            <span class="realisasi-log-sub">${item.sub}</span>
          </div>
          <button type="button" class="btn btn-outline btn-sm btn-revert-ov" data-key="${encodeURIComponent(item.key)}">Kembalikan</button>
        </div>`;
    }).join('');

    container.querySelectorAll('.btn-revert-ov').forEach((btn) => {
      btn.addEventListener('click', () => {
        const key = decodeURIComponent(btn.dataset.key);
        delete realisasiStore.overrides[key];
        saveMonthStore();
        refreshView();
        showToast('Sel dikembalikan ke Jadwal Rencana.');
      });
    });

    container.querySelectorAll('.btn-del-rolling').forEach((btn) => {
      btn.addEventListener('click', () => {
        realisasiStore.rollingLogs = realisasiStore.rollingLogs.filter(l => l.id !== btn.dataset.id);
        saveMonthStore();
        renderLogs();
        updateMetrics();
      });
    });
  }

  function refreshView() {
    realisasiData = cloneScheduleWithOverrides();
    renderTable();
    renderHolidaysBanner();
    renderLogs();
    updateMetrics();
  }

  async function loadSchedule() {
    if ($('sel-month')) currentMonth = parseInt($('sel-month').value, 10);
    if ($('inp-year')) currentYear = parseInt($('inp-year').value, 10);

    try {
      const res = await fetch('/api/schedule/generate', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          year: currentYear,
          month: currentMonth,
          shift_rotation_step: 0,
          staff_data: staffConfig
        })
      });
      const json = await res.json();
      if (!res.ok) throw new Error(json.error || 'Gagal memuat jadwal.');

      planData = json.data;
      realisasiStore = await loadMonthStore(currentYear, currentMonth);

      if ($('schedule-table-title')) {
        $('schedule-table-title').textContent = `REALISASI JADWAL KERJA ENGINEERING DEPARTMENT - BULAN ${planData.month_name} ${planData.year}`;
      }
      refreshView();
    } catch (e) {
      showToast('Error: ' + e.message, true);
    }
  }

  // Shift Picker Dialog
  const picker = $('shift-picker-dialog');
  function openPicker(td) {
    const groupKey = td.dataset.group;
    const pIdx = parseInt(td.dataset.pIdx, 10);
    const dIdx = parseInt(td.dataset.dIdx, 10);
    const personName = decodeURIComponent(td.dataset.name);
    const groupObj = realisasiData.groups.find(g => g.group_key === groupKey);
    const person = groupObj ? groupObj.rows[pIdx] : null;
    if (!person) return;

    const planVal = person.plan_schedule[dIdx];
    const key = cellKey(groupKey, personName, dIdx);
    const existingOv = realisasiStore.overrides[key];

    activeCellMeta = { groupKey, personName, pIdx, dIdx, planVal, key };
    if ($('picker-person-title')) $('picker-person-title').textContent = `${personName} (Tgl ${dIdx + 1})`;
    if ($('picker-plan-subtitle')) $('picker-plan-subtitle').textContent = `Rencana awal: ${planVal}`;
    if ($('inp-change-note')) $('inp-change-note').value = existingOv ? (existingOv.note || '') : '';
    if (picker) picker.showModal();
  }

  if ($('btn-close-shift-picker')) $('btn-close-shift-picker').addEventListener('click', () => picker && picker.close());
  if ($('btn-cancel-shift-picker')) $('btn-cancel-shift-picker').addEventListener('click', () => picker && picker.close());

  if ($('btn-revert-cell')) {
    $('btn-revert-cell').addEventListener('click', () => {
      if (!activeCellMeta) return;
      delete realisasiStore.overrides[activeCellMeta.key];
      saveMonthStore();
      refreshView();
      if (picker) picker.close();
      showToast('Dikembalikan ke Jadwal Rencana.');
    });
  }

  if ($('shift-options-grid')) {
    $('shift-options-grid').querySelectorAll('.opt-shift-val').forEach((btn) => {
      btn.addEventListener('click', () => {
        if (!activeCellMeta) return;
        const newVal = btn.dataset.val;
        const note = $('inp-change-note') ? $('inp-change-note').value.trim() : '';
        if (newVal === activeCellMeta.planVal && !note) {
          delete realisasiStore.overrides[activeCellMeta.key];
        } else {
          realisasiStore.overrides[activeCellMeta.key] = {
            value: newVal,
            note,
            updatedAt: new Date().toISOString()
          };
        }
        saveMonthStore();
        refreshView();
        if (picker) picker.close();
      });
    });
  }

  // Rolling / Tukar Tengah Bulan Helpers
  function isPiketDay(rule, weekNum) {
    if (rule === 'none' || rule === false || rule == null) return false;
    if (rule === 'all') return true;
    if (rule === 'even' || rule === true) return weekNum % 2 === 0;
    if (rule === 'odd') return weekNum % 2 === 1;
    if (rule === 'even_plus_14') return [0, 1, 2].includes(weekNum);
    return false;
  }

  function computeRegulerValue(dayInfo, piketRule, weekdayShift = 'R1') {
    if (dayInfo.is_sunday || dayInfo.is_holiday) return 'OFF';
    if (dayInfo.is_saturday) {
      const dt = new Date(Date.UTC(currentYear, currentMonth - 1, dayInfo.day));
      const deltaDays = Math.floor((dt - BASELINE_FIRST_SAT) / 86400000);
      const weekNum = Math.floor(deltaDays / 7);
      return isPiketDay(piketRule, weekNum) ? 'R3' : 'OFF';
    }
    return weekdayShift || 'R1';
  }

  function computeShiftValue(dayInfo, patternOffset) {
    const dt = new Date(Date.UTC(currentYear, currentMonth - 1, dayInfo.day));
    const elapsedDays = Math.floor((dt - BASELINE_DATE) / 86400000);
    const idx = ((patternOffset + elapsedDays) % SHIFT_CYCLE.length + SHIFT_CYCLE.length) % SHIFT_CYCLE.length;
    return SHIFT_CYCLE[idx];
  }

  // Rolling Modal
  const rollingDialog = $('rolling-dialog');
  function populateRollingPeople() {
    if (!realisasiData) return;
    const options = [];
    realisasiData.groups.forEach((g) => {
      g.rows.forEach((p, idx) => {
        options.push(`<option value="${g.group_key}|${idx}">${p.name} (${p.title})</option>`);
      });
    });
    if ($('rolling-person-a')) $('rolling-person-a').innerHTML = options.join('');
    if ($('rolling-person-b')) {
      $('rolling-person-b').innerHTML = options.join('');
      if ($('rolling-person-b').options.length > 1) $('rolling-person-b').selectedIndex = 1;
    }
    if ($('rolling-effective-day')) {
      $('rolling-effective-day').max = String(realisasiData.total_days || 31);
    }
  }

  function updateRollingFormLabels() {
    if (!$('rolling-mode')) return;
    const mode = $('rolling-mode').value;
    const isDouble = mode === 'double_swap';
    const isSwap = mode === 'swap';
    if ($('rolling-person-b-wrap')) $('rolling-person-b-wrap').hidden = !(isDouble || isSwap);
    if ($('rolling-double-code-wrap')) $('rolling-double-code-wrap').hidden = !isDouble;
    if ($('rolling-target-wrap')) $('rolling-target-wrap').hidden = (isDouble || isSwap);
    if ($('lbl-effective-day')) $('lbl-effective-day').textContent = isDouble ? 'Tanggal Hari ke-1' : 'Mulai Tanggal';
    if ($('lbl-person-a')) {
      $('lbl-person-a').textContent = isDouble
        ? 'Personil A (Yang Minta OFF Hari ke-1)'
        : 'Personil A';
    }
    if ($('lbl-person-b')) {
      $('lbl-person-b').textContent = isDouble
        ? 'Personil B (Back-up Double Shift Hari ke-1, OFF Hari ke-2)'
        : 'Tukar Pola Dengan (Personil B)';
    }
  }

  if ($('rolling-mode')) {
    $('rolling-mode').addEventListener('change', updateRollingFormLabels);
  }

  if ($('btn-open-rolling')) {
    $('btn-open-rolling').addEventListener('click', () => {
      populateRollingPeople();
      updateRollingFormLabels();
      if (rollingDialog) rollingDialog.showModal();
    });
  }
  if ($('btn-close-rolling')) $('btn-close-rolling').addEventListener('click', () => rollingDialog && rollingDialog.close());
  if ($('btn-cancel-rolling')) $('btn-cancel-rolling').addEventListener('click', () => rollingDialog && rollingDialog.close());

  function findPersonRef(valStr) {
    const [gKey, idxStr] = valStr.split('|');
    const group = realisasiData.groups.find(g => g.group_key === gKey);
    const person = group ? group.rows[parseInt(idxStr, 10)] : null;
    return { gKey, person };
  }

  if ($('btn-apply-rolling')) {
    $('btn-apply-rolling').addEventListener('click', () => {
      if (!realisasiData) return;
      const mode = $('rolling-mode').value;
      const effectiveDay = parseInt($('rolling-effective-day').value, 10);
      const totalDays = realisasiData.total_days || 30;
      if (!effectiveDay || effectiveDay < 1 || effectiveDay > totalDays) {
        showToast(`Tanggal harus antara 1 dan ${totalDays}.`, true);
        return;
      }

      const safeOff = $('rolling-safe-off').checked;
      const note = $('rolling-note').value.trim();
      const refA = findPersonRef($('rolling-person-a').value);
      if (!refA.person) return;

      const startIdx = effectiveDay - 1;
      const days = realisasiData.days || [];

      if (mode === 'double_swap') {
        const refB = findPersonRef($('rolling-person-b').value);
        if (!refB.person || (refA.gKey === refB.gKey && refA.person.name === refB.person.name)) {
          showToast('Pilih 2 personil yang berbeda untuk tukar double shift.', true);
          return;
        }
        if (startIdx + 1 >= totalDays) {
          showToast('Tanggal Hari ke-1 tidak boleh hari terakhir bulan (butuh 2 hari berturut-turut).', true);
          return;
        }
        const doubleCode = $('rolling-double-code') ? $('rolling-double-code').value : 'P/S';
        const defaultNote = note || `Tukar double shift (${doubleCode}) Tgl ${effectiveDay}-${effectiveDay + 1}`;
        const nowIso = new Date().toISOString();

        // Hari ke-1: A = OFF, B = doubleCode
        realisasiStore.overrides[cellKey(refA.gKey, refA.person.name, startIdx)] = {
          value: 'OFF',
          note: defaultNote,
          updatedAt: nowIso
        };
        realisasiStore.overrides[cellKey(refB.gKey, refB.person.name, startIdx)] = {
          value: doubleCode,
          note: defaultNote,
          updatedAt: nowIso
        };

        // Hari ke-2: A = doubleCode, B = OFF
        realisasiStore.overrides[cellKey(refA.gKey, refA.person.name, startIdx + 1)] = {
          value: doubleCode,
          note: defaultNote,
          updatedAt: nowIso
        };
        realisasiStore.overrides[cellKey(refB.gKey, refB.person.name, startIdx + 1)] = {
          value: 'OFF',
          note: defaultNote,
          updatedAt: nowIso
        };

        realisasiStore.rollingLogs.push({
          id: String(Date.now()),
          effectiveDay,
          summary: `Double Shift ${doubleCode} (Tgl ${effectiveDay}-${effectiveDay + 1}): ${refA.person.name} (OFF → ${doubleCode}) ↔ ${refB.person.name} (${doubleCode} → OFF)`,
          note: note || 'Tukar jaga 2 hari'
        });
      } else if (mode === 'swap') {
        const refB = findPersonRef($('rolling-person-b').value);
        if (!refB.person || (refA.gKey === refB.gKey && refA.person.name === refB.person.name)) {
          showToast('Pilih 2 personil yang berbeda untuk ditukar.', true);
          return;
        }
        const schedA = [...refA.person.schedule];
        const schedB = [...refB.person.schedule];

        for (let d = startIdx; d < totalDays; d++) {
          let valForA = schedB[d];
          let valForB = schedA[d];

          if (safeOff && d === startIdx && d > 0) {
            if (schedA[d - 1] === 'M' && (valForA === 'R1' || valForA === 'P')) valForA = 'OFF';
            if (schedB[d - 1] === 'M' && (valForB === 'R1' || valForB === 'P')) valForB = 'OFF';
          }

          realisasiStore.overrides[cellKey(refA.gKey, refA.person.name, d)] = {
            value: valForA,
            note: note || `Rolling tukar dengan ${refB.person.name}`,
            updatedAt: new Date().toISOString()
          };
          realisasiStore.overrides[cellKey(refB.gKey, refB.person.name, d)] = {
            value: valForB,
            note: note || `Rolling tukar dengan ${refA.person.name}`,
            updatedAt: new Date().toISOString()
          };
        }

        realisasiStore.rollingLogs.push({
          id: String(Date.now()),
          effectiveDay,
          summary: `${refA.person.name} ↔ ${refB.person.name}`,
          note: note || 'Tukar posisi/pola'
        });
      } else {
        const target = $('rolling-target-pattern').value;
        const prevVal = startIdx > 0 ? refA.person.schedule[startIdx - 1] : null;

        for (let d = startIdx; d < totalDays; d++) {
          const dayInfo = days[d];
          let newVal = 'R1';
          if (target.startsWith('reguler_')) {
            const piketRule = target.replace('reguler_', '');
            newVal = computeRegulerValue(dayInfo, piketRule, 'R1');
          } else if (target.startsWith('shift_')) {
            const offset = parseInt(target.replace('shift_', ''), 10);
            newVal = computeShiftValue(dayInfo, offset);
          }

          if (safeOff && d === startIdx && prevVal === 'M' && (newVal === 'R1' || newVal === 'P')) {
            newVal = 'OFF';
          }

          realisasiStore.overrides[cellKey(refA.gKey, refA.person.name, d)] = {
            value: newVal,
            note: note || `Rolling ke ${target}`,
            updatedAt: new Date().toISOString()
          };
        }

        realisasiStore.rollingLogs.push({
          id: String(Date.now()),
          effectiveDay,
          summary: `${refA.person.name} → ${target}`,
          note: note || 'Pindah pola'
        });
      }

      saveMonthStore();
      refreshView();
      if (rollingDialog) rollingDialog.close();
      showToast(`Rolling mulai tanggal ${effectiveDay} berhasil diterapkan!`);
    });
  }

  // Backup & Restore JSON
  if ($('btn-backup-json')) {
    $('btn-backup-json').addEventListener('click', async () => {
      const payload = await window.ShiftMasterDB.exportBackup(staffConfig);
      const blob = new Blob([JSON.stringify(payload, null, 2)], { type: 'application/json' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `Backup_ShiftMaster_${currentYear}_${String(currentMonth).padStart(2, '0')}.json`;
      document.body.appendChild(a);
      a.click();
      a.remove();
      URL.revokeObjectURL(url);
      showToast('File backup JSON berhasil diunduh.');
    });
  }

  if ($('btn-restore-json') && $('inp-restore-file')) {
    $('btn-restore-json').addEventListener('click', () => $('inp-restore-file').click());
    $('inp-restore-file').addEventListener('change', (e) => {
      const file = e.target.files[0];
      if (!file) return;
      const reader = new FileReader();
      reader.onload = async (ev) => {
        try {
          const parsed = JSON.parse(ev.target.result);
          if (parsed.staffConfig) {
            staffConfig = parsed.staffConfig;
          }
          await window.ShiftMasterDB.restoreBackup(parsed);
          loadSchedule();
          showToast('Backup JSON berhasil di-restore!');
        } catch (err) {
          showToast('File backup JSON tidak valid: ' + err.message, true);
        } finally {
          e.target.value = '';
        }
      };
      reader.readAsText(file);
    });
  }

  // Reset Realisasi Month
  if ($('btn-reset-realisasi')) {
    $('btn-reset-realisasi').addEventListener('click', async () => {
      if (!confirm(`Hapus semua perubahan realisasi untuk bulan ${planData.month_name} ${planData.year}?`)) return;
      realisasiStore = { overrides: {}, rollingLogs: [] };
      await window.ShiftMasterDB.deleteRealisasiMonth(currentYear, currentMonth);
      refreshView();
      showToast('Realisasi bulan ini direset ke Jadwal Rencana.');
    });
  }

  // Filter Search
  const searchInput = $('inp-filter-staff');
  if (searchInput) {
    searchInput.addEventListener('input', () => {
      const term = searchInput.value.toLowerCase().trim();
      document.querySelectorAll('#schedule-tbody tr').forEach((row) => {
        if (row.classList.contains('group-header-row')) {
          row.style.display = '';
          return;
        }
        const cells = row.querySelectorAll('td');
        const txt = ((cells[1]?.textContent || '') + ' ' + (cells[2]?.textContent || '')).toLowerCase();
        row.style.display = (!term || txt.includes(term)) ? '' : 'none';
      });
    });
  }

  // Copy TSV
  if ($('btn-copy-schedule')) {
    $('btn-copy-schedule').addEventListener('click', async () => {
      if (!realisasiData) return;
      const days = realisasiData.days || [];
      const tsvRows = [];
      tsvRows.push(['', '', '', ...days.map(d => d.day_name)].join('\t'));
      tsvRows.push(['NO', 'TITLE', 'NAME', ...days.map(d => d.day)].join('\t'));
      let no = 1;
      realisasiData.groups.forEach((g) => {
        g.rows.forEach((p) => {
          tsvRows.push([no++, p.title, p.name, ...p.schedule].join('\t'));
        });
      });
      try {
        await navigator.clipboard.writeText(tsvRows.join('\n'));
        showToast('Realisasi berhasil disalin! Silakan Paste (Ctrl+V) di Excel.');
      } catch (e) {
        showToast('Gagal menyalin: ' + e.message, true);
      }
    });
  }

  // Download Excel
  if ($('btn-download-schedule-excel')) {
    $('btn-download-schedule-excel').addEventListener('click', async () => {
      if (!realisasiData) return;
      try {
        const res = await fetch('/api/schedule/export-excel', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ schedule_data: realisasiData })
        });
        if (!res.ok) throw new Error('Gagal generate file Excel.');
        const blob = await res.blob();
        const url = window.URL.createObjectURL(blob);
        const a = document.createElement('a');
        a.href = url;
        a.download = `Realisasi_Jadwal_Engineering_${realisasiData.month_name}_${realisasiData.year}.xlsx`;
        document.body.appendChild(a);
        a.click();
        a.remove();
        window.URL.revokeObjectURL(url);
        showToast('File Excel Realisasi berhasil diunduh!');
      } catch (e) {
        showToast('Gagal ekspor Excel: ' + e.message, true);
      }
    });
  }

  if ($('sel-month')) $('sel-month').addEventListener('change', loadSchedule);
  if ($('inp-year')) $('inp-year').addEventListener('change', loadSchedule);

  initStaffConfig().then(loadSchedule);
});
