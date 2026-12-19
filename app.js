(() => {
  'use strict';

  const APP_VERSION = '2026.51.6';
  const CONFIG_KEY = 'myaccounting_config_v1';
  const TOKEN_KEY = 'myaccounting_token_v1';
  const CACHE_KEY = 'myaccounting_cache_v1';
  const AUTH_HINT_KEY = 'myaccounting_authed_hint_v1';
  const GIS_SCRIPT_URL = 'https://accounts.google.com/gsi/client';
  const SHEETS_SCOPE = 'https://www.googleapis.com/auth/spreadsheets';
  const SHEETS_API_BASE = 'https://sheets.googleapis.com/v4/spreadsheets';
  const PRESET_AMOUNTS = [50, 100, 150, 200, 300, 500, 1000];
  const WEEKDAY_NAMES = ['日', '一', '二', '三', '四', '五', '六'];
  const MONTH_MAP = {
    JAN: 1, FEB: 2, MAR: 3, APR: 4, MAY: 5, JUN: 6,
    JUNE: 6, JUL: 7, AUG: 8, SEP: 9, OCT: 10, NOV: 11, DEC: 12,
  };

  // --- Utilities ---
  function escapeHtml(str) {
    return String(str)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  }

  function formatTWD(val) {
    if (val === null || val === undefined || Number.isNaN(val)) return '—';
    return `$${Math.round(val).toLocaleString('zh-TW')}`;
  }

  function extractSpreadsheetId(input) {
    const trimmed = String(input || '').trim();
    if (!trimmed) return '';
    const match = trimmed.match(/\/spreadsheets\/d\/([a-zA-Z0-9-_]+)/);
    return match && match[1] ? match[1] : trimmed;
  }

  function colIndexToLetter(colIndexZeroBased) {
    let n = colIndexZeroBased + 1;
    let res = '';
    while (n > 0) {
      const rem = (n - 1) % 26;
      res = String.fromCharCode(65 + rem) + res;
      n = Math.floor((n - 1) / 26);
    }
    return res;
  }

  function isMonthlySheet(title) {
    return /^\d{4}_[A-Z]{3,4}$/i.test(String(title || '').trim());
  }

  function parseSheetYearMonth(title) {
    const match = String(title || '').trim().match(/^(\d{4})_([A-Z]{3,4})$/i);
    if (!match) return null;
    const year = Number(match[1]);
    const month = MONTH_MAP[match[2].toUpperCase()];
    if (!month) return null;
    return { year, month };
  }

  function findCurrentMonthSheet(sheets, now = new Date()) {
    const targetYear = now.getFullYear();
    const targetMonth = now.getMonth() + 1;
    return (
      sheets.find((s) => {
        const ym = parseSheetYearMonth(s.title);
        return ym && ym.year === targetYear && ym.month === targetMonth;
      }) || null
    );
  }

  // --- Storage ---
  function loadConfig() {
    try {
      const raw = localStorage.getItem(CONFIG_KEY);
      if (!raw) {
        return {
          authMode: 'gas',
          spreadsheetId: '',
          clientId: '',
          gasUrl: '',
          gasKey: '',
          demoMode: false,
        };
      }
      const parsed = JSON.parse(raw);
      const gasUrl = typeof parsed.gasUrl === 'string' ? parsed.gasUrl : '';
      const gasKey = typeof parsed.gasKey === 'string' ? parsed.gasKey : '';
      const spreadsheetId = typeof parsed.spreadsheetId === 'string' ? parsed.spreadsheetId : '';
      const clientId = typeof parsed.clientId === 'string' ? parsed.clientId : '';
      let authMode = parsed.authMode === 'gas' || parsed.authMode === 'oauth' ? parsed.authMode : '';
      if (!authMode) {
        authMode = gasUrl ? 'gas' : spreadsheetId || clientId ? 'oauth' : 'gas';
      }
      return {
        authMode,
        spreadsheetId,
        clientId,
        gasUrl,
        gasKey,
        demoMode: Boolean(parsed.demoMode),
      };
    } catch {
      return {
        authMode: 'gas',
        spreadsheetId: '',
        clientId: '',
        gasUrl: '',
        gasKey: '',
        demoMode: false,
      };
    }
  }

  function saveConfig(cfg) {
    localStorage.setItem(CONFIG_KEY, JSON.stringify(cfg));
  }

  function loadStoredToken() {
    try {
      const raw = localStorage.getItem(TOKEN_KEY);
      if (!raw) return null;
      const parsed = JSON.parse(raw);
      if (!parsed.accessToken || Date.now() >= parsed.expiresAt - 60000) {
        localStorage.removeItem(TOKEN_KEY);
        return null;
      }
      return parsed.accessToken;
    } catch {
      return null;
    }
  }

  function saveStoredToken(accessToken, expiresInSeconds) {
    localStorage.setItem(
      TOKEN_KEY,
      JSON.stringify({
        accessToken,
        expiresAt: Date.now() + expiresInSeconds * 1000,
      })
    );
    localStorage.setItem(AUTH_HINT_KEY, '1');
  }

  function clearStoredToken() {
    localStorage.removeItem(TOKEN_KEY);
  }

  function saveDataCache(payload) {
    try {
      localStorage.setItem(
        CACHE_KEY,
        JSON.stringify({
          ...payload,
          cachedAt: Date.now(),
        })
      );
    } catch {
      // ignore quota errors
    }
  }

  function loadDataCache(expectedSpreadsheetId) {
    try {
      const raw = localStorage.getItem(CACHE_KEY);
      if (!raw) return null;
      const parsed = JSON.parse(raw);
      if (!parsed || !parsed.parsedData) return null;
      if (expectedSpreadsheetId && parsed.spreadsheetId !== expectedSpreadsheetId) return null;
      return parsed;
    } catch {
      return null;
    }
  }

  function clearDataCache() {
    localStorage.removeItem(CACHE_KEY);
  }

  function hasAuthedBefore() {
    return localStorage.getItem(AUTH_HINT_KEY) === '1';
  }

  function clearAllLocalData() {
    localStorage.removeItem(CONFIG_KEY);
    localStorage.removeItem(TOKEN_KEY);
    localStorage.removeItem(CACHE_KEY);
    localStorage.removeItem(AUTH_HINT_KEY);
  }

  // --- Google OAuth (GIS) ---
  let gisLoadPromise = null;
  function loadGisScript() {
    if (window.google?.accounts?.oauth2) return Promise.resolve();
    if (gisLoadPromise) return gisLoadPromise;

    gisLoadPromise = new Promise((resolve, reject) => {
      const script = document.createElement('script');
      script.src = GIS_SCRIPT_URL;
      script.async = true;
      script.defer = true;
      script.onload = () => resolve();
      script.onerror = () => {
        gisLoadPromise = null;
        reject(new Error('無法載入 Google 登入服務（請檢查網路連線）'));
      };
      document.head.appendChild(script);
    });
    return gisLoadPromise;
  }

  async function requestGoogleAccessToken(clientId, prompt = '') {
    const trimmed = String(clientId || '').trim();
    if (!trimmed) throw new Error('請先在「設定」中填入 Google OAuth Client ID');
    await loadGisScript();
    if (!window.google?.accounts?.oauth2) {
      throw new Error('Google OAuth 模組初始化失敗');
    }
    return new Promise((resolve, reject) => {
      const tokenClient = window.google.accounts.oauth2.initTokenClient({
        client_id: trimmed,
        scope: SHEETS_SCOPE,
        callback: (res) => {
          if (res.error) {
            reject(new Error(res.error_description || `Google 授權失敗：${res.error}`));
            return;
          }
          if (!res.access_token) {
            reject(new Error('未取得 Access Token'));
            return;
          }
          saveStoredToken(res.access_token, res.expires_in || 3600);
          resolve(res.access_token);
        },
        error_callback: (err) => {
          reject(new Error(err.message || `Google 授權視窗錯誤 (${err.type})`));
        },
      });
      tokenClient.requestAccessToken({ prompt });
    });
  }

  function logoutGoogle(token) {
    clearStoredToken();
    if (token && window.google?.accounts?.oauth2) {
      try {
        window.google.accounts.oauth2.revoke(token, () => {});
      } catch {
        // ignore
      }
    }
  }

  // --- Google Sheets REST API v4 ---
  class SheetsApiError extends Error {
    constructor(status, message) {
      super(message);
      this.status = status;
    }
  }

  async function throwApiError(res) {
    const text = await res.text();
    if (res.status === 401) throw new SheetsApiError(401, 'Google 登入已過期，請重新登入');
    if (res.status === 403) {
      throw new SheetsApiError(403, '沒有存取此試算表的權限（請確認登入帳號有編輯權限）');
    }
    if (res.status === 404) {
      throw new SheetsApiError(404, '找不到指定的試算表，請檢查 Spreadsheet ID 是否正確');
    }
    let detail = text;
    try {
      const parsed = JSON.parse(text);
      detail = parsed?.error?.message || text;
    } catch {
      // keep text
    }
    throw new SheetsApiError(res.status, `Google Sheets API 錯誤 (${res.status}): ${detail}`);
  }

  async function fetchSpreadsheetMeta(spreadsheetId, accessToken) {
    const url = `${SHEETS_API_BASE}/${encodeURIComponent(
      spreadsheetId
    )}?fields=properties.title,sheets.properties`;
    const res = await fetch(url, {
      headers: { Authorization: `Bearer ${accessToken}` },
    });
    if (!res.ok) await throwApiError(res);
    const data = await res.json();
    const sheets = (data.sheets || [])
      .map((s) => ({
        sheetId: s.properties?.sheetId ?? 0,
        title: s.properties?.title ?? '',
      }))
      .filter((s) => s.title);
    return {
      title: data.properties?.title || '未命名試算表',
      sheets,
    };
  }

  async function fetchSheetRawGrid(spreadsheetId, sheetTitle, accessToken) {
    const safeTitle = `'${sheetTitle.replace(/'/g, "''")}'`;
    const range = encodeURIComponent(`${safeTitle}!A1:AF66`);
    const baseUrl = `${SHEETS_API_BASE}/${encodeURIComponent(spreadsheetId)}/values/${range}`;

    const [valRes, formRes] = await Promise.all([
      fetch(`${baseUrl}?valueRenderOption=UNFORMATTED_VALUE`, {
        headers: { Authorization: `Bearer ${accessToken}` },
      }),
      fetch(`${baseUrl}?valueRenderOption=FORMULA`, {
        headers: { Authorization: `Bearer ${accessToken}` },
      }),
    ]);

    if (!valRes.ok) await throwApiError(valRes);
    if (!formRes.ok) await throwApiError(formRes);

    const valJson = await valRes.json();
    const formJson = await formRes.json();
    return {
      values: valJson.values || [],
      formulas: formJson.values || [],
    };
  }

  async function updateCellValue(spreadsheetId, sheetTitle, row1, col0, value, accessToken) {
    const safeTitle = `'${sheetTitle.replace(/'/g, "''")}'`;
    const a1 = `${safeTitle}!${colIndexToLetter(col0)}${row1}`;
    const url = `${SHEETS_API_BASE}/${encodeURIComponent(
      spreadsheetId
    )}/values/${encodeURIComponent(a1)}?valueInputOption=USER_ENTERED`;

    const res = await fetch(url, {
      method: 'PUT',
      headers: {
        Authorization: `Bearer ${accessToken}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        range: a1,
        majorDimension: 'ROWS',
        values: [[value]],
      }),
    });
    if (!res.ok) await throwApiError(res);
  }

  // --- Google Apps Script Web App Client ---
  function getGasBaseUrl(rawUrl) {
    return String(rawUrl || '').trim();
  }

  async function gasFetchMeta(gasUrl, gasKey) {
    const base = getGasBaseUrl(gasUrl);
    if (!base) throw new Error('請先在「設定」中填入 Apps Script Web App 網址');
    // Use text/plain to avoid CORS OPTIONS preflight on Google Apps Script Web Apps
    const res = await fetch(base, {
      method: 'POST',
      cache: 'no-store',
      headers: { 'Content-Type': 'text/plain;charset=utf-8' },
      body: JSON.stringify({
        key: gasKey || '',
        action: 'meta',
      }),
    });
    if (!res.ok) throw new Error(`Apps Script 連線錯誤 (${res.status})`);
    const data = await res.json();
    if (!data || !data.ok) {
      throw new Error((data && data.error) || 'Apps Script 回傳錯誤');
    }
    return {
      title: data.title || '未命名試算表',
      sheets: Array.isArray(data.sheets) ? data.sheets : [],
    };
  }

  async function gasFetchSheetRawGrid(gasUrl, gasKey, sheetTitle) {
    const base = getGasBaseUrl(gasUrl);
    if (!base) throw new Error('請先在「設定」中填入 Apps Script Web App 網址');
    // Use text/plain to avoid CORS OPTIONS preflight on Google Apps Script Web Apps
    const res = await fetch(base, {
      method: 'POST',
      cache: 'no-store',
      headers: { 'Content-Type': 'text/plain;charset=utf-8' },
      body: JSON.stringify({
        key: gasKey || '',
        action: 'sheet',
        sheet: sheetTitle,
      }),
    });
    if (!res.ok) throw new Error(`Apps Script 讀取錯誤 (${res.status})`);
    const data = await res.json();
    if (!data || !data.ok) {
      throw new Error((data && data.error) || 'Apps Script 讀取失敗');
    }
    return {
      values: data.values || [],
      formulas: data.formulas || [],
    };
  }

  async function gasUpdateCell(gasUrl, gasKey, sheetTitle, row1, col0, value) {
    const base = getGasBaseUrl(gasUrl);
    if (!base) throw new Error('請先在「設定」中填入 Apps Script Web App 網址');
    // Use text/plain to avoid CORS OPTIONS preflight on Google Apps Script Web Apps
    const res = await fetch(base, {
      method: 'POST',
      headers: { 'Content-Type': 'text/plain;charset=utf-8' },
      body: JSON.stringify({
        key: gasKey || '',
        action: 'updateCell',
        sheet: sheetTitle,
        row: row1,
        col: col0 + 1, // Apps Script getRange is 1-based
        value,
      }),
    });
    if (!res.ok) throw new Error(`Apps Script 寫入錯誤 (${res.status})`);
    const data = await res.json();
    if (!data || !data.ok) {
      throw new Error((data && data.error) || 'Apps Script 寫入失敗');
    }
  }

  // --- Sheet Parser ---
  function toNumberOrNull(val) {
    if (val === null || val === undefined || val === '') return null;
    if (typeof val === 'number') return Number.isFinite(val) ? val : null;
    const str = String(val).replace(/,/g, '').trim();
    if (!str) return null;
    const n = Number(str);
    return Number.isFinite(n) ? n : null;
  }

  function getCellLabel(row) {
    if (!row || row[0] === undefined || row[0] === null) return '';
    return String(row[0]).trim();
  }

  function detectDaysInMonth(sheetTitle, headerRow) {
    const match = sheetTitle.match(/^(\d{4})_([A-Z]{3,4})$/i);
    if (match) {
      const year = Number(match[1]);
      const m = MONTH_MAP[match[2].toUpperCase()];
      if (m) return new Date(year, m, 0).getDate();
    }
    if (headerRow) return Math.min(31, Math.max(28, headerRow.length - 1));
    return 31;
  }

  function computeWeekday(sheetTitle, day) {
    const match = sheetTitle.match(/^(\d{4})_([A-Z]{3,4})$/i);
    if (!match) return '';
    const year = Number(match[1]);
    const m = MONTH_MAP[match[2].toUpperCase()];
    if (!m) return '';
    const d = new Date(year, m - 1, day);
    if (d.getMonth() !== m - 1) return '';
    return `禮拜${WEEKDAY_NAMES[d.getDay()]}`;
  }

  function parseMonthSheet(sheetTitle, grid) {
    const { values, formulas } = grid;
    const daysInMonth = detectDaysInMonth(sheetTitle, values[0]);

    const weekdays = [];
    for (let day = 1; day <= daysInMonth; day++) {
      const rawW = values[1]?.[day];
      weekdays.push(
        typeof rawW === 'string' && rawW.trim() ? rawW.trim() : computeWeekday(sheetTitle, day)
      );
    }

    let firstTotalIdx = -1;
    let weightIdx = -1;
    let secondTotalIdx = -1;
    let summaryStartIdx = -1;

    for (let r = 2; r < values.length; r++) {
      const label = getCellLabel(values[r]);
      if (label === '總合') {
        if (firstTotalIdx === -1) firstTotalIdx = r;
        else if (secondTotalIdx === -1) secondTotalIdx = r;
      } else if (label === '體重' && weightIdx === -1) {
        weightIdx = r;
      } else if (label === '吃' && summaryStartIdx === -1) {
        summaryStartIdx = r;
      }
    }

    if (firstTotalIdx === -1) firstTotalIdx = 12;
    if (weightIdx === -1) weightIdx = 15;
    if (secondTotalIdx === -1) secondTotalIdx = 36;
    if (summaryStartIdx === -1) summaryStartIdx = 46;

    const dailyCategories = [];
    for (let r = 2; r < firstTotalIdx; r++) {
      const label = getCellLabel(values[r]);
      if (!label) continue;
      const rowVals = [];
      const rowForms = [];
      for (let day = 1; day <= daysInMonth; day++) {
        rowVals.push(toNumberOrNull(values[r]?.[day]));
        const f = formulas[r]?.[day];
        rowForms.push(f !== undefined && f !== null ? String(f) : '');
      }
      dailyCategories.push({
        rowNumber: r + 1,
        label,
        values: rowVals,
        formulas: rowForms,
      });
    }

    const extractDayRow = (idx) => {
      const arr = [];
      for (let day = 1; day <= daysInMonth; day++) {
        arr.push(toNumberOrNull(values[idx]?.[day]));
      }
      return arr;
    };

    const dailyTotals = extractDayRow(firstTotalIdx);
    const dailyCumulative = extractDayRow(firstTotalIdx + 1);
    const dailyRemaining = extractDayRow(firstTotalIdx + 2);
    const dailyWeight = weightIdx >= 0 ? extractDayRow(weightIdx) : Array(daysInMonth).fill(null);

    const fixedItems = [];
    for (let r = weightIdx + 1; r < secondTotalIdx; r++) {
      const label = getCellLabel(values[r]);
      if (!label) continue;
      const f = formulas[r]?.[1];
      fixedItems.push({
        rowNumber: r + 1,
        label,
        amount: toNumberOrNull(values[r]?.[1]) ?? 0,
        formula: f !== undefined && f !== null ? String(f) : '',
      });
    }

    const summaryLabels = new Set(['吃', '飲料', '加油', '運動', '娛樂', '零用金', '雜支', '奢侈消費']);
    const monthlySummary = [];
    const keyMetrics = {
      remainingBalance: null,
      fixedExpenses: null,
      fixedSavings: null,
      loanRepayment: null,
      laborPension: null,
      stockTemp: null,
      dcaInvestment: null,
      realSavings: null,
      totalSpent: null,
    };
    const bankBalances = [];

    for (let r = summaryStartIdx; r < values.length; r++) {
      const row = values[r];
      if (!row) continue;
      const label = getCellLabel(row);
      const valB = toNumberOrNull(row[1]);
      const valC = toNumberOrNull(row[2]);

      if (summaryLabels.has(label)) {
        monthlySummary.push({ label, actual: valB ?? 0, budget: valC });
      } else if (label === '可用餘額') keyMetrics.remainingBalance = valB;
      else if (label === '固定支出') keyMetrics.fixedExpenses = valB;
      else if (label === '固定存款') keyMetrics.fixedSavings = valB;
      else if (label === '信貸還款') keyMetrics.loanRepayment = valB;
      else if (label === '勞退6%') keyMetrics.laborPension = valB;
      else if (label === '股票(臨時購入)') keyMetrics.stockTemp = valB;
      else if (label === '定期定額') keyMetrics.dcaInvestment = valB;
      else if (label === '真實存款') keyMetrics.realSavings = valB;
      else if (label === '總花費') keyMetrics.totalSpent = valB;

      const labelD = row[3] !== undefined && row[3] !== null ? String(row[3]).trim() : '';
      const valE = toNumberOrNull(row[4]);
      if (labelD && valE !== null) {
        bankBalances.push({ label: labelD, amount: valE });
      }
    }

    return {
      sheetTitle,
      daysInMonth,
      weekdays,
      dailyCategories,
      dailyTotals,
      dailyCumulative,
      dailyRemaining,
      dailyWeight,
      weightRowNumber: weightIdx >= 0 ? weightIdx + 1 : null,
      fixedItems,
      monthlySummary,
      keyMetrics,
      bankBalances,
    };
  }

  function buildUpdatedExpression(existingFormula, existingValue, amountInput, mode, currencyOptions) {
    const cleaned = String(amountInput || '').trim().replace(/^=/, '');
    if (!cleaned) throw new Error('請輸入有效金額');
    if (!/^[0-9+\-*/().\s]+$/.test(cleaned)) {
      throw new Error('金額格式僅支援數字或簡單算式（例如 120 或 55+65）');
    }

    const asPlainNumber = Number(cleaned);
    const isSimpleNumber = Number.isFinite(asPlainNumber) && !/[+\-*/()]/.test(cleaned);

    let term = cleaned;
    let forceFormula = !isSimpleNumber;

    if (currencyOptions && currencyOptions.enabled) {
      const rateStr = String(currencyOptions.rate || '').trim();
      const rateNum = Number(rateStr);
      if (!rateStr || !/^[0-9]+(\.[0-9]+)?$/.test(rateStr) || !Number.isFinite(rateNum) || rateNum <= 0) {
        throw new Error('請輸入有效的幣值（大於 0 的數字）');
      }
      term = isSimpleNumber ? `round(${rateStr}*${cleaned})` : `round(${rateStr}*(${cleaned}))`;
      forceFormula = true;
    }

    if (mode === 'overwrite') {
      return forceFormula ? `=${term}` : asPlainNumber;
    }

    const trimmedExisting = String(existingFormula || '').trim();
    if (!trimmedExisting) {
      return forceFormula ? `=${term}` : asPlainNumber;
    }
    if (trimmedExisting.startsWith('=')) {
      return `${trimmedExisting}+${term}`;
    }
    if (/^[0-9]+(\.[0-9]+)?$/.test(trimmedExisting)) {
      return `=${trimmedExisting}+${term}`;
    }
    if (existingValue !== null) {
      return `=${existingValue}+${term}`;
    }
    return `=${term}`;
  }

  // --- Demo Data ---
  function createDemoMonthSheet() {
    const daysInMonth = 31;
    const names = ['二', '三', '四', '五', '六', '日', '一'];
    const weekdays = Array.from({ length: daysInMonth }, (_, i) => `禮拜${names[i % 7]}`);
    const makeArr = (preset) => Array.from({ length: daysInMonth }, (_, i) => preset[i + 1] ?? null);
    const makeForms = (preset) => Array.from({ length: daysInMonth }, (_, i) => preset[i + 1] ?? '');

    const foodVals = makeArr({ 1: 180, 2: 245, 3: 120, 4: 310, 5: 420, 6: 190 });
    const drinkVals = makeArr({ 1: 45, 2: 60, 4: 35, 5: 55, 6: 40 });
    const gasVals = makeArr({ 3: 150, 6: 140 });
    const sportVals = makeArr({ 2: 50, 5: 50 });

    const dailyTotals = Array.from({ length: daysInMonth }, (_, i) => {
      const fixed = i === 0 ? 32000 : 0;
      return fixed + (foodVals[i] ?? 0) + (drinkVals[i] ?? 0) + (gasVals[i] ?? 0) + (sportVals[i] ?? 0);
    });
    const dailyCumulative = [];
    const dailyRemaining = [];
    let running = 0;
    for (let i = 0; i < daysInMonth; i++) {
      running += dailyTotals[i] ?? 0;
      dailyCumulative.push(running);
      dailyRemaining.push(50000 - running);
    }

    return {
      sheetTitle: 'DEMO_2026_DEC',
      daysInMonth,
      weekdays,
      dailyCategories: [
        { rowNumber: 3, label: '食物', values: foodVals, formulas: makeForms({ 1: '=85+95', 2: '=110+135', 3: '120', 4: '=150+160', 5: '=200+220', 6: '190' }) },
        { rowNumber: 4, label: '飲料', values: drinkVals, formulas: makeForms({ 1: '45', 2: '60', 4: '35', 5: '55', 6: '40' }) },
        { rowNumber: 5, label: '娛樂', values: makeArr({}), formulas: makeForms({}) },
        { rowNumber: 6, label: '加油', values: gasVals, formulas: makeForms({ 3: '150', 6: '140' }) },
        { rowNumber: 7, label: '運動', values: sportVals, formulas: makeForms({ 2: '50', 5: '50' }) },
        { rowNumber: 8, label: '零用金', values: makeArr({}), formulas: makeForms({}) },
        { rowNumber: 9, label: '雜支1', values: makeArr({}), formulas: makeForms({}) },
        { rowNumber: 10, label: '雜支2', values: makeArr({}), formulas: makeForms({}) },
      ],
      dailyTotals,
      dailyCumulative,
      dailyRemaining,
      dailyWeight: makeArr({ 1: 65.2, 2: 65.0, 4: 64.8, 6: 64.7 }),
      weightRowNumber: 16,
      fixedItems: [
        { rowNumber: 20, label: '手機月租', amount: 499, formula: '499' },
        { rowNumber: 21, label: '保險', amount: 3500, formula: '3500' },
        { rowNumber: 22, label: '雲端訂閱', amount: 330, formula: '330' },
        { rowNumber: 29, label: '緊急備用金', amount: 8000, formula: '8000' },
        { rowNumber: 30, label: '旅遊基金', amount: 3000, formula: '3000' },
        { rowNumber: 36, label: '定期定額', amount: 12000, formula: '12000' },
      ],
      monthlySummary: [
        { label: '吃', actual: 1465, budget: null },
        { label: '飲料', actual: 235, budget: 3000 },
        { label: '加油', actual: 290, budget: 3000 },
        { label: '運動', actual: 100, budget: null },
        { label: '娛樂', actual: 0, budget: null },
        { label: '零用金', actual: 0, budget: 7000 },
        { label: '雜支', actual: 0, budget: null },
      ],
      keyMetrics: {
        remainingBalance: 50000 - running,
        fixedExpenses: 4329,
        fixedSavings: 11000,
        loanRepayment: 0,
        laborPension: 4671,
        stockTemp: 0,
        dcaInvestment: 12000,
        realSavings: 11000 + (50000 - running),
        totalSpent: running,
      },
      bankBalances: [
        { label: '帳戶 A', amount: 25000 },
        { label: '帳戶 B', amount: 15000 },
      ],
    };
  }

  // --- App State ---
  const state = {
    config: loadConfig(),
    token: loadStoredToken(),
    currentPage: 'home', // 'home' | 'entry' | 'ledger' | 'dashboard' | 'settings'
    spreadsheetTitle: '',
    sheets: [],
    selectedSheet: '',
    parsedData: null,
    isLoading: false,
    isSaving: false,
    errorMsg: null,
    entryFeedback: null,
    settingsFeedback: null,
    selectedDay: new Date().getDate(),
    selectedCategory: '食物',
    entryMode: 'append',
    entryAmount: '',
    currencyEnabled: false,
    currencyRate: localStorage.getItem('myaccounting_currency_rate_v1') || '',
    onlyNonEmptyDays: true,
  };

  // --- DOM Refs ---
  const topbar = document.getElementById('topbar') || document.querySelector('.topbar');
  const viewRoot = document.getElementById('view-root');
  const globalError = document.getElementById('global-error');

  function navigateTo(page) {
    if (page === state.currentPage) return;
    state.currentPage = page;
    state.settingsFeedback = null;
    try {
      if (page === 'home') {
        window.history.replaceState({ page: 'home' }, '');
      } else {
        window.history.pushState({ page }, '');
      }
    } catch {
      // ignore history errors
    }
    render();
  }

  function goBack() {
    if (window.history.state && window.history.state.page && window.history.state.page !== 'home') {
      window.history.back();
    } else {
      state.currentPage = 'home';
      render();
    }
  }

  // --- Actions ---
  function isGasMode() {
    return state.config.authMode === 'gas';
  }

  function isReadyToSync() {
    if (isGasMode()) {
      return Boolean(state.config.gasUrl && state.config.gasKey);
    }
    return Boolean(state.token && state.config.spreadsheetId);
  }

  function getCacheScope() {
    return isGasMode() ? `gas:${state.config.gasUrl}` : state.config.spreadsheetId;
  }

  async function loadMetaAndInitialSheet(accessToken, sheetId) {
    state.isLoading = true;
    state.errorMsg = null;
    render();
    try {
      const meta = isGasMode()
        ? await gasFetchMeta(state.config.gasUrl, state.config.gasKey)
        : await fetchSpreadsheetMeta(sheetId, accessToken);
      state.spreadsheetTitle = meta.title;
      state.sheets = meta.sheets;
      const monthly = meta.sheets.filter((s) => isMonthlySheet(s.title));
      const currentMonthSheet = findCurrentMonthSheet(monthly);
      const target = (currentMonthSheet || monthly[0] || meta.sheets[0])?.title || '';
      state.selectedSheet = target;
      if (target) {
        const grid = isGasMode()
          ? await gasFetchSheetRawGrid(state.config.gasUrl, state.config.gasKey, target)
          : await fetchSheetRawGrid(sheetId, target, accessToken);
        state.parsedData = parseMonthSheet(target, grid);
        saveDataCache({
          spreadsheetId: getCacheScope(),
          spreadsheetTitle: state.spreadsheetTitle,
          sheets: state.sheets,
          selectedSheet: target,
          parsedData: state.parsedData,
        });
      }
    } catch (err) {
      if (!isGasMode() && err instanceof SheetsApiError && err.status === 401) {
        clearStoredToken();
        state.token = null;
      }
      state.errorMsg = err.message || '載入試算表失敗';
    } finally {
      state.isLoading = false;
      render();
    }
  }

  async function loadSingleSheet(sheetTitle) {
    if (state.config.demoMode || !isReadyToSync() || !sheetTitle) return;
    state.isLoading = true;
    state.errorMsg = null;
    render();
    try {
      const grid = isGasMode()
        ? await gasFetchSheetRawGrid(state.config.gasUrl, state.config.gasKey, sheetTitle)
        : await fetchSheetRawGrid(state.config.spreadsheetId, sheetTitle, state.token);
      state.parsedData = parseMonthSheet(sheetTitle, grid);
      saveDataCache({
        spreadsheetId: getCacheScope(),
        spreadsheetTitle: state.spreadsheetTitle,
        sheets: state.sheets,
        selectedSheet: sheetTitle,
        parsedData: state.parsedData,
      });
    } catch (err) {
      if (!isGasMode() && err instanceof SheetsApiError && err.status === 401) {
        clearStoredToken();
        state.token = null;
      }
      state.errorMsg = err.message || '讀取工作表失敗';
    } finally {
      state.isLoading = false;
      render();
    }
  }

  async function saveCell(rowNumber, colIndex, newValue) {
    if (state.config.demoMode && state.parsedData) {
      const dayIdx = colIndex - 1;
      if (state.parsedData.weightRowNumber === rowNumber && typeof newValue === 'number') {
        state.parsedData.dailyWeight[dayIdx] = newValue;
        return;
      }
      const cat = state.parsedData.dailyCategories.find((c) => c.rowNumber === rowNumber);
      if (cat) {
        const expr = String(newValue).replace(/^=/, '');
        const sum = expr
          .split('+')
          .map((p) => Number(p.trim()))
          .reduce((a, b) => a + (Number.isFinite(b) ? b : 0), 0);
        cat.values[dayIdx] = sum;
        cat.formulas[dayIdx] = String(newValue);
      }
      return;
    }

    if (!isReadyToSync() || !state.selectedSheet) {
      throw new Error(isGasMode() ? '尚未設定 Apps Script 網址或密碼' : '尚未登入或未設定試算表');
    }

    state.isSaving = true;
    render();
    try {
      if (isGasMode()) {
        await gasUpdateCell(
          state.config.gasUrl,
          state.config.gasKey,
          state.selectedSheet,
          rowNumber,
          colIndex,
          newValue
        );
      } else {
        await updateCellValue(
          state.config.spreadsheetId,
          state.selectedSheet,
          rowNumber,
          colIndex,
          newValue,
          state.token
        );
      }
      await loadSingleSheet(state.selectedSheet);
    } finally {
      state.isSaving = false;
      render();
    }
  }

  function enableDemoMode(enabled) {
    state.config = { ...state.config, demoMode: enabled };
    saveConfig(state.config);
    if (enabled) {
      const demo = createDemoMonthSheet();
      state.spreadsheetTitle = '展示試算表 (Demo)';
      state.sheets = [{ sheetId: 0, title: demo.sheetTitle }];
      state.selectedSheet = demo.sheetTitle;
      state.parsedData = demo;
      state.errorMsg = null;
    } else if (isReadyToSync()) {
      void loadMetaAndInitialSheet(state.token, state.config.spreadsheetId);
    } else {
      state.parsedData = null;
      state.sheets = [];
      state.selectedSheet = '';
      state.spreadsheetTitle = '';
    }
    render();
  }

  // --- Render Helpers ---
  const PAGE_TITLES = {
    entry: '記帳',
    ledger: '明細',
    dashboard: '總覽',
    settings: '設定',
  };

  function renderMonthControls() {
    const monthly = state.sheets.filter((s) => isMonthlySheet(s.title));
    const list = monthly.length > 0 ? monthly : state.sheets;
    const selectHtml =
      list.length > 0
        ? `<select id="month-select" class="select-month" aria-label="選擇月份" ${
            state.isLoading || state.config.demoMode ? 'disabled' : ''
          }>
            ${list
              .map(
                (s) =>
                  `<option value="${escapeHtml(s.title)}" ${
                    s.title === state.selectedSheet ? 'selected' : ''
                  }>${escapeHtml(s.title)}</option>`
              )
              .join('')}
          </select>`
        : '';

    const refreshHtml =
      !state.config.demoMode && isReadyToSync() && state.selectedSheet
        ? `<button id="refresh-btn" type="button" class="btn-icon" title="重新整理" ${
            state.isLoading ? 'disabled' : ''
          }>↻</button>`
        : '';

    return `${selectHtml}${refreshHtml}`;
  }

  function renderTopbar() {
    if (!topbar) return;
    const badgeHtml = state.config.demoMode
      ? '<span class="badge badge-demo">DEMO</span>'
      : isReadyToSync()
      ? '<span class="badge badge-live">LIVE</span>'
      : state.parsedData
      ? '<span class="badge badge-demo">快取</span>'
      : '';

    if (state.currentPage === 'home') {
      topbar.innerHTML = `
        <div class="topbar-inner">
          <div class="brand">
            <div class="brand-icon">$</div>
            <div class="brand-meta">
              ${badgeHtml ? `<div class="brand-title-row">${badgeHtml}</div>` : ''}
              <p class="brand-sub">${escapeHtml(state.spreadsheetTitle || '個人記帳')}</p>
            </div>
          </div>
          <div class="topbar-actions">
            ${renderMonthControls()}
            <button id="topbar-settings-btn" type="button" class="btn-icon" title="設定" aria-label="設定">⚙</button>
          </div>
        </div>
      `;
    } else {
      const title = PAGE_TITLES[state.currentPage] || '';
      const rightControls =
        state.currentPage === 'settings' ? '<span></span>' : renderMonthControls();
      topbar.innerHTML = `
        <div class="topbar-inner">
          <div class="ios-navbar" style="width:100%;">
            <button id="ios-back-btn" type="button" class="ios-back-btn" aria-label="返回主頁">
              <span class="ios-back-chevron">‹</span>
              <span>返回</span>
            </button>
            <h1 class="ios-nav-title">${escapeHtml(title)}</h1>
            <div class="topbar-actions">${rightControls}</div>
          </div>
        </div>
      `;
    }

    document.getElementById('ios-back-btn')?.addEventListener('click', goBack);
    document.getElementById('topbar-settings-btn')?.addEventListener('click', () => {
      navigateTo('settings');
    });
    document.getElementById('month-select')?.addEventListener('change', (e) => {
      state.selectedSheet = e.target.value;
      void loadSingleSheet(state.selectedSheet);
    });
    document.getElementById('refresh-btn')?.addEventListener('click', () => {
      if (state.selectedSheet) void loadSingleSheet(state.selectedSheet);
    });

    if (state.errorMsg) {
      globalError.textContent = state.errorMsg;
      globalError.classList.remove('hidden');
    } else {
      globalError.classList.add('hidden');
    }
  }

  function renderHome(hasData) {
    const needsReconnect =
      !state.config.demoMode &&
      !isGasMode() &&
      !state.token &&
      Boolean(state.config.clientId && state.config.spreadsheetId);

    const statusBanner = state.config.demoMode
      ? `
        <div class="alert alert-info" style="display:flex; justify-content:space-between; align-items:center; gap:0.75rem; flex-wrap:wrap; border-color:rgba(204,167,0,0.45); background:var(--warn-soft); color:#e5c07b;">
          <span>目前為展示模式（範例資料）</span>
          <button type="button" class="btn btn-outline" id="exit-demo-btn" style="padding:0.4rem 0.75rem; font-size:0.78rem;">離開展示模式</button>
        </div>`
      : needsReconnect && hasData
      ? `
        <div class="alert alert-info" style="display:flex; justify-content:space-between; align-items:center; gap:0.75rem; flex-wrap:wrap; border-color:rgba(204,167,0,0.45); background:var(--warn-soft); color:#e5c07b;">
          <span>Google 授權已逾時（目前顯示快取）</span>
          <button type="button" class="btn btn-primary" id="reconnect-btn" style="padding:0.4rem 0.75rem; font-size:0.78rem;">${state.isLoading ? '連線中...' : '一鍵重新連線'}</button>
        </div>`
      : '';

    const actionsHtml = `
      <div class="home-actions">
        <button type="button" class="home-action-btn home-action-btn-primary" data-nav-page="entry">
          <span class="home-action-icon">＋</span>
          <span>記帳</span>
        </button>
        <button type="button" class="home-action-btn" data-nav-page="ledger">
          <span class="home-action-icon">≡</span>
          <span>明細</span>
        </button>
      </div>
    `;

    const bodyHtml =
      hasData && state.parsedData
        ? renderDashboard(state.parsedData)
        : renderDisconnected();

    return `
      <div class="stack">
        ${statusBanner}
        ${actionsHtml}
        ${bodyHtml}
      </div>
    `;
  }

  function renderDisconnected() {
    return `
      <div class="card" style="text-align:center; padding: 2rem 1.25rem;">
        <h2 style="margin:0; font-size:1.15rem;">尚未連線至 Google 試算表</h2>
        <p class="text-muted" style="font-size:0.86rem; line-height:1.55; max-width:440px; margin:0.75rem auto 1.25rem;">
          為了保護隱私，公開程式碼中不包含你的試算表網址。請在設定頁輸入試算表網址與 OAuth Client ID（僅儲存於本機），或先開啟展示模式體驗介面。
        </p>
        <div style="display:flex; gap:0.75rem; justify-content:center; flex-wrap:wrap;">
          <button type="button" class="btn btn-indigo" id="go-settings-btn">前往設定連線</button>
          <button type="button" class="btn btn-amber" id="start-demo-btn">開啟展示模式 (Demo)</button>
        </div>
      </div>
    `;
  }

  function renderDashboard(data) {
    const { keyMetrics, monthlySummary, fixedItems, bankBalances } = data;
    const fixedExp = fixedItems.filter((i) => i.rowNumber < 29);
    const fixedSav = fixedItems.filter((i) => i.rowNumber >= 29);

    const summaryHtml = monthlySummary
      .map((item) => {
        const pct = item.budget && item.budget > 0 ? Math.min(100, Math.round((item.actual / item.budget) * 100)) : null;
        const over = item.budget !== null && item.actual > item.budget;
        const barColor = over ? '#f14c4c' : pct > 80 ? '#cca700' : '#007acc';
        const targetCat = item.label === '吃' ? '食物' : item.label === '雜支' ? '雜支1' : item.label;

        return `
          <button type="button" class="cat-item" data-quick-cat="${escapeHtml(targetCat)}">
            <div class="cat-row">
              <strong>${escapeHtml(item.label)}</strong>
              <span class="tabular-nums">
                <strong class="${over ? 'text-rose' : ''}">${formatTWD(item.actual)}</strong>
                ${item.budget !== null ? `<span class="text-muted"> / ${formatTWD(item.budget)}</span>` : ''}
              </span>
            </div>
            ${
              pct !== null
                ? `<div class="progress-track"><div class="progress-fill" style="width:${pct}%; background:${barColor};"></div></div>`
                : ''
            }
          </button>
        `;
      })
      .join('');

    const renderList = (items) =>
      items
        .map(
          (i) =>
            `<div class="list-row"><span>${escapeHtml(i.label)}</span><strong class="tabular-nums">${formatTWD(i.amount)}</strong></div>`
        )
        .join('');

    const bankHtml =
      bankBalances.length > 0
        ? `
        <section class="card">
          <div class="section-header"><h2 class="section-title">每個月固定轉帳金額</h2></div>
          <div class="two-col">
            ${bankBalances
              .map(
                (b) => `
              <div class="code-box" style="padding:0.75rem;">
                <div class="text-muted">${escapeHtml(b.label)}</div>
                <div class="tabular-nums" style="font-size:1.1rem; font-weight:700; color:#fff; margin-top:0.2rem;">${formatTWD(b.amount)}</div>
              </div>`
              )
              .join('')}
          </div>
        </section>`
        : '';

    return `
      <div class="stack">
        <div class="hero-grid">
          <div class="hero-card hero-emerald">
            <div class="hero-label">可用餘額</div>
            <div class="hero-value tabular-nums">${formatTWD(keyMetrics.remainingBalance)}</div>
            <div class="hero-sub">月底結餘預估</div>
          </div>
          <div class="hero-card hero-rose">
            <div class="hero-label">本月總花費</div>
            <div class="hero-value tabular-nums">${formatTWD(keyMetrics.totalSpent)}</div>
            <div class="hero-sub">含固定支出與儲蓄投資</div>
          </div>
          <div class="hero-card hero-sky">
            <div class="hero-label">真實存款</div>
            <div class="hero-value tabular-nums">${formatTWD(keyMetrics.realSavings)}</div>
            <div class="hero-sub">固定存款 ${formatTWD(keyMetrics.fixedSavings)} + 餘額</div>
          </div>
        </div>

        <section class="card">
          <div class="section-header">
            <h2 class="section-title">變動支出分類統計</h2>
            <span class="section-hint">點擊可快速記帳</span>
          </div>
          ${summaryHtml}
        </section>

        <div class="two-col">
          <section class="card">
            <div class="section-header">
              <h2 class="section-title">固定支出</h2>
              <strong class="tabular-nums" style="color:#e5c07b;">${formatTWD(keyMetrics.fixedExpenses)}</strong>
            </div>
            ${renderList(fixedExp)}
          </section>
          <section class="card">
            <div class="section-header">
              <h2 class="section-title">儲蓄、還款與投資</h2>
              <strong class="tabular-nums" style="color:#6cb6ff;">${formatTWD(
                fixedSav.reduce((sum, i) => sum + (i.amount || 0), 0)
              )}</strong>
            </div>
            ${renderList(fixedSav)}
          </section>
        </div>

        ${bankHtml}
      </div>
    `;
  }

  function renderQuickEntry(data) {
    const dayIdx = Math.max(0, Math.min(data.daysInMonth - 1, state.selectedDay - 1));
    const colIndex = dayIdx + 1;
    const activeCat =
      data.dailyCategories.find((c) => c.label === state.selectedCategory) || data.dailyCategories[0];
    const currentVal = activeCat ? activeCat.values[dayIdx] : null;
    const currentFormula = activeCat ? activeCat.formulas[dayIdx] : '';
    const currentWeight = data.dailyWeight[dayIdx];

    function getPreviewHtml() {
      if (!state.entryAmount.trim() || !activeCat) return '';
      try {
        const expr = buildUpdatedExpression(
          currentFormula,
          currentVal,
          state.entryAmount,
          state.entryMode,
          { enabled: state.currencyEnabled, rate: state.currencyRate }
        );
        return `<div class="alert alert-info">寫入預覽：<code>${escapeHtml(expr)}</code></div>`;
      } catch (err) {
        return `<div class="alert alert-error">${escapeHtml(err.message)}</div>`;
      }
    }

    const previewHtml = `<div id="preview-box">${getPreviewHtml()}</div>`;

    const todayDay = new Date().getDate();
    const clampedSelectedDay = dayIdx + 1;
    const dayOptions = Array.from({ length: data.daysInMonth }, (_, i) => i + 1)
      .map((day) => {
        const weekday = data.weekdays[day - 1] || '';
        const todayTag = day === todayDay ? '（今日）' : '';
        return `<option value="${day}" ${day === clampedSelectedDay ? 'selected' : ''}>${day} 日${
          weekday ? ` · ${escapeHtml(weekday)}` : ''
        }${todayTag}</option>`;
      })
      .join('');

    const catOptions = data.dailyCategories
      .map((c) => {
        const val = c.values[dayIdx];
        const amountText = val !== null && val > 0 ? `（$${val}）` : '';
        return `<option value="${escapeHtml(c.label)}" ${
          c.label === activeCat?.label ? 'selected' : ''
        }>${escapeHtml(c.label)}${amountText}</option>`;
      })
      .join('');

    const presetChips = PRESET_AMOUNTS.map(
      (amt) => `<button type="button" class="chip chip-sm tabular-nums" data-preset="${amt}">+${amt}</button>`
    ).join('');

    const feedbackHtml = state.entryFeedback
      ? `<div class="alert ${state.entryFeedback.ok ? 'alert-success' : 'alert-error'}">${escapeHtml(
          state.entryFeedback.msg
        )}</div>`
      : '';

    return `
      <div class="stack">
        ${feedbackHtml}

        <section class="card">
          <div class="section-header">
            <label class="field-label" for="day-select" style="margin:0;">選擇日期</label>
            <span class="section-hint tabular-nums">當日合計：${formatTWD(data.dailyTotals[dayIdx] ?? 0)}</span>
          </div>
          <select id="day-select" class="input">${dayOptions}</select>
        </section>

        <form id="expense-form" class="card stack">
          <div>
            <label class="field-label" for="category-select">支出分類</label>
            <select id="category-select" class="input">${catOptions}</select>
          </div>

          ${
            activeCat
              ? `<div class="code-box">
                  <div style="display:flex; justify-content:space-between;">
                    <span>儲存格 <code>${colIndexToLetter(colIndex)}${activeCat.rowNumber}</code></span>
                    <span class="tabular-nums">目前：<strong>${currentVal !== null ? `$${currentVal}` : '空白'}</strong></span>
                  </div>
                  ${
                    currentFormula
                      ? `<div style="margin-top:0.25rem; overflow:hidden; text-overflow:ellipsis;">原始公式：<code>${escapeHtml(
                          currentFormula
                        )}</code></div>`
                      : ''
                  }
                </div>`
              : ''
          }

          <div class="mode-grid">
            <button type="button" id="mode-append" class="mode-btn ${
              state.entryMode === 'append' ? 'active-append' : ''
            }">＋ 累加到原儲存格</button>
            <button type="button" id="mode-overwrite" class="mode-btn ${
              state.entryMode === 'overwrite' ? 'active-overwrite' : ''
            }">＝ 直接覆寫</button>
          </div>

          <div class="code-box" style="display:flex; flex-direction:column; gap:0.55rem;">
            <label style="display:flex; align-items:center; gap:0.5rem; cursor:pointer; color:var(--text); font-size:0.82rem; font-weight:600;">
              <input id="currency-toggle" type="checkbox" ${state.currencyEnabled ? 'checked' : ''} />
              <span>啟用幣值換算（<code>round(幣值*金額)</code>）</span>
            </label>
            ${
              state.currencyEnabled
                ? `<div>
                    <label class="field-label" for="currency-rate-input">自訂幣值 / 匯率（例如 33.5 或 0.21）</label>
                    <input id="currency-rate-input" class="input tabular-nums" type="number" step="any" min="0"
                      value="${escapeHtml(state.currencyRate)}" placeholder="輸入幣值..." />
                  </div>`
                : ''
            }
          </div>

          <div>
            <label class="field-label" for="amount-input">金額或算式（例如 120 或 55+65）</label>
            <input id="amount-input" class="input input-lg tabular-nums" type="text" inputmode="decimal"
              value="${escapeHtml(state.entryAmount)}" placeholder="輸入金額..." />
            <div class="chip-wrap" style="margin-top:0.6rem;">${presetChips}</div>
          </div>

          ${previewHtml}

          <button type="submit" class="btn btn-primary btn-full" ${state.isSaving ? 'disabled' : ''}>
            ${state.isSaving ? '寫入 Google Sheets 中...' : '送出記帳'}
          </button>
        </form>

        <form id="weight-form" class="card" style="display:flex; gap:0.75rem; align-items:flex-end; flex-wrap:wrap;">
          <div style="flex:1; min-width:180px;">
            <label class="field-label" for="weight-input">
              ${state.selectedDay}日體重紀錄（目前：${currentWeight !== null ? `${currentWeight} kg` : '未紀錄'}）
            </label>
            <input id="weight-input" class="input tabular-nums" type="number" step="0.1" placeholder="例如 65.2" />
          </div>
          <button type="submit" class="btn btn-outline" ${state.isSaving ? 'disabled' : ''}>更新體重</button>
        </form>
      </div>
    `;
  }

  function renderLedger(data) {
    const days = Array.from({ length: data.daysInMonth }, (_, i) => i + 1).reverse();
    const visible = state.onlyNonEmptyDays
      ? days.filter((d) => {
          const idx = d - 1;
          return (
            data.dailyCategories.some((c) => c.values[idx] !== null && c.values[idx] !== 0) ||
            data.dailyWeight[idx] !== null
          );
        })
      : days;

    const rowsHtml =
      visible.length === 0
        ? `<div class="card text-muted" style="text-align:center; padding:2rem;">本月尚無消費紀錄</div>`
        : visible
            .map((day) => {
              const idx = day - 1;
              const items = data.dailyCategories
                .map((c) => ({ label: c.label, val: c.values[idx], formula: c.formulas[idx] }))
                .filter((x) => x.val !== null && x.val !== 0);

              const itemsHtml =
                items.length > 0
                  ? items
                      .map(
                        (it) => `
                      <button type="button" class="cat-item" style="margin-top:0.45rem; margin-bottom:0; padding:0.55rem 0.7rem;" data-edit-day="${day}" data-edit-cat="${escapeHtml(it.label)}">
                        <div class="cat-row">
                          <span>
                            <strong>${escapeHtml(it.label)}</strong>
                            ${
                              it.formula && it.formula.startsWith('=')
                                ? `<span class="text-muted" style="font-size:0.75rem; margin-left:0.4rem;">${escapeHtml(
                                    it.formula.slice(1)
                                  )}</span>`
                                : ''
                            }
                          </span>
                          <span class="tabular-nums">${formatTWD(it.val)} ✎</span>
                        </div>
                      </button>`
                      )
                      .join('')
                  : `<div class="text-muted" style="font-size:0.76rem; margin-top:0.5rem;">無變動消費</div>`;

              const rem = data.dailyRemaining[idx] ?? 0;
              return `
                <div class="card">
                  <div style="display:flex; justify-content:space-between; align-items:center; border-bottom:1px solid var(--border); padding-bottom:0.55rem;">
                    <div>
                      <strong class="tabular-nums">${day} 日</strong>
                      <span class="text-muted" style="font-size:0.76rem; margin-left:0.35rem;">${escapeHtml(data.weekdays[idx] || '')}</span>
                      ${
                        data.dailyWeight[idx] !== null
                          ? `<span class="badge" style="background:var(--accent-soft); color:#6cb6ff; margin-left:0.35rem;">${data.dailyWeight[idx]} kg</span>`
                          : ''
                      }
                    </div>
                    <div style="text-align:right;" class="tabular-nums">
                      <div style="font-size:0.88rem; font-weight:700;">當日 ${formatTWD(data.dailyTotals[idx] ?? 0)}</div>
                      <div class="text-muted" style="font-size:0.7rem;">
                        累計 ${formatTWD(data.dailyCumulative[idx] ?? 0)} · 餘
                        <span class="${rem < 0 ? 'text-rose' : 'text-emerald'}">${formatTWD(rem)}</span>
                      </div>
                    </div>
                  </div>
                  ${itemsHtml}
                </div>
              `;
            })
            .join('');

    return `
      <div class="stack">
        <div class="card" style="display:flex; justify-content:space-between; align-items:center; padding:0.75rem 1rem;">
          <strong style="font-size:0.9rem;">每日收支明細</strong>
          <label style="font-size:0.78rem; color:var(--muted); display:flex; align-items:center; gap:0.4rem; cursor:pointer;">
            <input type="checkbox" id="toggle-nonempty" ${state.onlyNonEmptyDays ? 'checked' : ''} />
            僅顯示有紀錄日期
          </label>
        </div>
        ${rowsHtml}
      </div>
    `;
  }

  function renderSettings() {
    const origin = window.location.origin;
    const gasSelected = isGasMode();
    const isGasConnected =
      gasSelected &&
      isReadyToSync() &&
      !state.config.demoMode &&
      state.sheets.length > 0 &&
      !state.errorMsg;
    return `
      <div class="stack">
        <div class="alert alert-success">
          <strong>隱私與安全設計：</strong>本專案為純靜態 HTML/JS，程式碼內不含任何試算表網址、Apps Script 網址或密碼。所有設定僅儲存在你的瀏覽器 <code>localStorage</code> 中。
        </div>

        ${
          state.settingsFeedback
            ? `<div class="alert alert-success">${escapeHtml(state.settingsFeedback)}</div>`
            : ''
        }

        <div class="card stack">
          <span class="field-label" style="margin:0;">連線方式</span>
          <div class="mode-grid">
            <button type="button" id="auth-mode-gas" class="mode-btn ${
              gasSelected ? 'active-append' : ''
            }">Apps Script（免重登）</button>
            <button type="button" id="auth-mode-oauth" class="mode-btn ${
              !gasSelected ? 'active-append' : ''
            }">Google OAuth</button>
          </div>
        </div>

        ${
          gasSelected
            ? `
            <form id="gas-settings-form" class="card stack">
              <div>
                <label class="field-label" for="gas-url-input">Apps Script Web App 網址</label>
                <input id="gas-url-input" class="input" type="url" value="${escapeHtml(
                  state.config.gasUrl
                )}" placeholder="https://script.google.com/macros/s/.../exec" />
              </div>

              <div>
                <label class="field-label" for="gas-key-input">存取密碼（ACCESS_KEY）</label>
                <input id="gas-key-input" class="input" type="password" value="${escapeHtml(
                  state.config.gasKey
                )}" placeholder="與 Apps Script 指令碼屬性相同" />
              </div>

              <div style="display:flex; gap:0.6rem; flex-wrap:wrap;">
                <button id="gas-submit-btn" type="submit" class="btn ${
                  !state.isLoading && isGasConnected ? 'btn-success' : 'btn-primary'
                }" ${state.isLoading ? 'disabled' : ''}>${
                  state.isLoading ? '連線中...' : isGasConnected ? '已連線' : '儲存並連線'
                }</button>
              </div>
            </form>`
            : `
            <form id="settings-form" class="card stack">
              <div>
                <label class="field-label" for="sheet-id-input">Google 試算表網址或 Spreadsheet ID</label>
                <input id="sheet-id-input" class="input" type="text" value="${escapeHtml(
                  state.config.spreadsheetId
                )}" placeholder="貼上 https://docs.google.com/spreadsheets/d/... 或 ID" />
              </div>

              <div>
                <label class="field-label" for="client-id-input">Google OAuth 2.0 Client ID（網頁應用程式）</label>
                <input id="client-id-input" class="input" type="text" value="${escapeHtml(
                  state.config.clientId
                )}" placeholder="xxxxxxxxxxxx-xxxxxxxx.apps.googleusercontent.com" />
              </div>

              <div style="display:flex; gap:0.6rem; flex-wrap:wrap;">
                <button type="submit" class="btn btn-indigo">儲存本機設定</button>
                ${
                  !state.token
                    ? `<button type="button" id="login-btn" class="btn btn-primary" ${
                        state.isLoading || !state.config.clientId || !state.config.spreadsheetId ? 'disabled' : ''
                      }>${state.isLoading ? '登入中...' : '使用 Google 帳號登入並連線'}</button>`
                    : `<button type="button" id="logout-btn" class="btn btn-outline">登出 Google</button>`
                }
              </div>
            </form>`
        }

        <div class="card stack">
          <div style="display:flex; justify-content:space-between; align-items:center;">
            <div>
              <strong style="font-size:0.9rem;">展示模式（Demo Mode）</strong>
              <p class="text-muted" style="font-size:0.75rem; margin:0.2rem 0 0;">
                使用虛擬範例資料預覽介面，不會讀取或修改你的試算表。
              </p>
            </div>
            <button type="button" id="toggle-demo-btn" class="btn ${
              state.config.demoMode ? 'btn-amber' : 'btn-outline'
            }">${state.config.demoMode ? '已開啟' : '開啟'}</button>
          </div>

          <div style="border-top:1px solid var(--border); padding-top:0.75rem;">
            <button type="button" id="clear-all-btn" class="btn btn-outline text-rose" style="font-size:0.78rem;">
              清除本機儲存的網址、密碼與登入狀態
            </button>
          </div>
        </div>

        <div class="card" style="font-size:0.78rem; color:var(--muted); line-height:1.6;">
          ${
            gasSelected
              ? `
              <strong style="color:var(--text); font-size:0.86rem;">首次設定步驟（Apps Script・免重登）</strong>
              <ol style="padding-left:1.15rem; margin:0.5rem 0 0;">
                <li>開啟你的 Google 試算表 → <strong>擴充功能 → Apps Script</strong>。</li>
                <li>將本 repo 的 <code>Code.gs</code> 完整貼上並儲存。</li>
                <li>左側「專案設定 → 指令碼屬性」新增 <code>ACCESS_KEY</code>（自訂密碼）。</li>
                <li>右上角「部署 → 新增部署作業 → 網頁應用程式」：執行身分選「<strong>我</strong>」、誰可以存取選「<strong>所有人</strong>」。</li>
                <li>複製產生的 <code>.../exec</code> 網址與密碼貼到上方儲存並連線即可！</li>
              </ol>`
              : `
              <strong style="color:var(--text); font-size:0.86rem;">首次設定步驟（Google Cloud OAuth）</strong>
              <ol style="padding-left:1.15rem; margin:0.5rem 0 0;">
                <li>前往 Google Cloud Console 建立專案並啟用 <strong>Google Sheets API</strong>。</li>
                <li>設定 OAuth 同意畫面（目標對象選「外部」，測試狀態需加入自己的 Gmail）。</li>
                <li>建立 <strong>OAuth 用戶端 ID</strong>（類型選「網頁應用程式」）。</li>
                <li>在「已授權的 JavaScript 來源」加入：<code>${escapeHtml(origin)}</code></li>
                <li>將 Client ID 與試算表網址填入上方儲存後即可登入！</li>
              </ol>`
          }
          <div style="margin-top:0.75rem; padding-top:0.6rem; border-top:1px solid var(--border); display:flex; justify-content:space-between; align-items:center; gap:0.5rem; font-size:0.74rem; flex-wrap:wrap;">
            <span>目前版本：<code class="tabular-nums">v${APP_VERSION}</code></span>
            <button type="button" id="force-update-btn" class="btn btn-outline" style="padding:0.35rem 0.65rem; font-size:0.74rem;">強制檢查更新</button>
          </div>
        </div>
      </div>
    `;
  }

  async function connectGoogle(redirectHome) {
    state.errorMsg = null;
    state.isLoading = true;
    render();
    try {
      const promptMode = hasAuthedBefore() ? '' : 'consent';
      const newToken = await requestGoogleAccessToken(state.config.clientId, promptMode);
      state.token = newToken;
      if (state.config.demoMode) {
        state.config = { ...state.config, demoMode: false };
        saveConfig(state.config);
      }
      if (state.config.spreadsheetId) {
        await loadMetaAndInitialSheet(newToken, state.config.spreadsheetId);
        if (redirectHome) navigateTo('home');
      }
    } catch (err) {
      state.errorMsg = err.message || 'Google 登入失敗';
    } finally {
      state.isLoading = false;
      render();
    }
  }

  function render() {
    try {
      renderTopbar();

      const hasData = state.config.demoMode || Boolean(state.parsedData);

      if (state.currentPage === 'home') {
        viewRoot.innerHTML = renderHome(hasData);
      } else if (state.currentPage === 'settings') {
        viewRoot.innerHTML = renderSettings();
      } else if (!hasData || !state.parsedData) {
        viewRoot.innerHTML = renderDisconnected();
      } else if (state.currentPage === 'dashboard') {
        viewRoot.innerHTML = renderDashboard(state.parsedData);
      } else if (state.currentPage === 'entry') {
        viewRoot.innerHTML = renderQuickEntry(state.parsedData);
      } else {
        viewRoot.innerHTML = renderLedger(state.parsedData);
      }

      bindDynamicEvents();
    } catch (err) {
      viewRoot.innerHTML = `<div class="alert alert-error">畫面渲染失敗：${escapeHtml(err && err.message ? err.message : String(err))}</div>`;
    }
  }

  function bindDynamicEvents() {
    viewRoot.querySelectorAll('[data-nav-page]').forEach((el) => {
      el.addEventListener('click', () => navigateTo(el.dataset.navPage));
    });

    document.getElementById('go-settings-btn')?.addEventListener('click', () => {
      navigateTo('settings');
    });
    document.getElementById('start-demo-btn')?.addEventListener('click', () => enableDemoMode(true));
    document.getElementById('exit-demo-btn')?.addEventListener('click', () => enableDemoMode(false));
    document.getElementById('reconnect-btn')?.addEventListener('click', () => {
      void connectGoogle(false);
    });

    viewRoot.querySelectorAll('[data-quick-cat]').forEach((el) => {
      el.addEventListener('click', () => {
        state.selectedCategory = el.dataset.quickCat;
        state.entryFeedback = null;
        navigateTo('entry');
      });
    });

    document.getElementById('day-select')?.addEventListener('change', (e) => {
      state.selectedDay = Number(e.target.value);
      state.entryFeedback = null;
      render();
    });

    document.getElementById('category-select')?.addEventListener('change', (e) => {
      state.selectedCategory = e.target.value;
      state.entryFeedback = null;
      render();
    });

    viewRoot.querySelectorAll('[data-preset]').forEach((el) => {
      el.addEventListener('click', () => {
        state.entryAmount = el.dataset.preset;
        render();
      });
    });

    document.getElementById('mode-append')?.addEventListener('click', () => {
      state.entryMode = 'append';
      render();
    });
    document.getElementById('mode-overwrite')?.addEventListener('click', () => {
      state.entryMode = 'overwrite';
      render();
    });

    function updatePreviewOnly() {
      const box = document.getElementById('preview-box');
      if (!box || !state.parsedData) return;
      if (!state.entryAmount.trim()) {
        box.innerHTML = '';
        return;
      }
      const dayIdx = Math.max(0, Math.min(state.parsedData.daysInMonth - 1, state.selectedDay - 1));
      const activeCat =
        state.parsedData.dailyCategories.find((c) => c.label === state.selectedCategory) ||
        state.parsedData.dailyCategories[0];
      if (!activeCat) return;
      try {
        const expr = buildUpdatedExpression(
          activeCat.formulas[dayIdx],
          activeCat.values[dayIdx],
          state.entryAmount,
          state.entryMode,
          { enabled: state.currencyEnabled, rate: state.currencyRate }
        );
        box.innerHTML = `<div class="alert alert-info">寫入預覽：<code>${escapeHtml(expr)}</code></div>`;
      } catch (err) {
        box.innerHTML = `<div class="alert alert-error">${escapeHtml(err.message)}</div>`;
      }
    }

    document.getElementById('currency-toggle')?.addEventListener('change', (e) => {
      state.currencyEnabled = Boolean(e.target.checked);
      render();
    });

    document.getElementById('currency-rate-input')?.addEventListener('input', (e) => {
      state.currencyRate = e.target.value;
      localStorage.setItem('myaccounting_currency_rate_v1', state.currencyRate);
      updatePreviewOnly();
    });

    const amtInput = document.getElementById('amount-input');
    amtInput?.addEventListener('input', (e) => {
      state.entryAmount = e.target.value;
      updatePreviewOnly();
    });

    document.getElementById('expense-form')?.addEventListener('submit', async (e) => {
      e.preventDefault();
      state.entryFeedback = null;
      const data = state.parsedData;
      if (!data) return;
      const dayIdx = Math.max(0, Math.min(data.daysInMonth - 1, state.selectedDay - 1));
      const activeCat =
        data.dailyCategories.find((c) => c.label === state.selectedCategory) || data.dailyCategories[0];
      if (!activeCat) return;

      try {
        const expr = buildUpdatedExpression(
          activeCat.formulas[dayIdx],
          activeCat.values[dayIdx],
          state.entryAmount,
          state.entryMode,
          { enabled: state.currencyEnabled, rate: state.currencyRate }
        );
        await saveCell(activeCat.rowNumber, dayIdx + 1, expr);
        state.entryFeedback = {
          ok: true,
          msg: `已更新 ${state.selectedDay}日「${activeCat.label}」→ ${expr}`,
        };
        state.entryAmount = '';
      } catch (err) {
        state.entryFeedback = { ok: false, msg: err.message || '寫入失敗' };
      }
      render();
    });

    document.getElementById('weight-form')?.addEventListener('submit', async (e) => {
      e.preventDefault();
      state.entryFeedback = null;
      const data = state.parsedData;
      if (!data || !data.weightRowNumber) return;
      const wInput = document.getElementById('weight-input');
      const w = Number(wInput?.value?.trim());
      if (!Number.isFinite(w) || w <= 0 || w > 300) {
        state.entryFeedback = { ok: false, msg: '請輸入有效的體重數值' };
        render();
        return;
      }
      const dayIdx = Math.max(0, Math.min(data.daysInMonth - 1, state.selectedDay - 1));
      try {
        await saveCell(data.weightRowNumber, dayIdx + 1, w);
        state.entryFeedback = { ok: true, msg: `已更新 ${state.selectedDay}日體重 → ${w} kg` };
      } catch (err) {
        state.entryFeedback = { ok: false, msg: err.message || '體重更新失敗' };
      }
      render();
    });

    document.getElementById('toggle-nonempty')?.addEventListener('change', (e) => {
      state.onlyNonEmptyDays = Boolean(e.target.checked);
      render();
    });

    viewRoot.querySelectorAll('[data-edit-day]').forEach((el) => {
      el.addEventListener('click', () => {
        state.selectedDay = Number(el.dataset.editDay);
        state.selectedCategory = el.dataset.editCat;
        state.entryFeedback = null;
        navigateTo('entry');
      });
    });

    document.getElementById('auth-mode-gas')?.addEventListener('click', () => {
      state.config = { ...state.config, authMode: 'gas' };
      saveConfig(state.config);
      state.settingsFeedback = null;
      render();
    });

    document.getElementById('auth-mode-oauth')?.addEventListener('click', () => {
      state.config = { ...state.config, authMode: 'oauth' };
      saveConfig(state.config);
      state.settingsFeedback = null;
      render();
    });

    document.getElementById('gas-settings-form')?.addEventListener('submit', async (e) => {
      e.preventDefault();
      const rawUrl = document.getElementById('gas-url-input')?.value || '';
      const rawKey = document.getElementById('gas-key-input')?.value || '';
      state.config = {
        ...state.config,
        authMode: 'gas',
        gasUrl: rawUrl.trim(),
        gasKey: rawKey.trim(),
        demoMode: false,
      };
      saveConfig(state.config);
      state.settingsFeedback = null;
      if (!state.config.gasUrl || !state.config.gasKey) {
        state.errorMsg = '請填入 Apps Script Web App 網址與存取密碼（ACCESS_KEY）';
        render();
        return;
      }
      await loadMetaAndInitialSheet(null, '');
      if (!state.errorMsg) {
        state.settingsFeedback = '已透過 Apps Script 成功連線！';
        navigateTo('home');
      }
    });

    const syncGasSubmitBtn = () => {
      const btn = document.getElementById('gas-submit-btn');
      if (!btn || state.isLoading) return;
      const urlVal = (document.getElementById('gas-url-input')?.value || '').trim();
      const keyVal = (document.getElementById('gas-key-input')?.value || '').trim();
      const isConnected =
        isGasMode() &&
        isReadyToSync() &&
        !state.config.demoMode &&
        state.sheets.length > 0 &&
        !state.errorMsg &&
        urlVal === state.config.gasUrl &&
        keyVal === state.config.gasKey;
      btn.textContent = isConnected ? '已連線' : '儲存並連線';
      btn.classList.toggle('btn-success', isConnected);
      btn.classList.toggle('btn-primary', !isConnected);
    };
    document.getElementById('gas-url-input')?.addEventListener('input', syncGasSubmitBtn);
    document.getElementById('gas-key-input')?.addEventListener('input', syncGasSubmitBtn);

    document.getElementById('settings-form')?.addEventListener('submit', (e) => {
      e.preventDefault();
      const rawSheet = document.getElementById('sheet-id-input')?.value || '';
      const rawClient = document.getElementById('client-id-input')?.value || '';
      state.config = {
        ...state.config,
        authMode: 'oauth',
        spreadsheetId: extractSpreadsheetId(rawSheet),
        clientId: rawClient.trim(),
      };
      saveConfig(state.config);
      state.settingsFeedback = '設定已儲存至本機瀏覽器';
      render();
    });

    document.getElementById('login-btn')?.addEventListener('click', () => {
      void connectGoogle(true);
    });

    document.getElementById('logout-btn')?.addEventListener('click', () => {
      logoutGoogle(state.token);
      clearDataCache();
      localStorage.removeItem(AUTH_HINT_KEY);
      state.token = null;
      if (!state.config.demoMode) {
        state.parsedData = null;
        state.sheets = [];
        state.selectedSheet = '';
        state.spreadsheetTitle = '';
      }
      render();
    });

    document.getElementById('toggle-demo-btn')?.addEventListener('click', () => {
      enableDemoMode(!state.config.demoMode);
    });

    document.getElementById('clear-all-btn')?.addEventListener('click', () => {
      logoutGoogle(state.token);
      clearAllLocalData();
      state.token = null;
      state.config = {
        authMode: 'gas',
        spreadsheetId: '',
        clientId: '',
        gasUrl: '',
        gasKey: '',
        demoMode: false,
      };
      state.parsedData = null;
      state.sheets = [];
      state.selectedSheet = '';
      state.spreadsheetTitle = '';
      state.errorMsg = null;
      state.settingsFeedback = '已清除所有本機設定';
      render();
    });

    document.getElementById('force-update-btn')?.addEventListener('click', async () => {
      const btn = document.getElementById('force-update-btn');
      if (btn) {
        btn.disabled = true;
        btn.textContent = '更新中...';
      }
      try {
        if ('caches' in window) {
          const keys = await caches.keys();
          await Promise.all(keys.map((k) => caches.delete(k)));
        }
        if ('serviceWorker' in navigator) {
          const regs = await navigator.serviceWorker.getRegistrations();
          await Promise.all(regs.map((r) => r.unregister()));
        }
      } catch {
        // ignore errors and proceed to reload
      }
      const url = new URL(window.location.href);
      url.searchParams.set('_u', String(Date.now()));
      window.location.replace(url.toString());
    });
  }

  // --- Browser History (iOS swipe-back / back button) ---
  window.addEventListener('popstate', (e) => {
    state.currentPage = (e.state && e.state.page) || 'home';
    state.settingsFeedback = null;
    render();
  });

  // --- Init (with automatic PWA update check & reload) ---
  if ('serviceWorker' in navigator) {
    let reloadingForUpdate = false;
    const hadController = Boolean(navigator.serviceWorker.controller);

    navigator.serviceWorker.addEventListener('controllerchange', () => {
      if (!hadController || reloadingForUpdate) return;
      reloadingForUpdate = true;
      window.location.reload();
    });

    window.addEventListener('load', () => {
      navigator.serviceWorker
        .register('./sw.js', { updateViaCache: 'none' })
        .then((reg) => {
          void reg.update();
          document.addEventListener('visibilitychange', () => {
            if (document.visibilityState === 'visible') {
              void reg.update();
            }
          });
        })
        .catch(() => {});
    });
  }

  if (state.config.demoMode) {
    enableDemoMode(true);
  } else {
    const cached = loadDataCache(getCacheScope());
    if (cached) {
      state.spreadsheetTitle = cached.spreadsheetTitle || '';
      state.sheets = Array.isArray(cached.sheets) ? cached.sheets : [];
      state.selectedSheet = cached.selectedSheet || '';
      state.parsedData = cached.parsedData;
    }
    if (isReadyToSync()) {
      void loadMetaAndInitialSheet(state.token, state.config.spreadsheetId);
    } else {
      render();
    }
  }
})();
