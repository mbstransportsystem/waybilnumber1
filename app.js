import { initializeApp } from "https://www.gstatic.com/firebasejs/12.15.0/firebase-app.js";
import {
  Timestamp,
  collection,
  doc,
  getDoc,
  getDocs,
  getFirestore,
  limit,
  orderBy,
  query,
  serverTimestamp,
  setDoc,
  where,
  writeBatch
} from "https://www.gstatic.com/firebasejs/12.15.0/firebase-firestore.js";

const firebaseConfig = {
  apiKey: "AIzaSyDp3vJYq2GzQaSEZeC0dJtbUMt9xsO9040",
  authDomain: "scanwaybilnumber.firebaseapp.com",
  projectId: "scanwaybilnumber",
  storageBucket: "scanwaybilnumber.firebasestorage.app",
  messagingSenderId: "1040343560660",
  appId: "1:1040343560660:web:cd9289d4d7d6496be82641"
};

// Default prototype password is "admin123". Replace this hash before real use.
const ADMIN_PASSWORD_HASH = "240be518fabd2724ddb6f04eeb1da5967448d7e831c08c8fa822809f74c720a9";

const COURIERS = ["NINJA", "JNT", "POS LAJU", "DHL", "GDEX", "OTHERS"];
const COMPANIES = ["KOTA MAKMUR", "KOTA MBS", "SISWA MAKMUR", "SISWA MBS"];
const STORAGE_KEYS = {
  courier: "waybillScanner.courier",
  company: "waybillScanner.company"
};
const DOUBLE_SCAN_MIN_GAP_MS = 1000;
const DOUBLE_SCAN_WINDOW_MS = 3500;
const DOUBLE_SCAN_REQUIRED_READS = 3;
const VERIFIED_FLASH_DELAY_MS = 120;
const THEME_COLORS = {
  admin: "#edf5fd",
  report: "#fff5e8",
  returns: "#fff0f3",
  shipments: "#edf8f1"
};

const MODES = {
  shipments: {
    collection: "shipments",
    label: "Shipment",
    readerId: "shipment-reader",
    startId: "start-shipment",
    statusId: "shipment-status",
    stopId: "stop-shipment",
    tabId: "tab-shipments"
  },
  returns: {
    collection: "returns",
    label: "Return",
    readerId: "return-reader",
    startId: "start-return",
    statusId: "return-status",
    stopId: "stop-return",
    tabId: "tab-returns"
  }
};

const firebaseApp = initializeApp(firebaseConfig);
const db = getFirestore(firebaseApp);

const state = {
  activeScannerMode: null,
  adminEditorRecords: [],
  adminUnlocked: false,
  editingRecord: null,
  pendingScan: null,
  processingDetection: {
    shipments: false,
    returns: false
  },
  reportData: {
    shipments: [],
    returns: []
  },
  scannerRunning: {
    shipments: false,
    returns: false
  },
  scanners: {},
  scanVerification: {
    shipments: createEmptyScanVerification(),
    returns: createEmptyScanVerification()
  }
};

const els = {
  adminEditorBox: document.querySelector("#editor-box"),
  adminLogin: document.querySelector("#admin-login"),
  adminPassword: document.querySelector("#admin-password"),
  backupBox: document.querySelector("#backup-box"),
  cancelEditRecord: document.querySelector("#cancel-edit-record"),
  clearConfirm: document.querySelector("#clear-confirm"),
  clearData: document.querySelector("#clear-data"),
  confirmDetails: document.querySelector("#confirm-details"),
  deleteSelectedRecords: document.querySelector("#delete-selected-records"),
  duplicateAlarm: document.querySelector("#duplicate-alarm"),
  downloadCsv: document.querySelector("#download-csv"),
  editCompany: document.querySelector("#edit-company"),
  editCourier: document.querySelector("#edit-courier"),
  editRecordForm: document.querySelector("#edit-record-form"),
  editRecordType: document.querySelector("#edit-record-type"),
  editSelectedRecord: document.querySelector("#edit-selected-record"),
  editWaybill: document.querySelector("#edit-waybill"),
  editorDate: document.querySelector("#editor-date"),
  editorList: document.querySelector("#editor-list"),
  editorType: document.querySelector("#editor-type"),
  confirmDialog: document.querySelector("#confirm-dialog"),
  duplicateDetails: document.querySelector("#duplicate-details"),
  duplicateDialog: document.querySelector("#duplicate-dialog"),
  loadEditorRecords: document.querySelector("#load-editor-records"),
  reportDate: document.querySelector("#report-date"),
  reportMode: document.querySelector("#report-mode"),
  resetBox: document.querySelector("#reset-box"),
  toast: document.querySelector("#toast")
};

