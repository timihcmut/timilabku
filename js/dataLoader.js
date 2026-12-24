(function (root) {
  'use strict';

  var SUBJECTS_INDEX_URL = './data/subjects.json';
  var ADMIN_CONFIG_URL = './data/admin_config.json';
  var ADMIN_OVERRIDES_KEY = 'quiz_app_admin_overrides_v1';
  var VALID_OPTION_KEYS = ['A', 'B', 'C', 'D'];
  var DATA_BUST_TOKEN = String(Date.now());
  var subjectBankCache = new Map();
  var memoryAdminOverrides = null;
  var lastAdminSaveError = null;
  var lastServerSubjectsSignature = '';

  function computeSubjectsSignature(rawSubjects) {
    if (!Array.isArray(rawSubjects)) return '';
    var parts = [];
    for (var i = 0; i < rawSubjects.length; i += 1) {
      var s = rawSubjects[i];
      if (!s || typeof s !== 'object') continue;
      parts.push([
        String(s.code || '').trim(),
        String(s.name || '').trim(),
        String(s.dataFile || '').trim(),
        String(Number(s.questionCount) || 0),
        String(Number(s.chapterCount) || 0),
        String(Number(s.mockQuestionCount) || 0),
        String(Number(s.mockDurationMinutes) || 0)
      ].join('|'));
    }
    return parts.join(';;');
  }

  function sanitizeDeletedQuestionKeys(rawKeys) {
    if (!Array.isArray(rawKeys)) return [];
    var seen = new Set();
    var out = [];
    for (var i = 0; i < rawKeys.length; i += 1) {
      var val = typeof rawKeys[i] === 'string' ? rawKeys[i].trim() : '';
      if (val && !seen.has(val)) {
        seen.add(val);
        out.push(val);
      }
    }
    return out;
  }

  function cloneOverridesSnapshot(src) {
    return JSON.parse(JSON.stringify(src));
  }

  function freeSpaceByTrimmingHistory(ls) {
    if (!ls || typeof ls.length !== 'number') return false;
    var freed = false;
    var keys = [];
    for (var i = 0; i < ls.length; i += 1) {
      var k = ls.key(i);
      if (k && k.indexOf('quiz_app_subject_') === 0) {
        keys.push(k);
      }
    }
    for (var j = 0; j < keys.length; j += 1) {
      try {
        var raw = ls.getItem(keys[j]);
        if (!raw) continue;
        var parsed = JSON.parse(raw);
        if (!parsed || !Array.isArray(parsed.history)) continue;
        var changed = false;
        for (var h = parsed.history.length - 1; h >= 0; h -= 1) {
          var entry = parsed.history[h];
          if (entry && Array.isArray(entry.reviewItems) && entry.reviewItems.length > 0) {
            entry.reviewItems = [];
            changed = true;
          }
        }
        if (changed) {
          ls.setItem(keys[j], JSON.stringify(parsed));
          freed = true;
        }
      } catch (err) {
        // Skip malformed progress key
      }
    }
    return freed;
  }

  function buildStorageFriendlyOverrides(overrides) {
    var banksOut = {};
    if (overrides.banks && typeof overrides.banks === 'object') {
      var codes = Object.keys(overrides.banks);
      for (var i = 0; i < codes.length; i += 1) {
        var code = codes[i];
        var b = overrides.banks[code];
        if (!b || typeof b !== 'object') continue;
        var copy = {
          subjectCode: b.subjectCode,
          subjectName: b.subjectName,
          dataFile: b.dataFile || '',
          studyMaterials: Array.isArray(b.studyMaterials) ? b.studyMaterials : [],
          questions: Array.isArray(b.questions) ? b.questions : []
        };
        var delKeys = sanitizeDeletedQuestionKeys(b.deletedQuestionKeys);
        if (delKeys.length > 0) {
          copy.deletedQuestionKeys = delKeys;
        }
        // Omit examSets from localStorage override to save quota; loadSubjectQuestions merges them from disk.
        banksOut[code] = copy;
      }
    }
    return {
      baseSignature: typeof overrides.baseSignature === 'string' ? overrides.baseSignature : '',
      subjects: Array.isArray(overrides.subjects) ? overrides.subjects : null,
      banks: banksOut,
      deletedFiles: Array.isArray(overrides.deletedFiles) ? overrides.deletedFiles : []
    };
  }

  function getSafeLocalStorage() {
    try {
      if (typeof root !== 'undefined' && root.localStorage) {
        return root.localStorage;
      }
      if (typeof localStorage !== 'undefined') {
        return localStorage;
      }
    } catch (err) {
      return null;
    }
    return null;
  }

  function createEmptyOverrides() {
    return {
      baseSignature: '',
      subjects: null,
      banks: {},
      deletedFiles: []
    };
  }

  function getAdminOverrides() {
    if (memoryAdminOverrides) {
      return cloneOverridesSnapshot(memoryAdminOverrides);
    }
    var ls = getSafeLocalStorage();
    if (!ls) return createEmptyOverrides();
    try {
      var raw = ls.getItem(ADMIN_OVERRIDES_KEY);
      if (!raw) return createEmptyOverrides();
      var parsed = JSON.parse(raw);
      if (!parsed || typeof parsed !== 'object') return createEmptyOverrides();
      return {
        baseSignature: typeof parsed.baseSignature === 'string' ? parsed.baseSignature : '',
        subjects: Array.isArray(parsed.subjects) ? parsed.subjects : null,
        banks: parsed.banks && typeof parsed.banks === 'object' && !Array.isArray(parsed.banks)
          ? parsed.banks
          : {},
        deletedFiles: Array.isArray(parsed.deletedFiles)
          ? parsed.deletedFiles.filter(function (f) { return typeof f === 'string' && f.trim().length > 0; })
          : []
      };
    } catch (err) {
      return createEmptyOverrides();
    }
  }

  function persistAdminOverrides(overrides) {
    var hasSubs = Array.isArray(overrides.subjects);
    var hasBanks = overrides.banks && Object.keys(overrides.banks).length > 0;
    var hasDels = Array.isArray(overrides.deletedFiles) && overrides.deletedFiles.length > 0;
    var ls = getSafeLocalStorage();

    if (!hasSubs && !hasBanks && !hasDels) {
      memoryAdminOverrides = null;
      lastAdminSaveError = null;
      if (ls) {
        try {
          ls.removeItem(ADMIN_OVERRIDES_KEY);
        } catch (err) {
          // Ignore removal errors
        }
      }
      return { ok: true };
    }

    var nextSig = (typeof overrides.baseSignature === 'string' && overrides.baseSignature)
      ? overrides.baseSignature
      : lastServerSubjectsSignature;
    overrides.baseSignature = nextSig || '';

    var toStore = buildStorageFriendlyOverrides(overrides);
    var serialized = JSON.stringify(toStore);

    if (ls) {
      try {
        ls.setItem(ADMIN_OVERRIDES_KEY, serialized);
        memoryAdminOverrides = null;
        lastAdminSaveError = null;
        return { ok: true };
      } catch (err) {
        if (freeSpaceByTrimmingHistory(ls)) {
          try {
            ls.setItem(ADMIN_OVERRIDES_KEY, serialized);
            memoryAdminOverrides = null;
            lastAdminSaveError = null;
            return { ok: true };
          } catch (retryErr) {
            // Fall through to memory fallback
          }
        }
      }
    }

    memoryAdminOverrides = cloneOverridesSnapshot(overrides);
    lastAdminSaveError = 'Bộ nhớ trình duyệt đã đầy; thay đổi chỉ đang giữ tạm trong phiên này. Hãy bấm "Lưu trực tiếp vào data/" hoặc "Xuất JSON" ngay để không bị mất.';
    return { ok: false, error: lastAdminSaveError };
  }

  function getLastAdminSaveError() {
    return lastAdminSaveError;
  }

  function hasAdminOverrides() {
    var ov = getAdminOverrides();
    return Boolean(
      Array.isArray(ov.subjects) ||
      (ov.banks && Object.keys(ov.banks).length > 0) ||
      (ov.deletedFiles && ov.deletedFiles.length > 0)
    );
  }

  function isFileProtocol() {
    try {
      return typeof root !== 'undefined' && root.location && root.location.protocol === 'file:';
    } catch (err) {
      return false;
    }
  }

  function resolveRelativePath(relativePath) {
    if (typeof relativePath !== 'string' || relativePath.trim().length === 0) {
      throw new Error('Đường dẫn tệp dữ liệu không hợp lệ.');
    }
    var cleaned = relativePath.trim().replace(/^(\.\/|\/)+/, '');
    return './' + cleaned;
  }

  function buildFetchError(resourceLabel, detail) {
    if (isFileProtocol()) {
      return new Error(
        'Không thể tải ' + resourceLabel + ' khi mở trực tiếp qua giao thức file://. ' +
        'Vui lòng chạy ứng dụng qua một máy chủ web tĩnh (ví dụ: python -m http.server 4173 hoặc npx serve .).'
      );
    }
    var suffix = detail ? ' (' + detail + ')' : '';
    return new Error(
      'Không thể tải ' + resourceLabel + '. Vui lòng kiểm tra tệp dữ liệu hoặc kết nối máy chủ tĩnh' + suffix + '.'
    );
  }

  function fetchJson(url, resourceLabel) {
    var fetchFn = typeof root.fetch === 'function'
      ? root.fetch.bind(root)
      : (typeof fetch === 'function' ? fetch : null);

    if (!fetchFn) {
      return Promise.reject(new Error('Trình duyệt không hỗ trợ Fetch API để tải ' + resourceLabel + '.'));
    }

    var sep = url.indexOf('?') === -1 ? '?' : '&';
    var requestUrl = url + sep + '_v=' + DATA_BUST_TOKEN;

    return fetchFn(requestUrl, { cache: 'no-store' })
      .then(function (response) {
        if (!response || !response.ok) {
          var statusInfo = response ? 'HTTP ' + response.status : 'Phản hồi không hợp lệ';
          throw buildFetchError(resourceLabel, statusInfo);
        }
        return response.json().catch(function () {
          throw new Error('Dữ liệu JSON của ' + resourceLabel + ' không đúng định dạng.');
        });
      }, function (networkError) {
        if (networkError && networkError.message && networkError.message.indexOf('Không thể tải') === 0) {
          throw networkError;
        }
        throw buildFetchError(resourceLabel, networkError && networkError.message ? networkError.message : '');
      });
  }

  function normalizeQuestion(raw, index, subjectCode) {
    if (!raw || typeof raw !== 'object') {
      throw new Error('Câu hỏi thứ ' + (index + 1) + ' của môn ' + subjectCode + ' không hợp lệ.');
    }

    if (typeof raw.question !== 'string' || raw.question.trim().length === 0) {
      throw new Error('Câu hỏi thứ ' + (index + 1) + ' của môn ' + subjectCode + ' thiếu nội dung câu hỏi.');
    }

    if (!raw.options || typeof raw.options !== 'object') {
      throw new Error('Câu hỏi thứ ' + (index + 1) + ' của môn ' + subjectCode + ' thiếu danh sách phương án A-D.');
    }

    var normalizedOptions = {};
    for (var i = 0; i < VALID_OPTION_KEYS.length; i += 1) {
      var key = VALID_OPTION_KEYS[i];
      var optionText = raw.options[key];
      if (typeof optionText !== 'string' || optionText.trim().length === 0) {
        throw new Error(
          'Câu hỏi thứ ' + (index + 1) + ' của môn ' + subjectCode + ' thiếu hoặc rỗng phương án ' + key + '.'
        );
      }
      normalizedOptions[key] = optionText.trim();
    }

    var answer = typeof raw.answer === 'string' ? raw.answer.trim().toUpperCase() : '';
    if (VALID_OPTION_KEYS.indexOf(answer) === -1) {
      throw new Error(
        'Câu hỏi thứ ' + (index + 1) + ' của môn ' + subjectCode + ' có đáp án "' + raw.answer + '" không hợp lệ (chỉ chấp nhận A, B, C, D).'
      );
    }

    var id = typeof raw.id === 'string' && raw.id.trim().length > 0
      ? raw.id.trim()
      : subjectCode + '-' + String(index + 1).padStart(3, '0');

    var topic = 'Kiến thức chung';
    if (typeof raw.topic === 'string' && raw.topic.trim().length > 0) {
      topic = raw.topic.trim();
    } else if (typeof raw.chapter === 'string' && raw.chapter.trim().length > 0) {
      topic = raw.chapter.trim();
    }

    var explanation = typeof raw.explanation === 'string' ? raw.explanation.trim() : '';

    return {
      id: id,
      question: raw.question.trim(),
      options: normalizedOptions,
      answer: answer,
      explanation: explanation,
      topic: topic
    };
  }

  function normalizeStudyMaterials(rawMaterials) {
    if (!Array.isArray(rawMaterials)) {
      return [];
    }
    var list = [];
    for (var i = 0; i < rawMaterials.length; i += 1) {
      var item = rawMaterials[i];
      if (!item || typeof item !== 'object') {
        continue;
      }
      var topic = typeof item.topic === 'string' && item.topic.trim() ? item.topic.trim() : '';
      var title = typeof item.title === 'string' && item.title.trim() ? item.title.trim() : topic;
      if (!topic && !title) {
        continue;
      }
      var sections = [];
      if (Array.isArray(item.sections)) {
        for (var s = 0; s < item.sections.length; s += 1) {
          var sec = item.sections[s];
          if (!sec || typeof sec !== 'object') continue;
          var heading = typeof sec.heading === 'string' ? sec.heading.trim() : '';
          var intro = typeof sec.intro === 'string' ? sec.intro.trim() : '';
          var points = Array.isArray(sec.points)
            ? sec.points.filter(function (pt) { return typeof pt === 'string' && pt.trim().length > 0; }).map(function (pt) { return pt.trim(); })
            : [];
          var note = typeof sec.note === 'string' ? sec.note.trim() : '';
          if (heading || intro || points.length > 0 || note) {
            sections.push({
              heading: heading,
              intro: intro,
              points: points,
              note: note
            });
          }
        }
      }
      var keyPoints = Array.isArray(item.keyPoints)
        ? item.keyPoints.filter(function (kp) { return typeof kp === 'string' && kp.trim().length > 0; }).map(function (kp) { return kp.trim(); })
        : [];
      var refs = [];
      if (Array.isArray(item.referenceFiles)) {
        for (var r = 0; r < item.referenceFiles.length; r += 1) {
          var rf = item.referenceFiles[r];
          if (!rf || typeof rf !== 'object') continue;
          var rName = typeof rf.name === 'string' ? rf.name.trim() : '';
          var rPath = typeof rf.path === 'string' ? rf.path.trim() : '';
          if (rName && rPath) {
            refs.push({
              name: rName,
              path: rPath,
              type: typeof rf.type === 'string' ? rf.type.trim() : ''
            });
          }
        }
      }
      var flashcards = [];
      if (Array.isArray(item.flashcards)) {
        for (var f = 0; f < item.flashcards.length; f += 1) {
          var fc = item.flashcards[f];
          if (!fc || typeof fc !== 'object') continue;
          var front = typeof fc.front === 'string' ? fc.front.trim() : '';
          var back = typeof fc.back === 'string' ? fc.back.trim() : '';
          if (front && back) {
            flashcards.push({
              id: typeof fc.id === 'string' && fc.id.trim() ? fc.id.trim() : ('fc_ch' + (i + 1) + '_' + (flashcards.length + 1)),
              front: front,
              back: back,
              tag: typeof fc.tag === 'string' && fc.tag.trim() ? fc.tag.trim() : 'Lý thuyết'
            });
          }
        }
      }
      var matEntry = {
        chapterNumber: Number.isFinite(Number(item.chapterNumber)) ? Number(item.chapterNumber) : (i + 1),
        topic: topic || title,
        title: title || topic,
        summary: typeof item.summary === 'string' ? item.summary.trim() : '',
        keyPoints: keyPoints,
        curated: Boolean(item.curated),
        sections: sections,
        referenceFiles: refs
      };
      if (flashcards.length > 0) {
        matEntry.flashcards = flashcards;
      }
      list.push(matEntry);
    }
    return list;
  }

  function normalizeSubjectMeta(raw, index) {
    if (!raw || typeof raw !== 'object') {
      throw new Error('Mục môn học thứ ' + (index + 1) + ' trong danh sách không hợp lệ.');
    }
    var code = typeof raw.code === 'string' ? raw.code.trim() : '';
    var name = typeof raw.name === 'string' ? raw.name.trim() : '';
    var description = typeof raw.description === 'string' ? raw.description.trim() : '';
    var dataFile = typeof raw.dataFile === 'string' ? raw.dataFile.trim() : '';

    if (!code || !name || !dataFile) {
      throw new Error('Mục môn học thứ ' + (index + 1) + ' thiếu thông tin bắt buộc (code, name hoặc dataFile).');
    }

    var cached = subjectBankCache.get(code);
    var parsedCount = Number(raw.questionCount);
    var questionCount = cached
      ? cached.questions.length
      : (Number.isFinite(parsedCount) && parsedCount >= 0 ? Math.floor(parsedCount) : 0);

    var parsedChapters = Number(raw.chapterCount);
    var chapterCount = Number.isFinite(parsedChapters) && parsedChapters > 0 ? Math.floor(parsedChapters) : 0;

    var meta = {
      code: code,
      name: name,
      description: description,
      dataFile: dataFile,
      questionCount: questionCount,
      chapterCount: chapterCount,
      hasStudyMaterials: Boolean(raw.hasStudyMaterials)
    };
    var parsedMockCount = Number(raw.mockQuestionCount);
    if (Number.isFinite(parsedMockCount) && parsedMockCount >= 1) {
      meta.mockQuestionCount = Math.floor(parsedMockCount);
    }
    var parsedMockMins = Number(raw.mockDurationMinutes);
    if (Number.isFinite(parsedMockMins) && parsedMockMins >= 1 && parsedMockMins <= 180) {
      meta.mockDurationMinutes = Math.floor(parsedMockMins);
    }
    return meta;
  }

  function normalizeExamSets(rawExamSets, subjectCode) {
    if (!Array.isArray(rawExamSets)) {
      return [];
    }
    var sets = [];
    for (var i = 0; i < rawExamSets.length; i += 1) {
      var es = rawExamSets[i];
      if (!es || typeof es !== 'object') continue;
      var rawQs = Array.isArray(es.questions) ? es.questions : [];
      var normQs = [];
      for (var qIdx = 0; qIdx < rawQs.length; qIdx += 1) {
        try {
          normQs.push(normalizeQuestion(rawQs[qIdx], qIdx, subjectCode + '-ES' + (i + 1)));
        } catch (err) {
          // Skip malformed item inside exam set without breaking bank load
        }
      }
      var title = typeof es.title === 'string' && es.title.trim() ? es.title.trim() : ('Bộ đề ' + (i + 1));
      var id = typeof es.id === 'string' && es.id.trim() ? es.id.trim() : (subjectCode + '-SET-' + (i + 1));
      var parsedDur = Number(es.durationMinutes);
      var durationMinutes = Number.isFinite(parsedDur) && parsedDur >= 1 && parsedDur <= 180
        ? Math.round(parsedDur)
        : 30;
      sets.push({
        id: id,
        title: title,
        semester: typeof es.semester === 'string' ? es.semester.trim() : '',
        description: typeof es.description === 'string' ? es.description.trim() : '',
        durationMinutes: durationMinutes,
        sourceFile: typeof es.sourceFile === 'string' ? es.sourceFile.trim() : '',
        curated: Boolean(es.curated),
        questions: normQs
      });
    }
    return sets;
  }

  function buildNormalizedBank(data, subjectCode, fallbackName) {
    var rawQuestions = Array.isArray(data && data.questions) ? data.questions : [];
    var normalizedQuestions = rawQuestions.map(function (q, idx) {
      return normalizeQuestion(q, idx, subjectCode);
    });

    return {
      subjectCode: typeof data.subjectCode === 'string' && data.subjectCode.trim()
        ? data.subjectCode.trim()
        : subjectCode,
      subjectName: typeof data.subjectName === 'string' && data.subjectName.trim()
        ? data.subjectName.trim()
        : (fallbackName || subjectCode),
      studyMaterials: normalizeStudyMaterials(data && data.studyMaterials),
      examSets: normalizeExamSets(data && data.examSets, subjectCode),
      deletedQuestionKeys: sanitizeDeletedQuestionKeys(data && data.deletedQuestionKeys),
      questions: normalizedQuestions
    };
  }

  function countDistinctTopicsInBank(bank) {
    var matCount = Array.isArray(bank.studyMaterials) ? bank.studyMaterials.length : 0;
    if (matCount > 0) return matCount;
    var seen = new Set();
    var qs = Array.isArray(bank.questions) ? bank.questions : [];
    for (var i = 0; i < qs.length; i += 1) {
      var t = qs[i] && qs[i].topic ? qs[i].topic : 'Kiến thức chung';
      seen.add(t);
    }
    return seen.size;
  }

  function applyBankSummaryToSubjectMeta(meta, bank) {
    if (!meta || !bank) return meta;
    meta.questionCount = Array.isArray(bank.questions) ? bank.questions.length : 0;
    var chapCount = countDistinctTopicsInBank(bank);
    if (chapCount > 0) {
      meta.chapterCount = chapCount;
    } else {
      meta.chapterCount = 0;
    }
    meta.hasStudyMaterials = Array.isArray(bank.studyMaterials) && bank.studyMaterials.length > 0;
    return meta;
  }

  function loadSubjects() {
    return fetchJson(SUBJECTS_INDEX_URL, 'danh sách môn học (data/subjects.json)')
      .then(function (data) {
        if (!data || !Array.isArray(data.subjects)) {
          throw new Error('Tệp data/subjects.json thiếu trường mảng "subjects".');
        }
        var serverSig = computeSubjectsSignature(data.subjects);
        lastServerSubjectsSignature = serverSig;

        var overrides = getAdminOverrides();
        if (hasAdminOverrides() && (!overrides.baseSignature || overrides.baseSignature !== serverSig)) {
          clearAdminOverrides();
          overrides = createEmptyOverrides();
        }

        var sourceList = Array.isArray(overrides.subjects) ? overrides.subjects : data.subjects;
        return sourceList.map(function (item, idx) {
          var meta = normalizeSubjectMeta(item, idx);
          if (overrides.banks && overrides.banks[meta.code]) {
            var ovBank = buildNormalizedBank(overrides.banks[meta.code], meta.code, meta.name);
            applyBankSummaryToSubjectMeta(meta, ovBank);
          }
          return meta;
        });
      })
      .catch(function (err) {
        var fallbackOv = getAdminOverrides();
        if (Array.isArray(fallbackOv.subjects)) {
          return fallbackOv.subjects.map(function (item, idx) {
            var meta = normalizeSubjectMeta(item, idx);
            if (fallbackOv.banks && fallbackOv.banks[meta.code]) {
              var ovBank = buildNormalizedBank(fallbackOv.banks[meta.code], meta.code, meta.name);
              applyBankSummaryToSubjectMeta(meta, ovBank);
            }
            return meta;
          });
        }
        throw err;
      });
  }

  function loadSubjectQuestions(subjectMeta) {
    if (!subjectMeta || typeof subjectMeta !== 'object' || !subjectMeta.code || !subjectMeta.dataFile) {
      return Promise.reject(new Error('Thông tin môn học không hợp lệ để tải bộ câu hỏi.'));
    }

    var subjectCode = String(subjectMeta.code).trim();
    var overrides = getAdminOverrides();
    if (overrides.banks && overrides.banks[subjectCode]) {
      var overriddenBank = buildNormalizedBank(
        overrides.banks[subjectCode],
        subjectCode,
        subjectMeta.name
      );
      if (overriddenBank.examSets.length === 0 && subjectMeta.dataFile) {
        var fallbackUrl;
        try {
          fallbackUrl = resolveRelativePath(subjectMeta.dataFile);
        } catch (pathErr) {
          fallbackUrl = null;
        }
        if (fallbackUrl) {
          return fetchJson(fallbackUrl, 'bộ đề thi môn ' + (subjectMeta.name || subjectCode))
            .then(function (diskData) {
              var diskExamSets = normalizeExamSets(diskData && diskData.examSets, subjectCode);
              if (diskExamSets.length > 0) {
                overriddenBank.examSets = diskExamSets;
              }
              subjectBankCache.set(subjectCode, overriddenBank);
              subjectMeta.questionCount = overriddenBank.questions.length;
              return overriddenBank;
            })
            .catch(function () {
              subjectBankCache.set(subjectCode, overriddenBank);
              subjectMeta.questionCount = overriddenBank.questions.length;
              return overriddenBank;
            });
        }
      }
      subjectBankCache.set(subjectCode, overriddenBank);
      subjectMeta.questionCount = overriddenBank.questions.length;
      return Promise.resolve(overriddenBank);
    }

    var cached = subjectBankCache.get(subjectCode);
    if (cached) {
      subjectMeta.questionCount = cached.questions.length;
      return Promise.resolve(cached);
    }

    var url;
    try {
      url = resolveRelativePath(subjectMeta.dataFile);
    } catch (err) {
      return Promise.reject(err);
    }

    var label = 'bộ câu hỏi môn ' + (subjectMeta.name || subjectCode) + ' (' + subjectMeta.dataFile + ')';

    return fetchJson(url, label)
      .then(function (data) {
        if (!data || !Array.isArray(data.questions)) {
          throw new Error('Dữ liệu ' + label + ' thiếu mảng "questions".');
        }

        var bank = buildNormalizedBank(data, subjectCode, subjectMeta.name);
        subjectBankCache.set(subjectCode, bank);
        subjectMeta.questionCount = bank.questions.length;
        return bank;
      });
  }

  function getCachedSubjectData(subjectCode) {
    if (typeof subjectCode !== 'string' || subjectCode.trim().length === 0) {
      return null;
    }
    return subjectBankCache.get(subjectCode.trim()) || null;
  }

  function invalidateCache(subjectCode) {
    if (typeof subjectCode === 'string' && subjectCode.trim().length > 0) {
      subjectBankCache.delete(subjectCode.trim());
    } else {
      subjectBankCache.clear();
    }
  }

  function loadAdminConfig() {
    return fetchJson(ADMIN_CONFIG_URL, 'cấu hình tài khoản quản trị (data/admin_config.json)');
  }

  function saveAdminSubjectsOverride(subjectsList) {
    var overrides = getAdminOverrides();
    overrides.baseSignature = lastServerSubjectsSignature || overrides.baseSignature || '';
    overrides.subjects = Array.isArray(subjectsList)
      ? subjectsList.map(function (s, idx) {
          var meta = normalizeSubjectMeta(s, idx);
          var out = {
            code: meta.code,
            name: meta.name,
            description: meta.description,
            dataFile: meta.dataFile,
            questionCount: meta.questionCount
          };
          if (meta.chapterCount > 0) out.chapterCount = meta.chapterCount;
          if (meta.hasStudyMaterials) out.hasStudyMaterials = true;
          if (meta.mockQuestionCount > 0) out.mockQuestionCount = meta.mockQuestionCount;
          if (meta.mockDurationMinutes > 0) out.mockDurationMinutes = meta.mockDurationMinutes;
          return out;
        })
      : null;
    persistAdminOverrides(overrides);
    invalidateCache();
  }

  function saveAdminBankOverride(subjectCode, bankPayload, dataFile) {
    var code = String(subjectCode || '').trim();
    if (!code) return null;
    var normalizedBank = buildNormalizedBank(bankPayload || {}, code, bankPayload && bankPayload.subjectName);
    var overrides = getAdminOverrides();
    overrides.baseSignature = lastServerSubjectsSignature || overrides.baseSignature || '';
    overrides.banks[code] = {
      subjectCode: normalizedBank.subjectCode,
      subjectName: normalizedBank.subjectName,
      dataFile: typeof dataFile === 'string' && dataFile.trim() ? dataFile.trim() : '',
      studyMaterials: normalizedBank.studyMaterials,
      examSets: normalizedBank.examSets,
      deletedQuestionKeys: normalizedBank.deletedQuestionKeys,
      questions: normalizedBank.questions
    };

    if (Array.isArray(overrides.subjects)) {
      for (var i = 0; i < overrides.subjects.length; i += 1) {
        if (overrides.subjects[i] && overrides.subjects[i].code === code) {
          applyBankSummaryToSubjectMeta(overrides.subjects[i], normalizedBank);
          if (!overrides.banks[code].dataFile && overrides.subjects[i].dataFile) {
            overrides.banks[code].dataFile = overrides.subjects[i].dataFile;
          }
          break;
        }
      }
    }

    persistAdminOverrides(overrides);
    subjectBankCache.set(code, normalizedBank);
    return normalizedBank;
  }

  function renameAdminSubjectOverride(oldCode, newCode, bankPayload, dataFile) {
    var fromCode = String(oldCode || '').trim();
    var toCode = String(newCode || '').trim();
    if (!fromCode || !toCode) return null;
    var overrides = getAdminOverrides();
    overrides.baseSignature = lastServerSubjectsSignature || overrides.baseSignature || '';
    if (fromCode !== toCode && overrides.banks && overrides.banks[fromCode]) {
      delete overrides.banks[fromCode];
    }
    var normalizedBank = buildNormalizedBank(
      Object.assign({}, bankPayload || {}, { subjectCode: toCode }),
      toCode,
      bankPayload && bankPayload.subjectName
    );
    overrides.banks[toCode] = {
      subjectCode: toCode,
      subjectName: normalizedBank.subjectName,
      dataFile: typeof dataFile === 'string' && dataFile.trim() ? dataFile.trim() : '',
      studyMaterials: normalizedBank.studyMaterials,
      examSets: normalizedBank.examSets,
      deletedQuestionKeys: normalizedBank.deletedQuestionKeys,
      questions: normalizedBank.questions
    };
    if (Array.isArray(overrides.subjects)) {
      for (var i = 0; i < overrides.subjects.length; i += 1) {
        if (overrides.subjects[i] && (overrides.subjects[i].code === fromCode || overrides.subjects[i].code === toCode)) {
          overrides.subjects[i].code = toCode;
          applyBankSummaryToSubjectMeta(overrides.subjects[i], normalizedBank);
          if (!overrides.banks[toCode].dataFile && overrides.subjects[i].dataFile) {
            overrides.banks[toCode].dataFile = overrides.subjects[i].dataFile;
          }
          break;
        }
      }
    }
    persistAdminOverrides(overrides);
    invalidateCache(fromCode);
    subjectBankCache.set(toCode, normalizedBank);
    return normalizedBank;
  }

  function deleteAdminSubjectOverride(subjectCode, dataFile) {
    var code = String(subjectCode || '').trim();
    if (!code) return;
    var overrides = getAdminOverrides();
    overrides.baseSignature = lastServerSubjectsSignature || overrides.baseSignature || '';
    if (overrides.banks && overrides.banks[code]) {
      delete overrides.banks[code];
    }
    if (typeof dataFile === 'string' && dataFile.trim()) {
      var trimmedFile = dataFile.trim();
      if (overrides.deletedFiles.indexOf(trimmedFile) === -1) {
        overrides.deletedFiles.push(trimmedFile);
      }
    }
    persistAdminOverrides(overrides);
    invalidateCache(code);
  }

  function clearAdminOverrides(subjectCode) {
    if (typeof subjectCode === 'string' && subjectCode.trim().length > 0) {
      var code = subjectCode.trim();
      var overrides = getAdminOverrides();
      if (overrides.banks && overrides.banks[code]) {
        delete overrides.banks[code];
      }
      persistAdminOverrides(overrides);
      invalidateCache(code);
      return;
    }
    persistAdminOverrides(createEmptyOverrides());
    invalidateCache();
  }

  var DataLoader = {
    loadSubjects: loadSubjects,
    loadSubjectQuestions: loadSubjectQuestions,
    getCachedSubjectData: getCachedSubjectData,
    invalidateCache: invalidateCache,
    loadAdminConfig: loadAdminConfig,
    getAdminOverrides: getAdminOverrides,
    getLastAdminSaveError: getLastAdminSaveError,
    hasAdminOverrides: hasAdminOverrides,
    saveAdminSubjectsOverride: saveAdminSubjectsOverride,
    saveAdminBankOverride: saveAdminBankOverride,
    renameAdminSubjectOverride: renameAdminSubjectOverride,
    deleteAdminSubjectOverride: deleteAdminSubjectOverride,
    clearAdminOverrides: clearAdminOverrides
  };

  root.QuizApp = root.QuizApp || {};
  root.QuizApp.DataLoader = DataLoader;

  if (typeof module !== 'undefined' && module.exports) {
    module.exports = DataLoader;
  }
})(typeof window !== 'undefined' ? window : globalThis);
