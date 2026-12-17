// Global States
let activeTab = 'dashboard';
let selectedYear = '2026';
let selectedUnit = 'TEUS';

// Management view states
let mgmtSearch = '';
let minExport = 0.0;
let minImport = 0.0;
let minTotal = 0.0;
let sortField = 'total';
let sortDirection = 'desc';
let currentPage = 1;
const pageSize = 10;
let mgmtCustomers = []; // Hold current page customer records

// ApexCharts instances dictionary
const charts = {
  composition: null,
  top10Total: null,
  top10Export: null,
  top10Import: null
};

// Format numbers to Indonesian standard: 123.456,78
function formatNumber(num) {
  if (num === null || num === undefined) return '0,00';
  return num.toLocaleString('id-ID', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2
  });
}

// Toast Notification Manager
function showToast(title, desc, type = 'success') {
  const container = document.getElementById('toast-container');
  const toast = document.createElement('div');
  toast.className = `toast ${type}`;

  const iconClass = type === 'success' ? 'fa-circle-check' : 'fa-circle-exclamation';

  toast.innerHTML = `
    <i class="fa-solid ${iconClass} toast-icon"></i>
    <div class="toast-content">
      <div class="toast-title">${title}</div>
      <div class="toast-desc">${desc}</div>
    </div>
    <button class="toast-close"><i class="fa-solid fa-xmark"></i></button>
  `;

  container.appendChild(toast);

  // Close action
  const closeBtn = toast.querySelector('.toast-close');
  closeBtn.addEventListener('click', () => {
    toast.classList.remove('show');
    setTimeout(() => toast.remove(), 400);
  });

  // Slide in
  setTimeout(() => toast.classList.add('show'), 50);

  // Auto dismiss
  setTimeout(() => {
    if (toast.parentNode) {
      toast.classList.remove('show');
      setTimeout(() => toast.remove(), 400);
    }
  }, 4000);
}

// Fetch dashboard aggregation data
async function fetchDashboardData() {
  try {
    const response = await fetch(`/api/data?year=${selectedYear}&unit=${selectedUnit}`);
    if (!response.ok) {
      throw new Error(`HTTP error! status: ${response.status}`);
    }
    const data = await response.json();

    // Update last updated text
    document.getElementById('last-updated-text').textContent = `Last synced: ${data.last_updated}`;

    const comboKey = `${selectedYear}_${selectedUnit}`;
    const comboData = data.combinations[comboKey];

    if (comboData) {
      // 1. Update KPIs
      animateCounter('kpi-export', comboData.kpis.total_export);
      animateCounter('kpi-import', comboData.kpis.total_import);
      animateCounter('kpi-total', comboData.kpis.total_export_import);

      document.getElementById('kpi-export-sub').textContent = `Export Volume (${selectedUnit})`;
      document.getElementById('kpi-import-sub').textContent = `Import Volume (${selectedUnit})`;
      document.getElementById('kpi-total-sub').textContent = `Combined Volume (${selectedUnit})`;

      // 2. Update Charts
      updateCharts(comboData);
    }
  } catch (error) {
    console.error('Error fetching dashboard data:', error);
    showToast('Error', 'Gagal memuat data dashboard visualisasi.', 'error');
  }
}

// Animate counters
function animateCounter(elementId, targetValue) {
  const element = document.getElementById(elementId);
  if (!element) return;
  const startValue = 0;
  const duration = 600; // ms
  const startTime = performance.now();

  function updateCounter(currentTime) {
    const elapsedTime = currentTime - startTime;
    const progress = Math.min(elapsedTime / duration, 1);
    const easeProgress = 1 - Math.pow(1 - progress, 3);
    const currentValue = startValue + (targetValue - startValue) * easeProgress;

    element.textContent = formatNumber(currentValue);

    if (progress < 1) {
      requestAnimationFrame(updateCounter);
    } else {
      element.textContent = formatNumber(targetValue);
    }
  }
  requestAnimationFrame(updateCounter);
}