function init() {
  applyTheme("shipments");
  registerUpdateServiceWorker();
  populateSelects();
  populateEditorSelects();
  bindEvents();
  els.reportDate.value = todayInputValue();
  els.editorDate.value = todayInputValue();
  updateScanButtons();
  refreshReport();
  if (window.lucide) {
    window.lucide.createIcons();
  }
}

function registerUpdateServiceWorker() {
  if (!("serviceWorker" in navigator)) return;

  const register = async () => {
    try {
      const registration = await navigator.serviceWorker.register("./service-worker.js", {
        updateViaCache: "none"
      });
      await registration.update();
    } catch (error) {
      console.warn("Automatic update service unavailable.", error);
    }
  };

  if (document.readyState === "complete") {
    register();
  } else {
    window.addEventListener("load", register, { once: true });
  }
}

function bindEvents() {
  document.querySelectorAll(".nav-button").forEach((button) => {
    button.addEventListener("click", () => switchTab(button.dataset.tab));
  });

  document.querySelectorAll(".courier-select").forEach((select) => {
    select.addEventListener("change", () => {
      localStorage.setItem(STORAGE_KEYS.courier, select.value);
      syncSelects("courier", select.value);
      updateScanButtons();
    });
  });

  document.querySelectorAll(".company-select").forEach((select) => {
    select.addEventListener("change", () => {
      localStorage.setItem(STORAGE_KEYS.company, select.value);
      syncSelects("company", select.value);
      updateScanButtons();
    });
  });

  Object.entries(MODES).forEach(([mode, config]) => {
    document.querySelector(`#${config.startId}`).addEventListener("click", () => startScanner(mode));
    document.querySelector(`#${config.stopId}`).addEventListener("click", () => stopScanner(mode));
  });

  document.querySelectorAll(".manual-form").forEach((form) => {
    form.addEventListener("submit", (event) => {
      event.preventDefault();
      const input = form.elements.manualWaybill;
      const value = input.value;
      input.value = "";
      handleDetected(form.dataset.mode, value, false);
    });
  });

  document.querySelector("#cancel-confirm").addEventListener("click", cancelPendingScan);
  document.querySelector("#cancel-confirm-x").addEventListener("click", cancelPendingScan);
  document.querySelector("#save-confirm").addEventListener("click", savePendingScan);
  document.querySelector("#duplicate-ok").addEventListener("click", closeDuplicateDialog);
  els.duplicateDialog.addEventListener("close", () => {
    stopDuplicateAlarm();
    els.duplicateDialog.classList.remove("alarm-pulse");
  });
  document.querySelector("#refresh-report").addEventListener("click", refreshReport);
  els.reportDate.addEventListener("change", refreshReport);
  els.reportMode.addEventListener("change", renderReport);

  els.adminLogin.addEventListener("submit", unlockAdmin);
  els.downloadCsv.addEventListener("click", downloadDatabaseCsv);
  els.loadEditorRecords.addEventListener("click", loadEditorRecords);
  els.editorDate.addEventListener("change", () => {
    if (state.adminUnlocked) loadEditorRecords();
  });
  els.editorType.addEventListener("change", () => {
    if (state.adminUnlocked) loadEditorRecords();
  });
  els.editorList.addEventListener("change", updateEditorActions);
  els.deleteSelectedRecords.addEventListener("click", deleteSelectedEditorRecords);
  els.editSelectedRecord.addEventListener("click", openSelectedEditorRecord);
  els.cancelEditRecord.addEventListener("click", closeEditorForm);
  els.editRecordForm.addEventListener("submit", saveEditedRecord);
  els.clearConfirm.addEventListener("input", () => {
    els.clearData.disabled = !(state.adminUnlocked && els.clearConfirm.value === "CLEAR");
  });
  els.clearData.addEventListener("click", clearAllData);
}

function populateSelects() {
  const savedCourier = localStorage.getItem(STORAGE_KEYS.courier) || "";
  const savedCompany = localStorage.getItem(STORAGE_KEYS.company) || "";

  document.querySelectorAll(".courier-select").forEach((select) => {
    select.innerHTML = optionHtml("Select courier", "", COURIERS);
    select.value = savedCourier;
  });

  document.querySelectorAll(".company-select").forEach((select) => {
    select.innerHTML = optionHtml("Select company", "", COMPANIES);
    select.value = savedCompany;
  });
}

function populateEditorSelects() {
  els.editCourier.innerHTML = COURIERS.map((option) => `<option value="${escapeHtml(option)}">${escapeHtml(option)}</option>`).join("");
  els.editCompany.innerHTML = COMPANIES.map((option) => `<option value="${escapeHtml(option)}">${escapeHtml(option)}</option>`).join("");
}

function optionHtml(placeholder, emptyValue, options) {
  const list = [`<option value="${emptyValue}">${placeholder}</option>`];
  options.forEach((option) => list.push(`<option value="${escapeHtml(option)}">${escapeHtml(option)}</option>`));
  return list.join("");
}

