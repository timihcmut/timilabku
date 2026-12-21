(function (root) {
  'use strict';

  var THEME_KEY = 'quiz_app_theme';
  var SUBJECT_KEY_PREFIX = 'quiz_app_subject_';
  var ACTIVE_EXAM_PREFIX = 'quiz_app_active_exam_v1_';
  var ACTIVE_STUDY_PREFIX = 'quiz_app_active_study_v1_';
  var LECTURE_DECKS_PREFIX = 'quiz_app_lecture_decks_v1_';
  var ACTIVE_THEORY_PREFIX = 'quiz_app_active_theory_v1_';
  var AI_CONFIG_KEY = 'quiz_app_ai_config_v1';
  var BG_CONFIG_KEY = 'quiz_app_bg_config_v1';
  var BG_MEDIA_FALLBACK_KEY = 'quiz_app_bg_media_fallback_v1';

  var BG_DB_NAME = 'QuizAppBgDB';
  var BG_DB_VERSION = 1;
  var BG_DB_STORE = 'media';
  var BG_MEDIA_KEY = 'active_bg_media';
  var MAX_BG_UPLOAD_BYTES = 15 * 1024 * 1024;
  var MAX_BG_LS_FALLBACK_BYTES = 500 * 1024;

  var MAX_HISTORY_ENTRIES = 30;
  var MAX_LECTURE_DECKS = 30;
  var VALID_OPTION_KEYS = ['A', 'B', 'C', 'D'];
  var VALID_EXAM_SUBMODES = ['sets', 'mock', 'default'];
  var VALID_BG_MODES = ['default', 'gradient', 'solid', 'image-url', 'image-upload', 'anim-preset', 'anim-upload'];
  var VALID_AI_PROVIDERS = ['basic', 'gemini', 'openai', 'ollama'];

  var memoryFallback = new Map();

  function getLocalStorage() {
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

  function safeGetRaw(key) {
    if (memoryFallback.has(key)) {
      return memoryFallback.get(key);
    }
    var ls = getLocalStorage();
    if (!ls) {
      return null;
    }
    try {
      return ls.getItem(key);
    } catch (err) {
      return memoryFallback.has(key) ? memoryFallback.get(key) : null;
    }
  }

  function safeSetRaw(key, value) {
    var stringValue = String(value);
    var ls = getLocalStorage();
    if (!ls) {
      memoryFallback.set(key, stringValue);
      return;
    }
    try {
      ls.setItem(key, stringValue);
      memoryFallback.delete(key);
    } catch (err) {
      memoryFallback.set(key, stringValue);
    }
  }

  function safeRemoveRaw(key) {
    memoryFallback.delete(key);
    var ls = getLocalStorage();
    if (!ls) {
      return;
    }
    try {
      ls.removeItem(key);
    } catch (err) {
      // Ignore storage access errors during removal
    }
  }

  function isPlainObject(value) {
    return value !== null && typeof value === 'object' && !Array.isArray(value);
  }

  function deduplicateStrings(list) {
    if (!Array.isArray(list)) {
      return [];
    }
    var seen = new Set();
    var result = [];
    for (var i = 0; i < list.length; i += 1) {
      var item = list[i];
      if (typeof item === 'string' && item.trim().length > 0 && !seen.has(item)) {
        seen.add(item);
        result.push(item);
      }
    }
    return result;
  }

  function normalizeOptionKey(key) {
    if (typeof key !== 'string') {
      return null;
    }
    var upper = key.trim().toUpperCase();
    return VALID_OPTION_KEYS.indexOf(upper) !== -1 ? upper : null;
  }

  function normalizeSubjectCode(subjectCode) {
    if (typeof subjectCode !== 'string' || subjectCode.trim().length === 0) {
      throw new Error('subjectCode phải là chuỗi không rỗng.');
    }
    return subjectCode.trim();
  }

  function getSubjectStorageKey(subjectCode) {
    return SUBJECT_KEY_PREFIX + normalizeSubjectCode(subjectCode);
  }

  function normalizeExamSubMode(subMode) {
    if (typeof subMode !== 'string') {
      return 'default';
    }
    var clean = subMode.trim().toLowerCase();
    return VALID_EXAM_SUBMODES.indexOf(clean) !== -1 ? clean : 'default';
  }

  function getActiveExamKey(subjectCode, subMode) {
    return ACTIVE_EXAM_PREFIX + normalizeSubjectCode(subjectCode) + '_' + normalizeExamSubMode(subMode);
  }

  function getActiveStudyKey(subjectCode) {
    return ACTIVE_STUDY_PREFIX + normalizeSubjectCode(subjectCode);
  }

  function getLectureDecksKey(subjectCode) {
    return LECTURE_DECKS_PREFIX + normalizeSubjectCode(subjectCode);
  }

  function getActiveTheoryKey(subjectCode) {
    return ACTIVE_THEORY_PREFIX + normalizeSubjectCode(subjectCode);
  }

  function sanitizeFlashcardStates(rawStates) {
    var clean = {};
    if (!isPlainObject(rawStates)) {
      return clean;
    }
    var keys = Object.keys(rawStates);
    for (var i = 0; i < keys.length; i += 1) {
      var cardId = keys[i];
      if (typeof cardId !== 'string' || !cardId.trim()) continue;
      var val = rawStates[cardId];
      if (val === 'remembered' || val === 'review') {
        clean[cardId.trim()] = val;
      }
    }
    return clean;
  }

  function createDefaultProgress(subjectCode) {
    return {
      subjectCode: normalizeSubjectCode(subjectCode),
      studiedIds: [],
      studyAnswers: {},
      wrongQuestions: [],
      flaggedQuestions: [],
      history: [],
      chapterProgress: {},
      flashcardStates: {},
      updatedAt: new Date().toISOString()
    };
  }

  function sanitizeStudyAnswers(rawAnswers) {
    var clean = {};
    if (!isPlainObject(rawAnswers)) {
      return clean;
    }
    var keys = Object.keys(rawAnswers);
    for (var i = 0; i < keys.length; i += 1) {
      var qId = keys[i];
      var entry = rawAnswers[qId];
      if (!qId || !isPlainObject(entry)) {
        continue;
      }
      var selected = normalizeOptionKey(entry.selected);
      if (!selected) {
        continue;
      }
      clean[qId] = {
        selected: selected,
        isCorrect: Boolean(entry.isCorrect),
        updatedAt: typeof entry.updatedAt === 'string' && entry.updatedAt
          ? entry.updatedAt
          : new Date().toISOString()
      };
    }
    return clean;
  }

  function sanitizeReviewItems(rawItems) {
    if (!Array.isArray(rawItems)) {
      return [];
    }
    var out = [];
    for (var i = 0; i < rawItems.length; i += 1) {
      var item = rawItems[i];
      if (!isPlainObject(item) || typeof item.question !== 'string') {
        continue;
      }
      var shuffledOptions = [];
      if (Array.isArray(item.shuffledOptions)) {
        for (var o = 0; o < item.shuffledOptions.length; o += 1) {
          var opt = item.shuffledOptions[o];
          if (!isPlainObject(opt)) continue;
          var key = normalizeOptionKey(opt.key);
          if (!key) continue;
          shuffledOptions.push({
            key: key,
            originalKey: normalizeOptionKey(opt.originalKey) || key,
            text: typeof opt.text === 'string' ? opt.text : ''
          });
        }
      }
      var correctDisplayKey = normalizeOptionKey(item.correctDisplayKey) || 'A';
      var selectedKey = normalizeOptionKey(item.selectedKey);
      var isUnanswered = selectedKey === null;
      var isCorrect = !isUnanswered && selectedKey === correctDisplayKey;

      out.push({
        index: Number.isFinite(Number(item.index)) ? Math.max(0, Math.floor(Number(item.index))) : out.length,
        questionId: typeof item.questionId === 'string' ? item.questionId : '',
        question: item.question,
        topic: typeof item.topic === 'string' && item.topic.trim() ? item.topic.trim() : 'Kiến thức chung',
        explanation: typeof item.explanation === 'string' ? item.explanation : '',
        shuffledOptions: shuffledOptions,
        correctDisplayKey: correctDisplayKey,
        selectedKey: selectedKey,
        isCorrect: isCorrect,
        isUnanswered: isUnanswered
      });
    }
    return out;
  }

  function sanitizeHistoryEntry(entry) {
    if (!isPlainObject(entry)) {
      return null;
    }
    var totalQuestions = Number(entry.totalQuestions);
    var correctCount = Number(entry.correctCount);
    var wrongCount = Number(entry.wrongCount);
    var unansweredCount = Number(entry.unansweredCount);
    var score = Number(entry.score);
    var percentage = Number(entry.percentage);
    var durationLimitSec = Number(entry.durationLimitSec);
    var elapsedSec = Number(entry.elapsedSec);

    if (!Number.isFinite(totalQuestions) || totalQuestions < 0) {
      return null;
    }

    var topicStats = [];
    if (Array.isArray(entry.topicStats)) {
      for (var i = 0; i < entry.topicStats.length; i += 1) {
        var stat = entry.topicStats[i];
        if (isPlainObject(stat) && typeof stat.topic === 'string') {
          topicStats.push({
            topic: stat.topic,
            total: Math.max(0, Number(stat.total) || 0),
            correct: Math.max(0, Number(stat.correct) || 0),
            wrong: Math.max(0, Number(stat.wrong) || 0),
            unanswered: Math.max(0, Number(stat.unanswered) || 0),
            accuracy: Math.max(0, Math.min(100, Math.round(Number(stat.accuracy) || 0)))
          });
        }
      }
    }

    return {
      id: typeof entry.id === 'string' && entry.id ? entry.id : 'exam_' + Date.now(),
      date: typeof entry.date === 'string' && entry.date ? entry.date : new Date().toISOString(),
      totalQuestions: totalQuestions,
      correctCount: Number.isFinite(correctCount) ? correctCount : 0,
      wrongCount: Number.isFinite(wrongCount) ? wrongCount : 0,
      unansweredCount: Number.isFinite(unansweredCount) ? unansweredCount : 0,
      score: Number.isFinite(score) ? score : 0,
      percentage: Number.isFinite(percentage) ? percentage : 0,
      durationLimitSec: Number.isFinite(durationLimitSec) ? durationLimitSec : 0,
      elapsedSec: Number.isFinite(elapsedSec) ? elapsedSec : 0,
      timedOut: Boolean(entry.timedOut),
      scopeLabel: typeof entry.scopeLabel === 'string' ? entry.scopeLabel.trim() : '',
      topicStats: topicStats,
      reviewItems: sanitizeReviewItems(entry.reviewItems)
    };
  }

  function sanitizeChapterProgress(rawMap) {
    var clean = {};
    if (!isPlainObject(rawMap)) {
      return clean;
    }
    var keys = Object.keys(rawMap);
    for (var i = 0; i < keys.length; i += 1) {
      var topic = keys[i];
      var entry = rawMap[topic];
      if (typeof topic !== 'string' || topic.trim().length === 0 || !isPlainObject(entry)) {
        continue;
      }
      var cleanTopic = topic.trim();
      var attempts = Number(entry.exerciseAttempts);
      var bestCorrect = Number(entry.bestCorrect);
      var bestTotal = Number(entry.bestTotal);
      var bestAccuracy = Number(entry.bestAccuracy);

      clean[cleanTopic] = {
        theoryRead: Boolean(entry.theoryRead),
        theoryReadAt: typeof entry.theoryReadAt === 'string' && entry.theoryReadAt
          ? entry.theoryReadAt
          : null,
        exerciseAttempts: Number.isFinite(attempts) && attempts > 0 ? Math.floor(attempts) : 0,
        bestCorrect: Number.isFinite(bestCorrect) && bestCorrect > 0 ? Math.floor(bestCorrect) : 0,
        bestTotal: Number.isFinite(bestTotal) && bestTotal > 0 ? Math.floor(bestTotal) : 0,
        bestAccuracy: Number.isFinite(bestAccuracy)
          ? Math.max(0, Math.min(100, Math.round(bestAccuracy)))
          : 0,
        lastScoreAt: typeof entry.lastScoreAt === 'string' && entry.lastScoreAt
          ? entry.lastScoreAt
          : null
      };
    }
    return clean;
  }

  function sanitizeProgress(raw, subjectCode) {
    var code = normalizeSubjectCode(subjectCode);
    if (!isPlainObject(raw)) {
      return createDefaultProgress(code);
    }

    var cleanHistory = [];
    if (Array.isArray(raw.history)) {
      for (var i = 0; i < raw.history.length && cleanHistory.length < MAX_HISTORY_ENTRIES; i += 1) {
        var sanitizedEntry = sanitizeHistoryEntry(raw.history[i]);
        if (sanitizedEntry) {
          cleanHistory.push(sanitizedEntry);
        }
      }
    }

    return {
      subjectCode: code,
      studiedIds: deduplicateStrings(raw.studiedIds),
      studyAnswers: sanitizeStudyAnswers(raw.studyAnswers),
      wrongQuestions: deduplicateStrings(raw.wrongQuestions),
      flaggedQuestions: deduplicateStrings(raw.flaggedQuestions),
      history: cleanHistory,
      chapterProgress: sanitizeChapterProgress(raw.chapterProgress),
      flashcardStates: sanitizeFlashcardStates(raw.flashcardStates),
      updatedAt: typeof raw.updatedAt === 'string' && raw.updatedAt
        ? raw.updatedAt
        : new Date().toISOString()
    };
  }

  function persistProgress(subjectCode, progress) {
    var key = getSubjectStorageKey(subjectCode);
    progress.updatedAt = new Date().toISOString();
    var ls = getLocalStorage();
    if (!ls) {
      memoryFallback.set(key, JSON.stringify(progress));
      return progress;
    }

    var serialized = JSON.stringify(progress);
    try {
      ls.setItem(key, serialized);
      memoryFallback.delete(key);
      return progress;
    } catch (err) {
      // Trim oldest history review snapshots progressively on quota pressure
      if (Array.isArray(progress.history)) {
        for (var i = progress.history.length - 1; i >= 0; i -= 1) {
          var hist = progress.history[i];
          if (hist && Array.isArray(hist.reviewItems) && hist.reviewItems.length > 0) {
            hist.reviewItems = [];
            try {
              ls.setItem(key, JSON.stringify(progress));
              memoryFallback.delete(key);
              return progress;
            } catch (retryErr) {
              // Keep trimming older reviewItems
            }
          }
        }
      }
      memoryFallback.set(key, JSON.stringify(progress));
      return progress;
    }
  }

  function getTheme() {
    var saved = safeGetRaw(THEME_KEY);
    if (saved === 'light' || saved === 'dark') {
      return saved;
    }
    try {
      if (
        typeof root !== 'undefined' &&
        typeof root.matchMedia === 'function' &&
        root.matchMedia('(prefers-color-scheme: dark)').matches
      ) {
        return 'dark';
      }
    } catch (err) {
      // Ignore matchMedia errors
    }
    return 'light';
  }

  function setTheme(theme) {
    var normalized = theme === 'dark' ? 'dark' : 'light';
    safeSetRaw(THEME_KEY, normalized);
    return normalized;
  }

  function getSubjectProgress(subjectCode) {
    var key = getSubjectStorageKey(subjectCode);
    var rawText = safeGetRaw(key);
    if (!rawText) {
      return createDefaultProgress(subjectCode);
    }
    try {
      var parsed = JSON.parse(rawText);
      return sanitizeProgress(parsed, subjectCode);
    } catch (err) {
      return createDefaultProgress(subjectCode);
    }
  }

  function saveStudyAnswer(subjectCode, questionId, selectedKey, isCorrect) {
    var progress = getSubjectProgress(subjectCode);
    if (typeof questionId !== 'string' || questionId.trim().length === 0) {
      return progress;
    }
    var qId = questionId.trim();
    var normalizedKey = normalizeOptionKey(selectedKey);
    if (!normalizedKey) {
      return progress;
    }
    var correct = Boolean(isCorrect);

    if (progress.studiedIds.indexOf(qId) === -1) {
      progress.studiedIds.push(qId);
    }

    progress.studyAnswers[qId] = {
      selected: normalizedKey,
      isCorrect: correct,
      updatedAt: new Date().toISOString()
    };

    if (correct) {
      progress.wrongQuestions = progress.wrongQuestions.filter(function (id) {
        return id !== qId;
      });
    } else if (progress.wrongQuestions.indexOf(qId) === -1) {
      progress.wrongQuestions.push(qId);
    }

    return persistProgress(subjectCode, progress);
  }

  function toggleFlaggedQuestion(subjectCode, questionId) {
    var progress = getSubjectProgress(subjectCode);
    if (typeof questionId !== 'string' || questionId.trim().length === 0) {
      return { flagged: false, progress: progress };
    }
    var qId = questionId.trim();
    var existingIndex = progress.flaggedQuestions.indexOf(qId);
    var flagged;

    if (existingIndex !== -1) {
      progress.flaggedQuestions.splice(existingIndex, 1);
      flagged = false;
    } else {
      progress.flaggedQuestions.push(qId);
      flagged = true;
    }

    persistProgress(subjectCode, progress);
    return {
      flagged: flagged,
      progress: progress
    };
  }

  function removeWrongQuestion(subjectCode, questionId) {
    var progress = getSubjectProgress(subjectCode);
    if (typeof questionId !== 'string' || questionId.trim().length === 0) {
      return progress;
    }
    var qId = questionId.trim();
    progress.wrongQuestions = progress.wrongQuestions.filter(function (id) {
      return id !== qId;
    });
    return persistProgress(subjectCode, progress);
  }

  function addExamHistory(subjectCode, historyEntry, wrongQuestionIds) {
    var progress = getSubjectProgress(subjectCode);
    var cleanEntry = sanitizeHistoryEntry(historyEntry);
    if (cleanEntry) {
      progress.history.unshift(cleanEntry);
      if (progress.history.length > MAX_HISTORY_ENTRIES) {
        progress.history = progress.history.slice(0, MAX_HISTORY_ENTRIES);
      }
    }

    if (Array.isArray(wrongQuestionIds)) {
      for (var i = 0; i < wrongQuestionIds.length; i += 1) {
        var id = wrongQuestionIds[i];
        if (typeof id === 'string' && id.trim().length > 0) {
          var trimmedId = id.trim();
          if (progress.wrongQuestions.indexOf(trimmedId) === -1) {
            progress.wrongQuestions.push(trimmedId);
          }
        }
      }
    }

    return persistProgress(subjectCode, progress);
  }

  function clearSubjectProgress(subjectCode) {
    var key = getSubjectStorageKey(subjectCode);
    safeRemoveRaw(key);
    return createDefaultProgress(subjectCode);
  }

  function ensureChapterEntry(progress, topic) {
    if (!isPlainObject(progress.chapterProgress)) {
      progress.chapterProgress = {};
    }
    if (!isPlainObject(progress.chapterProgress[topic])) {
      progress.chapterProgress[topic] = {
        theoryRead: false,
        theoryReadAt: null,
        exerciseAttempts: 0,
        bestCorrect: 0,
        bestTotal: 0,
        bestAccuracy: 0,
        lastScoreAt: null
      };
    }
    return progress.chapterProgress[topic];
  }

  function setChapterTheoryRead(subjectCode, topic, isRead) {
    var progress = getSubjectProgress(subjectCode);
    if (typeof topic !== 'string' || topic.trim().length === 0) {
      return progress;
    }
    var cleanTopic = topic.trim();
    var entry = ensureChapterEntry(progress, cleanTopic);
    var readFlag = Boolean(isRead);
    entry.theoryRead = readFlag;
    entry.theoryReadAt = readFlag ? new Date().toISOString() : null;
    return persistProgress(subjectCode, progress);
  }

  function saveChapterExerciseResult(subjectCode, topic, correctCount, totalCount) {
    var progress = getSubjectProgress(subjectCode);
    if (typeof topic !== 'string' || topic.trim().length === 0) {
      return progress;
    }
    var total = Math.floor(Number(totalCount));
    if (!Number.isFinite(total) || total <= 0) {
      return progress;
    }
    var rawCorrect = Math.floor(Number(correctCount));
    var correct = Number.isFinite(rawCorrect) ? Math.max(0, Math.min(total, rawCorrect)) : 0;
    var accuracy = Math.max(0, Math.min(100, Math.round((correct / total) * 100)));

    var cleanTopic = topic.trim();
    var entry = ensureChapterEntry(progress, cleanTopic);
    entry.exerciseAttempts += 1;
    entry.lastScoreAt = new Date().toISOString();

    if (
      entry.exerciseAttempts === 1 ||
      accuracy > entry.bestAccuracy ||
      (accuracy === entry.bestAccuracy && total >= entry.bestTotal)
    ) {
      entry.bestAccuracy = accuracy;
      entry.bestCorrect = correct;
      entry.bestTotal = total;
    }

    return persistProgress(subjectCode, progress);
  }

  function setFlashcardState(subjectCode, cardId, state) {
    var progress = getSubjectProgress(subjectCode);
    if (typeof cardId !== 'string' || cardId.trim().length === 0) {
      return progress;
    }
    var cleanId = cardId.trim();
    if (!isPlainObject(progress.flashcardStates)) {
      progress.flashcardStates = {};
    }
    if (state === 'remembered' || state === 'review') {
      progress.flashcardStates[cleanId] = state;
    } else {
      delete progress.flashcardStates[cleanId];
    }
    return persistProgress(subjectCode, progress);
  }

  /* ------------------------------------------------------------------------
     Active Exam Session Persistence
     ------------------------------------------------------------------------ */

  function sanitizeOptOrder(rawOrder) {
    var out = [];
    var seen = new Set();
    if (Array.isArray(rawOrder)) {
      for (var i = 0; i < rawOrder.length; i += 1) {
        var key = normalizeOptionKey(rawOrder[i]);
        if (key && !seen.has(key)) {
          seen.add(key);
          out.push(key);
        }
      }
    }
    for (var j = 0; j < VALID_OPTION_KEYS.length; j += 1) {
      if (!seen.has(VALID_OPTION_KEYS[j])) {
        out.push(VALID_OPTION_KEYS[j]);
      }
    }
    return out;
  }

  function sanitizeQuestionRefs(rawRefs) {
    if (!Array.isArray(rawRefs)) {
      return [];
    }
    var refs = [];
    for (var i = 0; i < rawRefs.length; i += 1) {
      var item = rawRefs[i];
      if (!isPlainObject(item)) continue;
      var id = typeof item.id === 'string' && item.id.trim() ? item.id.trim() : '';
      if (!id) continue;
      var srcType = item.sourceType === 'examSet' || item.sourceType === 'fallback' ? item.sourceType : 'bank';
      refs.push({
        id: id,
        sourceType: srcType,
        examSetId: typeof item.examSetId === 'string' && item.examSetId.trim() ? item.examSetId.trim() : null,
        optOrder: sanitizeOptOrder(item.optOrder)
      });
    }
    return refs;
  }

  function sanitizeFallbackQuestions(rawList) {
    if (!Array.isArray(rawList)) {
      return [];
    }
    var out = [];
    for (var i = 0; i < rawList.length; i += 1) {
      var q = rawList[i];
      if (!isPlainObject(q) || typeof q.id !== 'string' || !q.id.trim() || typeof q.question !== 'string') {
        continue;
      }
      var opts = {};
      if (isPlainObject(q.options)) {
        for (var k = 0; k < VALID_OPTION_KEYS.length; k += 1) {
          var key = VALID_OPTION_KEYS[k];
          opts[key] = typeof q.options[key] === 'string' ? q.options[key] : '';
        }
      }
      out.push({
        id: q.id.trim(),
        question: q.question,
        options: opts,
        answer: normalizeOptionKey(q.answer) || 'A',
        explanation: typeof q.explanation === 'string' ? q.explanation : '',
        topic: typeof q.topic === 'string' && q.topic.trim() ? q.topic.trim() : 'Kiến thức chung'
      });
    }
    return out;
  }

  function sanitizeActiveExamSession(raw, subjectCode, subMode) {
    if (!isPlainObject(raw)) {
      return null;
    }
    var code = normalizeSubjectCode(subjectCode);
    var mode = normalizeExamSubMode(subMode);
    var questionRefs = sanitizeQuestionRefs(raw.questionRefs);
    if (questionRefs.length === 0) {
      return null;
    }

    var markedIndices = [];
    var seenMarked = new Set();
    if (Array.isArray(raw.markedIndices)) {
      for (var m = 0; m < raw.markedIndices.length; m += 1) {
        var idxNum = Math.floor(Number(raw.markedIndices[m]));
        if (Number.isFinite(idxNum) && idxNum >= 0 && idxNum < questionRefs.length && !seenMarked.has(idxNum)) {
          seenMarked.add(idxNum);
          markedIndices.push(idxNum);
        }
      }
    }

    var userAnswers = {};
    if (isPlainObject(raw.userAnswers)) {
      var ansKeys = Object.keys(raw.userAnswers);
      for (var a = 0; a < ansKeys.length; a += 1) {
        var rawIdx = ansKeys[a];
        var parsedIdx = Number(rawIdx);
        if (!Number.isInteger(parsedIdx) || parsedIdx < 0 || parsedIdx >= questionRefs.length) {
          continue;
        }
        var normAns = normalizeOptionKey(raw.userAnswers[rawIdx]);
        if (normAns) {
          userAnswers[String(parsedIdx)] = normAns;
        }
      }
    }

    var durationLimitSec = Math.max(0, Math.floor(Number(raw.durationLimitSec) || 0));
    var remainingSec = Math.max(0, Math.floor(Number(raw.remainingSec) || 0));
    var elapsedSec = Math.max(0, Math.floor(Number(raw.elapsedSec) || 0));
    var lastSavedAtMs = Number(raw.lastSavedAtMs);
    if (!Number.isFinite(lastSavedAtMs) || lastSavedAtMs <= 0) {
      lastSavedAtMs = Date.now();
    }
    var currentIndex = Math.floor(Number(raw.currentIndex) || 0);
    if (!Number.isFinite(currentIndex) || currentIndex < 0) {
      currentIndex = 0;
    } else if (currentIndex >= questionRefs.length) {
      currentIndex = questionRefs.length - 1;
    }

    return {
      version: 1,
      subjectCode: code,
      subMode: mode,
      examSetId: typeof raw.examSetId === 'string' && raw.examSetId.trim() ? raw.examSetId.trim() : null,
      scopeLabel: typeof raw.scopeLabel === 'string' ? raw.scopeLabel.trim() : '',
      durationLimitSec: durationLimitSec,
      remainingSec: remainingSec,
      elapsedSec: elapsedSec,
      lastSavedAtMs: lastSavedAtMs,
      isPaused: Boolean(raw.isPaused),
      currentIndex: currentIndex,
      markedIndices: markedIndices,
      userAnswers: userAnswers,
      questionRefs: questionRefs,
      fallbackQuestions: sanitizeFallbackQuestions(raw.fallbackQuestions)
    };
  }

  function getActiveExamSession(subjectCode, subMode) {
    var key = getActiveExamKey(subjectCode, subMode);
    var rawText = safeGetRaw(key);
    if (!rawText) {
      return null;
    }
    try {
      var parsed = JSON.parse(rawText);
      return sanitizeActiveExamSession(parsed, subjectCode, subMode);
    } catch (err) {
      return null;
    }
  }

  function saveActiveExamSession(subjectCode, subMode, sessionData) {
    var clean = sanitizeActiveExamSession(sessionData, subjectCode, subMode);
    var key = getActiveExamKey(subjectCode, subMode);
    if (!clean) {
      safeRemoveRaw(key);
      return null;
    }
    clean.lastSavedAtMs = Number(sessionData && sessionData.lastSavedAtMs) > 0
      ? Number(sessionData.lastSavedAtMs)
      : Date.now();
    safeSetRaw(key, JSON.stringify(clean));
    return clean;
  }

  function clearActiveExamSession(subjectCode, subMode) {
    var key = getActiveExamKey(subjectCode, subMode);
    safeRemoveRaw(key);
  }

  function hasAnyActiveExamSession(subjectCode) {
    var best = null;
    for (var i = 0; i < VALID_EXAM_SUBMODES.length; i += 1) {
      var mode = VALID_EXAM_SUBMODES[i];
      var session = getActiveExamSession(subjectCode, mode);
      if (!session) continue;
      if (!best || session.lastSavedAtMs > best._lastSavedAtMs) {
        best = {
          subMode: session.subMode,
          scopeLabel: session.scopeLabel,
          answeredCount: Object.keys(session.userAnswers).length,
          totalCount: session.questionRefs.length,
          remainingSec: session.remainingSec,
          _lastSavedAtMs: session.lastSavedAtMs
        };
      }
    }
    if (!best) {
      return null;
    }
    return {
      subMode: best.subMode,
      scopeLabel: best.scopeLabel,
      answeredCount: best.answeredCount,
      totalCount: best.totalCount,
      remainingSec: best.remainingSec
    };
  }

  /* ------------------------------------------------------------------------
     Active Study Session Persistence
     ------------------------------------------------------------------------ */

  function sanitizeActiveStudySession(raw, subjectCode) {
    if (!isPlainObject(raw)) {
      return null;
    }
    var code = normalizeSubjectCode(subjectCode);
    var scopeMode = raw.scopeMode === 'chapter' ? 'chapter' : 'all';
    var selectedTopic = typeof raw.selectedTopic === 'string' && raw.selectedTopic.trim()
      ? raw.selectedTopic.trim()
      : null;
    var activeTab = typeof raw.activeTab === 'string' && raw.activeTab.trim()
      ? raw.activeTab.trim()
      : 'all';
    var currentIndex = Math.max(0, Math.floor(Number(raw.currentIndex) || 0));
    var currentQuestionId = typeof raw.currentQuestionId === 'string' && raw.currentQuestionId.trim()
      ? raw.currentQuestionId.trim()
      : null;
    var retryWrongIds = Array.isArray(raw.retryWrongIds)
      ? deduplicateStrings(raw.retryWrongIds)
      : null;

    var sessionAnswers = {};
    if (isPlainObject(raw.sessionAnswers)) {
      var qIds = Object.keys(raw.sessionAnswers);
      for (var i = 0; i < qIds.length; i += 1) {
        var qId = qIds[i];
        var entry = raw.sessionAnswers[qId];
        if (!qId || !isPlainObject(entry)) continue;
        var sel = normalizeOptionKey(entry.selectedKey || entry.selected);
        if (!sel) continue;
        sessionAnswers[qId] = {
          selectedKey: sel,
          isCorrect: Boolean(entry.isCorrect)
        };
      }
    }

    return {
      version: 1,
      subjectCode: code,
      scopeMode: scopeMode,
      selectedTopic: selectedTopic,
      activeTab: activeTab,
      currentIndex: currentIndex,
      currentQuestionId: currentQuestionId,
      retryWrongIds: retryWrongIds,
      sessionAnswers: sessionAnswers,
      updatedAt: typeof raw.updatedAt === 'string' && raw.updatedAt
        ? raw.updatedAt
        : new Date().toISOString()
    };
  }

  function getActiveStudySession(subjectCode) {
    var key = getActiveStudyKey(subjectCode);
    var rawText = safeGetRaw(key);
    if (!rawText) {
      return null;
    }
    try {
      return sanitizeActiveStudySession(JSON.parse(rawText), subjectCode);
    } catch (err) {
      return null;
    }
  }

  function saveActiveStudySession(subjectCode, data) {
    var clean = sanitizeActiveStudySession(data, subjectCode);
    var key = getActiveStudyKey(subjectCode);
    if (!clean) {
      safeRemoveRaw(key);
      return null;
    }
    clean.updatedAt = new Date().toISOString();
    safeSetRaw(key, JSON.stringify(clean));
    return clean;
  }

  function clearActiveStudySession(subjectCode) {
    var key = getActiveStudyKey(subjectCode);
    safeRemoveRaw(key);
  }

  /* ------------------------------------------------------------------------
     Uploaded Lecture Flashcard Decks & Active Theory UI State
     ------------------------------------------------------------------------ */

  function sanitizeLectureDeck(raw, fallbackIdx) {
    if (!isPlainObject(raw)) {
      return null;
    }
    var id = typeof raw.id === 'string' && raw.id.trim()
      ? raw.id.trim()
      : ('deck_' + Date.now() + '_' + (fallbackIdx || 0));
    var title = typeof raw.title === 'string' && raw.title.trim()
      ? raw.title.trim()
      : 'Bộ thẻ bài giảng';
    var filename = typeof raw.filename === 'string' ? raw.filename.trim() : '';
    var chapterTopic = typeof raw.chapterTopic === 'string' && raw.chapterTopic.trim()
      ? raw.chapterTopic.trim()
      : '';
    var generatorMode = typeof raw.generatorMode === 'string' && raw.generatorMode.trim()
      ? raw.generatorMode.trim()
      : 'basic';

    var cards = [];
    if (Array.isArray(raw.cards)) {
      for (var i = 0; i < raw.cards.length; i += 1) {
        var c = raw.cards[i];
        if (!isPlainObject(c)) continue;
        var front = typeof c.front === 'string' ? c.front.trim() : '';
        var back = typeof c.back === 'string' ? c.back.trim() : '';
        if (!front || !back) continue;
        var cardId = typeof c.id === 'string' && c.id.trim()
          ? c.id.trim()
          : (id + '_' + (cards.length + 1));
        cards.push({
          id: cardId,
          front: front,
          back: back,
          tag: typeof c.tag === 'string' ? c.tag.trim() : ''
        });
      }
    }

    if (cards.length === 0) {
      return null;
    }

    return {
      id: id,
      title: title,
      filename: filename,
      chapterTopic: chapterTopic,
      generatorMode: generatorMode,
      createdAt: typeof raw.createdAt === 'string' && raw.createdAt
        ? raw.createdAt
        : new Date().toISOString(),
      cards: cards
    };
  }

  function getLectureDecks(subjectCode) {
    var key = getLectureDecksKey(subjectCode);
    var rawText = safeGetRaw(key);
    if (!rawText) {
      return [];
    }
    try {
      var parsed = JSON.parse(rawText);
      if (!Array.isArray(parsed)) {
        return [];
      }
      var out = [];
      for (var i = 0; i < parsed.length && out.length < MAX_LECTURE_DECKS; i += 1) {
        var clean = sanitizeLectureDeck(parsed[i], i);
        if (clean) {
          out.push(clean);
        }
      }
      return out;
    } catch (err) {
      return [];
    }
  }

  function persistLectureDecks(subjectCode, decks) {
    var key = getLectureDecksKey(subjectCode);
    if (!Array.isArray(decks) || decks.length === 0) {
      safeRemoveRaw(key);
      return [];
    }
    var trimmed = decks.slice(0, MAX_LECTURE_DECKS);
    safeSetRaw(key, JSON.stringify(trimmed));
    return trimmed;
  }

  function addLectureDeck(subjectCode, deck) {
    var cleanDeck = sanitizeLectureDeck(deck, 0);
    var existing = getLectureDecks(subjectCode);
    if (!cleanDeck) {
      return existing;
    }
    var filtered = existing.filter(function (item) {
      return item.id !== cleanDeck.id;
    });
    filtered.unshift(cleanDeck);
    return persistLectureDecks(subjectCode, filtered);
  }

  function deleteLectureDeck(subjectCode, deckId) {
    var existing = getLectureDecks(subjectCode);
    if (typeof deckId !== 'string' || !deckId.trim()) {
      return existing;
    }
    var targetId = deckId.trim();
    var next = existing.filter(function (item) {
      return item.id !== targetId;
    });
    return persistLectureDecks(subjectCode, next);
  }

  function sanitizeActiveTheorySession(raw, subjectCode) {
    if (!isPlainObject(raw)) {
      return null;
    }
    var code = normalizeSubjectCode(subjectCode);
    var expandedTopic = typeof raw.expandedTopic === 'string' && raw.expandedTopic.trim()
      ? raw.expandedTopic.trim()
      : null;

    var cardIndexByTopic = {};
    if (isPlainObject(raw.cardIndexByTopic)) {
      Object.keys(raw.cardIndexByTopic).forEach(function (topicKey) {
        if (!topicKey) return;
        var idx = Math.max(0, Math.floor(Number(raw.cardIndexByTopic[topicKey]) || 0));
        cardIndexByTopic[topicKey] = idx;
      });
    }

    var filterReviewByTopic = {};
    if (isPlainObject(raw.filterReviewByTopic)) {
      Object.keys(raw.filterReviewByTopic).forEach(function (topicKey) {
        if (!topicKey) return;
        filterReviewByTopic[topicKey] = Boolean(raw.filterReviewByTopic[topicKey]);
      });
    }

    var openSlideNotesByTopic = {};
    if (isPlainObject(raw.openSlideNotesByTopic)) {
      Object.keys(raw.openSlideNotesByTopic).forEach(function (topicKey) {
        if (!topicKey) return;
        openSlideNotesByTopic[topicKey] = Boolean(raw.openSlideNotesByTopic[topicKey]);
      });
    }

    return {
      version: 1,
      subjectCode: code,
      expandedTopic: expandedTopic,
      cardIndexByTopic: cardIndexByTopic,
      filterReviewByTopic: filterReviewByTopic,
      openSlideNotesByTopic: openSlideNotesByTopic,
      updatedAt: typeof raw.updatedAt === 'string' && raw.updatedAt
        ? raw.updatedAt
        : new Date().toISOString()
    };
  }

  function getActiveTheorySession(subjectCode) {
    var key = getActiveTheoryKey(subjectCode);
    var rawText = safeGetRaw(key);
    if (!rawText) {
      return null;
    }
    try {
      return sanitizeActiveTheorySession(JSON.parse(rawText), subjectCode);
    } catch (err) {
      return null;
    }
  }

  function saveActiveTheorySession(subjectCode, data) {
    var clean = sanitizeActiveTheorySession(data, subjectCode);
    var key = getActiveTheoryKey(subjectCode);
    if (!clean) {
      safeRemoveRaw(key);
      return null;
    }
    clean.updatedAt = new Date().toISOString();
    safeSetRaw(key, JSON.stringify(clean));
    return clean;
  }

  function clearActiveTheorySession(subjectCode) {
    var key = getActiveTheoryKey(subjectCode);
    safeRemoveRaw(key);
  }

  /* ------------------------------------------------------------------------
     Browser-Only User AI Config
     ------------------------------------------------------------------------ */

  function sanitizeAiConfig(raw) {
    if (!isPlainObject(raw)) {
      return {
        provider: 'basic',
        apiKey: '',
        model: '',
        baseUrl: ''
      };
    }
    var provider = typeof raw.provider === 'string' ? raw.provider.trim().toLowerCase() : 'basic';
    if (VALID_AI_PROVIDERS.indexOf(provider) === -1) {
      provider = 'basic';
    }
    return {
      provider: provider,
      apiKey: typeof raw.apiKey === 'string' ? raw.apiKey.trim() : '',
      model: typeof raw.model === 'string' ? raw.model.trim() : '',
      baseUrl: typeof raw.baseUrl === 'string' ? raw.baseUrl.trim() : ''
    };
  }

  function getAiConfig() {
    var rawText = safeGetRaw(AI_CONFIG_KEY);
    if (!rawText) {
      return sanitizeAiConfig(null);
    }
    try {
      return sanitizeAiConfig(JSON.parse(rawText));
    } catch (err) {
      return sanitizeAiConfig(null);
    }
  }

  function saveAiConfig(cfg) {
    var clean = sanitizeAiConfig(cfg);
    safeSetRaw(AI_CONFIG_KEY, JSON.stringify(clean));
    return clean;
  }

  function clearAiConfig() {
    safeRemoveRaw(AI_CONFIG_KEY);
  }

  /* ------------------------------------------------------------------------
     Background Customizer Config + IndexedDB Media Persistence
     ------------------------------------------------------------------------ */

  function createDefaultBgConfig() {
    return {
      version: 1,
      mode: 'default',
      presetId: 'default',
      solidColor: '#eef2ff',
      imageUrl: '',
      mediaKind: 'image',
      overlayOpacity: 0.18,
      updatedAt: new Date().toISOString()
    };
  }

  function sanitizeHexColor(val) {
    if (typeof val !== 'string') {
      return '#eef2ff';
    }
    var trimmed = val.trim();
    if (/^#[0-9a-fA-F]{6}$/.test(trimmed)) {
      return trimmed.toLowerCase();
    }
    if (/^#[0-9a-fA-F]{3}$/.test(trimmed)) {
      return ('#' + trimmed[1] + trimmed[1] + trimmed[2] + trimmed[2] + trimmed[3] + trimmed[3]).toLowerCase();
    }
    return '#eef2ff';
  }

  function sanitizeBgConfig(raw) {
    var def = createDefaultBgConfig();
    if (!isPlainObject(raw)) {
      return def;
    }
    var mode = typeof raw.mode === 'string' ? raw.mode.trim() : 'default';
    if (VALID_BG_MODES.indexOf(mode) === -1) {
      mode = 'default';
    }
    var opacityNum = Number(raw.overlayOpacity);
    var overlayOpacity = Number.isFinite(opacityNum)
      ? Math.max(0, Math.min(0.75, Math.round(opacityNum * 100) / 100))
      : def.overlayOpacity;

    var mediaKind = raw.mediaKind === 'video' ? 'video' : 'image';

    return {
      version: 1,
      mode: mode,
      presetId: typeof raw.presetId === 'string' && raw.presetId.trim() ? raw.presetId.trim() : 'default',
      solidColor: sanitizeHexColor(raw.solidColor),
      imageUrl: typeof raw.imageUrl === 'string' ? raw.imageUrl.trim() : '',
      mediaKind: mediaKind,
      overlayOpacity: overlayOpacity,
      updatedAt: typeof raw.updatedAt === 'string' && raw.updatedAt
        ? raw.updatedAt
        : new Date().toISOString()
    };
  }

  function getIndexedDB() {
    try {
      if (typeof root !== 'undefined' && root.indexedDB) {
        return root.indexedDB;
      }
      if (typeof indexedDB !== 'undefined') {
        return indexedDB;
      }
    } catch (err) {
      return null;
    }
    return null;
  }

  function openBgDb() {
    var idb = getIndexedDB();
    if (!idb) {
      return Promise.reject(new Error('IndexedDB không khả dụng trên trình duyệt này.'));
    }
    return new Promise(function (resolve, reject) {
      try {
        var req = idb.open(BG_DB_NAME, BG_DB_VERSION);
        req.onupgradeneeded = function (event) {
          var db = event.target.result;
          if (!db.objectStoreNames.contains(BG_DB_STORE)) {
            db.createObjectStore(BG_DB_STORE);
          }
        };
        req.onsuccess = function (event) {
          resolve(event.target.result);
        };
        req.onerror = function () {
          reject(req.error || new Error('Không thể mở IndexedDB cho hình nền.'));
        };
      } catch (err) {
        reject(err);
      }
    });
  }

  function blobToDataUrl(blob) {
    return new Promise(function (resolve, reject) {
      if (typeof FileReader === 'undefined') {
        reject(new Error('FileReader không khả dụng.'));
        return;
      }
      try {
        var reader = new FileReader();
        reader.onload = function () {
          resolve(typeof reader.result === 'string' ? reader.result : '');
        };
        reader.onerror = function () {
          reject(reader.error || new Error('Không thể đọc tệp hình nền.'));
        };
        reader.readAsDataURL(blob);
      } catch (err) {
        reject(err);
      }
    });
  }

  function dataUrlToBlob(dataUrl, fallbackMime) {
    try {
      if (typeof dataUrl !== 'string' || dataUrl.indexOf('data:') !== 0) {
        return null;
      }
      var commaIdx = dataUrl.indexOf(',');
      if (commaIdx === -1) return null;
      var header = dataUrl.slice(0, commaIdx);
      var body = dataUrl.slice(commaIdx + 1);
      var mimeMatch = header.match(/^data:([^;]+)/i);
      var mime = mimeMatch ? mimeMatch[1] : (fallbackMime || 'application/octet-stream');
      if (header.indexOf(';base64') === -1) {
        var decoded = decodeURIComponent(body);
        return new Blob([decoded], { type: mime });
      }
      var binary = atob(body);
      var bytes = new Uint8Array(binary.length);
      for (var i = 0; i < binary.length; i += 1) {
        bytes[i] = binary.charCodeAt(i);
      }
      return new Blob([bytes], { type: mime });
    } catch (err) {
      return null;
    }
  }

  function clearBgMediaFallback() {
    safeRemoveRaw(BG_MEDIA_FALLBACK_KEY);
  }

  function clearBgMedia() {
    clearBgMediaFallback();
    var idb = getIndexedDB();
    if (!idb) {
      return Promise.resolve();
    }
    return openBgDb()
      .then(function (db) {
        return new Promise(function (resolve) {
          try {
            var tx = db.transaction(BG_DB_STORE, 'readwrite');
            var store = tx.objectStore(BG_DB_STORE);
            store.delete(BG_MEDIA_KEY);
            tx.oncomplete = function () {
              db.close();
              resolve();
            };
            tx.onerror = function () {
              db.close();
              resolve();
            };
            tx.onabort = function () {
              db.close();
              resolve();
            };
          } catch (err) {
            try { db.close(); } catch (e) {}
            resolve();
          }
        });
      })
      .catch(function () {
        // Ignore IndexedDB cleanup errors when unavailable
      });
  }

  function saveBgMedia(blobOrFile, meta) {
    if (!blobOrFile || typeof blobOrFile.size !== 'number') {
      return Promise.reject(new Error('Tệp hình nền không hợp lệ.'));
    }
    if (blobOrFile.size > MAX_BG_UPLOAD_BYTES) {
      return Promise.reject(new Error('Dung lượng tệp vượt quá giới hạn 15 MB. Vui lòng chọn tệp nhỏ hơn.'));
    }
    var mediaMeta = isPlainObject(meta) ? meta : {};
    var record = {
      blob: blobOrFile,
      mimeType: typeof blobOrFile.type === 'string' && blobOrFile.type
        ? blobOrFile.type
        : (typeof mediaMeta.mimeType === 'string' ? mediaMeta.mimeType : ''),
      name: typeof blobOrFile.name === 'string'
        ? blobOrFile.name
        : (typeof mediaMeta.name === 'string' ? mediaMeta.name : 'background'),
      size: blobOrFile.size,
      mediaKind: mediaMeta.mediaKind === 'video' ? 'video' : 'image',
      updatedAt: new Date().toISOString()
    };

    return openBgDb()
      .then(function (db) {
        return new Promise(function (resolve, reject) {
          try {
            var tx = db.transaction(BG_DB_STORE, 'readwrite');
            var store = tx.objectStore(BG_DB_STORE);
            store.put(record, BG_MEDIA_KEY);
            tx.oncomplete = function () {
              db.close();
              clearBgMediaFallback();
              resolve({ ok: true, storage: 'indexeddb' });
            };
            tx.onerror = function () {
              var err = tx.error;
              db.close();
              reject(err || new Error('Không thể lưu tệp vào IndexedDB.'));
            };
          } catch (err) {
            try { db.close(); } catch (e) {}
            reject(err);
          }
        });
      })
      .catch(function (idbErr) {
        if (blobOrFile.size > MAX_BG_LS_FALLBACK_BYTES) {
          throw new Error(
            'Trình duyệt không hỗ trợ IndexedDB cho tệp lớn (> 500 KB). ' +
            (idbErr && idbErr.message ? idbErr.message : '')
          );
        }
        return blobToDataUrl(blobOrFile).then(function (dataUrl) {
          var payload = {
            dataUrl: dataUrl,
            mimeType: record.mimeType,
            name: record.name,
            size: record.size,
            mediaKind: record.mediaKind,
            updatedAt: record.updatedAt
          };
          var ls = getLocalStorage();
          if (!ls) {
            memoryFallback.set(BG_MEDIA_FALLBACK_KEY, JSON.stringify(payload));
            return { ok: true, storage: 'memory' };
          }
          try {
            ls.setItem(BG_MEDIA_FALLBACK_KEY, JSON.stringify(payload));
            return { ok: true, storage: 'localstorage' };
          } catch (lsErr) {
            throw new Error('Không đủ dung lượng bộ nhớ trình duyệt để lưu hình nền này.');
          }
        });
      });
  }

  function getBgMedia() {
    var idb = getIndexedDB();
    var readFallback = function () {
      var raw = safeGetRaw(BG_MEDIA_FALLBACK_KEY);
      if (!raw) return null;
      try {
        var parsed = JSON.parse(raw);
        if (!isPlainObject(parsed) || typeof parsed.dataUrl !== 'string' || !parsed.dataUrl) {
          return null;
        }
        var blob = dataUrlToBlob(parsed.dataUrl, parsed.mimeType);
        return {
          blob: blob,
          dataUrl: parsed.dataUrl,
          mimeType: typeof parsed.mimeType === 'string' ? parsed.mimeType : '',
          name: typeof parsed.name === 'string' ? parsed.name : 'background',
          size: Number(parsed.size) || (blob ? blob.size : 0),
          mediaKind: parsed.mediaKind === 'video' ? 'video' : 'image'
        };
      } catch (err) {
        return null;
      }
    };

    if (!idb) {
      return Promise.resolve(readFallback());
    }

    return openBgDb()
      .then(function (db) {
        return new Promise(function (resolve) {
          try {
            var tx = db.transaction(BG_DB_STORE, 'readonly');
            var store = tx.objectStore(BG_DB_STORE);
            var req = store.get(BG_MEDIA_KEY);
            req.onsuccess = function () {
              var val = req.result;
              db.close();
              if (val && val.blob) {
                resolve({
                  blob: val.blob,
                  dataUrl: null,
                  mimeType: typeof val.mimeType === 'string' ? val.mimeType : (val.blob.type || ''),
                  name: typeof val.name === 'string' ? val.name : 'background',
                  size: Number(val.size) || val.blob.size || 0,
                  mediaKind: val.mediaKind === 'video' ? 'video' : 'image'
                });
              } else {
                resolve(readFallback());
              }
            };
            req.onerror = function () {
              db.close();
              resolve(readFallback());
            };
          } catch (err) {
            try { db.close(); } catch (e) {}
            resolve(readFallback());
          }
        });
      })
      .catch(function () {
        return readFallback();
      });
  }

  function getBgConfig() {
    var rawText = safeGetRaw(BG_CONFIG_KEY);
    if (!rawText) {
      return createDefaultBgConfig();
    }
    try {
      return sanitizeBgConfig(JSON.parse(rawText));
    } catch (err) {
      return createDefaultBgConfig();
    }
  }

  function saveBgConfig(cfg) {
    var clean = sanitizeBgConfig(cfg);
    clean.updatedAt = new Date().toISOString();
    safeSetRaw(BG_CONFIG_KEY, JSON.stringify(clean));
    if (clean.mode !== 'image-upload' && clean.mode !== 'anim-upload') {
      clearBgMedia();
    }
    return clean;
  }

  function clearBgConfig() {
    safeRemoveRaw(BG_CONFIG_KEY);
    clearBgMedia();
    return createDefaultBgConfig();
  }

  function migrateRawKey(oldKey, newKey, transformFn) {
    var rawOld = safeGetRaw(oldKey);
    if (!rawOld) {
      return;
    }
    if (!safeGetRaw(newKey)) {
      try {
        var nextVal = typeof transformFn === 'function' ? transformFn(JSON.parse(rawOld)) : rawOld;
        if (nextVal !== null && nextVal !== undefined) {
          safeSetRaw(newKey, typeof nextVal === 'string' ? nextVal : JSON.stringify(nextVal));
        }
      } catch (err) {
        // Ignore malformed legacy entry
      }
    }
    safeRemoveRaw(oldKey);
  }

  function renameSubjectProgress(oldCode, newCode) {
    var cleanOld = normalizeSubjectCode(oldCode);
    var cleanNew = normalizeSubjectCode(newCode);
    if (cleanOld === cleanNew) {
      return;
    }
    var oldKey = getSubjectStorageKey(cleanOld);
    var newKey = getSubjectStorageKey(cleanNew);
    var rawOld = safeGetRaw(oldKey);
    if (rawOld) {
      if (!safeGetRaw(newKey)) {
        try {
          var parsed = JSON.parse(rawOld);
          var migrated = sanitizeProgress(parsed, cleanNew);
          persistProgress(cleanNew, migrated);
        } catch (err) {
          // Ignore malformed legacy entry
        }
      }
      safeRemoveRaw(oldKey);
    }

    migrateRawKey(getActiveStudyKey(cleanOld), getActiveStudyKey(cleanNew), function (parsed) {
      return sanitizeActiveStudySession(parsed, cleanNew);
    });
    migrateRawKey(getLectureDecksKey(cleanOld), getLectureDecksKey(cleanNew), function (parsed) {
      return Array.isArray(parsed) ? parsed : null;
    });
    migrateRawKey(getActiveTheoryKey(cleanOld), getActiveTheoryKey(cleanNew), function (parsed) {
      return sanitizeActiveTheorySession(parsed, cleanNew);
    });
    for (var i = 0; i < VALID_EXAM_SUBMODES.length; i += 1) {
      var mode = VALID_EXAM_SUBMODES[i];
      migrateRawKey(getActiveExamKey(cleanOld, mode), getActiveExamKey(cleanNew, mode), function (parsed) {
        return sanitizeActiveExamSession(parsed, cleanNew, mode);
      });
    }
  }

  var Storage = {
    getTheme: getTheme,
    setTheme: setTheme,
    getSubjectProgress: getSubjectProgress,
    saveStudyAnswer: saveStudyAnswer,
    toggleFlaggedQuestion: toggleFlaggedQuestion,
    removeWrongQuestion: removeWrongQuestion,
    addExamHistory: addExamHistory,
    setChapterTheoryRead: setChapterTheoryRead,
    saveChapterExerciseResult: saveChapterExerciseResult,
    setFlashcardState: setFlashcardState,
    renameSubjectProgress: renameSubjectProgress,
    clearSubjectProgress: clearSubjectProgress,

    getActiveExamSession: getActiveExamSession,
    saveActiveExamSession: saveActiveExamSession,
    clearActiveExamSession: clearActiveExamSession,
    hasAnyActiveExamSession: hasAnyActiveExamSession,

    getActiveStudySession: getActiveStudySession,
    saveActiveStudySession: saveActiveStudySession,
    clearActiveStudySession: clearActiveStudySession,

    getLectureDecks: getLectureDecks,
    addLectureDeck: addLectureDeck,
    deleteLectureDeck: deleteLectureDeck,

    getActiveTheorySession: getActiveTheorySession,
    saveActiveTheorySession: saveActiveTheorySession,
    clearActiveTheorySession: clearActiveTheorySession,

    getAiConfig: getAiConfig,
    saveAiConfig: saveAiConfig,
    clearAiConfig: clearAiConfig,

    getBgConfig: getBgConfig,
    saveBgConfig: saveBgConfig,
    clearBgConfig: clearBgConfig,
    saveBgMedia: saveBgMedia,
    getBgMedia: getBgMedia,
    clearBgMedia: clearBgMedia
  };

  root.QuizApp = root.QuizApp || {};
  root.QuizApp.Storage = Storage;

  if (typeof module !== 'undefined' && module.exports) {
    module.exports = Storage;
  }
})(typeof window !== 'undefined' ? window : globalThis);
