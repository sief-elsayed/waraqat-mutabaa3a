'use strict';

/**
 * حكمة/ذكر اليوم — المصدر الوحيد للبيانات هو public/daily-lines.js
 * (نفس الملف بيتقرأ في المتصفح عشان يشتغل من غير نت).
 */

const DATA = require('../public/daily-lines.js');

module.exports = {
  LINES: DATA.LINES,
  HADITH: DATA.HADITH,
  ADHKAR: DATA.ADHKAR,
  MORNING_ADHKAR: DATA.MORNING_ADHKAR,
  MOTIVATION: DATA.MOTIVATION,
  dailyFor: DATA.dailyFor,
  adhkarFor: DATA.adhkarFor,
  motivationFor: DATA.motivationFor,
};