function syncSelects(type, value) {
  document.querySelectorAll(`.${type}-select`).forEach((select) => {
    select.value = value;
  });
}

function getSelectedContext() {
  return {
    companyName: document.querySelector(".company-select").value,
    courierName: document.querySelector(".courier-select").value
  };
}

function updateScanButtons() {
  const { companyName, courierName } = getSelectedContext();
  const ready = Boolean(companyName && courierName);

  Object.entries(MODES).forEach(([mode, config]) => {
    document.querySelector(`#${config.startId}`).disabled = state.scannerRunning[mode];
    document.querySelector(`#${config.stopId}`).disabled = !state.scannerRunning[mode];
    if (!ready) {
      setScanStatus(mode, "Select courier + company", "warn");
    } else if (!state.scannerRunning[mode]) {
      setScanStatus(mode, "Ready", "ready");
    }
  });
}

async function startScanner(mode) {
  const { companyName, courierName } = getSelectedContext();
  if (!companyName || !courierName) {
    showToast("Select courier and company first");
    setScanStatus(mode, "Select courier + company", "warn");
    updateScanButtons();
    return;
  }

  if (!isCameraSecureContext()) {
    setScanStatus(mode, "HTTPS required for camera", "danger");
    showToast("Use the HTTPS GitHub Pages URL for camera");
    return;
  }

  if (!navigator.mediaDevices?.getUserMedia) {
    setScanStatus(mode, "Camera not supported", "danger");
    showToast("Camera is not supported in this browser");
    return;
  }

  if (!window.Html5Qrcode) {
    setScanStatus(mode, "Scanner CDN not loaded", "danger");
    return;
  }

  await stopAllScanners();
  resetScanVerification(mode);
  const config = MODES[mode];
  const scanner = state.scanners[mode] || new window.Html5Qrcode(config.readerId);
  state.scanners[mode] = scanner;

  try {
    setScanStatus(mode, "Opening camera", "working");
    const scanConfig = buildScanConfig();
    await scanner.start(
      { facingMode: "environment" },
      scanConfig,
      (decodedText) => handleCameraDetected(mode, decodedText),
      () => {}
    );
    state.activeScannerMode = mode;
    state.scannerRunning[mode] = true;
    setScanStatus(mode, "Scanning", "working");
    updateScanButtons();
  } catch (error) {
    console.error(error);
    setScanStatus(mode, cameraErrorMessage(error), "danger");
    state.activeScannerMode = null;
    state.scannerRunning[mode] = false;
    updateScanButtons();
  }
}

function isCameraSecureContext() {
  return window.isSecureContext || ["localhost", "127.0.0.1", "::1"].includes(window.location.hostname);
}

function cameraErrorMessage(error) {
  const name = error?.name || "";
  const message = error?.message || "";
  if (name === "NotAllowedError" || message.includes("Permission")) return "Camera permission denied";
  if (name === "NotFoundError" || name === "DevicesNotFoundError") return "No camera found";
  if (name === "NotReadableError" || name === "TrackStartError") return "Camera is busy";
  if (name === "OverconstrainedError") return "Back camera unavailable";
  return "Camera unavailable";
}

function buildScanConfig() {
  const scanConfig = {
    fps: 10,
    qrbox: (viewfinderWidth, viewfinderHeight) => {
      const minEdge = Math.min(viewfinderWidth, viewfinderHeight);
      const size = Math.floor(Math.min(280, minEdge * 0.78));
      return { height: size, width: size };
    },
    rememberLastUsedCamera: true
  };

  if (window.Html5QrcodeSupportedFormats) {
    const formats = window.Html5QrcodeSupportedFormats;
    scanConfig.formatsToSupport = [
      formats.QR_CODE,
      formats.CODE_128,
      formats.CODE_39,
      formats.CODE_93,
      formats.EAN_13,
      formats.EAN_8,
      formats.ITF,
      formats.UPC_A,
      formats.UPC_E
    ].filter(Boolean);
  }

  return scanConfig;
}

async function stopAllScanners() {
  await Promise.all(Object.keys(MODES).map((mode) => stopScanner(mode, false)));
}

async function stopScanner(mode, showStopped = true) {
  const scanner = state.scanners[mode];
  if (!scanner || !state.scannerRunning[mode]) {
    state.scannerRunning[mode] = false;
    resetScanVerification(mode);
    updateScanButtons();
    return;
  }

  try {
    await scanner.stop();
    await scanner.clear();
  } catch (error) {
    console.warn(error);
  } finally {
    state.scannerRunning[mode] = false;
    resetScanVerification(mode);
    if (state.activeScannerMode === mode) {
      state.activeScannerMode = null;
    }
    if (showStopped) {
      setScanStatus(mode, "Stopped", "idle");
    }
    updateScanButtons();
  }
}

function createEmptyScanVerification() {
  return {
    candidate: "",
    firstReadAt: 0,
    matchingReads: 0,
    timeoutId: null
  };
}