// Update charts datasets
function updateCharts(comboData) {
  // Donut chart
  const comp = comboData.composition;
  charts.composition.updateSeries([
    comp.export_fcl,
    comp.export_mty,
    comp.import_fcl,
    comp.import_mty
  ]);

  // Top 10 lists
  charts.top10Total.updateOptions({
    xaxis: { categories: comboData.top10_export_import.map(i => i.name) },
    series: [{ data: comboData.top10_export_import.map(i => i.value) }]
  });

  charts.top10Export.updateOptions({
    xaxis: { categories: comboData.top10_export.map(i => i.name) },
    series: [{ data: comboData.top10_export.map(i => i.value) }]
  });

  charts.top10Import.updateOptions({
    xaxis: { categories: comboData.top10_import.map(i => i.name) },
    series: [{ data: comboData.top10_import.map(i => i.value) }]
  });
}

// Fetch dynamic paginated customer records (Management Tab)
async function fetchManagementData() {
  try {
    const url = `/api/customers?year=${selectedYear}&unit=${selectedUnit}&search=${encodeURIComponent(mgmtSearch)}&sort_field=${sortField}&sort_dir=${sortDirection}&page=${currentPage}&limit=${pageSize}&min_export=${minExport}&min_import=${minImport}&min_total=${minTotal}`;
    const response = await fetch(url);
    if (!response.ok) {
      throw new Error(`HTTP error! status: ${response.status}`);
    }
    const data = await response.json();

    mgmtCustomers = data.customers || [];
    renderManagementTable(data);
  } catch (error) {
    console.error('Error fetching management data:', error);
    showToast('Error', 'Gagal memuat data list tabel customer.', 'error');
  }
}

// Render data rows in management table
function renderManagementTable(data) {
  const tableBody = document.getElementById('mgmt-table-body');
  const customers = data.customers || [];
  const totalRecords = data.total;
  const totalPages = data.pages;

  if (totalRecords === 0) {
    tableBody.innerHTML = `
      <tr>
        <td colspan="10" style="text-align: center; color: var(--text-muted); padding: 45px;">
          <i class="fa-regular fa-folder-open" style="font-size: 28px; margin-bottom: 12px; display: block;"></i>
          Tidak ada customer yang sesuai dengan kriteria filter.
        </td>
      </tr>
    `;
    document.getElementById('mgmt-pagination-status').textContent = 'Showing 0 of 0 customers';
    document.getElementById('mgmt-pagination-buttons').innerHTML = '';
    return;
  }

  let html = '';
  const startIndex = (currentPage - 1) * pageSize;
  customers.forEach((c, index) => {
    const rank = startIndex + index + 1;
    html += `
      <tr>
        <td><span class="rank-badge">${rank}</span></td>
        <td class="text-left" style="font-weight: 600;">${c.name}</td>
        <td class="text-right">${formatNumber(c.e_fcl)}</td>
        <td class="text-right">${formatNumber(c.e_mty)}</td>
        <td class="text-right" style="font-weight:500; color:var(--color-export);">${formatNumber(c.export)}</td>
        <td class="text-right">${formatNumber(c.i_fcl)}</td>
        <td class="text-right">${formatNumber(c.i_mty)}</td>
        <td class="text-right" style="font-weight:500; color:var(--color-import);">${formatNumber(c.import)}</td>
        <td class="text-right" style="font-weight:700; color:var(--color-total);">${formatNumber(c.total)}</td>
        <td class="text-center">
          <div class="mgmt-actions">
            <button class="row-action-btn edit-btn" onclick="openEditModal(${c.id})" title="Edit Data">
              <i class="fa-solid fa-pen-to-square"></i>
            </button>
            <button class="row-action-btn delete-btn" onclick="triggerDeleteCustomer(${c.id}, '${c.name.replace(/'/g, "\\'")}')" title="Hapus Data">
              <i class="fa-solid fa-trash-can"></i>
            </button>
          </div>
        </td>
      </tr>
    `;
  });
  tableBody.innerHTML = html;

  const endIndex = Math.min(startIndex + pageSize, totalRecords);
  document.getElementById('mgmt-pagination-status').textContent =
    `Showing ${startIndex + 1} to ${endIndex} of ${totalRecords} customers`;

  buildPaginationButtons(totalPages);
}

