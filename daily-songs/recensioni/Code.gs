/**
 * DAILY SONGS - RECENSIONI
 * Backend indipendente dal gestionale ordini.
 *
 * INSTALLAZIONE:
 * 1. Crea un progetto Apps Script autonomo.
 * 2. Incolla questo file in Code.gs.
 * 3. Esegui setupReviews() una sola volta e autorizza Google.
 * 4. Copia l'URL del foglio creato e conserva l'ID nello script.
 * 5. Distribuisci come Web App: esegui come Me, accesso Chiunque.
 *
 * La funzione setupReviews() crea automaticamente il foglio e salva
 * il relativo ID nelle proprietà dello script.
 */

const REVIEWS_SHEET_NAME = 'Recensioni';
const REVIEWS_HEADERS = [
  'Data ricezione',
  'Nome',
  'Valutazione',
  'Titolo',
  'Recensione',
  'Stato',
  'Data approvazione'
];

/**
 * Eseguire manualmente una sola volta dall'editor Apps Script.
 * Crea il foglio Google e memorizza l'ID nelle proprietà del progetto.
 */
function setupReviews() {
  const properties = PropertiesService.getScriptProperties();
  let spreadsheetId = properties.getProperty('REVIEWS_SPREADSHEET_ID');
  let spreadsheet;

  if (spreadsheetId) {
    spreadsheet = SpreadsheetApp.openById(spreadsheetId);
  } else {
    spreadsheet = SpreadsheetApp.create('Daily Songs - Recensioni');
    properties.setProperty('REVIEWS_SPREADSHEET_ID', spreadsheet.getId());
  }

  let sheet = spreadsheet.getSheetByName(REVIEWS_SHEET_NAME);
  if (!sheet) sheet = spreadsheet.getSheets()[0].setName(REVIEWS_SHEET_NAME);

  if (sheet.getLastRow() === 0) {
    sheet.getRange(1, 1, 1, REVIEWS_HEADERS.length).setValues([REVIEWS_HEADERS]);
    sheet.setFrozenRows(1);
    sheet.getRange(1, 1, 1, REVIEWS_HEADERS.length)
      .setFontWeight('bold')
      .setBackground('#ead7bd')
      .setFontColor('#34251c');
    sheet.setColumnWidth(1, 155);
    sheet.setColumnWidth(2, 150);
    sheet.setColumnWidth(3, 100);
    sheet.setColumnWidth(4, 240);
    sheet.setColumnWidth(5, 460);
    sheet.setColumnWidth(6, 145);
    sheet.setColumnWidth(7, 165);
    sheet.getRange('E:E').setWrap(true);
    sheet.getRange('A:A').setNumberFormat('dd/MM/yyyy HH:mm');
    sheet.getRange('G:G').setNumberFormat('dd/MM/yyyy HH:mm');
    const statusRule = SpreadsheetApp.newDataValidation()
      .requireValueInList(['In attesa', 'Approvata', 'Rifiutata'], true)
      .setAllowInvalid(false)
      .build();
    sheet.getRange('F2:F').setDataValidation(statusRule);
  }

  Logger.log('Foglio recensioni: ' + spreadsheet.getUrl());
  return spreadsheet.getUrl();
}

/**
 * Endpoint pubblico: restituisce solo recensioni approvate.
 * Uso: /exec?action=list&callback=nomeCallback
 */
function doGet(e) {
  const action = e && e.parameter ? e.parameter.action : '';
  if (action !== 'list') {
    return jsonOutput_({ ok: true, service: 'Daily Songs Reviews' });
  }

  const callback = String(e.parameter.callback || '');
  if (!/^[a-zA-Z_$][0-9a-zA-Z_$\.]{0,80}$/.test(callback)) {
    return ContentService.createTextOutput('/* callback non valido */')
      .setMimeType(ContentService.MimeType.JAVASCRIPT);
  }

  const sheet = getReviewsSheet_();
  const values = sheet.getDataRange().getValues();
  const reviews = [];

  for (let i = 1; i < values.length; i++) {
    const row = values[i];
    if (String(row[5]).trim() !== 'Approvata') continue;
    reviews.push({
      name: String(row[1] || ''),
      rating: Number(row[2]) || 0,
      title: String(row[3] || ''),
      review: String(row[4] || ''),
      date: row[6] instanceof Date
        ? Utilities.formatDate(row[6], Session.getScriptTimeZone(), 'dd/MM/yyyy')
        : ''
    });
  }

  reviews.reverse();
  const payload = JSON.stringify({ ok: true, reviews: reviews });
  return ContentService.createTextOutput(callback + '(' + payload + ');')
    .setMimeType(ContentService.MimeType.JAVASCRIPT);
}

/**
 * Riceve le nuove recensioni e le salva con stato "In attesa".
 * Il campo website è un honeypot antispam.
 */
function doPost(e) {
  try {
    const raw = e && e.postData ? e.postData.contents : '';
    const data = raw ? JSON.parse(raw) : (e && e.parameter ? e.parameter : {});

    // Campo nascosto: se compilato, si tratta probabilmente di spam.
    if (String(data.website || '').trim()) {
      return jsonOutput_({ ok: true });
    }

    const name = cleanText_(data.name, 60);
    const rating = Number(data.rating);
    const title = cleanText_(data.title, 80);
    const review = cleanText_(data.review, 1200);
    const consent = data.privacyConsent === true || String(data.privacyConsent) === 'true';

    if (!name || !title || !review || !Number.isInteger(rating) ||
        rating < 1 || rating > 5 || !consent) {
      return jsonOutput_({ ok: false, error: 'Dati mancanti o non validi.' });
    }

    const lock = LockService.getScriptLock();
    lock.waitLock(10000);
    try {
      const sheet = getReviewsSheet_();
      sheet.appendRow([new Date(), name, rating, title, review, 'In attesa', '']);
    } finally {
      lock.releaseLock();
    }

    return jsonOutput_({ ok: true, message: 'Recensione ricevuta.' });
  } catch (error) {
    console.error(error);
    return jsonOutput_({ ok: false, error: 'Impossibile salvare la recensione.' });
  }
}

function getReviewsSheet_() {
  const id = PropertiesService.getScriptProperties().getProperty('REVIEWS_SPREADSHEET_ID');
  if (!id) throw new Error('Archivio non configurato: eseguire setupReviews().');
  const spreadsheet = SpreadsheetApp.openById(id);
  const sheet = spreadsheet.getSheetByName(REVIEWS_SHEET_NAME);
  if (!sheet) throw new Error('Foglio Recensioni non trovato.');
  return sheet;
}

function cleanText_(value, maxLength) {
  return String(value == null ? '' : value)
    .replace(/[\u0000-\u001F\u007F]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, maxLength);
}

function jsonOutput_(data) {
  return ContentService.createTextOutput(JSON.stringify(data))
    .setMimeType(ContentService.MimeType.JSON);
}