function handleCameraDetected(mode, rawWaybill) {
  if (!state.scannerRunning[mode] || state.processingDetection[mode]) return;

  const waybillNumber = normalizeWaybill(rawWaybill);
  if (!waybillNumber) return;

  const verification = state.scanVerification[mode];
  const now = Date.now();
  const expired = !verification.candidate || now - verification.firstReadAt > DOUBLE_SCAN_WINDOW_MS;

  if (expired) {
    setVerificationCandidate(mode, waybillNumber, now);
    return;
  }

  if (verification.candidate !== waybillNumber) {
    setVerificationCandidate(mode, waybillNumber, now);
    return;
  }

  verification.matchingReads += 1;
  if (
    now - verification.firstReadAt < DOUBLE_SCAN_MIN_GAP_MS ||
    verification.matchingReads < DOUBLE_SCAN_REQUIRED_READS
  ) {
    return;
  }

  state.processingDetection[mode] = true;
  resetScanVerification(mode, false);
  triggerReaderFlash(mode, "verified");
  setScanStatus(mode, "Verified - opening details", "ready");

  window.setTimeout(async () => {
    try {
      if (state.scannerRunning[mode]) {
        await handleDetected(mode, waybillNumber, true);
      }
    } finally {
      state.processingDetection[mode] = false;
    }
  }, VERIFIED_FLASH_DELAY_MS);
}

function setVerificationCandidate(mode, waybillNumber, readAt) {
  resetScanVerification(mode, false);
  const verification = state.scanVerification[mode];
  verification.candidate = waybillNumber;
  verification.firstReadAt = readAt;
  verification.matchingReads = 1;
  triggerReaderFlash(mode, "first");
  setScanStatus(mode, "Read 1/2 - hold steady 1 sec", "working");

  verification.timeoutId = window.setTimeout(() => {
    if (state.scanVerification[mode].candidate === waybillNumber) {
      resetScanVerification(mode, false);
      if (state.scannerRunning[mode] && !state.processingDetection[mode]) {
        setScanStatus(mode, "Scanning", "working");
      }
    }
  }, DOUBLE_SCAN_WINDOW_MS);
}

function resetScanVerification(mode, resetProcessing = true) {
  const verification = state.scanVerification[mode];
  if (verification.timeoutId) {
    window.clearTimeout(verification.timeoutId);
  }
  state.scanVerification[mode] = createEmptyScanVerification();
  if (resetProcessing) {
    state.processingDetection[mode] = false;
  }
}

function triggerReaderFlash(mode, phase) {
  const readerShell = document.querySelector(`#${MODES[mode].readerId}`)?.parentElement;
  if (!readerShell) return;

  readerShell.classList.remove("scan-flash-first", "scan-flash-verified");
  void readerShell.offsetWidth;
  readerShell.classList.add(phase === "verified" ? "scan-flash-verified" : "scan-flash-first");
}

async function handleDetected(mode, rawWaybill, fromCamera) {
  const normalized = normalizeWaybill(rawWaybill);
  if (!normalized) {
    showToast("Waybill number is empty");
    return;
  }

  const { companyName, courierName } = getSelectedContext();
  if (!companyName || !courierName) {
    showToast("Select courier and company first");
    return;
  }

  const shouldResume = fromCamera && state.scannerRunning[mode];
  if (fromCamera) {
    await stopScanner(mode, false);
  }

  state.pendingScan = {
    companyName,
    courierName,
    mode,
    resumeAfterDialog: shouldResume,
    scannedAt: new Date(),
    waybillNumber: normalized
  };

  renderConfirmDetails();
  openDialog(els.confirmDialog);
}

function renderConfirmDetails() {
  const scan = state.pendingScan;
  els.confirmDetails.innerHTML = detailPairs([
    ["Waybill", scan.waybillNumber],
    ["Type", MODES[scan.mode].label],
    ["Courier", scan.courierName],
    ["Company", scan.companyName],
    ["Date Time", formatDateTime(scan.scannedAt)]
  ]);
}

async function savePendingScan() {
  const scan = state.pendingScan;
  if (!scan) return;

  const saveButton = document.querySelector("#save-confirm");
  saveButton.disabled = true;

  try {
    const waybillId = await sha256Hex(scan.waybillNumber);
    const recordRef = doc(db, MODES[scan.mode].collection, waybillId);
    const existing = await getDoc(recordRef);

    if (existing.exists()) {
      closeDialog(els.confirmDialog);
      showDuplicate(scan, existing.data());
      return;
    }

    await setDoc(recordRef, {
      companyName: scan.companyName,
      courierName: scan.courierName,
      dateTime: serverTimestamp(),
      waybillNumber: scan.waybillNumber
    });

    closeDialog(els.confirmDialog);
    showToast(`${MODES[scan.mode].label} saved`);
    const resumeMode = scan.resumeAfterDialog ? scan.mode : null;
    state.pendingScan = null;
    refreshReport();
    if (resumeMode && isModeTabActive(resumeMode)) {
      startScanner(resumeMode);
    }
  } catch (error) {
    console.error(error);
    showToast("Save failed");
  } finally {
    saveButton.disabled = false;
  }
}

