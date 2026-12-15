const SPREADSHEET_ID = ''; // Kosongkan agar otomatis dibuat di dalam folder Google Drive khusus
const NAMA_FOLDER_DRIVE = 'DB_Ujian_Kitab_Fathul_Qorib';
const NAMA_SPREADSHEET = 'Database_Ujian_Kitab_Fathul_Qorib';
const DEFAULT_PASSWORD_ADMIN = '123456';

// Jalankan fungsi ini 1x di editor Apps Script untuk memberi izin Drive & membuat folder + database
function setupAwal() {
  const folder = getOrCreateDriveFolder();
  const { ss } = initSheets();
  Logger.log('Folder Google Drive: ' + folder.getName() + ' -> ' + folder.getUrl());
  Logger.log('Spreadsheet Database: ' + ss.getName() + ' -> ' + ss.getUrl());
  Logger.log('Password Admin tersimpan di Script Properties (ADMIN_PASSWORD).');
}

function getOrCreateDriveFolder() {
  const props = PropertiesService.getScriptProperties();
  const savedFolderId = props.getProperty('DRIVE_FOLDER_ID');

  if (savedFolderId) {
    try {
      const folder = DriveApp.getFolderById(savedFolderId);
      if (!folder.isTrashed()) return folder;
    } catch (e) {}
  }

  const folders = DriveApp.getFoldersByName(NAMA_FOLDER_DRIVE);
  if (folders.hasNext()) {
    const existing = folders.next();
    props.setProperty('DRIVE_FOLDER_ID', existing.getId());
    return existing;
  }

  const newFolder = DriveApp.createFolder(NAMA_FOLDER_DRIVE);
  props.setProperty('DRIVE_FOLDER_ID', newFolder.getId());
  return newFolder;
}

function getDb() {
  const props = PropertiesService.getScriptProperties();
  const ssId = SPREADSHEET_ID || props.getProperty('SPREADSHEET_ID');

  if (ssId) {
    try {
      return SpreadsheetApp.openById(ssId);
    } catch (e) {}
  }

  const folder = getOrCreateDriveFolder();
  const active = SpreadsheetApp.getActiveSpreadsheet();
  if (active) {
    props.setProperty('SPREADSHEET_ID', active.getId());
    try {
      const file = DriveApp.getFileById(active.getId());
      const parents = file.getParents();
      let sudahDiFolder = false;
      while (parents.hasNext()) {
        if (parents.next().getId() === folder.getId()) {
          sudahDiFolder = true;
          break;
        }
      }
      if (!sudahDiFolder) file.moveTo(folder);
    } catch (e) {}
    return active;
  }

  const newSs = SpreadsheetApp.create(NAMA_SPREADSHEET);
  const ssFile = DriveApp.getFileById(newSs.getId());
  ssFile.moveTo(folder);
  props.setProperty('SPREADSHEET_ID', newSs.getId());
  return newSs;
}

function initSheets() {
  const ss = getDb();

  // 1. Sheet Santri
  let shSantri = ss.getSheetByName('Santri');
  if (!shSantri) {
    shSantri = ss.insertSheet('Santri');
    shSantri.appendRow(['Nama', 'Kelas', 'Foto', 'Ortu', 'Alamat', 'Hobi', 'Cita', 'Jenjang']);
    shSantri.getRange('A1:H1').setFontWeight('bold');
  }

  // 2. Sheet Soal
  let shSoal = ss.getSheetByName('Soal');
  if (!shSoal) {
    shSoal = ss.insertSheet('Soal');
    shSoal.appendRow(['Teks', 'Sumber', 'Pertanyaan', 'Jawaban', 'Jenjang']);
    shSoal.getRange('A1:E1').setFontWeight('bold');
  }

  // 3. Sheet Kitab (Kosong — hanya header, seluruh teks diinput manual)
  let shKitab = ss.getSheetByName('Kitab');
  if (!shKitab) {
    shKitab = ss.insertSheet('Kitab');
    shKitab.appendRow(['Kitab', 'Fashl', 'Urutan', 'Teks']);
    shKitab.getRange('A1:D1').setFontWeight('bold');
  }

  // Hapus Sheet1 bawaan jika 3 sheet utama sudah ada
  const defaultSheet = ss.getSheetByName('Sheet1');
  if (defaultSheet && ss.getSheets().length > 1) {
    try { ss.deleteSheet(defaultSheet); } catch (e) {}
  }

  // Simpan password default ke Script Properties Apps Script jika belum ada
  const props = PropertiesService.getScriptProperties();
  if (!props.getProperty('ADMIN_PASSWORD')) {
    props.setProperty('ADMIN_PASSWORD', DEFAULT_PASSWORD_ADMIN);
  }

  return { ss, shSantri, shSoal, shKitab };
}