// Generate pagination controls
function buildPaginationButtons(totalPages) {
  const container = document.getElementById('mgmt-pagination-buttons');
  let html = '';

  html += `
    <button class="page-btn" ${currentPage === 1 ? 'disabled' : ''} onclick="changeMgmtPage(${currentPage - 1})">
      <i class="fa-solid fa-chevron-left"></i>
    </button>
  `;

  const maxButtons = 5;
  let startPage = Math.max(1, currentPage - 2);
  let endPage = Math.min(totalPages, startPage + maxButtons - 1);

  if (endPage - startPage + 1 < maxButtons) {
    startPage = Math.max(1, endPage - maxButtons + 1);
  }

  if (startPage > 1) {
    html += `<button class="page-btn" onclick="changeMgmtPage(1)">1</button>`;
    if (startPage > 2) {
      html += `<span style="color: var(--text-muted); margin: 0 4px;">...</span>`;
    }
  }

  for (let i = startPage; i <= endPage; i++) {
    html += `
      <button class="page-btn ${i === currentPage ? 'active' : ''}" onclick="changeMgmtPage(${i})">
        ${i}
      </button>
    `;
  }

  if (endPage < totalPages) {
    if (endPage < totalPages - 1) {
      html += `<span style="color: var(--text-muted); margin: 0 4px;">...</span>`;
    }
    html += `<button class="page-btn" onclick="changeMgmtPage(${totalPages})">${totalPages}</button>`;
  }

  html += `
    <button class="page-btn" ${currentPage === totalPages ? 'disabled' : ''} onclick="changeMgmtPage(${currentPage + 1})">
      <i class="fa-solid fa-chevron-right"></i>
    </button>
  `;

  container.innerHTML = html;
}

window.changeMgmtPage = function (pageNumber) {
  currentPage = pageNumber;
  fetchManagementData();
};

// Form calculations handler
function calculateLiveTotals() {
  const e_fcl = parseFloat(document.getElementById('form-e-fcl').value) || 0.0;
  const e_mty = parseFloat(document.getElementById('form-e-mty').value) || 0.0;
  const i_fcl = parseFloat(document.getElementById('form-i-fcl').value) || 0.0;
  const i_mty = parseFloat(document.getElementById('form-i-mty').value) || 0.0;

  const exportTotal = e_fcl + e_mty;
  const importTotal = i_fcl + i_mty;
  const grandTotal = exportTotal + importTotal;

  document.getElementById('form-calc-export').textContent = formatNumber(exportTotal);
  document.getElementById('form-calc-import').textContent = formatNumber(importTotal);
  document.getElementById('form-calc-total').textContent = formatNumber(grandTotal);
}

// Clear validation indicators
function clearFormValidation() {
  const inputs = document.querySelectorAll('#customer-form input, #customer-form select');
  inputs.forEach(input => {
    input.classList.remove('is-invalid');
  });
}

// Modal actions
function openAddModal() {
  clearFormValidation();
  document.getElementById('modal-title').textContent = 'Tambah Customer Record';
  document.getElementById('form-customer-id').value = '';
  document.getElementById('form-name').value = '';
  document.getElementById('form-year').value = selectedYear;
  document.getElementById('form-unit').value = selectedUnit;
  document.getElementById('form-e-fcl').value = '0.0';
  document.getElementById('form-e-mty').value = '0.0';
  document.getElementById('form-i-fcl').value = '0.0';
  document.getElementById('form-i-mty').value = '0.0';

  calculateLiveTotals();
  document.getElementById('customer-modal').classList.add('active');
}

window.openEditModal = function (id) {
  clearFormValidation();
  const customer = mgmtCustomers.find(c => c.id === id);
  if (!customer) return;

  document.getElementById('modal-title').textContent = 'Edit Customer Record';
  document.getElementById('form-customer-id').value = customer.id;
  document.getElementById('form-name').value = customer.name;
  document.getElementById('form-year').value = customer.year;
  document.getElementById('form-unit').value = customer.unit;
  document.getElementById('form-e-fcl').value = customer.e_fcl;
  document.getElementById('form-e-mty').value = customer.e_mty;
  document.getElementById('form-i-fcl').value = customer.i_fcl;
  document.getElementById('form-i-mty').value = customer.i_mty;

  calculateLiveTotals();
  document.getElementById('customer-modal').classList.add('active');
};