function cancelPendingScan() {
  const scan = state.pendingScan;
  closeDialog(els.confirmDialog);
  state.pendingScan = null;
  if (scan?.resumeAfterDialog && isModeTabActive(scan.mode)) {
    startScanner(scan.mode);
  }
}

function showDuplicate(scan, existingData) {
  const existingDate = toDate(existingData.dateTime);
  els.duplicateDetails.innerHTML = detailPairs([
    ["Waybill", scan.waybillNumber],
    ["Type", MODES[scan.mode].label],
    ["Courier", existingData.courierName || "-"],
    ["Company", existingData.companyName || "-"],
    ["Saved At", existingDate ? formatDateTime(existingDate) : "Pending server time"]
  ]);
  openDialog(els.duplicateDialog);
  triggerDuplicateAlert();
}

function closeDuplicateDialog() {
  const scan = state.pendingScan;
  stopDuplicateAlarm();
  els.duplicateDialog.classList.remove("alarm-pulse");
  closeDialog(els.duplicateDialog);
  state.pendingScan = null;
  if (scan?.resumeAfterDialog && isModeTabActive(scan.mode)) {
    startScanner(scan.mode);
  }
}

function triggerDuplicateAlert() {
  triggerDuplicateFlash();
  playDuplicateAlarm();
}

function triggerDuplicateFlash() {
  els.duplicateDialog.classList.remove("alarm-pulse");
  void els.duplicateDialog.offsetWidth;
  els.duplicateDialog.classList.add("alarm-pulse");
}

function playDuplicateAlarm() {
  if (!els.duplicateAlarm) return;

  els.duplicateAlarm.pause();
  els.duplicateAlarm.currentTime = 0;
  els.duplicateAlarm.volume = 1;
  const playPromise = els.duplicateAlarm.play();
  if (playPromise?.catch) {
    playPromise.catch((error) => {
      console.warn("Duplicate alarm could not play.", error);
    });
  }
}

function stopDuplicateAlarm() {
  if (!els.duplicateAlarm) return;
  els.duplicateAlarm.pause();
  els.duplicateAlarm.currentTime = 0;
}

function detailPairs(pairs) {
  return pairs
    .map(([label, value]) => `<div><dt>${escapeHtml(label)}</dt><dd>${escapeHtml(value)}</dd></div>`)
    .join("");
}

async function refreshReport() {
  if (!els.reportDate.value) {
    els.reportDate.value = todayInputValue();
  }

  try {
    const { start, end } = getDateBounds(els.reportDate.value);
    const [shipments, returns] = await Promise.all([
      fetchRecords("shipments", start, end),
      fetchRecords("returns", start, end)
    ]);
    state.reportData = { returns, shipments };
    renderReport();
  } catch (error) {
    console.error(error);
    showToast("Report load failed");
  }
}

async function fetchRecords(collectionName, start, end) {
  const recordsQuery = query(
    collection(db, collectionName),
    where("dateTime", ">=", Timestamp.fromDate(start)),
    where("dateTime", "<", Timestamp.fromDate(end)),
    orderBy("dateTime", "desc")
  );
  const snapshot = await getDocs(recordsQuery);
  return snapshot.docs.map((recordDoc) => ({
    id: recordDoc.id,
    type: collectionName,
    ...recordDoc.data()
  }));
}

function renderReport() {
  const shipments = state.reportData.shipments;
  const returns = state.reportData.returns;
  const mode = els.reportMode.value;
  const visibleRecords = [...shipments, ...returns]
    .filter((record) => mode === "all" || record.type === mode)
    .sort((a, b) => (toDate(b.dateTime)?.getTime() || 0) - (toDate(a.dateTime)?.getTime() || 0));

  document.querySelector("#metric-shipments").textContent = shipments.length;
  document.querySelector("#metric-returns").textContent = returns.length;
  document.querySelector("#metric-total").textContent = shipments.length + returns.length;

  renderSummary("courier-summary", COURIERS, "courierName", shipments, returns);
  renderSummary("company-summary", COMPANIES, "companyName", shipments, returns);
  renderDetails(visibleRecords);
}

function renderSummary(targetId, labels, field, shipments, returns) {
  const target = document.querySelector(`#${targetId}`);
  const rows = labels.map((label) => {
    const shipmentCount = shipments.filter((record) => record[field] === label).length;
    const returnCount = returns.filter((record) => record[field] === label).length;
    return `
      <div class="summary-row">
        <strong>${escapeHtml(label)}</strong>
        <span>Total ${shipmentCount + returnCount}</span>
        <span>S ${shipmentCount}</span>
        <span>R ${returnCount}</span>
      </div>
    `;
  });
  target.innerHTML = rows.join("");
}

