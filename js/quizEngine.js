(function (root) {
  'use strict';

  var OPTION_KEYS = ['A', 'B', 'C', 'D'];

  function shuffleArray(items, rng) {
    if (!Array.isArray(items)) {
      return [];
    }
    var randomFn = typeof rng === 'function' ? rng : Math.random;
    var copy = items.slice();
    for (var i = copy.length - 1; i > 0; i -= 1) {
      var r = Number(randomFn());
      if (!Number.isFinite(r) || r < 0) {
        r = 0;
      } else if (r >= 1) {
        r = 0.999999999;
      }
      var j = Math.floor(r * (i + 1));
      var temp = copy[i];
      copy[i] = copy[j];
      copy[j] = temp;
    }
    return copy;
  }

  function prepareExamQuestions(questions, count, rng, options) {
    if (!Array.isArray(questions) || questions.length === 0) {
      return [];
    }
    var requested = Number(count);
    if (!Number.isFinite(requested) || requested <= 0) {
      return [];
    }
    var opts = (options && typeof options === 'object') ? options : {};
    var preserveQuestionOrder = Boolean(opts.preserveQuestionOrder);
    var preserveOptionOrder = Boolean(opts.preserveOptionOrder);

    var targetCount = Math.min(Math.floor(requested), questions.length);
    var selectedQuestions = preserveQuestionOrder
      ? questions.slice(0, targetCount)
      : shuffleArray(questions, rng).slice(0, targetCount);

    return selectedQuestions.map(function (q) {
      var originalAnswer = typeof q.answer === 'string' ? q.answer.trim().toUpperCase() : 'A';
      var optionEntries = OPTION_KEYS.map(function (origKey) {
        return {
          originalKey: origKey,
          text: q.options && typeof q.options[origKey] === 'string' ? q.options[origKey] : ''
        };
      });

      var orderedEntries = preserveOptionOrder
        ? optionEntries
        : shuffleArray(optionEntries, rng);
      var correctDisplayKey = 'A';

      var shuffledOptions = orderedEntries.map(function (entry, idx) {
        var displayKey = OPTION_KEYS[idx];
        if (entry.originalKey === originalAnswer) {
          correctDisplayKey = displayKey;
        }
        return {
          key: displayKey,
          originalKey: entry.originalKey,
          text: entry.text
        };
      });

      var topic = (typeof q.topic === 'string' && q.topic.trim())
        ? q.topic.trim()
        : (typeof q.chapter === 'string' && q.chapter.trim() ? q.chapter.trim() : 'Kiến thức chung');

      return {
        id: q.id,
        question: q.question,
        topic: topic,
        explanation: typeof q.explanation === 'string' ? q.explanation : '',
        originalAnswer: originalAnswer,
        shuffledOptions: shuffledOptions,
        correctDisplayKey: correctDisplayKey
      };
    });
  }

  function analyzeTopics(reviewItems) {
    var items = Array.isArray(reviewItems) ? reviewItems : [];
    var groups = new Map();

    for (var i = 0; i < items.length; i += 1) {
      var item = items[i];
      var topicName = (item && typeof item.topic === 'string' && item.topic.trim())
        ? item.topic.trim()
        : 'Kiến thức chung';

      if (!groups.has(topicName)) {
        groups.set(topicName, {
          topic: topicName,
          total: 0,
          correct: 0,
          wrong: 0,
          unanswered: 0,
          accuracy: 0
        });
      }

      var bucket = groups.get(topicName);
      bucket.total += 1;
      if (item.isUnanswered) {
        bucket.unanswered += 1;
      } else if (item.isCorrect) {
        bucket.correct += 1;
      } else {
        bucket.wrong += 1;
      }
    }

    var topicStats = [];
    var strengths = [];
    var mediums = [];
    var weaknesses = [];

    groups.forEach(function (stat) {
      stat.accuracy = stat.total > 0 ? Math.round((stat.correct / stat.total) * 100) : 0;
      topicStats.push(stat);
      if (stat.accuracy >= 80) {
        strengths.push(stat);
      } else if (stat.accuracy >= 50) {
        mediums.push(stat);
      } else {
        weaknesses.push(stat);
      }
    });

    var recommendations = [];

    if (topicStats.length === 0) {
      recommendations.push('Chưa có dữ liệu chủ đề để phân tích. Hãy hoàn thành bài thi để nhận gợi ý ôn tập chi tiết.');
      return {
        topicStats: topicStats,
        strengths: strengths,
        mediums: mediums,
        weaknesses: weaknesses,
        recommendations: recommendations
      };
    }

    if (weaknesses.length > 0) {
      for (var w = 0; w < weaknesses.length; w += 1) {
        var weak = weaknesses[w];
        recommendations.push(
          'Ưu tiên ôn lại ngay chủ đề "' + weak.topic + '" (đạt ' + weak.accuracy + '%, đúng ' +
          weak.correct + '/' + weak.total + ' câu): hãy mở Chế độ Học tập, lọc theo chủ đề này, đọc kỹ giải thích từng câu và luyện lại các câu làm sai.'
        );
      }
    }

    if (mediums.length > 0) {
      for (var m = 0; m < mediums.length; m += 1) {
        var med = mediums[m];
        recommendations.push(
          'Củng cố thêm chủ đề "' + med.topic + '" (đạt ' + med.accuracy + '%, đúng ' +
          med.correct + '/' + med.total + ' câu): rà soát lại các câu sai hoặc đánh dấu câu khó để nâng độ chính xác lên từ 80% trở lên.'
        );
      }
    }

    if (weaknesses.length === 0 && mediums.length === 0 && strengths.length > 0) {
      recommendations.push(
        'Xuất sắc! Bạn đã đạt từ 80% trở lên ở tất cả ' + strengths.length +
        ' chủ đề. Hãy duy trì phong độ bằng cách làm thêm đề nhiều câu hơn hoặc thử thách với thời gian ngắn hơn.'
      );
    } else if (strengths.length > 0) {
      var strongNames = strengths.map(function (s) {
        return '"' + s.topic + '" (' + s.accuracy + '%)';
      }).join(', ');
      recommendations.push(
        'Điểm mạnh hiện tại: ' + strongNames + '. Hãy giữ vững kiến thức ở nhóm này và dồn thời gian ôn cho các chủ đề yếu/trung bình ở trên.'
      );
    }

    var totalUnanswered = items.reduce(function (sum, item) {
      return sum + (item && item.isUnanswered ? 1 : 0);
    }, 0);
    if (totalUnanswered > 0) {
      recommendations.push(
        'Bạn còn ' + totalUnanswered + ' câu chưa trả lời. Lần thi tới hãy theo dõi bảng điều hướng câu hỏi và phân bổ thời gian đều hơn để không bỏ sót câu.'
      );
    }

    return {
      topicStats: topicStats,
      strengths: strengths,
      mediums: mediums,
      weaknesses: weaknesses,
      recommendations: recommendations
    };
  }

  function normalizeSelectedKey(val) {
    if (typeof val !== 'string') {
      return null;
    }
    var upper = val.trim().toUpperCase();
    return OPTION_KEYS.indexOf(upper) !== -1 ? upper : null;
  }

  function gradeExam(examQuestions, userAnswers, durationLimitSec, elapsedSec, timedOut, scopeLabel) {
    var questions = Array.isArray(examQuestions) ? examQuestions : [];
    var answers = (userAnswers && typeof userAnswers === 'object') ? userAnswers : {};
    var totalQuestions = questions.length;

    var correctCount = 0;
    var wrongCount = 0;
    var unansweredCount = 0;
    var reviewItems = [];
    var wrongQuestionIds = [];
    var wrongIdSeen = new Set();

    for (var i = 0; i < totalQuestions; i += 1) {
      var q = questions[i];
      var selectedKey = normalizeSelectedKey(answers[i]);
      var isUnanswered = selectedKey === null;
      var isCorrect = !isUnanswered && selectedKey === q.correctDisplayKey;

      if (isUnanswered) {
        unansweredCount += 1;
      } else if (isCorrect) {
        correctCount += 1;
      } else {
        wrongCount += 1;
        if (q.id && !wrongIdSeen.has(q.id)) {
          wrongIdSeen.add(q.id);
          wrongQuestionIds.push(q.id);
        }
      }

      reviewItems.push({
        index: i,
        questionId: q.id,
        question: q.question,
        topic: q.topic || 'Kiến thức chung',
        explanation: q.explanation || '',
        shuffledOptions: Array.isArray(q.shuffledOptions) ? q.shuffledOptions : [],
        correctDisplayKey: q.correctDisplayKey,
        selectedKey: selectedKey,
        isCorrect: isCorrect,
        isUnanswered: isUnanswered
      });
    }

    var score = totalQuestions > 0 ? Number(((correctCount / totalQuestions) * 10).toFixed(2)) : 0;
    var percentage = totalQuestions > 0 ? Math.round((correctCount / totalQuestions) * 100) : 0;
    var safeDurationLimit = Math.max(0, Math.round(Number(durationLimitSec) || 0));
    var safeElapsed = Math.max(0, Math.round(Number(elapsedSec) || 0));
    var isTimedOut = Boolean(timedOut);

    var topicAnalysis = analyzeTopics(reviewItems);
    var normalizedScope = typeof scopeLabel === 'string' ? scopeLabel.trim() : '';

    var historyEntry = {
      id: 'exam_' + Date.now(),
      date: new Date().toISOString(),
      totalQuestions: totalQuestions,
      correctCount: correctCount,
      wrongCount: wrongCount,
      unansweredCount: unansweredCount,
      score: score,
      percentage: percentage,
      durationLimitSec: safeDurationLimit,
      elapsedSec: safeElapsed,
      timedOut: isTimedOut,
      scopeLabel: normalizedScope,
      topicStats: topicAnalysis.topicStats,
      reviewItems: reviewItems
    };

    return {
      historyEntry: historyEntry,
      totalQuestions: totalQuestions,
      correctCount: correctCount,
      wrongCount: wrongCount,
      unansweredCount: unansweredCount,
      score: score,
      percentage: percentage,
      durationLimitSec: safeDurationLimit,
      elapsedSec: safeElapsed,
      timedOut: isTimedOut,
      scopeLabel: normalizedScope,
      reviewItems: reviewItems,
      topicAnalysis: topicAnalysis,
      wrongQuestionIds: wrongQuestionIds
    };
  }

  function formatTime(totalSeconds) {
    var num = Number(totalSeconds);
    var safeSeconds = Number.isFinite(num) && num > 0 ? Math.floor(num) : 0;
    var minutes = Math.floor(safeSeconds / 60);
    var seconds = safeSeconds % 60;
    return String(minutes).padStart(2, '0') + ':' + String(seconds).padStart(2, '0');
  }

  function stripVietnameseDiacritics(str) {
    if (typeof str !== 'string') {
      return '';
    }
    return str
      .toLowerCase()
      .replace(/[đð]/g, 'd')
      .normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '')
      .trim();
  }

  function matchesSearch(subject, query) {
    var normalizedQuery = stripVietnameseDiacritics(query);
    if (!normalizedQuery) {
      return true;
    }
    if (!subject || typeof subject !== 'object') {
      return false;
    }
    var fields = [subject.name, subject.code, subject.description];
    for (var i = 0; i < fields.length; i += 1) {
      if (typeof fields[i] === 'string' && stripVietnameseDiacritics(fields[i]).indexOf(normalizedQuery) !== -1) {
        return true;
      }
    }
    return false;
  }

  var Engine = {
    shuffleArray: shuffleArray,
    prepareExamQuestions: prepareExamQuestions,
    gradeExam: gradeExam,
    analyzeTopics: analyzeTopics,
    formatTime: formatTime,
    matchesSearch: matchesSearch
  };

  root.QuizApp = root.QuizApp || {};
  root.QuizApp.Engine = Engine;

  if (typeof module !== 'undefined' && module.exports) {
    module.exports = Engine;
  }
})(typeof window !== 'undefined' ? window : globalThis);
