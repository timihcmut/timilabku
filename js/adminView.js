(function (root) {
  'use strict';

  var QuizApp = (root.QuizApp = root.QuizApp || {});
  var SVG_NS = 'http://www.w3.org/2000/svg';
  var SESSION_STORAGE_KEY = 'quiz_app_admin_session_v1';
  var SESSION_TTL_MS = 2 * 60 * 60 * 1000;
  var MAX_FAILED_ATTEMPTS = 5;
  var LOCKOUT_MS = 30 * 1000;
  var QUESTIONS_PER_PAGE = 25;
  var OPTION_KEYS = ['A', 'B', 'C', 'D'];

  var renderToken = 0;
  var activeState = null;
  var failedAttempts = 0;
  var lockoutUntil = 0;

  /* ========================================================================
     DOM & Utility Helpers
     ======================================================================== */

  function el(tag, className, text) {
    var node = document.createElement(tag);
    if (className) {
      node.className = className;
    }
    if (text !== undefined && text !== null) {
      node.textContent = String(text);
    }
    return node;
  }

  function createSvgIcon(type) {
    var svg = document.createElementNS(SVG_NS, 'svg');
    svg.setAttribute('class', 'icon');
    svg.setAttribute('viewBox', '0 0 24 24');
    svg.setAttribute('fill', 'none');
    svg.setAttribute('stroke', 'currentColor');
    svg.setAttribute('stroke-width', '2');
    svg.setAttribute('stroke-linecap', 'round');
    svg.setAttribute('stroke-linejoin', 'round');
    svg.setAttribute('aria-hidden', 'true');

    function add(tag, attrs) {
      var shape = document.createElementNS(SVG_NS, tag);
      var keys = Object.keys(attrs);
      for (var i = 0; i < keys.length; i += 1) {
        shape.setAttribute(keys[i], String(attrs[keys[i]]));
      }
      svg.appendChild(shape);
    }

    if (type === 'shield') {
      add('path', { d: 'M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10z' });
    } else if (type === 'save') {
      add('path', { d: 'M19 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h11l5 5v11a2 2 0 0 1-2 2z' });
      add('polyline', { points: '17 21 17 13 7 13 7 21' });
      add('polyline', { points: '7 3 7 8 15 8' });
    } else if (type === 'download') {
      add('path', { d: 'M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4' });
      add('polyline', { points: '7 10 12 15 17 10' });
      add('line', { x1: 12, y1: 15, x2: 12, y2: 3 });
    } else if (type === 'plus') {
      add('line', { x1: 12, y1: 5, x2: 12, y2: 19 });
      add('line', { x1: 5, y1: 12, x2: 19, y2: 12 });
    } else if (type === 'logout') {
      add('path', { d: 'M9 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h4' });
      add('polyline', { points: '16 17 21 12 16 7' });
      add('line', { x1: 21, y1: 12, x2: 9, y2: 12 });
    } else if (type === 'eye') {
      add('path', { d: 'M1 12s4-8 11-8 11 8 11 8-4 8-11 8-11-8-11-8z' });
      add('circle', { cx: 12, cy: 12, r: 3 });
    }

    return svg;
  }

  function notifyToast(message, type) {
    if (QuizApp.App && typeof QuizApp.App.showToast === 'function') {
      QuizApp.App.showToast(message, type);
    }
  }

  function askConfirm(opts) {
    if (QuizApp.App && typeof QuizApp.App.showConfirm === 'function') {
      return QuizApp.App.showConfirm(opts);
    }
    return Promise.resolve(false);
  }

  function navigateHome() {
    if (QuizApp.App && typeof QuizApp.App.navigate === 'function') {
      QuizApp.App.navigate('home');
    } else {
      root.location.hash = '#home';
    }
  }

  function cloneJson(obj) {
    return JSON.parse(JSON.stringify(obj));
  }

  function normalizeQuestionKey(text) {
    if (typeof text !== 'string') return '';
    return text
      .replace(/^\s*(?:câu|cau|question|bài)\s*\d+\s*[:.)\-–—]\s*/i, '')
      .toLowerCase()
      .replace(/[“”"'‘’`]/g, '')
      .replace(/[.,;:?!…()\[\]{}\-–—/\\]+/g, ' ')
      .replace(/\s+/g, ' ')
      .trim();
  }

  function warnIfStorageError() {
    var DataLoader = QuizApp.DataLoader;
    if (DataLoader && typeof DataLoader.getLastAdminSaveError === 'function') {
      var errMsg = DataLoader.getLastAdminSaveError();
      if (errMsg) {
        notifyToast(errMsg, 'error');
        return true;
      }
    }
    return false;
  }

  function getFloatingUndoHost() {
    var host = document.getElementById('admin-undo-floating-host');
    if (!host && document.body) {
      host = document.createElement('div');
      host.id = 'admin-undo-floating-host';
      host.className = 'admin-undo-floating-host';
      document.body.appendChild(host);
    }
    return host;
  }

  function clearFloatingUndoHost() {
    var host = document.getElementById('admin-undo-floating-host');
    if (host) {
      host.textContent = '';
    }
  }

  function removeFloatingUndoHost() {
    var host = document.getElementById('admin-undo-floating-host');
    if (host && host.parentNode) {
      host.parentNode.removeChild(host);
    }
  }

  function normalizeSearchText(str) {
    if (typeof str !== 'string') return '';
    return str
      .toLowerCase()
      .replace(/[đð]/g, 'd')
      .normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '')
      .trim();
  }

  function downloadJsonFile(filename, dataObj) {
    var text = JSON.stringify(dataObj, null, 2) + '\n';
    var blob = new Blob([text], { type: 'application/json;charset=utf-8' });
    var url = URL.createObjectURL(blob);
    var a = document.createElement('a');
    a.href = url;
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    setTimeout(function () {
      URL.revokeObjectURL(url);
    }, 1000);
  }

  /* ========================================================================
     PBKDF2-HMAC-SHA256 (Web Crypto + Pure-JS Fallback for HTTP LAN)
     ======================================================================== */

  function utf8ToBytes(str) {
    if (typeof TextEncoder !== 'undefined') {
      return new TextEncoder().encode(String(str));
    }
    var utf8 = unescape(encodeURIComponent(String(str)));
    var arr = new Uint8Array(utf8.length);
    for (var i = 0; i < utf8.length; i += 1) {
      arr[i] = utf8.charCodeAt(i);
    }
    return arr;
  }

  function bytesToHex(bytes) {
    var out = '';
    for (var i = 0; i < bytes.length; i += 1) {
      out += ('0' + (bytes[i] & 0xff).toString(16)).slice(-2);
    }
    return out;
  }

  var SHA256_K = [
    0x428a2f98, 0x71374491, 0xb5c0fbcf, 0xe9b5dba5, 0x3956c25b, 0x59f111f1, 0x923f82a4, 0xab1c5ed5,
    0xd807aa98, 0x12835b01, 0x243185be, 0x550c7dc3, 0x72be5d74, 0x80deb1fe, 0x9bdc06a7, 0xc19bf174,
    0xe49b69c1, 0xefbe4786, 0x0fc19dc6, 0x240ca1cc, 0x2de92c6f, 0x4a7484aa, 0x5cb0a9dc, 0x76f988da,
    0x983e5152, 0xa831c66d, 0xb00327c8, 0xbf597fc7, 0xc6e00bf3, 0xd5a79147, 0x06ca6351, 0x14292967,
    0x27b70a85, 0x2e1b2138, 0x4d2c6dfc, 0x53380d13, 0x650a7354, 0x766a0abb, 0x81c2c92e, 0x92722c85,
    0xa2bfe8a1, 0xa81a664b, 0xc24b8b70, 0xc76c51a3, 0xd192e819, 0xd6990624, 0xf40e3585, 0x106aa070,
    0x19a4c116, 0x1e376c08, 0x2748774c, 0x34b0bcb5, 0x391c0cb3, 0x4ed8aa4a, 0x5b9cca4f, 0x682e6ff3,
    0x748f82ee, 0x78a5636f, 0x84c87814, 0x8cc70208, 0x90befffa, 0xa4506ceb, 0xbef9a3f7, 0xc67178f2
  ];

  function sha256Bytes(msgBytes) {
    var len = msgBytes.length;
    var bitLenHi = Math.floor((len * 8) / 0x100000000);
    var bitLenLo = (len * 8) >>> 0;
    var totalLen = Math.ceil((len + 9) / 64) * 64;
    var buf = new Uint8Array(totalLen);
    buf.set(msgBytes);
    buf[len] = 0x80;
    var dv = new DataView(buf.buffer);
    dv.setUint32(totalLen - 8, bitLenHi, false);
    dv.setUint32(totalLen - 4, bitLenLo, false);

    var h0 = 0x6a09e667, h1 = 0xbb67ae85, h2 = 0x3c6ef372, h3 = 0xa54ff53a;
    var h4 = 0x510e527f, h5 = 0x9b05688c, h6 = 0x1f83d9ab, h7 = 0x5be0cd19;
    var w = new Uint32Array(64);

    for (var offset = 0; offset < totalLen; offset += 64) {
      for (var i = 0; i < 16; i += 1) {
        w[i] = dv.getUint32(offset + i * 4, false);
      }
      for (var j = 16; j < 64; j += 1) {
        var s0 = ((w[j - 15] >>> 7) | (w[j - 15] << 25)) ^ ((w[j - 15] >>> 18) | (w[j - 15] << 14)) ^ (w[j - 15] >>> 3);
        var s1 = ((w[j - 2] >>> 17) | (w[j - 2] << 15)) ^ ((w[j - 2] >>> 19) | (w[j - 2] << 13)) ^ (w[j - 2] >>> 10);
        w[j] = (w[j - 16] + s0 + w[j - 7] + s1) >>> 0;
      }

      var a = h0, b = h1, c = h2, d = h3, e = h4, f = h5, g = h6, h = h7;
      for (var k = 0; k < 64; k += 1) {
        var S1 = ((e >>> 6) | (e << 26)) ^ ((e >>> 11) | (e << 21)) ^ ((e >>> 25) | (e << 7));
        var ch = (e & f) ^ ((~e) & g);
        var temp1 = (h + S1 + ch + SHA256_K[k] + w[k]) >>> 0;
        var S0 = ((a >>> 2) | (a << 30)) ^ ((a >>> 13) | (a << 19)) ^ ((a >>> 22) | (a << 10));
        var maj = (a & b) ^ (a & c) ^ (b & c);
        var temp2 = (S0 + maj) >>> 0;

        h = g; g = f; f = e; e = (d + temp1) >>> 0;
        d = c; c = b; b = a; a = (temp1 + temp2) >>> 0;
      }

      h0 = (h0 + a) >>> 0; h1 = (h1 + b) >>> 0; h2 = (h2 + c) >>> 0; h3 = (h3 + d) >>> 0;
      h4 = (h4 + e) >>> 0; h5 = (h5 + f) >>> 0; h6 = (h6 + g) >>> 0; h7 = (h7 + h) >>> 0;
    }

    var out = new Uint8Array(32);
    var outDv = new DataView(out.buffer);
    outDv.setUint32(0, h0, false); outDv.setUint32(4, h1, false);
    outDv.setUint32(8, h2, false); outDv.setUint32(12, h3, false);
    outDv.setUint32(16, h4, false); outDv.setUint32(20, h5, false);
    outDv.setUint32(24, h6, false); outDv.setUint32(28, h7, false);
    return out;
  }

  function hmacSha256Bytes(keyBytes, msgBytes) {
    var k = keyBytes.length > 64 ? sha256Bytes(keyBytes) : keyBytes;
    var ipad = new Uint8Array(64 + msgBytes.length);
    var opad = new Uint8Array(64 + 32);
    for (var i = 0; i < 64; i += 1) {
      var b = i < k.length ? k[i] : 0;
      ipad[i] = b ^ 0x36;
      opad[i] = b ^ 0x5c;
    }
    ipad.set(msgBytes, 64);
    var inner = sha256Bytes(ipad);
    opad.set(inner, 64);
    return sha256Bytes(opad);
  }

  function pbkdf2Sha256SyncHex(password, salt, iterations) {
    var pwdBytes = utf8ToBytes(password);
    var saltBytes = utf8ToBytes(salt);
    var blockInput = new Uint8Array(saltBytes.length + 4);
    blockInput.set(saltBytes);
    blockInput[saltBytes.length] = 0;
    blockInput[saltBytes.length + 1] = 0;
    blockInput[saltBytes.length + 2] = 0;
    blockInput[saltBytes.length + 3] = 1;

    var u = hmacSha256Bytes(pwdBytes, blockInput);
    var t = new Uint8Array(u);
    for (var i = 1; i < iterations; i += 1) {
      u = hmacSha256Bytes(pwdBytes, u);
      for (var b = 0; b < 32; b += 1) {
        t[b] ^= u[b];
      }
    }
    return bytesToHex(t);
  }

  async function derivePbkdf2Hex(password, salt, iterations) {
    try {
      if (root.crypto && root.crypto.subtle && typeof root.crypto.subtle.importKey === 'function') {
        var keyMaterial = await root.crypto.subtle.importKey(
          'raw',
          utf8ToBytes(password),
          { name: 'PBKDF2' },
          false,
          ['deriveBits']
        );
        var bits = await root.crypto.subtle.deriveBits(
          {
            name: 'PBKDF2',
            salt: utf8ToBytes(salt),
            iterations: iterations,
            hash: 'SHA-256'
          },
          keyMaterial,
          256
        );
        return bytesToHex(new Uint8Array(bits));
      }
    } catch (err) {
      // Fallback to pure JS below
    }
    return pbkdf2Sha256SyncHex(password, salt, iterations);
  }

  function constantTimeEquals(a, b) {
    if (typeof a !== 'string' || typeof b !== 'string' || a.length !== b.length) {
      return false;
    }
    var diff = 0;
    for (var i = 0; i < a.length; i += 1) {
      diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
    }
    return diff === 0;
  }

  /* ========================================================================
     Session Storage & Local Server API
     ======================================================================== */

  function readSession() {
    try {
      var raw = root.sessionStorage ? root.sessionStorage.getItem(SESSION_STORAGE_KEY) : null;
      if (!raw) return null;
      var parsed = JSON.parse(raw);
      return parsed && typeof parsed === 'object' ? parsed : null;
    } catch (err) {
      return null;
    }
  }

  function writeSession(session) {
    try {
      if (root.sessionStorage) {
        root.sessionStorage.setItem(SESSION_STORAGE_KEY, JSON.stringify(session));
      }
    } catch (err) {
      // Ignore sessionStorage errors
    }
  }

  function clearSession() {
    try {
      if (root.sessionStorage) {
        root.sessionStorage.removeItem(SESSION_STORAGE_KEY);
      }
    } catch (err) {
      // Ignore sessionStorage errors
    }
  }

  function isSessionValid(session, config) {
    if (!session || !config) return false;
    if (typeof session.expiresAt !== 'number' || Date.now() >= session.expiresAt) return false;
    if (session.username !== config.username) return false;
    if (session.configUpdatedAt !== config.updatedAt) return false;
    return true;
  }

  async function probeLocalServer() {
    try {
      var resp = await root.fetch('./api/admin/status', { cache: 'no-store' });
      if (!resp || !resp.ok) return false;
      var data = await resp.json();
      return Boolean(data && data.ok);
    } catch (err) {
      return false;
    }
  }

  async function loginLocalServer(username, password) {
    try {
      var resp = await root.fetch('./api/admin/login', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ username: username, password: password })
      });
      if (!resp || !resp.ok) return null;
      var data = await resp.json();
      return data && data.ok && data.token ? data.token : null;
    } catch (err) {
      return null;
    }
  }

  async function logoutLocalServer(token) {
    if (!token) return;
    try {
      await root.fetch('./api/admin/logout', {
        method: 'POST',
        headers: { 'X-Admin-Token': token }
      });
    } catch (err) {
      // Ignore network errors on logout
    }
  }

  /* ========================================================================
     Data Loading & Bank Helpers
     ======================================================================== */

  async function loadAllSubjectsAndBanks(state) {
    var DataLoader = QuizApp.DataLoader;
    var subjects = await DataLoader.loadSubjects();
    state.subjects = subjects.map(function (s) {
      return cloneJson(s);
    });

    if (
      !state.selectedSubjectCode ||
      !state.subjects.some(function (s) { return s.code === state.selectedSubjectCode; })
    ) {
      state.selectedSubjectCode = state.subjects.length > 0 ? state.subjects[0].code : '';
    }

    await ensureBankLoaded(state, state.selectedSubjectCode);
  }

  async function ensureBankLoaded(state, subjectCode) {
    if (!subjectCode) return null;
    if (state.banksByCode[subjectCode]) {
      return state.banksByCode[subjectCode];
    }
    var meta = state.subjects.find(function (s) { return s.code === subjectCode; });
    if (!meta) return null;

    var bank = await QuizApp.DataLoader.loadSubjectQuestions(meta);
    var copy = {
      subjectCode: bank.subjectCode,
      subjectName: bank.subjectName,
      dataFile: meta.dataFile,
      studyMaterials: cloneJson(Array.isArray(bank.studyMaterials) ? bank.studyMaterials : []),
      examSets: cloneJson(Array.isArray(bank.examSets) ? bank.examSets : []),
      deletedQuestionKeys: cloneJson(Array.isArray(bank.deletedQuestionKeys) ? bank.deletedQuestionKeys : []),
      questions: cloneJson(Array.isArray(bank.questions) ? bank.questions : [])
    };
    state.banksByCode[subjectCode] = copy;
    return copy;
  }

  function clearPendingUndo(state) {
    if (!state || !state.pendingUndo) {
      clearFloatingUndoHost();
      return;
    }
    if (state.pendingUndo.timerId) {
      clearInterval(state.pendingUndo.timerId);
    }
    state.pendingUndo = null;
    clearFloatingUndoHost();
  }

  function renderUndoBanner(container, state, bank) {
    var undoHost = getFloatingUndoHost();
    if (!undoHost) return;
    undoHost.textContent = '';
    var pending = state.pendingUndo;
    if (!pending || pending.subjectCode !== state.selectedSubjectCode || !bank) {
      return;
    }

    var banner = el('div', 'admin-undo-banner');
    banner.setAttribute('role', 'status');
    banner.setAttribute('aria-live', 'polite');

    var topRow = el('div', 'row-wrap');
    topRow.style.justifyContent = 'space-between';
    topRow.style.alignItems = 'center';
    topRow.style.width = '100%';

    var infoWrap = el('div', 'stack-sm');
    infoWrap.style.gap = '2px';
    var msgText = el(
      'strong',
      'text-sm',
      'Đã xóa câu hỏi ' + pending.question.id + '. Bạn có ' + pending.remainingSec + ' giây để hoàn tác.'
    );
    var preview = (pending.question.question || '').slice(0, 90);
    if ((pending.question.question || '').length > 90) preview += '...';
    infoWrap.appendChild(msgText);
    if (preview) {
      infoWrap.appendChild(el('span', 'text-xs text-secondary', preview));
    }

    var actionsWrap = el('div', 'row-wrap');
    var undoBtn = el('button', 'btn btn-warning btn-sm', 'Hoàn tác (' + pending.remainingSec + 's)');
    undoBtn.type = 'button';
    undoBtn.addEventListener('click', function () {
      if (state !== activeState || !state.pendingUndo) return;
      var savedScrollY = root.scrollY || 0;
      var restoreData = state.pendingUndo;
      clearPendingUndo(state);
      var insertAt = Math.min(Math.max(0, restoreData.index), bank.questions.length);
      bank.questions.splice(insertAt, 0, restoreData.question);
      if (restoreData.addedDeletedKey && restoreData.deletedKey && Array.isArray(bank.deletedQuestionKeys)) {
        bank.deletedQuestionKeys = bank.deletedQuestionKeys.filter(function (k) {
          return k !== restoreData.deletedKey;
        });
      }
      if (state.dirtyBankCodes) state.dirtyBankCodes.add(restoreData.subjectCode);
      syncSubjectSummaryFromBank(state, restoreData.subjectCode);
      QuizApp.DataLoader.saveAdminBankOverride(restoreData.subjectCode, bank, bank.dataFile);
      QuizApp.DataLoader.saveAdminSubjectsOverride(state.subjects);
      warnIfStorageError();
      notifyToast('Đã khôi phục câu hỏi ' + restoreData.question.id, 'success');
      renderDashboard(container, state);
      root.scrollTo(0, savedScrollY);
    });

    var dismissBtn = el('button', 'btn btn-ghost btn-sm', 'Đóng');
    dismissBtn.type = 'button';
    dismissBtn.addEventListener('click', function () {
      clearPendingUndo(state);
    });

    actionsWrap.appendChild(undoBtn);
    actionsWrap.appendChild(dismissBtn);

    topRow.appendChild(infoWrap);
    topRow.appendChild(actionsWrap);

    var progressTrack = el('div', 'admin-undo-progress');
    var progressFill = el('div', 'admin-undo-progress-fill');
    progressFill.style.width = (pending.remainingSec * 20) + '%';
    progressTrack.appendChild(progressFill);

    banner.appendChild(topRow);
    banner.appendChild(progressTrack);
    undoHost.appendChild(banner);

    pending.updateUi = function (remaining) {
      msgText.textContent = 'Đã xóa câu hỏi ' + pending.question.id + '. Bạn có ' + remaining + ' giây để hoàn tác.';
      undoBtn.textContent = 'Hoàn tác (' + remaining + 's)';
      progressFill.style.width = (Math.max(0, remaining) * 20) + '%';
    };
  }

  function syncSubjectSummaryFromBank(state, subjectCode) {
    var bank = state.banksByCode[subjectCode];
    if (!bank) return;
    for (var i = 0; i < state.subjects.length; i += 1) {
      if (state.subjects[i].code === subjectCode) {
        state.subjects[i].questionCount = bank.questions.length;
        state.subjects[i].chapterCount = bank.studyMaterials.length > 0
          ? bank.studyMaterials.length
          : collectBankTopics(bank).length;
        state.subjects[i].hasStudyMaterials = bank.studyMaterials.length > 0;
        break;
      }
    }
  }

  function collectBankTopics(bank) {
    var seen = new Set();
    var out = [];
    var mats = Array.isArray(bank && bank.studyMaterials) ? bank.studyMaterials : [];
    for (var m = 0; m < mats.length; m += 1) {
      if (mats[m] && mats[m].topic && !seen.has(mats[m].topic)) {
        seen.add(mats[m].topic);
        out.push(mats[m].topic);
      }
    }
    var qs = Array.isArray(bank && bank.questions) ? bank.questions : [];
    for (var i = 0; i < qs.length; i += 1) {
      var t = qs[i] && qs[i].topic ? qs[i].topic : 'Kiến thức chung';
      if (!seen.has(t)) {
        seen.add(t);
        out.push(t);
      }
    }
    return out;
  }

  function generateNextQuestionId(bank, subjectCode) {
    var prefix = (subjectCode || 'Q') + '-';
    var maxNum = 0;
    var used = new Set();
    var qs = Array.isArray(bank && bank.questions) ? bank.questions : [];
    for (var i = 0; i < qs.length; i += 1) {
      var id = String(qs[i].id || '');
      used.add(id);
      if (id.indexOf(prefix) === 0) {
        var tail = id.slice(prefix.length);
        if (/^\d+$/.test(tail)) {
          var n = parseInt(tail, 10);
          if (n > maxNum) maxNum = n;
        }
      }
    }
    var next = maxNum + 1;
    while (used.has(prefix + String(next).padStart(3, '0'))) {
      next += 1;
    }
    return prefix + String(next).padStart(3, '0');
  }

  /* ========================================================================
     Render: Login Screen
     ======================================================================== */

  function renderLoginScreen(container, state) {
    container.textContent = '';

    var wrap = el('div', 'admin-login-wrap');
    var card = el('section', 'card admin-login-card stack-md');

    var head = el('div', 'stack-sm');
    var badgeRow = el('div', 'row-wrap');
    var shieldBadge = el('span', 'badge badge-primary');
    shieldBadge.appendChild(createSvgIcon('shield'));
    shieldBadge.appendChild(el('span', '', 'Khu vực quản trị riêng'));
    badgeRow.appendChild(shieldBadge);
    if (state.localServerAvailable) {
      badgeRow.appendChild(el('span', 'badge badge-success', 'Máy chủ cục bộ sẵn sàng'));
    }

    head.appendChild(badgeRow);
    head.appendChild(el('h1', 'view-title', 'Đăng nhập Quản trị (Admin)'));
    head.appendChild(
      el(
        'p',
        'text-secondary text-sm',
        'Người học thông thường không cần tài khoản. Chỉ trang Quản trị (thêm, sửa, xóa môn học, chương lý thuyết và câu hỏi) mới yêu cầu đăng nhập.'
      )
    );
    card.appendChild(head);

    var form = document.createElement('form');
    form.className = 'stack-md';
    form.autocomplete = 'on';

    var userGroup = el('div', 'admin-field');
    var userLabel = el('label', 'config-label', 'Tài khoản Admin');
    userLabel.setAttribute('for', 'admin-login-username');
    var userInput = el('input', 'input');
    userInput.id = 'admin-login-username';
    userInput.type = 'text';
    userInput.required = true;
    userInput.autocomplete = 'username';
    userInput.placeholder = 'Nhập tên tài khoản...';
    userGroup.appendChild(userLabel);
    userGroup.appendChild(userInput);

    var passGroup = el('div', 'admin-field');
    var passLabel = el('label', 'config-label', 'Mật khẩu');
    passLabel.setAttribute('for', 'admin-login-password');
    var passRow = el('div', 'admin-password-row');
    var passInput = el('input', 'input');
    passInput.id = 'admin-login-password';
    passInput.type = 'password';
    passInput.required = true;
    passInput.autocomplete = 'current-password';
    passInput.placeholder = 'Nhập mật khẩu...';

    var togglePassBtn = el('button', 'btn btn-outline btn-sm');
    togglePassBtn.type = 'button';
    togglePassBtn.setAttribute('aria-label', 'Hiện hoặc ẩn mật khẩu');
    togglePassBtn.appendChild(createSvgIcon('eye'));
    togglePassBtn.addEventListener('click', function () {
      passInput.type = passInput.type === 'password' ? 'text' : 'password';
    });

    passRow.appendChild(passInput);
    passRow.appendChild(togglePassBtn);
    passGroup.appendChild(passLabel);
    passGroup.appendChild(passRow);

    var errBanner = el('div', 'feedback-banner is-wrong hidden');
    errBanner.setAttribute('role', 'alert');

    var btnRow = el('div', 'row-wrap');
    var submitBtn = el('button', 'btn btn-primary btn-lg', 'Đăng nhập');
    submitBtn.type = 'submit';
    var homeBtn = el('button', 'btn btn-outline', 'Về Trang chủ');
    homeBtn.type = 'button';
    homeBtn.addEventListener('click', navigateHome);
    btnRow.appendChild(submitBtn);
    btnRow.appendChild(homeBtn);

    var hintP = el(
      'p',
      'text-xs text-muted',
      'Mẹo: Để đổi tài khoản/mật khẩu và cập nhật lên web, hãy chạy tệp doi_tai_khoan_admin.bat trong thư mục gốc dự án.'
    );

    form.appendChild(userGroup);
    form.appendChild(passGroup);
    form.appendChild(errBanner);
    form.appendChild(btnRow);
    form.appendChild(hintP);
    card.appendChild(form);
    wrap.appendChild(card);
    container.appendChild(wrap);

    form.addEventListener('submit', async function (e) {
      e.preventDefault();
      if (state !== activeState) return;

      var now = Date.now();
      if (now < lockoutUntil) {
        var waitSec = Math.ceil((lockoutUntil - now) / 1000);
        errBanner.textContent = 'Bạn nhập sai quá nhiều lần. Vui lòng thử lại sau ' + waitSec + ' giây.';
        errBanner.classList.remove('hidden');
        return;
      }

      var username = userInput.value.trim();
      var password = passInput.value;
      if (!username || !password) {
        errBanner.textContent = 'Vui lòng nhập đầy đủ tài khoản và mật khẩu.';
        errBanner.classList.remove('hidden');
        return;
      }

      submitBtn.disabled = true;
      submitBtn.textContent = 'Đang xác thực...';
      errBanner.classList.add('hidden');

      try {
        var cfg = state.adminConfig;
        var expectedUser = String(cfg.username || '').trim();
        var salt = String(cfg.salt || '');
        var iterations = Number(cfg.iterations) || 120000;
        var expectedHash = String(cfg.passwordHash || '').toLowerCase();

        var derivedHex = await derivePbkdf2Hex(password, salt, iterations);
        var valid =
          constantTimeEquals(username, expectedUser) &&
          constantTimeEquals(derivedHex.toLowerCase(), expectedHash);

        if (!valid) {
          failedAttempts += 1;
          if (failedAttempts >= MAX_FAILED_ATTEMPTS) {
            lockoutUntil = Date.now() + LOCKOUT_MS;
            failedAttempts = 0;
            errBanner.textContent = 'Sai thông tin đăng nhập quá 5 lần. Tạm khóa 30 giây.';
          } else {
            errBanner.textContent = 'Tài khoản hoặc mật khẩu không đúng.';
          }
          errBanner.classList.remove('hidden');
          submitBtn.disabled = false;
          submitBtn.textContent = 'Đăng nhập';
          return;
        }

        failedAttempts = 0;
        lockoutUntil = 0;

        var localToken = null;
        if (state.localServerAvailable) {
          localToken = await loginLocalServer(username, password);
        }

        var session = {
          username: expectedUser,
          configUpdatedAt: cfg.updatedAt,
          expiresAt: Date.now() + SESSION_TTL_MS,
          localToken: localToken
        };
        writeSession(session);
        state.session = session;
        notifyToast('Đăng nhập quản trị thành công!', 'success');

        await loadAllSubjectsAndBanks(state);
        if (state !== activeState) return;
        renderDashboard(container, state);
      } catch (err) {
        errBanner.textContent = err && err.message ? err.message : 'Lỗi xác thực đăng nhập.';
        errBanner.classList.remove('hidden');
        submitBtn.disabled = false;
        submitBtn.textContent = 'Đăng nhập';
      }
    });

    setTimeout(function () {
      userInput.focus();
    }, 0);
  }

  /* ========================================================================
     Render: Admin Dashboard Shell & Actions
     ======================================================================== */

  async function saveChangesToLocalServer(container, state) {
    if (!state.localServerAvailable) {
      notifyToast('Không phát hiện máy chủ cục bộ (hãy mở qua mo_web_admin.bat để lưu trực tiếp).', 'error');
      return;
    }
    if (!state.session || !state.session.localToken) {
      notifyToast('Phiên máy chủ cục bộ cần đăng nhập lại để ghi tệp.', 'error');
      clearSession();
      state.session = null;
      renderLoginScreen(container, state);
      return;
    }

    var DataLoader = QuizApp.DataLoader;
    var overrides = DataLoader.getAdminOverrides();
    var mergedBanks = Object.assign({}, overrides.banks || {});
    if (state.dirtyBankCodes) {
      state.dirtyBankCodes.forEach(function (code) {
        var memBank = state.banksByCode[code];
        if (!memBank) return;
        mergedBanks[code] = {
          subjectCode: memBank.subjectCode || code,
          subjectName: memBank.subjectName || code,
          dataFile: memBank.dataFile || '',
          studyMaterials: Array.isArray(memBank.studyMaterials) ? memBank.studyMaterials : [],
          examSets: Array.isArray(memBank.examSets) ? memBank.examSets : [],
          deletedQuestionKeys: Array.isArray(memBank.deletedQuestionKeys) ? memBank.deletedQuestionKeys : [],
          questions: Array.isArray(memBank.questions) ? memBank.questions : []
        };
      });
    }
    var payload = {
      subjects: state.subjects,
      banks: mergedBanks,
      deletedFiles: overrides.deletedFiles || []
    };

    try {
      var resp = await root.fetch('./api/admin/save', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'X-Admin-Token': state.session.localToken
        },
        body: JSON.stringify(payload)
      });
      var data = await resp.json();
      if (!resp.ok || !data.ok) {
        if (resp.status === 401) {
          clearSession();
          state.session = null;
          renderLoginScreen(container, state);
        }
        notifyToast(data && data.error ? data.error : 'Không thể lưu tệp lên máy chủ cục bộ.', 'error');
        return;
      }

      if (state.dirtyBankCodes) state.dirtyBankCodes.clear();
      DataLoader.clearAdminOverrides();
      state.banksByCode = {};
      await loadAllSubjectsAndBanks(state);
      if (state !== activeState) return;
      notifyToast('Đã lưu trực tiếp vào thư mục data/ (' + (data.savedFiles || []).join(', ') + ')!', 'success');
      renderDashboard(container, state);
    } catch (err) {
      notifyToast('Lỗi kết nối khi lưu lên máy chủ cục bộ.', 'error');
    }
  }

  function renderDashboard(container, state) {
    container.textContent = '';

    var DataLoader = QuizApp.DataLoader;
    var hasDraft = DataLoader.hasAdminOverrides();

    var rootWrap = el('div', 'stack-lg');

    // Top Admin Bar
    var toolbar = el('section', 'card admin-toolbar stack-md');
    var topRow = el('div', 'view-header-bar');
    topRow.style.marginBottom = '0';

    var titleWrap = el('div', 'stack-sm');
    titleWrap.appendChild(el('h1', 'view-title', 'Trang Quản trị Nội dung (Admin)'));
    var badges = el('div', 'row-wrap');
    badges.appendChild(el('span', 'badge badge-code', 'Admin: ' + (state.session ? state.session.username : '')));
    badges.appendChild(
      el(
        'span',
        'badge ' + (state.localServerAvailable ? 'badge-success' : 'badge-neutral'),
        state.localServerAvailable ? 'Chế độ: Lưu trực tiếp vào data/' : 'Chế độ web tĩnh: Lưu nháp & Xuất JSON'
      )
    );
    if (hasDraft) {
      badges.appendChild(el('span', 'badge badge-warning', 'Có thay đổi chưa xuất/lưu tệp'));
    }
    titleWrap.appendChild(badges);

    var actions = el('div', 'admin-toolbar-actions row-wrap');

    if (state.localServerAvailable) {
      var saveDiskBtn = el('button', 'btn btn-success btn-sm');
      saveDiskBtn.type = 'button';
      saveDiskBtn.appendChild(createSvgIcon('save'));
      saveDiskBtn.appendChild(el('span', '', 'Lưu trực tiếp vào data/'));
      saveDiskBtn.addEventListener('click', function () {
        saveChangesToLocalServer(container, state);
      });
      actions.appendChild(saveDiskBtn);
    }

    var exportSubsBtn = el('button', 'btn btn-outline btn-sm');
    exportSubsBtn.type = 'button';
    exportSubsBtn.appendChild(createSvgIcon('download'));
    exportSubsBtn.appendChild(el('span', '', 'Xuất subjects.json'));
    exportSubsBtn.addEventListener('click', function () {
      downloadJsonFile('subjects.json', { subjects: state.subjects });
      notifyToast('Đã tải xuống subjects.json', 'success');
    });
    actions.appendChild(exportSubsBtn);

    var exportBankBtn = el('button', 'btn btn-outline btn-sm');
    exportBankBtn.type = 'button';
    exportBankBtn.disabled = !state.selectedSubjectCode || !state.banksByCode[state.selectedSubjectCode];
    exportBankBtn.appendChild(createSvgIcon('download'));
    exportBankBtn.appendChild(el('span', '', 'Xuất JSON môn đang chọn'));
    exportBankBtn.addEventListener('click', function () {
      var bank = state.banksByCode[state.selectedSubjectCode];
      if (!bank) return;
      var filename = (bank.dataFile || (state.selectedSubjectCode.toLowerCase() + '.json')).split('/').pop();
      var exportPayload = {
        subjectCode: bank.subjectCode,
        subjectName: bank.subjectName,
        studyMaterials: bank.studyMaterials,
        questions: bank.questions
      };
      if (Array.isArray(bank.examSets) && bank.examSets.length > 0) {
        exportPayload.examSets = bank.examSets;
      }
      if (Array.isArray(bank.deletedQuestionKeys) && bank.deletedQuestionKeys.length > 0) {
        exportPayload.deletedQuestionKeys = bank.deletedQuestionKeys;
      }
      downloadJsonFile(filename, exportPayload);
      notifyToast('Đã tải xuống ' + filename, 'success');
    });
    actions.appendChild(exportBankBtn);

    var resetDraftBtn = el('button', 'btn btn-outline btn-sm', 'Hoàn tác bản nháp');
    resetDraftBtn.type = 'button';
    resetDraftBtn.disabled = !hasDraft;
    resetDraftBtn.addEventListener('click', async function () {
      var ok = await askConfirm({
        title: 'Hoàn tác thay đổi cục bộ?',
        message: 'Mọi chỉnh sửa chưa lưu trực tiếp hoặc chưa xuất tệp trên trình duyệt sẽ bị xóa để tải lại dữ liệu gốc từ máy chủ.',
        confirmText: 'Hoàn tác',
        danger: true
      });
      if (!ok || state !== activeState) return;
      clearPendingUndo(state);
      if (state.dirtyBankCodes) state.dirtyBankCodes.clear();
      DataLoader.clearAdminOverrides();
      state.banksByCode = {};
      state.editingSubjectCode = null;
      state.editingChapterIndex = null;
      state.editingQuestionId = null;
      await loadAllSubjectsAndBanks(state);
      if (state !== activeState) return;
      notifyToast('Đã hoàn tác về dữ liệu gốc.', 'info');
      renderDashboard(container, state);
    });
    actions.appendChild(resetDraftBtn);

    var logoutBtn = el('button', 'btn btn-danger btn-sm');
    logoutBtn.type = 'button';
    logoutBtn.appendChild(createSvgIcon('logout'));
    logoutBtn.appendChild(el('span', '', 'Đăng xuất'));
    logoutBtn.addEventListener('click', async function () {
      clearPendingUndo(state);
      var tok = state.session ? state.session.localToken : null;
      clearSession();
      state.session = null;
      await logoutLocalServer(tok);
      if (state !== activeState) return;
      notifyToast('Đã đăng xuất khỏi trang Quản trị.', 'info');
      renderLoginScreen(container, state);
    });
    actions.appendChild(logoutBtn);

    topRow.appendChild(titleWrap);
    topRow.appendChild(actions);
    toolbar.appendChild(topRow);

    if (!state.localServerAvailable) {
      toolbar.appendChild(
        el(
          'p',
          'text-xs text-secondary',
          'Lưu ý: Khi chỉnh sửa trực tiếp trên web tĩnh (GitHub Pages), thay đổi được lưu ngay vào trình duyệt để bạn kiểm tra thử. Muốn lưu vĩnh viễn cho mọi người dùng, hãy bấm "Xuất JSON" để thay vào thư mục data/ rồi Push lên GitHub, hoặc mở web qua tệp mo_web_admin.bat trên máy để lưu trực tiếp vào ổ đĩa.'
        )
      );
    }

    // Tabs
    var tabsRow = el('div', 'tabs');
    var selectedBank = state.banksByCode[state.selectedSubjectCode] || null;
    var tabDefs = [
      { key: 'subjects', label: 'Môn học (' + state.subjects.length + ')' },
      { key: 'chapters', label: 'Lý thuyết chương (' + (selectedBank ? selectedBank.studyMaterials.length : 0) + ')' },
      { key: 'questions', label: 'Câu hỏi trắc nghiệm (' + (selectedBank ? selectedBank.questions.length : 0) + ')' }
    ];

    tabDefs.forEach(function (def) {
      var active = state.activeTab === def.key;
      var tBtn = el('button', 'tab-btn' + (active ? ' is-active' : ''), def.label);
      tBtn.type = 'button';
      tBtn.setAttribute('aria-pressed', String(active));
      tBtn.addEventListener('click', function () {
        if (state !== activeState || state.activeTab === def.key) return;
        clearPendingUndo(state);
        state.activeTab = def.key;
        renderDashboard(container, state);
      });
      tabsRow.appendChild(tBtn);
    });
    toolbar.appendChild(tabsRow);
    rootWrap.appendChild(toolbar);

    var tabHost = el('div', 'stack-lg');
    rootWrap.appendChild(tabHost);
    container.appendChild(rootWrap);

    if (state.activeTab === 'subjects') {
      renderSubjectsTab(container, tabHost, state);
    } else if (state.activeTab === 'chapters') {
      renderChaptersTab(container, tabHost, state);
    } else {
      renderQuestionsTab(container, tabHost, state);
    }

    if (state.pendingUndo) {
      renderUndoBanner(container, state, selectedBank);
    } else {
      clearFloatingUndoHost();
    }
  }

  /* ========================================================================
     Tab 1: Subjects CRUD
     ======================================================================== */

  function renderSubjectsTab(container, host, state) {
    var editing = state.editingSubjectCode
      ? state.subjects.find(function (s) { return s.code === state.editingSubjectCode; })
      : null;

    var formCard = el('section', 'card admin-form-card stack-md');
    var fHead = el('div', 'card-header');
    fHead.style.marginBottom = '0';
    fHead.appendChild(el('h2', 'card-title', editing ? 'Sửa môn học: ' + editing.code : 'Thêm môn học mới'));
    if (editing) {
      var cancelEditBtn = el('button', 'btn btn-ghost btn-sm', 'Hủy sửa');
      cancelEditBtn.type = 'button';
      cancelEditBtn.addEventListener('click', function () {
        state.editingSubjectCode = null;
        renderDashboard(container, state);
      });
      fHead.appendChild(cancelEditBtn);
    }
    formCard.appendChild(fHead);

    var form = document.createElement('form');
    form.className = 'stack-md';

    var grid = el('div', 'admin-form-grid');

    var codeField = el('div', 'admin-field');
    codeField.appendChild(el('label', 'config-label', 'Mã môn học (VD: PLDC)'));
    var codeInput = el('input', 'input');
    codeInput.type = 'text';
    codeInput.required = true;
    codeInput.placeholder = 'VD: PLDC';
    codeInput.value = editing ? editing.code : '';
    codeField.appendChild(codeInput);
    if (editing) {
      codeField.appendChild(el('span', 'text-xs text-muted', 'Có thể đổi mã môn (2–24 ký tự: A-Z, 0-9, _, -).'));
    }

    var nameField = el('div', 'admin-field');
    nameField.appendChild(el('label', 'config-label', 'Tên môn học'));
    var nameInput = el('input', 'input');
    nameInput.type = 'text';
    nameInput.required = true;
    nameInput.placeholder = 'VD: Pháp luật đại cương';
    nameInput.value = editing ? editing.name : '';
    nameField.appendChild(nameInput);

    var fileField = el('div', 'admin-field');
    fileField.appendChild(el('label', 'config-label', 'Đường dẫn tệp dữ liệu JSON'));
    var fileInput = el('input', 'input');
    fileInput.type = 'text';
    fileInput.required = true;
    fileInput.placeholder = 'data/pldc.json';
    fileInput.value = editing ? editing.dataFile : '';
    fileField.appendChild(fileInput);

    if (!editing) {
      codeInput.addEventListener('input', function () {
        var cleanCode = codeInput.value.trim().toLowerCase().replace(/[^a-z0-9_]/g, '');
        if (!fileInput.dataset.manual) {
          fileInput.value = cleanCode ? 'data/' + cleanCode + '.json' : '';
        }
      });
      fileInput.addEventListener('input', function () {
        fileInput.dataset.manual = '1';
      });
    }

    grid.appendChild(codeField);
    grid.appendChild(nameField);
    grid.appendChild(fileField);
    form.appendChild(grid);

    var descField = el('div', 'admin-field');
    descField.appendChild(el('label', 'config-label', 'Mô tả ngắn'));
    var descInput = el('textarea', 'input admin-textarea');
    descInput.rows = 2;
    descInput.placeholder = 'Mô tả nội dung môn học...';
    descInput.value = editing ? (editing.description || '') : '';
    descField.appendChild(descInput);
    form.appendChild(descField);

    var saveRow = el('div', 'row-wrap');
    var saveBtn = el('button', 'btn btn-primary');
    saveBtn.type = 'submit';
    saveBtn.appendChild(createSvgIcon(editing ? 'save' : 'plus'));
    saveBtn.appendChild(el('span', '', editing ? 'Lưu thay đổi môn học' : 'Thêm môn học'));
    saveRow.appendChild(saveBtn);
    form.appendChild(saveRow);

    form.addEventListener('submit', async function (e) {
      e.preventDefault();
      var newCode = codeInput.value.trim().toUpperCase().replace(/\s+/g, '');
      var oldCode = editing ? editing.code : '';
      var name = nameInput.value.trim();
      var dataFile = fileInput.value.trim().replace(/^(\.\/|\/)+/, '');
      var description = descInput.value.trim();

      if (!newCode || !name || !dataFile) {
        notifyToast('Vui lòng nhập đầy đủ mã môn, tên môn và đường dẫn tệp JSON.', 'error');
        return;
      }

      if (!/^[A-Z0-9_-]{2,24}$/.test(newCode)) {
        notifyToast('Mã môn chỉ gồm 2–24 ký tự chữ in hoa, số, dấu gạch dưới (_) hoặc gạch ngang (-).', 'error');
        return;
      }

      var isDuplicate = state.subjects.some(function (s) {
        return s !== editing && s.code.toLowerCase() === newCode.toLowerCase();
      });
      if (isDuplicate) {
        notifyToast('Mã môn "' + newCode + '" đã tồn tại.', 'error');
        return;
      }

      if (editing && newCode !== oldCode) {
        var oldBank = await ensureBankLoaded(state, oldCode);
        if (state !== activeState) return;
        if (!oldBank) {
          oldBank = {
            subjectCode: oldCode,
            subjectName: editing.name,
            dataFile: editing.dataFile,
            studyMaterials: [],
            examSets: [],
            questions: []
          };
        }
        editing.code = newCode;
        editing.name = name;
        editing.description = description;
        editing.dataFile = dataFile;

        oldBank.subjectCode = newCode;
        oldBank.subjectName = name;
        oldBank.dataFile = dataFile;
        state.banksByCode[newCode] = oldBank;
        delete state.banksByCode[oldCode];

        if (state.selectedSubjectCode === oldCode) {
          state.selectedSubjectCode = newCode;
        }
        if (state.pendingUndo && state.pendingUndo.subjectCode === oldCode) {
          state.pendingUndo.subjectCode = newCode;
        }

        if (state.dirtyBankCodes) {
          state.dirtyBankCodes.delete(oldCode);
          state.dirtyBankCodes.add(newCode);
        }
        QuizApp.DataLoader.renameAdminSubjectOverride(oldCode, newCode, oldBank, dataFile);
        if (QuizApp.Storage && typeof QuizApp.Storage.renameSubjectProgress === 'function') {
          QuizApp.Storage.renameSubjectProgress(oldCode, newCode);
        }
        notifyToast('Đã đổi mã môn ' + oldCode + ' thành ' + newCode, 'success');
      } else if (editing) {
        editing.name = name;
        editing.description = description;
        editing.dataFile = dataFile;
        if (state.banksByCode[oldCode]) {
          state.banksByCode[oldCode].subjectName = name;
          state.banksByCode[oldCode].dataFile = dataFile;
          if (state.dirtyBankCodes) state.dirtyBankCodes.add(oldCode);
          QuizApp.DataLoader.saveAdminBankOverride(oldCode, state.banksByCode[oldCode], dataFile);
        }
        notifyToast('Đã cập nhật môn học ' + oldCode, 'success');
      } else {
        var newSubject = {
          code: newCode,
          name: name,
          description: description,
          dataFile: dataFile,
          questionCount: 0,
          chapterCount: 0,
          hasStudyMaterials: false
        };
        state.subjects.push(newSubject);
        var newBank = {
          subjectCode: newCode,
          subjectName: name,
          dataFile: dataFile,
          studyMaterials: [],
          examSets: [],
          deletedQuestionKeys: [],
          questions: []
        };
        state.banksByCode[newCode] = newBank;
        state.selectedSubjectCode = newCode;
        if (state.dirtyBankCodes) state.dirtyBankCodes.add(newCode);
        QuizApp.DataLoader.saveAdminBankOverride(newCode, newBank, dataFile);
        notifyToast('Đã thêm môn học mới ' + newCode, 'success');
      }

      QuizApp.DataLoader.saveAdminSubjectsOverride(state.subjects);
      warnIfStorageError();
      state.editingSubjectCode = null;
      renderDashboard(container, state);
    });

    formCard.appendChild(form);
    host.appendChild(formCard);

    // Subjects List
    var listCard = el('section', 'card stack-md');
    listCard.appendChild(el('h2', 'card-title', 'Danh sách môn học hiện có (' + state.subjects.length + ')'));

    var listWrap = el('div', 'admin-list');
    state.subjects.forEach(function (subj) {
      var row = el('article', 'admin-row-card');
      var main = el('div', 'admin-row-main stack-sm');

      var top = el('div', 'row-wrap');
      top.appendChild(el('span', 'badge badge-code', subj.code));
      top.appendChild(el('strong', '', subj.name));
      top.appendChild(el('span', 'badge badge-neutral', (subj.questionCount || 0) + ' câu hỏi'));
      if (subj.chapterCount > 0) {
        top.appendChild(el('span', 'badge badge-primary', subj.chapterCount + ' chương'));
      }
      main.appendChild(top);

      if (subj.description) {
        main.appendChild(el('p', 'text-sm text-secondary wrap-anywhere', subj.description));
      }
      main.appendChild(el('div', 'text-xs text-muted', 'Tệp dữ liệu: ' + subj.dataFile));

      var rowActions = el('div', 'admin-row-actions row-wrap');

      var editBtn = el('button', 'btn btn-outline btn-sm', 'Sửa');
      editBtn.type = 'button';
      editBtn.addEventListener('click', function () {
        state.editingSubjectCode = subj.code;
        renderDashboard(container, state);
      });

      var chapBtn = el('button', 'btn btn-outline btn-sm', 'Quản lý chương');
      chapBtn.type = 'button';
      chapBtn.addEventListener('click', async function () {
        clearPendingUndo(state);
        state.selectedSubjectCode = subj.code;
        state.activeTab = 'chapters';
        state.editingChapterIndex = null;
        await ensureBankLoaded(state, subj.code);
        if (state !== activeState) return;
        renderDashboard(container, state);
      });

      var qBtn = el('button', 'btn btn-outline btn-sm', 'Quản lý câu hỏi');
      qBtn.type = 'button';
      qBtn.addEventListener('click', async function () {
        clearPendingUndo(state);
        state.selectedSubjectCode = subj.code;
        state.activeTab = 'questions';
        state.questionPage = 1;
        state.questionFilterTopic = '';
        state.questionSearchQuery = '';
        state.editingQuestionId = null;
        await ensureBankLoaded(state, subj.code);
        if (state !== activeState) return;
        renderDashboard(container, state);
      });

      var delBtn = el('button', 'btn btn-danger btn-sm', 'Xóa');
      delBtn.type = 'button';
      delBtn.addEventListener('click', async function () {
        var ok = await askConfirm({
          title: 'Xóa môn học ' + subj.code + '?',
          message: 'Bạn có chắc chắn muốn xóa môn "' + subj.name + '" khỏi danh sách môn học?',
          confirmText: 'Xóa môn học',
          danger: true
        });
        if (!ok || state !== activeState) return;
        clearPendingUndo(state);

        state.subjects = state.subjects.filter(function (s) { return s.code !== subj.code; });
        delete state.banksByCode[subj.code];
        QuizApp.DataLoader.deleteAdminSubjectOverride(subj.code, subj.dataFile);
        QuizApp.DataLoader.saveAdminSubjectsOverride(state.subjects);

        if (state.selectedSubjectCode === subj.code) {
          state.selectedSubjectCode = state.subjects.length > 0 ? state.subjects[0].code : '';
          if (state.selectedSubjectCode) {
            await ensureBankLoaded(state, state.selectedSubjectCode);
          }
        }
        if (state !== activeState) return;
        notifyToast('Đã xóa môn học ' + subj.code, 'info');
        renderDashboard(container, state);
      });

      rowActions.appendChild(editBtn);
      rowActions.appendChild(chapBtn);
      rowActions.appendChild(qBtn);
      rowActions.appendChild(delBtn);

      row.appendChild(main);
      row.appendChild(rowActions);
      listWrap.appendChild(row);
    });

    listCard.appendChild(listWrap);
    host.appendChild(listCard);
  }

  /* ========================================================================
     Subject Switcher Bar (shared by Chapters & Questions tabs)
     ======================================================================== */

  function createSubjectSelectorBar(container, state, extraContent) {
    var bar = el('div', 'card admin-filter-bar');
    var left = el('div', 'admin-field');
    left.style.minWidth = '240px';
    left.appendChild(el('label', 'config-label', 'Chọn môn học'));
    var sel = el('select', 'select');
    state.subjects.forEach(function (s) {
      var opt = document.createElement('option');
      opt.value = s.code;
      opt.textContent = s.code + ' — ' + s.name;
      sel.appendChild(opt);
    });
    sel.value = state.selectedSubjectCode;
    sel.addEventListener('change', async function () {
      clearPendingUndo(state);
      state.selectedSubjectCode = sel.value;
      state.editingChapterIndex = null;
      state.editingQuestionId = null;
      state.questionPage = 1;
      state.questionFilterTopic = '';
      state.questionSearchQuery = '';
      await ensureBankLoaded(state, state.selectedSubjectCode);
      if (state !== activeState) return;
      renderDashboard(container, state);
    });
    left.appendChild(sel);
    bar.appendChild(left);

    if (extraContent) {
      bar.appendChild(extraContent);
    }
    return bar;
  }

  /* ========================================================================
     Tab 2: Chapters & Theory CRUD
     ======================================================================== */

  function renderChaptersTab(container, host, state) {
    if (state.subjects.length === 0) {
      host.appendChild(el('div', 'empty-state', 'Chưa có môn học nào. Hãy thêm môn học ở tab Môn học trước.'));
      return;
    }

    var bank = state.banksByCode[state.selectedSubjectCode];
    if (!bank) {
      host.appendChild(el('div', 'loading-state', 'Đang tải dữ liệu môn học...'));
      return;
    }

    var addChapBtn = el('button', 'btn btn-primary btn-sm');
    addChapBtn.type = 'button';
    addChapBtn.appendChild(createSvgIcon('plus'));
    addChapBtn.appendChild(el('span', '', 'Thêm chương mới'));
    addChapBtn.addEventListener('click', function () {
      state.editingChapterIndex = -1;
      state.chapterDraftSections = [{ heading: '', intro: '', points: [], note: '' }];
      renderDashboard(container, state);
    });

    host.appendChild(createSubjectSelectorBar(container, state, addChapBtn));

    // Editor Card (when adding new chapter or editing existing one)
    if (state.editingChapterIndex !== null) {
      var isNew = state.editingChapterIndex === -1;
      var existingChap = !isNew ? bank.studyMaterials[state.editingChapterIndex] : null;
      if (isNew || existingChap) {
        host.appendChild(renderChapterEditor(container, state, bank, existingChap, isNew));
      }
    }

    // Chapters List
    var listCard = el('section', 'card stack-md');
    listCard.appendChild(
      el('h2', 'card-title', 'Danh sách chương lý thuyết (' + bank.studyMaterials.length + ' chương)')
    );

    if (bank.studyMaterials.length === 0) {
      listCard.appendChild(
        el('p', 'text-secondary text-sm', 'Môn học này chưa có chương lý thuyết nào. Nhấn "Thêm chương mới" để tạo.')
      );
    } else {
      var listWrap = el('div', 'admin-list');
      bank.studyMaterials.forEach(function (chap, idx) {
        var qCount = bank.questions.filter(function (q) { return q.topic === chap.topic; }).length;
        var row = el('article', 'admin-row-card');
        var main = el('div', 'admin-row-main stack-sm');

        var top = el('div', 'row-wrap');
        top.appendChild(el('span', 'badge badge-code', 'Chương ' + (chap.chapterNumber || idx + 1)));
        top.appendChild(el('strong', '', chap.title || chap.topic));
        top.appendChild(el('span', 'badge badge-neutral', (chap.sections || []).length + ' mục'));
        top.appendChild(el('span', 'badge badge-primary', qCount + ' câu hỏi'));
        main.appendChild(top);

        main.appendChild(el('div', 'text-xs text-muted wrap-anywhere', 'Topic khớp câu hỏi: ' + chap.topic));
        if (chap.summary) {
          main.appendChild(el('p', 'text-sm text-secondary wrap-anywhere', chap.summary));
        }

        var rowActions = el('div', 'admin-row-actions row-wrap');
        var editBtn = el('button', 'btn btn-outline btn-sm', 'Sửa lý thuyết');
        editBtn.type = 'button';
        editBtn.addEventListener('click', function () {
          state.editingChapterIndex = idx;
          state.chapterDraftSections = cloneJson(
            Array.isArray(chap.sections) && chap.sections.length > 0
              ? chap.sections
              : [{ heading: '', intro: '', points: [], note: '' }]
          );
          renderDashboard(container, state);
        });

        var viewQBtn = el('button', 'btn btn-outline btn-sm', 'Xem câu hỏi (' + qCount + ')');
        viewQBtn.type = 'button';
        viewQBtn.addEventListener('click', function () {
          clearPendingUndo(state);
          state.activeTab = 'questions';
          state.questionFilterTopic = chap.topic;
          state.questionPage = 1;
          renderDashboard(container, state);
        });

        var delBtn = el('button', 'btn btn-danger btn-sm', 'Xóa');
        delBtn.type = 'button';
        delBtn.addEventListener('click', async function () {
          var ok = await askConfirm({
            title: 'Xóa chương lý thuyết?',
            message: 'Xóa phần lý thuyết "' + (chap.title || chap.topic) + '"? Các câu hỏi hiện có của chương sẽ vẫn được giữ lại.',
            confirmText: 'Xóa chương',
            danger: true
          });
          if (!ok || state !== activeState) return;
          bank.studyMaterials.splice(idx, 1);
          if (state.dirtyBankCodes) state.dirtyBankCodes.add(state.selectedSubjectCode);
          syncSubjectSummaryFromBank(state, state.selectedSubjectCode);
          QuizApp.DataLoader.saveAdminBankOverride(state.selectedSubjectCode, bank, bank.dataFile);
          QuizApp.DataLoader.saveAdminSubjectsOverride(state.subjects);
          warnIfStorageError();
          state.editingChapterIndex = null;
          notifyToast('Đã xóa chương lý thuyết.', 'info');
          renderDashboard(container, state);
        });

        rowActions.appendChild(editBtn);
        rowActions.appendChild(viewQBtn);
        rowActions.appendChild(delBtn);

        row.appendChild(main);
        row.appendChild(rowActions);
        listWrap.appendChild(row);
      });
      listCard.appendChild(listWrap);
    }

    host.appendChild(listCard);
  }

  function renderChapterEditor(container, state, bank, existingChap, isNew) {
    var card = el('section', 'card admin-form-card stack-md');
    var head = el('div', 'card-header');
    head.style.marginBottom = '0';
    head.appendChild(
      el('h2', 'card-title', isNew ? 'Thêm chương lý thuyết mới' : 'Chỉnh sửa: ' + (existingChap.title || existingChap.topic))
    );
    var cancelBtn = el('button', 'btn btn-ghost btn-sm', 'Đóng');
    cancelBtn.type = 'button';
    cancelBtn.addEventListener('click', function () {
      state.editingChapterIndex = null;
      renderDashboard(container, state);
    });
    head.appendChild(cancelBtn);
    card.appendChild(head);

    var form = document.createElement('form');
    form.className = 'stack-md';

    var grid = el('div', 'admin-form-grid');

    var numField = el('div', 'admin-field');
    numField.appendChild(el('label', 'config-label', 'Số chương'));
    var numInput = el('input', 'input');
    numInput.type = 'number';
    numInput.min = '1';
    numInput.required = true;
    numInput.value = String(existingChap ? existingChap.chapterNumber : bank.studyMaterials.length + 1);
    numField.appendChild(numInput);

    var titleField = el('div', 'admin-field');
    titleField.appendChild(el('label', 'config-label', 'Tên ngắn hiển thị (title)'));
    var titleInput = el('input', 'input');
    titleInput.type = 'text';
    titleInput.required = true;
    titleInput.placeholder = 'VD: Chương 1: Khái niệm & Phương pháp';
    titleInput.value = existingChap ? (existingChap.title || '') : '';
    titleField.appendChild(titleInput);

    var topicField = el('div', 'admin-field');
    topicField.appendChild(el('label', 'config-label', 'Tên đầy đủ / Topic khớp câu hỏi'));
    var topicInput = el('input', 'input');
    topicInput.type = 'text';
    topicInput.required = true;
    topicInput.placeholder = 'VD: Chương 1: Khái niệm, đối tượng...';
    topicInput.value = existingChap ? (existingChap.topic || '') : '';
    topicField.appendChild(topicInput);

    grid.appendChild(numField);
    grid.appendChild(titleField);
    grid.appendChild(topicField);
    form.appendChild(grid);

    var sumField = el('div', 'admin-field');
    sumField.appendChild(el('label', 'config-label', 'Tóm tắt chương'));
    var sumInput = el('textarea', 'input admin-textarea');
    sumInput.rows = 2;
    sumInput.value = existingChap ? (existingChap.summary || '') : '';
    sumField.appendChild(sumInput);
    form.appendChild(sumField);

    var kpField = el('div', 'admin-field');
    kpField.appendChild(el('label', 'config-label', 'Ghi nhớ trọng tâm (mỗi ý 1 dòng)'));
    var kpInput = el('textarea', 'input admin-textarea');
    kpInput.rows = 4;
    kpInput.placeholder = 'Mỗi dòng là một ý cần nhớ...';
    kpInput.value = existingChap && Array.isArray(existingChap.keyPoints) ? existingChap.keyPoints.join('\n') : '';
    kpField.appendChild(kpInput);
    form.appendChild(kpField);

    // Dynamic Sections Editor
    var secsHeader = el('div', 'row-wrap');
    secsHeader.style.justifyContent = 'space-between';
    secsHeader.appendChild(el('strong', 'text-sm', 'Các mục kiến thức chi tiết'));
    var addSecBtn = el('button', 'btn btn-outline btn-sm');
    addSecBtn.type = 'button';
    addSecBtn.appendChild(createSvgIcon('plus'));
    addSecBtn.appendChild(el('span', '', 'Thêm mục'));
    secsHeader.appendChild(addSecBtn);
    form.appendChild(secsHeader);

    var secsWrap = el('div', 'admin-section-editor stack-sm');
    var sectionBindings = [];

    function rebuildSectionsEditor() {
      secsWrap.textContent = '';
      sectionBindings = [];
      state.chapterDraftSections.forEach(function (sec, sIdx) {
        var box = el('div', 'admin-section-item stack-sm');
        var boxTop = el('div', 'row-wrap');
        boxTop.style.justifyContent = 'space-between';
        boxTop.appendChild(el('span', 'badge badge-neutral', 'Mục #' + (sIdx + 1)));

        var delSecBtn = el('button', 'btn btn-danger btn-sm', 'Xóa mục');
        delSecBtn.type = 'button';
        delSecBtn.disabled = state.chapterDraftSections.length <= 1;
        delSecBtn.addEventListener('click', function () {
          syncDraftFromInputs();
          state.chapterDraftSections.splice(sIdx, 1);
          rebuildSectionsEditor();
        });
        boxTop.appendChild(delSecBtn);
        box.appendChild(boxTop);

        var hInput = el('input', 'input');
        hInput.type = 'text';
        hInput.placeholder = 'Tiêu đề mục (VD: I. Khái niệm...)';
        hInput.value = sec.heading || '';

        var iInput = el('input', 'input');
        iInput.type = 'text';
        iInput.placeholder = 'Đoạn dẫn ngắn (tùy chọn)';
        iInput.value = sec.intro || '';

        var pInput = el('textarea', 'input admin-textarea');
        pInput.rows = 4;
        pInput.placeholder = 'Các luận điểm chi tiết (mỗi ý 1 dòng)...';
        pInput.value = Array.isArray(sec.points) ? sec.points.join('\n') : '';

        var nInput = el('input', 'input');
        nInput.type = 'text';
        nInput.placeholder = 'Ghi chú / Mẹo nhớ thi nhanh (tùy chọn)';
        nInput.value = sec.note || '';

        box.appendChild(hInput);
        box.appendChild(iInput);
        box.appendChild(pInput);
        box.appendChild(nInput);

        sectionBindings.push({ h: hInput, i: iInput, p: pInput, n: nInput });
        secsWrap.appendChild(box);
      });
    }

    function syncDraftFromInputs() {
      state.chapterDraftSections = sectionBindings.map(function (b) {
        return {
          heading: b.h.value.trim(),
          intro: b.i.value.trim(),
          points: b.p.value.split(/\r?\n/).map(function (ln) { return ln.trim(); }).filter(Boolean),
          note: b.n.value.trim()
        };
      });
    }

    addSecBtn.addEventListener('click', function () {
      syncDraftFromInputs();
      state.chapterDraftSections.push({ heading: '', intro: '', points: [], note: '' });
      rebuildSectionsEditor();
    });

    rebuildSectionsEditor();
    form.appendChild(secsWrap);

    var submitRow = el('div', 'row-wrap');
    var saveChapBtn = el('button', 'btn btn-primary');
    saveChapBtn.type = 'submit';
    saveChapBtn.appendChild(createSvgIcon('save'));
    saveChapBtn.appendChild(el('span', '', 'Lưu chương lý thuyết'));
    submitRow.appendChild(saveChapBtn);
    form.appendChild(submitRow);

    form.addEventListener('submit', function (e) {
      e.preventDefault();
      syncDraftFromInputs();

      var chapNum = Math.max(1, parseInt(numInput.value, 10) || 1);
      var title = titleInput.value.trim();
      var topic = topicInput.value.trim();
      if (!title || !topic) {
        notifyToast('Vui lòng nhập tên hiển thị và topic của chương.', 'error');
        return;
      }

      var cleanSections = state.chapterDraftSections.filter(function (s) {
        return s.heading || s.intro || s.points.length > 0 || s.note;
      });
      var keyPoints = kpInput.value.split(/\r?\n/).map(function (ln) { return ln.trim(); }).filter(Boolean);

      var updatedChap = {
        chapterNumber: chapNum,
        topic: topic,
        title: title,
        summary: sumInput.value.trim(),
        curated: true,
        keyPoints: keyPoints,
        sections: cleanSections,
        referenceFiles: existingChap && Array.isArray(existingChap.referenceFiles)
          ? existingChap.referenceFiles
          : []
      };

      if (isNew) {
        bank.studyMaterials.push(updatedChap);
      } else {
        var oldTopic = existingChap.topic;
        bank.studyMaterials[state.editingChapterIndex] = updatedChap;
        if (oldTopic && oldTopic !== topic) {
          bank.questions.forEach(function (q) {
            if (q.topic === oldTopic) q.topic = topic;
          });
        }
      }

      bank.studyMaterials.sort(function (a, b) {
        return (Number(a.chapterNumber) || 0) - (Number(b.chapterNumber) || 0);
      });

      if (state.dirtyBankCodes) state.dirtyBankCodes.add(state.selectedSubjectCode);
      syncSubjectSummaryFromBank(state, state.selectedSubjectCode);
      QuizApp.DataLoader.saveAdminBankOverride(state.selectedSubjectCode, bank, bank.dataFile);
      QuizApp.DataLoader.saveAdminSubjectsOverride(state.subjects);
      warnIfStorageError();
      state.editingChapterIndex = null;
      notifyToast('Đã lưu nội dung lý thuyết chương!', 'success');
      renderDashboard(container, state);
    });

    card.appendChild(form);
    return card;
  }

  /* ========================================================================
     Tab 3: Questions CRUD
     ======================================================================== */

  function renderQuestionsTab(container, host, state) {
    if (state.subjects.length === 0) {
      host.appendChild(el('div', 'empty-state', 'Chưa có môn học nào. Hãy thêm môn học ở tab Môn học trước.'));
      return;
    }

    var bank = state.banksByCode[state.selectedSubjectCode];
    if (!bank) {
      host.appendChild(el('div', 'loading-state', 'Đang tải danh sách câu hỏi...'));
      return;
    }

    var topics = collectBankTopics(bank);

    // Filter + Action bar
    var filtersGroup = el('div', 'row-wrap');
    filtersGroup.style.flex = '1';

    var topicFilter = el('select', 'select');
    topicFilter.style.maxWidth = '280px';
    var allTopicOpt = document.createElement('option');
    allTopicOpt.value = '';
    allTopicOpt.textContent = 'Tất cả chương (' + bank.questions.length + ' câu)';
    topicFilter.appendChild(allTopicOpt);
    topics.forEach(function (t) {
      var opt = document.createElement('option');
      opt.value = t;
      opt.textContent = t;
      topicFilter.appendChild(opt);
    });
    topicFilter.value = state.questionFilterTopic || '';
    topicFilter.addEventListener('change', function () {
      state.questionFilterTopic = topicFilter.value;
      state.questionPage = 1;
      renderDashboard(container, state);
    });

    var searchInput = el('input', 'input');
    searchInput.type = 'text';
    searchInput.style.maxWidth = '280px';
    searchInput.placeholder = 'Tìm mã ID, nội dung câu hỏi...';
    searchInput.value = state.questionSearchQuery || '';
    searchInput.addEventListener('input', function () {
      state.questionSearchQuery = searchInput.value || '';
      state.questionPage = 1;
      renderQuestionListBody(container, state, bank, qListHost);
    });

    var addQBtn = el('button', 'btn btn-primary btn-sm');
    addQBtn.type = 'button';
    addQBtn.appendChild(createSvgIcon('plus'));
    addQBtn.appendChild(el('span', '', 'Thêm câu hỏi mới'));
    addQBtn.addEventListener('click', function () {
      state.editingQuestionId = '__NEW__';
      renderDashboard(container, state);
    });

    filtersGroup.appendChild(topicFilter);
    filtersGroup.appendChild(searchInput);
    filtersGroup.appendChild(addQBtn);

    host.appendChild(createSubjectSelectorBar(container, state, filtersGroup));

    // Question Editor Card
    if (state.editingQuestionId !== null) {
      var isNewQ = state.editingQuestionId === '__NEW__';
      var existingQ = !isNewQ
        ? bank.questions.find(function (q) { return q.id === state.editingQuestionId; })
        : null;
      if (isNewQ || existingQ) {
        host.appendChild(renderQuestionEditor(container, state, bank, topics, existingQ, isNewQ));
      }
    }

    var qListHost = el('div', 'stack-md');
    host.appendChild(qListHost);
    renderQuestionListBody(container, state, bank, qListHost);
  }

  function renderQuestionEditor(container, state, bank, topics, existingQ, isNew) {
    var card = el('section', 'card admin-form-card stack-md');
    var head = el('div', 'card-header');
    head.style.marginBottom = '0';
    head.appendChild(
      el('h2', 'card-title', isNew ? 'Thêm câu hỏi trắc nghiệm mới' : 'Chỉnh sửa câu hỏi: ' + existingQ.id)
    );
    var cancelBtn = el('button', 'btn btn-ghost btn-sm', 'Đóng');
    cancelBtn.type = 'button';
    cancelBtn.addEventListener('click', function () {
      state.editingQuestionId = null;
      renderDashboard(container, state);
    });
    head.appendChild(cancelBtn);
    card.appendChild(head);

    var form = document.createElement('form');
    form.className = 'stack-md';

    var topGrid = el('div', 'admin-form-grid');

    var idField = el('div', 'admin-field');
    idField.appendChild(el('label', 'config-label', 'Mã câu hỏi (ID)'));
    var idInput = el('input', 'input');
    idInput.type = 'text';
    idInput.required = true;
    idInput.value = existingQ ? existingQ.id : generateNextQuestionId(bank, state.selectedSubjectCode);
    idField.appendChild(idInput);

    var topicField = el('div', 'admin-field');
    topicField.appendChild(el('label', 'config-label', 'Thuộc chương / chủ đề'));
    var topicSel = el('select', 'select');
    var defaultTopic = state.questionFilterTopic || (topics[0] || 'Kiến thức chung');
    topics.forEach(function (t) {
      var opt = document.createElement('option');
      opt.value = t;
      opt.textContent = t;
      topicSel.appendChild(opt);
    });
    var customOpt = document.createElement('option');
    customOpt.value = '__CUSTOM__';
    customOpt.textContent = '-- Nhập tên chủ đề khác --';
    topicSel.appendChild(customOpt);

    var currentTopicVal = existingQ ? existingQ.topic : defaultTopic;
    if (topics.indexOf(currentTopicVal) !== -1) {
      topicSel.value = currentTopicVal;
    } else {
      topicSel.value = '__CUSTOM__';
    }

    var customTopicInput = el('input', 'input');
    customTopicInput.type = 'text';
    customTopicInput.placeholder = 'Nhập tên chương/chủ đề...';
    customTopicInput.value = topics.indexOf(currentTopicVal) === -1 ? currentTopicVal : '';
    if (topicSel.value !== '__CUSTOM__') {
      customTopicInput.classList.add('hidden');
    }

    topicSel.addEventListener('change', function () {
      customTopicInput.classList.toggle('hidden', topicSel.value !== '__CUSTOM__');
    });

    topicField.appendChild(topicSel);
    topicField.appendChild(customTopicInput);

    var ansField = el('div', 'admin-field');
    ansField.appendChild(el('label', 'config-label', 'Đáp án đúng'));
    var ansSel = el('select', 'select');
    OPTION_KEYS.forEach(function (k) {
      var opt = document.createElement('option');
      opt.value = k;
      opt.textContent = 'Đáp án ' + k;
      ansSel.appendChild(opt);
    });
    ansSel.value = existingQ ? existingQ.answer : 'A';
    ansField.appendChild(ansSel);

    topGrid.appendChild(idField);
    topGrid.appendChild(topicField);
    topGrid.appendChild(ansField);
    form.appendChild(topGrid);

    var qField = el('div', 'admin-field');
    qField.appendChild(el('label', 'config-label', 'Nội dung câu hỏi'));
    var qInput = el('textarea', 'input admin-textarea');
    qInput.rows = 3;
    qInput.required = true;
    qInput.placeholder = 'Nhập nội dung câu hỏi...';
    qInput.value = existingQ ? existingQ.question : '';
    qField.appendChild(qInput);
    form.appendChild(qField);

    var optsGrid = el('div', 'admin-form-grid');
    var optInputs = {};
    OPTION_KEYS.forEach(function (k) {
      var f = el('div', 'admin-field');
      f.appendChild(el('label', 'config-label', 'Phương án ' + k));
      var inp = el('input', 'input');
      inp.type = 'text';
      inp.required = true;
      inp.placeholder = 'Nội dung phương án ' + k;
      inp.value = existingQ && existingQ.options ? (existingQ.options[k] || '') : '';
      f.appendChild(inp);
      optsGrid.appendChild(f);
      optInputs[k] = inp;
    });
    form.appendChild(optsGrid);

    var expField = el('div', 'admin-field');
    expField.appendChild(el('label', 'config-label', 'Giải thích đáp án đúng'));
    var expInput = el('textarea', 'input admin-textarea');
    expInput.rows = 2;
    expInput.placeholder = 'Giải thích vì sao đáp án đúng (hiển thị sau khi người dùng trả lời)...';
    expInput.value = existingQ ? (existingQ.explanation || '') : '';
    expField.appendChild(expInput);
    form.appendChild(expField);

    var saveRow = el('div', 'row-wrap');
    var saveBtn = el('button', 'btn btn-primary');
    saveBtn.type = 'submit';
    saveBtn.appendChild(createSvgIcon('save'));
    saveBtn.appendChild(el('span', '', isNew ? 'Thêm câu hỏi' : 'Lưu câu hỏi'));
    saveRow.appendChild(saveBtn);
    form.appendChild(saveRow);

    form.addEventListener('submit', function (e) {
      e.preventDefault();
      var qId = idInput.value.trim();
      var topic = topicSel.value === '__CUSTOM__' ? customTopicInput.value.trim() : topicSel.value;
      var questionText = qInput.value.trim();
      var opts = {};
      for (var i = 0; i < OPTION_KEYS.length; i += 1) {
        var key = OPTION_KEYS[i];
        var val = optInputs[key].value.trim();
        if (!val) {
          notifyToast('Vui lòng nhập đầy đủ phương án ' + key + '.', 'error');
          return;
        }
        opts[key] = val;
      }

      if (!qId || !questionText || !topic) {
        notifyToast('Vui lòng nhập mã câu hỏi, chủ đề và nội dung câu hỏi.', 'error');
        return;
      }

      var duplicateId = bank.questions.some(function (q) {
        return q.id === qId && (isNew || q !== existingQ);
      });
      if (duplicateId) {
        notifyToast('Mã câu hỏi "' + qId + '" đã tồn tại trong môn này.', 'error');
        return;
      }

      var record = {
        id: qId,
        question: questionText,
        options: opts,
        answer: ansSel.value,
        explanation: expInput.value.trim(),
        topic: topic
      };

      if (isNew) {
        bank.questions.unshift(record);
      } else {
        var idx = bank.questions.indexOf(existingQ);
        if (idx !== -1) {
          bank.questions[idx] = record;
        }
      }

      if (state.dirtyBankCodes) state.dirtyBankCodes.add(state.selectedSubjectCode);
      syncSubjectSummaryFromBank(state, state.selectedSubjectCode);
      QuizApp.DataLoader.saveAdminBankOverride(state.selectedSubjectCode, bank, bank.dataFile);
      QuizApp.DataLoader.saveAdminSubjectsOverride(state.subjects);
      warnIfStorageError();
      state.editingQuestionId = null;
      notifyToast(isNew ? 'Đã thêm câu hỏi ' + qId : 'Đã cập nhật câu hỏi ' + qId, 'success');
      renderDashboard(container, state);
    });

    card.appendChild(form);
    return card;
  }

  function renderQuestionListBody(container, state, bank, host) {
    host.textContent = '';

    var normQuery = normalizeSearchText(state.questionSearchQuery || '');
    var filtered = bank.questions.filter(function (q) {
      if (state.questionFilterTopic && q.topic !== state.questionFilterTopic) {
        return false;
      }
      if (!normQuery) return true;
      var hay = [
        q.id,
        q.question,
        q.topic,
        q.options && q.options.A,
        q.options && q.options.B,
        q.options && q.options.C,
        q.options && q.options.D
      ]
        .filter(Boolean)
        .join(' ');
      return normalizeSearchText(hay).indexOf(normQuery) !== -1;
    });

    var card = el('section', 'card stack-md');
    var header = el('div', 'card-header');
    header.style.marginBottom = '0';
    header.appendChild(
      el('h2', 'card-title', 'Ngân hàng câu hỏi (' + filtered.length + '/' + bank.questions.length + ' câu)')
    );

    var totalPages = Math.max(1, Math.ceil(filtered.length / QUESTIONS_PER_PAGE));
    if (state.questionPage > totalPages) state.questionPage = totalPages;
    if (state.questionPage < 1) state.questionPage = 1;

    header.appendChild(el('span', 'badge badge-neutral', 'Trang ' + state.questionPage + ' / ' + totalPages));
    card.appendChild(header);

    if (filtered.length === 0) {
      card.appendChild(el('p', 'text-secondary text-sm', 'Không tìm thấy câu hỏi nào khớp bộ lọc.'));
      host.appendChild(card);
      return;
    }

    var start = (state.questionPage - 1) * QUESTIONS_PER_PAGE;
    var pageItems = filtered.slice(start, start + QUESTIONS_PER_PAGE);

    var listWrap = el('div', 'admin-list');
    pageItems.forEach(function (q) {
      var row = el('article', 'admin-row-card');
      var main = el('div', 'admin-row-main stack-sm');

      var top = el('div', 'row-wrap');
      top.appendChild(el('span', 'badge badge-code', q.id));
      top.appendChild(el('span', 'badge badge-success', 'Đáp án: ' + q.answer));
      top.appendChild(el('span', 'badge badge-neutral', q.topic));
      main.appendChild(top);

      main.appendChild(el('p', 'text-sm font-semibold wrap-anywhere', q.question));
      var ansPreview = q.options && q.options[q.answer] ? q.options[q.answer] : '';
      main.appendChild(el('p', 'text-xs text-secondary wrap-anywhere', q.answer + '. ' + ansPreview));

      var rowActions = el('div', 'admin-row-actions row-wrap');
      var editBtn = el('button', 'btn btn-outline btn-sm', 'Sửa');
      editBtn.type = 'button';
      editBtn.addEventListener('click', function () {
        state.editingQuestionId = q.id;
        renderDashboard(container, state);
      });

      var delBtn = el('button', 'btn btn-danger btn-sm', 'Xóa');
      delBtn.type = 'button';
      delBtn.addEventListener('click', function () {
        if (state !== activeState) return;
        var origIndex = bank.questions.indexOf(q);
        if (origIndex === -1) return;

        var savedScrollY = root.scrollY || 0;
        clearPendingUndo(state);
        bank.questions.splice(origIndex, 1);

        var delKey = normalizeQuestionKey(q.question);
        var addedDeletedKey = false;
        if (!Array.isArray(bank.deletedQuestionKeys)) {
          bank.deletedQuestionKeys = [];
        }
        if (delKey && bank.deletedQuestionKeys.indexOf(delKey) === -1) {
          bank.deletedQuestionKeys.push(delKey);
          addedDeletedKey = true;
        }

        if (state.dirtyBankCodes) state.dirtyBankCodes.add(state.selectedSubjectCode);
        syncSubjectSummaryFromBank(state, state.selectedSubjectCode);
        QuizApp.DataLoader.saveAdminBankOverride(state.selectedSubjectCode, bank, bank.dataFile);
        QuizApp.DataLoader.saveAdminSubjectsOverride(state.subjects);
        warnIfStorageError();
        if (state.editingQuestionId === q.id) state.editingQuestionId = null;

        var pending = {
          subjectCode: state.selectedSubjectCode,
          question: q,
          index: origIndex,
          deletedKey: delKey,
          addedDeletedKey: addedDeletedKey,
          remainingSec: 5,
          timerId: null,
          updateUi: null
        };
        pending.timerId = setInterval(function () {
          if (state !== activeState || state.pendingUndo !== pending) {
            clearInterval(pending.timerId);
            return;
          }
          pending.remainingSec -= 1;
          if (pending.remainingSec <= 0) {
            clearPendingUndo(state);
            return;
          }
          if (typeof pending.updateUi === 'function') {
            pending.updateUi(pending.remainingSec);
          }
        }, 1000);

        state.pendingUndo = pending;
        renderDashboard(container, state);
        root.scrollTo(0, savedScrollY);
      });

      rowActions.appendChild(editBtn);
      rowActions.appendChild(delBtn);

      row.appendChild(main);
      row.appendChild(rowActions);
      listWrap.appendChild(row);
    });
    card.appendChild(listWrap);

    if (totalPages > 1) {
      var pag = el('div', 'admin-pagination row-wrap');
      var prevBtn = el('button', 'btn btn-outline btn-sm', 'Trang trước');
      prevBtn.type = 'button';
      prevBtn.disabled = state.questionPage <= 1;
      prevBtn.addEventListener('click', function () {
        state.questionPage -= 1;
        renderQuestionListBody(container, state, bank, host);
      });

      var pageInfo = el('span', 'text-sm text-secondary font-semibold', 'Trang ' + state.questionPage + ' / ' + totalPages);

      var nextBtn = el('button', 'btn btn-outline btn-sm', 'Trang sau');
      nextBtn.type = 'button';
      nextBtn.disabled = state.questionPage >= totalPages;
      nextBtn.addEventListener('click', function () {
        state.questionPage += 1;
        renderQuestionListBody(container, state, bank, host);
      });

      pag.appendChild(prevBtn);
      pag.appendChild(pageInfo);
      pag.appendChild(nextBtn);
      card.appendChild(pag);
    }

    host.appendChild(card);
  }

  /* ========================================================================
     Public Mount & Cleanup
     ======================================================================== */

  function renderLoading(container) {
    container.textContent = '';
    var box = el('div', 'loading-state');
    var spinner = el('div', 'spinner');
    spinner.setAttribute('aria-hidden', 'true');
    box.appendChild(spinner);
    box.appendChild(el('p', 'text-secondary', 'Đang tải trang Quản trị...'));
    container.appendChild(box);
  }

  function renderError(container, message, onRetry) {
    container.textContent = '';
    var box = el('div', 'error-banner');
    box.appendChild(el('h2', 'card-title', 'Không thể mở trang Quản trị'));
    box.appendChild(el('p', 'text-secondary', message));
    var actions = el('div', 'row-wrap');
    if (typeof onRetry === 'function') {
      var rBtn = el('button', 'btn btn-primary', 'Thử lại');
      rBtn.type = 'button';
      rBtn.addEventListener('click', onRetry);
      actions.appendChild(rBtn);
    }
    var hBtn = el('button', 'btn btn-outline', 'Về Trang chủ');
    hBtn.type = 'button';
    hBtn.addEventListener('click', navigateHome);
    actions.appendChild(hBtn);
    box.appendChild(actions);
    container.appendChild(box);
  }

  async function render(container) {
    if (!container) return;
    var token = ++renderToken;
    activeState = null;

    var DataLoader = QuizApp.DataLoader;
    if (!DataLoader || typeof DataLoader.loadAdminConfig !== 'function') {
      renderError(container, 'Mô-đun tải dữ liệu chưa sẵn sàng.');
      return;
    }

    renderLoading(container);

    var adminConfig;
    var localServerAvailable = false;
    try {
      var results = await Promise.all([DataLoader.loadAdminConfig(), probeLocalServer()]);
      adminConfig = results[0];
      localServerAvailable = results[1];
    } catch (err) {
      if (token !== renderToken) return;
      renderError(
        container,
        'Không thể tải tệp cấu hình data/admin_config.json. Hãy chạy doi_tai_khoan_admin.bat để khởi tạo tài khoản Admin.',
        function () {
          render(container);
        }
      );
      return;
    }

    if (token !== renderToken) return;

    var existingSession = readSession();
    var validSession = isSessionValid(existingSession, adminConfig) ? existingSession : null;
    if (!validSession) {
      clearSession();
    }

    var state = {
      adminConfig: adminConfig,
      localServerAvailable: localServerAvailable,
      session: validSession,
      activeTab: 'subjects',
      subjects: [],
      banksByCode: {},
      selectedSubjectCode: '',
      editingSubjectCode: null,
      editingChapterIndex: null,
      chapterDraftSections: [],
      editingQuestionId: null,
      questionFilterTopic: '',
      questionSearchQuery: '',
      questionPage: 1,
      dirtyBankCodes: new Set(),
      pendingUndo: null
    };

    activeState = state;

    if (!validSession) {
      renderLoginScreen(container, state);
      return;
    }

    try {
      await loadAllSubjectsAndBanks(state);
    } catch (err) {
      if (token !== renderToken) return;
      renderError(
        container,
        err && err.message ? err.message : 'Không thể tải dữ liệu môn học.',
        function () {
          render(container);
        }
      );
      return;
    }

    if (token !== renderToken) return;
    renderDashboard(container, state);
  }

  function cleanup() {
    renderToken += 1;
    clearPendingUndo(activeState);
    removeFloatingUndoHost();
    activeState = null;
  }

  QuizApp.AdminView = {
    render: render,
    cleanup: cleanup
  };
})(typeof window !== 'undefined' ? window : globalThis);