function renderDetails(records) {
  const target = document.querySelector("#detail-list");
  if (!records.length) {
    target.innerHTML = `<div class="empty-state">No records</div>`;
    return;
  }

  target.innerHTML = records
    .map((record) => {
      const date = toDate(record.dateTime);
      return `
        <div class="detail-row">
          <span>${date ? formatTime(date) : "--:--"}</span>
          <strong>${escapeHtml(record.waybillNumber || "-")}</strong>
          <small>${record.type === "shipments" ? "Shipment" : "Return"}</small>
          <span></span>
          <span>${escapeHtml(record.courierName || "-")}</span>
          <small>${escapeHtml(record.companyName || "-")}</small>
        </div>
      `;
    })
    .join("");
}

async function loadEditorRecords() {
  if (!state.adminUnlocked) return;

  if (!els.editorDate.value) {
    els.editorDate.value = todayInputValue();
  }

  els.loadEditorRecords.disabled = true;
  els.loadEditorRecords.querySelector("span").textContent = "Loading";

  try {
    const { start, end } = getDateBounds(els.editorDate.value);
    const selectedType = els.editorType.value;
    const collections = selectedType === "all" ? ["shipments", "returns"] : [selectedType];
    const results = await Promise.all(collections.map((collectionName) => fetchRecords(collectionName, start, end)));
    state.adminEditorRecords = results
      .flat()
      .sort((a, b) => (toDate(b.dateTime)?.getTime() || 0) - (toDate(a.dateTime)?.getTime() || 0));
    renderEditorRecords();
    closeEditorForm();
  } catch (error) {
    console.error(error);
    showToast("Editor load failed");
  } finally {
    els.loadEditorRecords.querySelector("span").textContent = "Load Records";
    els.loadEditorRecords.disabled = false;
  }
}

function renderEditorRecords() {
  if (!state.adminEditorRecords.length) {
    els.editorList.innerHTML = `<div class="empty-state">No records</div>`;
    updateEditorActions();
    return;
  }

  els.editorList.innerHTML = state.adminEditorRecords
    .map((record) => {
      const date = toDate(record.dateTime);
      const key = editorRecordKey(record);
      return `
        <label class="editor-row">
          <input type="checkbox" data-editor-key="${escapeHtml(key)}" aria-label="Select ${escapeHtml(record.waybillNumber || "record")}">
          <span class="editor-main">
            <strong>${escapeHtml(record.waybillNumber || "-")}</strong>
            <span>${date ? formatDateTime(date) : "Pending server time"}</span>
          </span>
          <span class="editor-meta">
            ${record.type === "shipments" ? "Shipment" : "Return"}<br>
            ${escapeHtml(record.courierName || "-")}
          </span>
        </label>
      `;
    })
    .join("");
  updateEditorActions();
}

function updateEditorActions() {
  const selectedCount = getSelectedEditorRecords().length;
  els.deleteSelectedRecords.disabled = selectedCount === 0;
  els.editSelectedRecord.disabled = selectedCount !== 1;
}

function getSelectedEditorRecords() {
  const selectedKeys = new Set(
    [...els.editorList.querySelectorAll("input[data-editor-key]:checked")].map((input) => input.dataset.editorKey)
  );
  return state.adminEditorRecords.filter((record) => selectedKeys.has(editorRecordKey(record)));
}

async function deleteSelectedEditorRecords() {
  if (!state.adminUnlocked) return;

  const selectedRecords = getSelectedEditorRecords();
  if (!selectedRecords.length) return;

  const confirmed = window.confirm(`Delete ${selectedRecords.length} selected record(s)?`);
  if (!confirmed) return;

  els.deleteSelectedRecords.disabled = true;
  els.deleteSelectedRecords.querySelector("span").textContent = "Deleting";

  try {
    for (let index = 0; index < selectedRecords.length; index += 450) {
      const batch = writeBatch(db);
      selectedRecords.slice(index, index + 450).forEach((record) => {
        batch.delete(doc(db, record.type, record.id));
      });
      await batch.commit();
    }
    showToast(`Deleted ${selectedRecords.length} record(s)`);
    closeEditorForm();
    await loadEditorRecords();
    await refreshReport();
  } catch (error) {
    console.error(error);
    showToast("Delete failed");
  } finally {
    els.deleteSelectedRecords.querySelector("span").textContent = "Delete Selected";
    updateEditorActions();
  }
}

function openSelectedEditorRecord() {
  const [record] = getSelectedEditorRecords();
  if (!record) return;

  state.editingRecord = record;
  els.editRecordType.textContent = record.type === "shipments" ? "Shipment" : "Return";
  els.editWaybill.value = record.waybillNumber || "";
  els.editCourier.value = record.courierName || COURIERS[0];
  els.editCompany.value = record.companyName || COMPANIES[0];
  els.editRecordForm.classList.remove("is-hidden");
  els.editWaybill.focus();
}

