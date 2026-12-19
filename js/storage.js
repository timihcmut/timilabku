(function (root) {
  'use strict';

  var THEME_KEY = 'quiz_app_theme';
  var SUBJECT_KEY_PREFIX = 'quiz_app_subject_';
  var MAX_HISTORY_ENTRIES = 30;
  var VALID_OPTION_KEYS = ['A', 'B', 'C', 'D'];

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

  function createDefaultProgress(subjectCode) {
    return {
      subjectCode: normalizeSubjectCode(subjectCode),
      studiedIds: [],
      studyAnswers: {},
      wrongQuestions: [],
      flaggedQuestions: [],
      history: [],
      chapterProgress: {},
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

  function renameSubjectProgress(oldCode, newCode) {
    var cleanOld = normalizeSubjectCode(oldCode);
    var cleanNew = normalizeSubjectCode(newCode);
    if (cleanOld === cleanNew) {
      return;
    }
    var oldKey = getSubjectStorageKey(cleanOld);
    var newKey = getSubjectStorageKey(cleanNew);
    var rawOld = safeGetRaw(oldKey);
    if (!rawOld) {
      return;
    }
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
    renameSubjectProgress: renameSubjectProgress,
    clearSubjectProgress: clearSubjectProgress
  };

  root.QuizApp = root.QuizApp || {};
  root.QuizApp.Storage = Storage;

  if (typeof module !== 'undefined' && module.exports) {
    module.exports = Storage;
  }
})(typeof window !== 'undefined' ? window : globalThis);