function closeModal() {
  document.getElementById('customer-modal').classList.remove('active');
}

// CRUD Operations: Submit form
async function handleFormSubmit(e) {
  e.preventDefault();
  clearFormValidation();

  const id = document.getElementById('form-customer-id').value;
  const name = document.getElementById('form-name').value.trim();
  const year = document.getElementById('form-year').value;
  const unit = document.getElementById('form-unit').value;
  const e_fcl = parseFloat(document.getElementById('form-e-fcl').value);
  const e_mty = parseFloat(document.getElementById('form-e-mty').value);
  const i_fcl = parseFloat(document.getElementById('form-i-fcl').value);
  const i_mty = parseFloat(document.getElementById('form-i-mty').value);

  let hasError = false;

  // Validation
  if (!name) {
    document.getElementById('form-name').classList.add('is-invalid');
    hasError = true;
  }
  if (isNaN(e_fcl) || e_fcl < 0) {
    document.getElementById('form-e-fcl').classList.add('is-invalid');
    hasError = true;
  }
  if (isNaN(e_mty) || e_mty < 0) {
    document.getElementById('form-e-mty').classList.add('is-invalid');
    hasError = true;
  }
  if (isNaN(i_fcl) || i_fcl < 0) {
    document.getElementById('form-i-fcl').classList.add('is-invalid');
    hasError = true;
  }
  if (isNaN(i_mty) || i_mty < 0) {
    document.getElementById('form-i-mty').classList.add('is-invalid');
    hasError = true;
  }

  if (hasError) return;

  const payload = { name, year, unit, e_fcl, e_mty, i_fcl, i_mty };
  const method = id ? 'PUT' : 'POST';
  if (id) payload.id = parseInt(id);

  try {
    const response = await fetch('/api/customer', {
      method: method,
      headers: { 'Content-Type': 'application/json' },
      body: jsonBody = JSON.stringify(payload)
    });

    const result = await response.json();

    if (response.ok && result.status === 'success') {
      closeModal();
      showToast(id ? 'Berhasil Diperbarui' : 'Berhasil Disimpan', result.message);

      // Dynamic updates without full refresh
      fetchDashboardData();
      fetchManagementData();
    } else {
      showToast('Gagal Menyimpan', result.message || 'Error occurred.', 'error');
    }
  } catch (error) {
    console.error('Error submitting form:', error);
    showToast('Gagal Menyimpan', 'Terjadi kesalahan jaringan.', 'error');
  }
}

// CRUD Operations: Delete Row
window.triggerDeleteCustomer = async function (id, name) {
  if (!confirm(`Apakah Anda yakin ingin menghapus data customer "${name}"?`)) {
    return;
  }

  try {
    const response = await fetch(`/api/customer?id=${id}`, {
      method: 'DELETE'
    });
    const result = await response.json();

    if (response.ok && result.status === 'success') {
      showToast('Berhasil Dihapus', `Data customer "${name}" telah dihapus.`);

      // Dynamic updates
      fetchDashboardData();
      fetchManagementData();
    } else {
      showToast('Gagal Menghapus', result.message || 'Error occurred.', 'error');
    }
  } catch (error) {
    console.error('Error deleting customer:', error);
    showToast('Gagal Menghapus', 'Terjadi kesalahan jaringan.', 'error');
  }
};