function closeEditorForm() {
  state.editingRecord = null;
  els.editRecordForm.classList.add("is-hidden");
  els.editRecordForm.reset();
}

async function saveEditedRecord(event) {
  event.preventDefault();
  if (!state.adminUnlocked || !state.editingRecord) return;

  const record = state.editingRecord;
  const nextWaybill = normalizeWaybill(els.editWaybill.value);
  const nextCourier = els.editCourier.value;
  const nextCompany = els.editCompany.value;

  if (!nextWaybill || !nextCourier || !nextCompany) {
    showToast("Fill in waybill, courier and company");
    return;
  }

  const saveButton = els.editRecordForm.querySelector('button[type="submit"]');
  saveButton.disabled = true;
  saveButton.querySelector("span").textContent = "Saving";

  try {
    const nextId = await sha256Hex(nextWaybill);
    const currentRef = doc(db, record.type, record.id);
    const nextRef = doc(db, record.type, nextId);

    if (nextId !== record.id) {
      const existing = await getDoc(nextRef);
      if (existing.exists()) {
        showToast("Waybill already exists");
        return;
      }
    }

    const nextData = {
      companyName: nextCompany,
      courierName: nextCourier,
      dateTime: record.dateTime || Timestamp.fromDate(new Date()),
      waybillNumber: nextWaybill
    };

    const batch = writeBatch(db);
    batch.set(nextRef, nextData);
    if (nextId !== record.id) {
      batch.delete(currentRef);
    }
    await batch.commit();

    showToast("Record updated");
    closeEditorForm();
    await loadEditorRecords();
    await refreshReport();
  } catch (error) {
    console.error(error);
    showToast("Update failed");
  } finally {
    saveButton.querySelector("span").textContent = "Save Changes";
    saveButton.disabled = false;
  }
}

function editorRecordKey(record) {
  return `${record.type}:${record.id}`;
}

async function unlockAdmin(event) {
  event.preventDefault();
  const passwordHash = await sha256Hex(els.adminPassword.value);
  state.adminUnlocked = passwordHash === ADMIN_PASSWORD_HASH;

  if (!state.adminUnlocked) {
    showToast("Wrong password");
    els.adminEditorBox.classList.add("is-hidden");
    els.backupBox.classList.add("is-hidden");
    els.resetBox.classList.add("is-hidden");
    return;
  }

  els.adminPassword.value = "";
  els.adminEditorBox.classList.remove("is-hidden");
  els.backupBox.classList.remove("is-hidden");
  els.resetBox.classList.remove("is-hidden");
  els.clearData.disabled = els.clearConfirm.value !== "CLEAR";
  showToast("Admin unlocked");
  loadEditorRecords();
}

async function downloadDatabaseCsv() {
  if (!state.adminUnlocked) {
    showToast("Unlock admin first");
    return;
  }

  els.downloadCsv.disabled = true;
  els.downloadCsv.querySelector("span").textContent = "Preparing";

  try {
    const [shipments, returns] = await Promise.all([
      fetchAllRecords("shipments"),
      fetchAllRecords("returns")
    ]);
    const records = [...shipments, ...returns].sort(
      (a, b) => (toDate(b.dateTime)?.getTime() || 0) - (toDate(a.dateTime)?.getTime() || 0)
    );

    const csv = buildBackupCsv(records);
    const fileName = `waybill-firebase-backup-${timestampForFileName(new Date())}.csv`;
    downloadTextFile(fileName, csv, "text/csv;charset=utf-8");
    showToast(`Downloaded ${records.length} records`);
  } catch (error) {
    console.error(error);
    showToast("Download failed");
  } finally {
    els.downloadCsv.querySelector("span").textContent = "Download CSV";
    els.downloadCsv.disabled = false;
  }
}

async function fetchAllRecords(collectionName) {
  const snapshot = await getDocs(collection(db, collectionName));
  return snapshot.docs.map((recordDoc) => ({
    documentId: recordDoc.id,
    recordType: collectionName,
    ...recordDoc.data()
  }));
}

function buildBackupCsv(records) {
  const headers = [
    "recordType",
    "waybillNumber",
    "dateTimeIso",
    "dateTimeLocal",
    "courierName",
    "companyName",
    "documentId"
  ];

  const rows = records.map((record) => {
    const date = toDate(record.dateTime);
    return [
      record.recordType,
      record.waybillNumber || "",
      date ? date.toISOString() : "",
      date ? formatDateTime(date) : "",
      record.courierName || "",
      record.companyName || "",
      record.documentId || ""
    ];
  });

  return [headers, ...rows].map((row) => row.map(csvCell).join(",")).join("\r\n");
}