function simpanFotoKeDrive(fotoInput, namaSantri) {
  if (!fotoInput) return '';
  if (!String(fotoInput).startsWith('data:image')) {
    return String(fotoInput);
  }

  const match = String(fotoInput).match(/^data:(image\/[a-zA-Z0-9.+-]+);base64,(.+)$/);
  if (!match) return '';

  const mimeType = match[1];
  const ext = mimeType.includes('png') ? 'png' : 'jpg';
  const bytes = Utilities.base64Decode(match[2]);
  const safeName = String(namaSantri || 'santri').replace(/[^a-zA-Z0-9_-]/g, '_');
  const fileName = 'foto_' + safeName + '_' + Date.now() + '.' + ext;

  const folder = getOrCreateDriveFolder();
  const blob = Utilities.newBlob(bytes, mimeType, fileName);
  const file = folder.createFile(blob);
  file.setSharing(DriveApp.Access.ANYONE_WITH_LINK, DriveApp.Permission.VIEW);

  return 'https://lh3.googleusercontent.com/d/' + file.getId() + '=s600';
}

function hapusFotoDriveLama(fotoUrl) {
  if (!fotoUrl || typeof fotoUrl !== 'string') return;
  const match = fotoUrl.match(/\/d\/([a-zA-Z0-9_-]+)/);
  if (match && match[1]) {
    try {
      DriveApp.getFileById(match[1]).setTrashed(true);
    } catch (e) {}
  }
}

function jsonResponse(obj) {
  return ContentService
    .createTextOutput(JSON.stringify(obj))
    .setMimeType(ContentService.MimeType.JSON);
}

function doGet(e) {
  try {
    const action = (e && e.parameter && e.parameter.action) ? e.parameter.action : 'getData';

    if (action === 'getCommand') {
      const raw = PropertiesService.getScriptProperties().getProperty('LIVE_COMMAND');
      const command = raw ? JSON.parse(raw) : null;
      return jsonResponse({ success: true, command });
    }

    const { shSantri, shSoal, shKitab } = initSheets();

    const santriRows = shSantri.getDataRange().getValues();
    const santri = [];
    for (let i = 1; i < santriRows.length; i++) {
      const r = santriRows[i];
      if (!r[0]) continue;
      santri.push({
        nama: String(r[0] || ''),
        kelas: String(r[1] || ''),
        foto: String(r[2] || ''),
        ortu: String(r[3] || ''),
        alamat: String(r[4] || ''),
        hobi: String(r[5] || ''),
        cita: String(r[6] || ''),
        jenjang: String(r[7] || 'Ibtidaiyah')
      });
    }

    const soalRows = shSoal.getDataRange().getValues();
    const soal = [];
    for (let i = 1; i < soalRows.length; i++) {
      const r = soalRows[i];
      if (!r[0]) continue;
      soal.push({
        teks: String(r[0] || ''),
        sumber: String(r[1] || ''),
        pertanyaan: String(r[2] || ''),
        jawaban: String(r[3] || ''),
        jenjang: String(r[4] || 'Semua')
      });
    }

    const kitabRows = shKitab.getDataRange().getValues();
    const kitab = [];
    for (let i = 1; i < kitabRows.length; i++) {
      const r = kitabRows[i];
      if (!r[0] && !r[3]) continue;
      kitab.push({
        kitab: String(r[0] || 'Umum'),
        fashl: String(r[1] || 'Umum'),
        urutan: Number(r[2]) || i,
        teks: String(r[3] || '')
      });
    }

    return jsonResponse({ success: true, santri, soal, kitab });
  } catch (err) {
    return jsonResponse({ success: false, error: err.toString() });
  }
}