// File Operations: Export Excel & CSV
async function handleExport(format) {
  try {
    // Fetch full list of filtered records (without pagination limit)
    const url = `/api/customers?year=${selectedYear}&unit=${selectedUnit}&search=${encodeURIComponent(mgmtSearch)}&sort_field=${sortField}&sort_dir=${sortDirection}&page=1&limit=100000&min_export=${minExport}&min_import=${minImport}&min_total=${minTotal}`;
    const response = await fetch(url);
    if (!response.ok) throw new Error('Fetch failed');
    const data = await response.json();

    const exportCustomers = data.customers || [];

    if (exportCustomers.length === 0) {
      showToast('Export Batal', 'Tidak ada data untuk di-export.', 'error');
      return;
    }

    // Map fields for clean workbook layout
    const excelRows = exportCustomers.map((c, i) => ({
      "No": i + 1,
      "Customer Name": c.name,
      "Tahun": c.year,
      "Unit": c.unit,
      "Export FCL": c.e_fcl,
      "Export MTY": c.e_mty,
      "Export Total": c.export,
      "Import FCL": c.i_fcl,
      "Import MTY": c.i_mty,
      "Import Total": c.import,
      "Total Throughput": c.total
    }));

    const ws = XLSX.utils.json_to_sheet(excelRows);
    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, ws, "Throughput Data");

    const filename = `Throughput_Export_${selectedYear}_${selectedUnit}.${format}`;

    if (format === 'csv') {
      XLSX.writeFile(wb, filename, { bookType: 'csv' });
    } else {
      XLSX.writeFile(wb, filename, { bookType: 'xlsx' });
    }

    showToast('Export Sukses', `File ${filename} berhasil diunduh.`);
  } catch (error) {
    console.error('Export error:', error);
    showToast('Export Gagal', 'Terjadi kesalahan sewaktu memproses file export.', 'error');
  }
}

// File Operations: Import Excel / CSV
function handleImportFileSelect(e) {
  const file = e.target.files[0];
  if (!file) return;

  const reader = new FileReader();
  const syncOverlay = document.getElementById('sync-overlay');
  const overlayMessage = document.getElementById('overlay-message');

  reader.onload = async function (e) {
    try {
      overlayMessage.textContent = "Membaca file data...";
      syncOverlay.classList.add('active');

      const data = new Uint8Array(e.target.result);
      const workbook = XLSX.read(data, { type: 'array' });

      const wsname = workbook.SheetNames[0];
      const ws = workbook.Sheets[wsname];

      // Read rows as JSON array
      const rawRows = XLSX.utils.sheet_to_json(ws);

      if (rawRows.length === 0) {
        throw new Error("File kosong atau tidak dapat di-parse.");
      }

      // Helper to map keys case-insensitively and support multiple languages
      function findValue(row, keys) {
        for (const k of Object.keys(row)) {
          if (keys.includes(k.toLowerCase().trim().replace(/[\.\s_]+/g, ''))) {
            return row[k];
          }
        }
        return undefined;
      }

      const importPayload = [];
      for (const r of rawRows) {
        const name = String(findValue(r, ['customername', 'name', 'customer', 'namacustomer']) || '').strip();
        const year = String(findValue(r, ['year', 'tahun']) || '').strip();
        const unit = String(findValue(r, ['unit', 'satuan']) || '').strip().toUpperCase();

        const e_fcl = parseFloat(findValue(r, ['exportfcl', 'efcl', 'fcl_export']) || 0.0);
        const e_mty = parseFloat(findValue(r, ['exportmty', 'emty', 'mty_export']) || 0.0);
        const i_fcl = parseFloat(findValue(r, ['importfcl', 'ifcl', 'fcl_import']) || 0.0);
        const i_mty = parseFloat(findValue(r, ['importmty', 'imty', 'mty_import']) || 0.0);

        if (!name || !year || !unit) continue;

        importPayload.append({
          name, year, unit, e_fcl, e_mty, i_fcl, i_mty
        });
      }

      if (importPayload.length === 0) {
        throw new Error("Format file salah. Kolom nama, tahun, unit wajib diisi.");
      }

      overlayMessage.textContent = `Mengupload ${importPayload.length} data customer ke database...`;

      // Upload payload
      const response = await fetch('/api/import', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(importPayload)
      });

      const result = await response.json();

      if (response.ok && result.status === 'success') {
        showToast('Import Berhasil', result.message);

        // Refresh tables and visualisations
        fetchDashboardData();
        fetchManagementData();
      } else {
        throw new Error(result.message || 'Upload API error');
      }

    } catch (error) {
      console.error('Import parse error:', error);
      showToast('Import Gagal', error.message || 'Format file salah atau terjadi error parsing.', 'error');
    } finally {
      syncOverlay.classList.remove('active');
      overlayMessage.textContent = "Fetching and processing latest records from Google Sheets...";
      // Clear file input so same file can be selected again
      document.getElementById('import-file').value = '';
    }
  };

  reader.readAsArrayBuffer(file);
}