function csvCell(value) {
  const text = String(value ?? "");
  if (/[",\r\n]/.test(text)) {
    return `"${text.replaceAll('"', '""')}"`;
  }
  return text;
}

function downloadTextFile(fileName, content, mimeType) {
  const blob = new Blob([content], { type: mimeType });
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = fileName;
  document.body.appendChild(link);
  link.click();
  link.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
}

function timestampForFileName(date) {
  const local = new Date(date.getTime() - date.getTimezoneOffset() * 60000);
  return local.toISOString().slice(0, 19).replaceAll(":", "-");
}

async function clearAllData() {
  if (!state.adminUnlocked || els.clearConfirm.value !== "CLEAR") return;
  els.clearData.disabled = true;
  els.clearData.querySelector("span").textContent = "Clearing";

  try {
    const [shipmentCount, returnCount] = await Promise.all([
      clearCollection("shipments"),
      clearCollection("returns")
    ]);
    els.clearConfirm.value = "";
    showToast(`Cleared ${shipmentCount + returnCount} records`);
    await refreshReport();
  } catch (error) {
    console.error(error);
    showToast("Clear failed");
  } finally {
    els.clearData.querySelector("span").textContent = "Clear Data";
    els.clearData.disabled = true;
  }
}

async function clearCollection(collectionName) {
  let deletedCount = 0;

  while (true) {
    const snapshot = await getDocs(query(collection(db, collectionName), limit(450)));
    if (snapshot.empty) break;

    const batch = writeBatch(db);
    snapshot.docs.forEach((recordDoc) => batch.delete(recordDoc.ref));
    await batch.commit();
    deletedCount += snapshot.size;

    if (snapshot.size < 450) break;
  }

  return deletedCount;
}

async function switchTab(tab) {
  applyTheme(tab);
  document.querySelectorAll(".nav-button").forEach((button) => {
    button.classList.toggle("is-active", button.dataset.tab === tab);
  });

  document.querySelectorAll(".tab-panel").forEach((panel) => {
    panel.classList.toggle("is-active", panel.id === `tab-${tab}`);
  });

  if (tab === "report") {
    refreshReport();
  } else {
    await stopAllScanners();
  }
}

function applyTheme(tab) {
  document.body.dataset.activeTab = tab;
  const themeColor = document.querySelector('meta[name="theme-color"]');
  if (themeColor && THEME_COLORS[tab]) {
    themeColor.content = THEME_COLORS[tab];
  }
}

function isModeTabActive(mode) {
  return document.querySelector(`#${MODES[mode].tabId}`).classList.contains("is-active");
}

function setScanStatus(mode, message, tone) {
  const target = document.querySelector(`#${MODES[mode].statusId}`);
  target.dataset.tone = tone || "idle";
  target.querySelector("strong").textContent = message;
}

function normalizeWaybill(value) {
  return String(value || "").trim().replace(/\s+/g, "").toUpperCase();
}

async function sha256Hex(value) {
  const encoded = new TextEncoder().encode(value);
  const hashBuffer = await crypto.subtle.digest("SHA-256", encoded);
  return [...new Uint8Array(hashBuffer)].map((byte) => byte.toString(16).padStart(2, "0")).join("");
}

function getDateBounds(dateValue) {
  const [year, month, day] = dateValue.split("-").map(Number);
  return {
    end: new Date(year, month - 1, day + 1, 0, 0, 0, 0),
    start: new Date(year, month - 1, day, 0, 0, 0, 0)
  };
}

function todayInputValue() {
  const now = new Date();
  const local = new Date(now.getTime() - now.getTimezoneOffset() * 60000);
  return local.toISOString().slice(0, 10);
}

function toDate(value) {
  if (!value) return null;
  if (typeof value.toDate === "function") return value.toDate();
  if (typeof value.seconds === "number") return new Date(value.seconds * 1000);
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? null : date;
}

function formatDateTime(date) {
  return new Intl.DateTimeFormat("en-MY", {
    dateStyle: "short",
    hour12: false,
    timeStyle: "medium"
  }).format(date);
}

function formatTime(date) {
  return new Intl.DateTimeFormat("en-MY", {
    hour: "2-digit",
    hour12: false,
    minute: "2-digit"
  }).format(date);
}

function openDialog(dialog) {
  if (dialog.showModal) {
    dialog.showModal();
  } else {
    dialog.setAttribute("open", "");
  }
}

function closeDialog(dialog) {
  if (dialog.open) {
    dialog.close();
  } else {
    dialog.removeAttribute("open");
  }
}

function showToast(message) {
  els.toast.textContent = message;
  els.toast.classList.add("is-visible");
  window.clearTimeout(showToast.timer);
  showToast.timer = window.setTimeout(() => {
    els.toast.classList.remove("is-visible");
  }, 2600);
}

function escapeHtml(value) {
  return String(value)
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#039;");
}

init();
