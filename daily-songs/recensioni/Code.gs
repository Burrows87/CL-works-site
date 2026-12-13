/**
 * DAILY SONGS - RECENSIONI ANONIME
 * Backend indipendente dal gestionale ordini.
 * Dopo l'aggiornamento: esegui setupReviews() e pubblica una nuova versione Web App.
 */
const REVIEWS_SHEET_NAME = 'Recensioni';
const REVIEWS_HEADERS = ['Data ricezione', 'Valutazione', 'Commento', 'Stato', 'Data approvazione'];

function setupReviews() {
  const props = PropertiesService.getScriptProperties();
  let id = props.getProperty('REVIEWS_SPREADSHEET_ID');
  let ss = id ? SpreadsheetApp.openById(id) : SpreadsheetApp.create('Daily Songs - Recensioni');
  if (!id) props.setProperty('REVIEWS_SPREADSHEET_ID', ss.getId());
  let sheet = ss.getSheetByName(REVIEWS_SHEET_NAME);
  if (!sheet) sheet = ss.getSheets()[0].setName(REVIEWS_SHEET_NAME);

  // Migra il vecchio schema (nome/titolo) mantenendo valutazione, commento e stato.
  if (sheet.getLastRow() > 0) {
    const headers = sheet.getRange(1, 1, 1, Math.max(sheet.getLastColumn(), 1)).getValues()[0];
    if (headers.indexOf('Nome') !== -1) {
      const old = sheet.getLastRow() > 1 ? sheet.getRange(2, 1, sheet.getLastRow() - 1, 7).getValues() : [];
      const rows = old.map(row => [row[0], row[2], [String(row[3] || '').trim(), String(row[4] || '').trim()].filter(Boolean).join(' — '), row[5] || 'In attesa', row[6] || '']);
      sheet.clearContents();
      sheet.getRange(1, 1, 1, REVIEWS_HEADERS.length).setValues([REVIEWS_HEADERS]);
      if (rows.length) sheet.getRange(2, 1, rows.length, REVIEWS_HEADERS.length).setValues(rows);
    } else {
      sheet.getRange(1, 1, 1, REVIEWS_HEADERS.length).setValues([REVIEWS_HEADERS]);
    }
  } else {
    sheet.getRange(1, 1, 1, REVIEWS_HEADERS.length).setValues([REVIEWS_HEADERS]);
  }

  sheet.setFrozenRows(1);
  sheet.getRange(1, 1, 1, 5).setFontWeight('bold').setBackground('#ead7bd').setFontColor('#34251c');
  sheet.setColumnWidth(1, 155);
  sheet.setColumnWidth(2, 100);
  sheet.setColumnWidth(3, 500);
  sheet.setColumnWidth(4, 145);
  sheet.setColumnWidth(5, 165);
  sheet.getRange('C:C').setWrap(true);
  sheet.getRange('A:A').setNumberFormat('dd/MM/yyyy HH:mm');
  sheet.getRange('E:E').setNumberFormat('dd/MM/yyyy HH:mm');
  const rule = SpreadsheetApp.newDataValidation().requireValueInList(['In attesa', 'Approvata', 'Rifiutata'], true).setAllowInvalid(false).build();
  sheet.getRange('D2:D').setDataValidation(rule);
  Logger.log('Foglio recensioni: ' + ss.getUrl());
  return ss.getUrl();
}

function doGet(e) {
  if (!e || !e.parameter || e.parameter.action !== 'list') return jsonOutput_({ok:true, service:'Daily Songs Reviews'});
  const callback = String(e.parameter.callback || '');
  if (!/^[a-zA-Z_$][0-9a-zA-Z_$\\.]{0,80}$/.test(callback)) return ContentService.createTextOutput('/* callback non valido */').setMimeType(ContentService.MimeType.JAVASCRIPT);
  const values = getReviewsSheet_().getDataRange().getValues();
  const reviews = [];
  for (let i = 1; i < values.length; i++) {
    const row = values[i];
    if (String(row[3]).trim() !== 'Approvata') continue;
    reviews.push({
      rating: Number(row[1]),
      review: String(row[2] || ''),
      date: row[4] instanceof Date ? Utilities.formatDate(row[4], Session.getScriptTimeZone(), 'dd/MM/yyyy') : ''
    });
  }
  reviews.reverse();
  return ContentService.createTextOutput(callback + '(' + JSON.stringify({ok:true, reviews:reviews}) + ');').setMimeType(ContentService.MimeType.JAVASCRIPT);
}

function doPost(e) {
  try {
    const raw = e && e.postData ? e.postData.contents : '';
    const data = raw ? JSON.parse(raw) : (e && e.parameter ? e.parameter : {});
    if (String(data.website || '').trim()) return jsonOutput_({ok:true});
    const rating = Number(data.rating);
    const review = cleanText_(data.review, 1200);
    const consent = data.publicationConsent === true || String(data.publicationConsent) === 'true';
    if (!Number.isInteger(rating) || rating < 0 || rating > 5 || !review || !consent) return jsonOutput_({ok:false, error:'Dati mancanti o non validi.'});
    const lock = LockService.getScriptLock();
    lock.waitLock(10000);
    let sheet;
    let rowNumber;
    try {
      sheet = getReviewsSheet_();
      sheet.appendRow([new Date(), rating, review, 'In attesa', '']);
      rowNumber = sheet.getLastRow();
    } finally {
      lock.releaseLock();
    }
    try {
      notifyNewReview_(rating, review, rowNumber);
    } catch (mailError) {
      console.error('Recensione salvata, ma notifica email non inviata: ' + mailError);
    }
    return jsonOutput_({ok:true, message:'Recensione ricevuta.'});
  } catch (error) {
    console.error(error);
    return jsonOutput_({ok:false, error:'Impossibile salvare la recensione.'});
  }
}

function notifyNewReview_(rating, review, rowNumber) {
  const sheet = getReviewsSheet_();
  const spreadsheetUrl = sheet.getParent().getUrl();
  const stars = rating === 0 ? '0 stelle' : rating + '/5 stelle';
  const subject = 'Daily Songs - Nuova recensione da moderare';
  const body = [
    'È stata inviata una nuova recensione su Daily Songs.',
    '',
    'Valutazione: ' + stars,
    'Commento:',
    review,
    '',
    'Stato: In attesa',
    'Riga nel foglio: ' + rowNumber,
    '',
    'Apri Google Sheets per approvare o rifiutare la recensione:',
    spreadsheetUrl
  ].join('\\n');
  MailApp.sendEmail('dailysongs@clworks.it', subject, body);
}

// Eseguire manualmente una sola volta per autorizzare l'invio delle notifiche email.
function authorizeReviewsEmail() {
  MailApp.getRemainingDailyQuota();
}

function getReviewsSheet_() {
  const id = PropertiesService.getScriptProperties().getProperty('REVIEWS_SPREADSHEET_ID');
  if (!id) throw new Error('Archivio non configurato: eseguire setupReviews().');
  const sheet = SpreadsheetApp.openById(id).getSheetByName(REVIEWS_SHEET_NAME);
  if (!sheet) throw new Error('Foglio Recensioni non trovato.');
  return sheet;
}
function cleanText_(value, max) {
  return String(value == null ? '' : value).replace(/[\u0000-\u001F\u007F]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, max);
}
function jsonOutput_(data) {
  return ContentService.createTextOutput(JSON.stringify(data)).setMimeType(ContentService.MimeType.JSON);
}