// Tab Switching Mechanism
function switchTab(targetTab) {
  if (activeTab === targetTab) return;
  activeTab = targetTab;

  // Toggle active buttons
  document.getElementById('btn-tab-dashboard').classList.toggle('active', activeTab === 'dashboard');
  document.getElementById('btn-tab-management').classList.toggle('active', activeTab === 'management');

  // Toggle active views
  document.getElementById('tab-view-dashboard').classList.toggle('active', activeTab === 'dashboard');
  document.getElementById('tab-view-management').classList.toggle('active', activeTab === 'management');

  // Update headers
  if (activeTab === 'dashboard') {
    document.getElementById('view-title').textContent = 'Customer Throughput Dashboard';
    document.getElementById('view-subtitle').textContent = 'Interactive customer logistics analysis and performance metrics';
    fetchDashboardData();
  } else {
    document.getElementById('view-title').textContent = 'Data Management Console';
    document.getElementById('view-subtitle').textContent = 'Create, Edit, Delete, Import, and Export customer logistic records';
    currentPage = 1;
    fetchManagementData();
  }
}

// Setup Event Listeners
function setupEventListeners() {
  // Sidebar Tabs Navigation Toggle
  document.getElementById('btn-tab-dashboard').addEventListener('click', () => switchTab('dashboard'));
  document.getElementById('btn-tab-management').addEventListener('click', () => switchTab('management'));

  // Year Filters
  const yearButtons = document.querySelectorAll('#year-filters .filter-btn');
  yearButtons.forEach(btn => {
    btn.addEventListener('click', function () {
      yearButtons.forEach(b => b.classList.remove('active'));
      this.classList.add('active');
      selectedYear = this.dataset.year;
      currentPage = 1;

      // Update the active view
      if (activeTab === 'dashboard') {
        fetchDashboardData();
      } else {
        fetchManagementData();
      }

      // Update badge
      document.getElementById('badge-text').textContent = `${selectedYear} • ${selectedUnit === 'TEUS' ? 'TEUs' : 'Boxes'}`;
    });
  });

  // Unit Filters
  const unitButtons = document.querySelectorAll('#unit-filters .filter-btn');
  unitButtons.forEach(btn => {
    btn.addEventListener('click', function () {
      unitButtons.forEach(b => b.classList.remove('active'));
      this.classList.add('active');
      selectedUnit = this.dataset.unit;
      currentPage = 1;

      if (activeTab === 'dashboard') {
        fetchDashboardData();
      } else {
        fetchManagementData();
      }

      document.getElementById('badge-text').textContent = `${selectedYear} • ${selectedUnit === 'TEUS' ? 'TEUs' : 'Boxes'}`;
    });
  });

  // Data Management Advanced Filters inputs
  const mgmtSearchInput = document.getElementById('mgmt-search');
  mgmtSearchInput.addEventListener('input', function () {
    mgmtSearch = this.value;
    currentPage = 1;
    fetchManagementData();
  });

  const rangeExport = document.getElementById('range-min-export');
  rangeExport.addEventListener('input', function () {
    document.getElementById('val-min-export').textContent = this.value;
  });
  rangeExport.addEventListener('change', function () {
    minExport = parseFloat(this.value);
    currentPage = 1;
    fetchManagementData();
  });

  const rangeImport = document.getElementById('range-min-import');
  rangeImport.addEventListener('input', function () {
    document.getElementById('val-min-import').textContent = this.value;
  });
  rangeImport.addEventListener('change', function () {
    minImport = parseFloat(this.value);
    currentPage = 1;
    fetchManagementData();
  });

  const rangeTotal = document.getElementById('range-min-total');
  rangeTotal.addEventListener('input', function () {
    document.getElementById('val-min-total').textContent = this.value;
  });
  rangeTotal.addEventListener('change', function () {
    minTotal = parseFloat(this.value);
    currentPage = 1;
    fetchManagementData();
  });

  document.getElementById('btn-reset-mgmt-filters').addEventListener('click', () => {
    document.getElementById('mgmt-search').value = '';
    document.getElementById('range-min-export').value = '0';
    document.getElementById('range-min-import').value = '0';
    document.getElementById('range-min-total').value = '0';

    document.getElementById('val-min-export').textContent = '0';
    document.getElementById('val-min-import').textContent = '0';
    document.getElementById('val-min-total').textContent = '0';

    mgmtSearch = '';
    minExport = 0.0;
    minImport = 0.0;
    minTotal = 0.0;
    currentPage = 1;
    fetchManagementData();
  });

  // Table Sorting
  const headers = document.querySelectorAll('#mgmt-data-table th.sortable');
  headers.forEach(header => {
    header.addEventListener('click', function () {
      const field = this.dataset.sort;

      headers.forEach(h => {
        h.classList.remove('active-sort');
        const icon = h.querySelector('i');
        if (icon) icon.className = 'fa-solid fa-sort sort-indicator';
      });

      if (sortField === field) {
        sortDirection = sortDirection === 'asc' ? 'desc' : 'asc';
      } else {
        sortField = field;
        sortDirection = field === 'name' ? 'asc' : 'desc';
      }

      this.classList.add('active-sort');
      const icon = this.querySelector('i');
      if (icon) {
        icon.className = sortDirection === 'asc' ? 'fa-solid fa-sort-up sort-indicator' : 'fa-solid fa-sort-down sort-indicator';
      }

      currentPage = 1;
      fetchManagementData();
    });
  });

  // Modal Buttons Controls
  document.getElementById('btn-add-customer').addEventListener('click', openAddModal);
  document.getElementById('btn-close-modal').addEventListener('click', closeModal);
  document.getElementById('btn-cancel-modal').addEventListener('click', closeModal);
  document.getElementById('customer-form').addEventListener('submit', handleFormSubmit);

  // Form Inputs live calculations
  const formNumInputs = ['form-e-fcl', 'form-e-mty', 'form-i-fcl', 'form-i-mty'];
  formNumInputs.forEach(id => {
    document.getElementById(id).addEventListener('input', calculateLiveTotals);
  });

  // File Operations imports trigger
  document.getElementById('btn-import-file').addEventListener('click', () => {
    document.getElementById('import-file').click();
  });
  document.getElementById('import-file').addEventListener('change', handleImportFileSelect);

  // File Operations exports trigger
  document.getElementById('btn-export-csv').addEventListener('click', () => handleExport('csv'));
  document.getElementById('btn-export-xlsx').addEventListener('click', () => handleExport('xlsx'));

  // Sync Google Sheets Data Trigger
  const syncBtn = document.getElementById('sync-btn');
  const syncOverlay = document.getElementById('sync-overlay');

  syncBtn.addEventListener('click', async function () {
    syncOverlay.classList.add('active');

    try {
      const response = await fetch('/api/sync', {
        method: 'POST'
      });
      const result = await response.json();

      if (response.ok && result.status === 'success') {
        showToast('Sync Sukses', result.message);

        // Refresh appropriate view datasets
        if (activeTab === 'dashboard') {
          fetchDashboardData();
        } else {
          fetchManagementData();
        }
      } else {
        throw new Error(result.message || 'Error occurred during data sync.');
      }
    } catch (error) {
      console.error('Error syncing data:', error);
      showToast('Sync Gagal', error.message || 'Terjadi kesalahan koneksi.', 'error');
    } finally {
      syncOverlay.classList.remove('active');
    }
  });
}