function doPost(e) {
  try {
    const payload = JSON.parse(e.postData.contents);
    const action = payload.action;
    const props = PropertiesService.getScriptProperties();

    // 1. Perintah Real-time Layar Proyektor
    if (action === 'setCommand') {
      props.setProperty('LIVE_COMMAND', JSON.stringify(payload.command));
      return jsonResponse({ success: true });
    }

    // 2. Autentikasi & Ganti Password di Script Properties Apps Script
    if (action === 'verifyPassword') {
      initSheets();
      const savedPass = props.getProperty('ADMIN_PASSWORD') || DEFAULT_PASSWORD_ADMIN;
      if (String(payload.password || '') === savedPass) {
        return jsonResponse({ success: true });
      }
      return jsonResponse({ success: false, error: 'Password admin salah!' });
    }

    if (action === 'changePassword') {
      initSheets();
      const savedPass = props.getProperty('ADMIN_PASSWORD') || DEFAULT_PASSWORD_ADMIN;
      if (String(payload.oldPassword || '') !== savedPass) {
        return jsonResponse({ success: false, error: 'Password lama tidak sesuai!' });
      }
      props.setProperty('ADMIN_PASSWORD', String(payload.newPassword));
      return jsonResponse({ success: true });
    }

    const { shSantri, shSoal, shKitab } = initSheets();

    // 3. CRUD Santri (Foto disimpan ke Folder Google Drive Khusus)
    if (action === 'addSantri') {
      const fotoUrl = simpanFotoKeDrive(payload.foto, payload.nama);
      shSantri.appendRow([
        payload.nama || '',
        payload.kelas || '',
        fotoUrl,
        payload.ortu || '',
        payload.alamat || '',
        payload.hobi || '',
        payload.cita || '',
        payload.jenjang || 'Ibtidaiyah'
      ]);
      return jsonResponse({ success: true });
    }

    if (action === 'updateSantri') {
      const rowNum = Number(payload.id) + 2;
      const oldFoto = String(shSantri.getRange(rowNum, 3).getValue() || '');
      let fotoFinal = payload.foto || '';

      if (String(fotoFinal).startsWith('data:image')) {
        fotoFinal = simpanFotoKeDrive(fotoFinal, payload.nama);
        if (oldFoto && oldFoto !== fotoFinal) hapusFotoDriveLama(oldFoto);
      } else if (!fotoFinal && oldFoto) {
        hapusFotoDriveLama(oldFoto);
      }

      shSantri.getRange(rowNum, 1, 1, 8).setValues([[
        payload.nama || '',
        payload.kelas || '',
        fotoFinal,
        payload.ortu || '',
        payload.alamat || '',
        payload.hobi || '',
        payload.cita || '',
        payload.jenjang || 'Ibtidaiyah'
      ]]);
      return jsonResponse({ success: true });
    }

    if (action === 'deleteSantri') {
      const rowNum = Number(payload.id) + 2;
      const oldFoto = String(shSantri.getRange(rowNum, 3).getValue() || '');
      hapusFotoDriveLama(oldFoto);
      shSantri.deleteRow(rowNum);
      return jsonResponse({ success: true });
    }

    if (action === 'deleteBulkSantri') {
      const ids = (payload.ids || []).map(Number).sort((a, b) => b - a);
      ids.forEach(idx => {
        const rowNum = idx + 2;
        const oldFoto = String(shSantri.getRange(rowNum, 3).getValue() || '');
        hapusFotoDriveLama(oldFoto);
        shSantri.deleteRow(rowNum);
      });
      return jsonResponse({ success: true });
    }

    // 4. CRUD Soal
    if (action === 'addSoal') {
      shSoal.appendRow([
        payload.teks || '',
        payload.sumber || '',
        payload.pertanyaan || '',
        payload.jawaban || '',
        payload.jenjang || 'Semua'
      ]);
      return jsonResponse({ success: true });
    }

    if (action === 'updateSoal') {
      const rowNum = Number(payload.id) + 2;
      shSoal.getRange(rowNum, 1, 1, 5).setValues([[
        payload.teks || '',
        payload.sumber || '',
        payload.pertanyaan || '',
        payload.jawaban || '',
        payload.jenjang || 'Semua'
      ]]);
      return jsonResponse({ success: true });
    }

    if (action === 'deleteSoal') {
      shSoal.deleteRow(Number(payload.id) + 2);
      return jsonResponse({ success: true });
    }

    if (action === 'deleteBulkSoal') {
      const ids = (payload.ids || []).map(Number).sort((a, b) => b - a);
      ids.forEach(idx => shSoal.deleteRow(idx + 2));
      return jsonResponse({ success: true });
    }

    // 5. CRUD Maqra' Kitab (Input Manual)
    if (action === 'addKitab') {
      shKitab.appendRow([
        payload.kitab || '',
        payload.fashl || '',
        Number(payload.urutan) || 1,
        payload.teks || ''
      ]);
      return jsonResponse({ success: true });
    }

    if (action === 'updateKitab') {
      const rowNum = Number(payload.id) + 2;
      shKitab.getRange(rowNum, 1, 1, 4).setValues([[
        payload.kitab || '',
        payload.fashl || '',
        Number(payload.urutan) || 1,
        payload.teks || ''
      ]]);
      return jsonResponse({ success: true });
    }

    if (action === 'deleteKitab') {
      shKitab.deleteRow(Number(payload.id) + 2);
      return jsonResponse({ success: true });
    }

    return jsonResponse({ success: false, error: 'Aksi tidak dikenali: ' + action });
  } catch (err) {
    return jsonResponse({ success: false, error: err.toString() });
  }
}