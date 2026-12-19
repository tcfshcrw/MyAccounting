/**
 * MyAccounting · Google Apps Script Web App Backend
 *
 * 設定步驟：
 * 1. 開啟你的 Google 試算表 → 擴充功能 → Apps Script。
 * 2. 將此檔案內容完整貼上至 Code.gs 並儲存。
 * 3. 左側「專案設定（齒輪圖示）」→「指令碼屬性」→ 新增屬性：
 *    - 屬性名稱：ACCESS_KEY
 *    - 值：自訂一組高強度密碼（例如 16 碼以上英數）
 * 4. 右上角「部署」→「新增部署作業」→ 類型選「網頁應用程式」：
 *    - 執行身分：我（Me）
 *    - 誰可以存取：所有人（Anyone）
 * 5. 完成授權後複製產生的 Web App 網址（.../exec），
 *    貼到 MyAccounting PWA「設定 → Apps Script 模式」並輸入相同的 ACCESS_KEY。
 *
 * 安全提示：請勿將產生的 Web App 網址或 ACCESS_KEY 提交至公開 GitHub Repo。
 */

function getConfiguredKey_() {
  return PropertiesService.getScriptProperties().getProperty('ACCESS_KEY') || '';
}

function getSpreadsheet_() {
  var customId = PropertiesService.getScriptProperties().getProperty('SPREADSHEET_ID');
  if (customId) {
    return SpreadsheetApp.openById(customId);
  }
  return SpreadsheetApp.getActiveSpreadsheet();
}

function jsonResponse_(payload) {
  return ContentService.createTextOutput(JSON.stringify(payload)).setMimeType(
    ContentService.MimeType.JSON
  );
}

function verifyKey_(providedKey) {
  var expected = getConfiguredKey_();
  if (!expected) {
    throw new Error('尚未在 Apps Script 指令碼屬性中設定 ACCESS_KEY');
  }
  if (!providedKey || String(providedKey) !== String(expected)) {
    throw new Error('存取密碼（ACCESS_KEY）不正確');
  }
}

function handleMeta_() {
  var ss = getSpreadsheet_();
  var sheets = ss.getSheets().map(function (s) {
    return {
      sheetId: s.getSheetId(),
      title: s.getName(),
    };
  });
  return {
    ok: true,
    title: ss.getName(),
    sheets: sheets,
  };
}

function handleSheetRead_(sheetTitle) {
  if (!sheetTitle) {
    throw new Error('缺少工作表名稱（sheet）');
  }
  var ss = getSpreadsheet_();
  var sheet = ss.getSheetByName(sheetTitle);
  if (!sheet) {
    throw new Error('找不到工作表：' + sheetTitle);
  }
  var range = sheet.getRange('A1:AF66');
  var rawValues = range.getValues();
  var rawFormulas = range.getFormulas();
  var displayValues = range.getDisplayValues();

  var values = [];
  var formulas = [];
  for (var r = 0; r < rawValues.length; r++) {
    var vRow = [];
    var fRow = [];
    for (var c = 0; c < rawValues[r].length; c++) {
      var v = rawValues[r][c];
      if (v instanceof Date) {
        vRow.push(displayValues[r][c]);
      } else {
        vRow.push(v);
      }
      var f = rawFormulas[r][c];
      if (f) {
        fRow.push(f);
      } else if (typeof v === 'number') {
        fRow.push(String(v));
      } else {
        fRow.push('');
      }
    }
    values.push(vRow);
    formulas.push(fRow);
  }

  return {
    ok: true,
    values: values,
    formulas: formulas,
  };
}

function handleUpdateCell_(body) {
  var sheetTitle = body.sheet;
  var row = Number(body.row); // 1-based
  var col = Number(body.col); // 1-based
  var value = body.value;

  if (!sheetTitle || !row || !col || row < 1 || col < 1) {
    throw new Error('更新儲存格參數不正確');
  }
  var ss = getSpreadsheet_();
  var sheet = ss.getSheetByName(sheetTitle);
  if (!sheet) {
    throw new Error('找不到工作表：' + sheetTitle);
  }
  sheet.getRange(row, col).setValue(value);
  SpreadsheetApp.flush();
  return {
    ok: true,
  };
}

function doGet(e) {
  try {
    var params = (e && e.parameter) || {};
    verifyKey_(params.key);

    var action = params.action || 'meta';
    if (action === 'meta') {
      return jsonResponse_(handleMeta_());
    }
    if (action === 'sheet') {
      return jsonResponse_(handleSheetRead_(params.sheet));
    }
    return jsonResponse_({ ok: false, error: '不支援的操作：' + action });
  } catch (err) {
    return jsonResponse_({ ok: false, error: err && err.message ? err.message : String(err) });
  }
}

function doPost(e) {
  try {
    var raw = e && e.postData && e.postData.contents ? e.postData.contents : '{}';
    var body = JSON.parse(raw);
    verifyKey_(body.key);

    var action = body.action || '';
    if (action === 'updateCell') {
      return jsonResponse_(handleUpdateCell_(body));
    }
    if (action === 'meta') {
      return jsonResponse_(handleMeta_());
    }
    if (action === 'sheet') {
      return jsonResponse_(handleSheetRead_(body.sheet));
    }
    return jsonResponse_({ ok: false, error: '不支援的操作：' + action });
  } catch (err) {
    return jsonResponse_({ ok: false, error: err && err.message ? err.message : String(err) });
  }
}