// Initialize ApexCharts configurations
function initializeCharts() {
  const colorExportFcl = '#10b981';
  const colorExportMty = '#34d399';
  const colorImportFcl = '#3b82f6';
  const colorImportMty = '#60a5fa';

  // 1. Throughput Composition Donut Chart
  const donutOptions = {
    chart: {
      type: 'donut',
      height: 280,
      background: 'transparent',
      foreColor: '#94a3b8',
      fontFamily: 'Inter, sans-serif'
    },
    series: [0, 0, 0, 0],
    labels: ['Export FCL', 'Export MTY', 'Import FCL', 'Import MTY'],
    colors: [colorExportFcl, colorExportMty, colorImportFcl, colorImportMty],
    stroke: { show: true, colors: ['#151d31'], width: 2 },
    legend: { position: 'bottom', fontSize: '12px', markers: { radius: 4 } },
    plotOptions: {
      pie: {
        donut: {
          size: '70%',
          labels: {
            show: true,
            name: { show: true, fontSize: '14px', fontFamily: 'Outfit, sans-serif', fontWeight: 600, offsetY: -10 },
            value: {
              show: true,
              fontSize: '20px',
              fontFamily: 'Inter, sans-serif',
              fontWeight: 700,
              offsetY: 10,
              formatter: function (val) {
                return parseFloat(val).toLocaleString('id-ID', { maximumFractionDigits: 1 });
              }
            },
            total: {
              show: true,
              label: 'Total',
              color: '#94a3b8',
              formatter: function (w) {
                const sum = w.globals.seriesTotals.reduce((a, b) => a + b, 0);
                return sum.toLocaleString('id-ID', { maximumFractionDigits: 1 });
              }
            }
          }
        }
      }
    },
    dataLabels: { enabled: false },
    tooltip: {
      theme: 'dark',
      y: { formatter: function (val) { return formatNumber(val); } }
    }
  };
  charts.composition = new ApexCharts(document.querySelector("#composition-donut-chart"), donutOptions);
  charts.composition.render();

  // Template for horizontal bar charts
  function getBarChartOptions(title, color) {
    return {
      chart: {
        type: 'bar',
        height: 320,
        background: 'transparent',
        toolbar: { show: false },
        foreColor: '#94a3b8',
        fontFamily: 'Inter, sans-serif'
      },
      series: [{ name: title, data: [] }],
      colors: [color],
      plotOptions: {
        bar: { borderRadius: 4, horizontal: true, barHeight: '65%', dataLabels: { position: 'end' } }
      },
      dataLabels: {
        enabled: true,
        textAnchor: 'start',
        style: { colors: ['#fff'], fontSize: '11px', fontFamily: 'Inter, sans-serif', fontWeight: 600 },
        formatter: function (val) { return val.toLocaleString('id-ID', { maximumFractionDigits: 0 }); },
        offsetX: 10
      },
      grid: {
        borderColor: 'rgba(255,255,255,0.05)',
        xaxis: { lines: { show: true } },
        yaxis: { lines: { show: false } }
      },
      xaxis: {
        categories: [],
        labels: { formatter: function (val) { return val.toLocaleString('id-ID', { maximumFractionDigits: 0 }); } }
      },
      yaxis: { labels: { maxWidth: 160, style: { fontSize: '11px', fontWeight: 500 } } },
      tooltip: {
        theme: 'dark',
        x: { show: true },
        y: { formatter: function (val) { return formatNumber(val); } }
      }
    };
  }

  // Top 10 Total
  charts.top10Total = new ApexCharts(document.querySelector("#top10-total-chart"), getBarChartOptions("Total Throughput", '#a855f7'));
  charts.top10Total.render();

  // Top 10 Export
  charts.top10Export = new ApexCharts(document.querySelector("#top10-export-chart"), getBarChartOptions("Export Volume", '#10b981'));
  charts.top10Export.render();

  // Top 10 Import
  charts.top10Import = new ApexCharts(document.querySelector("#top10-import-chart"), getBarChartOptions("Import Volume", '#3b82f6'));
  charts.top10Import.render();
}

// App Initialization
document.addEventListener('DOMContentLoaded', () => {
  setupEventListeners();
  initializeCharts();

  // Set badge text
  document.getElementById('badge-text').textContent = `${selectedYear} • ${selectedUnit === 'TEUS' ? 'TEUs' : 'Boxes'}`;

  // Load initial view
  fetchDashboardData();
});
