/**
 * Natural-language capture ("Déj avec Léa demain 12h30 @Café Lou #perso").
 *
 * Pure and synchronous so it can run on every keystroke of the quick capture
 * box. French first, English understood. The parser never guesses wildly:
 * every recognised fragment is reported in `tokens` so the UI can show what
 * was understood, and the remaining text becomes the title.
 */

const FR_MONTHS = [
  ['janvier', 'janv', 'jan'],
  ['février', 'fevrier', 'févr', 'fevr', 'fév', 'fev'],
  ['mars', 'mar'],
  ['avril', 'avr'],
  ['mai'],
  ['juin'],
  ['juillet', 'juil'],
  ['août', 'aout'],
  ['septembre', 'sept', 'sep'],
  ['octobre', 'oct'],
  ['novembre', 'nov'],
  ['décembre', 'decembre', 'déc', 'dec'],
];
const EN_MONTHS = [
  ['january'], ['february', 'feb'], ['march'], ['april', 'apr'], ['may'], ['june', 'jun'],
  ['july', 'jul'], ['august', 'aug'], ['september'], ['october'], ['november'], ['december'],
];
const MONTH_LOOKUP = new Map();
[FR_MONTHS, EN_MONTHS].forEach(list => list.forEach((names, index) => names.forEach(name => MONTH_LOOKUP.set(name, index))));
const MONTH_PATTERN = Array.from(MONTH_LOOKUP.keys()).sort((a, b) => b.length - a.length).join('|');

const WEEKDAYS = [
  ['dimanche', 'sunday', 'dim', 'sun'],
  ['lundi', 'monday', 'lun', 'mon'],
  ['mardi', 'tuesday', 'tue'],
  ['mercredi', 'wednesday', 'mer', 'wed'],
  ['jeudi', 'thursday', 'jeu', 'thu'],
  ['vendredi', 'friday', 'ven', 'fri'],
  ['samedi', 'saturday', 'sam', 'sat'],
];
const WEEKDAY_LOOKUP = new Map();
WEEKDAYS.forEach((names, index) => names.forEach(name => WEEKDAY_LOOKUP.set(name, index)));
// Abbreviations are only accepted for full words to avoid eating "mar" in "marché".
const WEEKDAY_PATTERN = WEEKDAYS.map(names => names.slice(0, 2)).flat().join('|');

const PROFILE_TAGS = {
  travail: 'work', work: 'work', boulot: 'work', pro: 'work', job: 'work',
  perso: 'personal', personnel: 'personal', personal: 'personal', home: 'personal', maison: 'personal',
};

const B = '(?<![\\p{L}\\p{N}])';
const E = '(?![\\p{L}\\p{N}])';

function re(source) {
  return new RegExp(source, 'giu');
}

function pad(value) {
  return String(value).padStart(2, '0');
}

function parseHour(hourText, minuteText, meridiem) {
  let hour = Number(hourText);
  const minute = minuteText ? Number(minuteText) : 0;
  if (!Number.isFinite(hour) || !Number.isFinite(minute) || minute > 59) return null;
  const mer = (meridiem || '').toLowerCase();
  if (mer === 'pm' && hour < 12) hour += 12;
  if (mer === 'am' && hour === 12) hour = 0;
  if (hour > 24) return null;
  if (hour === 24) hour = 0;
  return hour * 60 + minute;
}

function parseDurationText(text) {
  const value = text.toLowerCase().replace(',', '.');
  let minutes = 0;
  const hm = value.match(/(\d+(?:\.\d+)?)\s*(?:h|heures?|hours?|hrs?)\s*(\d{1,2})?/);
  if (hm) {
    minutes += Math.round(Number(hm[1]) * 60);
    if (hm[2]) minutes += Number(hm[2]);
    return minutes;
  }
  const m = value.match(/(\d+)\s*(?:min(?:ute)?s?|mn|m)\b/);
  if (m) return Number(m[1]);
  if (/une heure|an hour|one hour/.test(value)) return 60;
  if (/demi[- ]heure|half an hour|half hour/.test(value)) return 30;
  if (/quart d'heure|quart d’heure|quarter/.test(value)) return 15;
  return null;
}

class Scanner {
  constructor(text) {
    this.text = text;
    this.lower = text.toLowerCase();
    this.used = new Array(text.length).fill(false);
    this.tokens = [];
  }

  isFree(start, end) {
    for (let i = start; i < end; i += 1) if (this.used[i]) return false;
    return true;
  }

  claim(start, end, type, value) {
    for (let i = start; i < end; i += 1) this.used[i] = true;
    this.tokens.push({ type, text: this.text.slice(start, end).trim(), start, end, value });
  }

  /** Runs `pattern`, calls `handler(match)` on the first free match; claims it when handler returns truthy. */
  take(pattern, type, handler) {
    pattern.lastIndex = 0;
    let match;
    while ((match = pattern.exec(this.lower)) !== null) {
      const start = match.index;
      const end = start + match[0].length;
      if (match[0].length === 0) {
        pattern.lastIndex += 1;
        continue;
      }
      if (!this.isFree(start, end)) continue;
      const value = handler(match);
      if (value !== undefined && value !== null && value !== false) {
        this.claim(start, end, type, value);
        return value;
      }
    }
    return null;
  }

  remainder() {
    let out = '';
    for (let i = 0; i < this.text.length; i += 1) out += this.used[i] ? ' ' : this.text[i];
    return out;
  }
}

function startOfDay(date) {
  return new Date(date.getFullYear(), date.getMonth(), date.getDate());
}

function addDays(date, days) {
  const next = new Date(date);
  next.setDate(next.getDate() + days);
  return next;
}

function cleanTitle(raw) {
  let title = raw
    .replace(/\s+/g, ' ')
    .trim()
    // Leading "remind me to", "rappelle-moi de", "tâche :" etc.
    .replace(/^(?:rappelle[- ]moi(?:\s+(?:de|d'|d’))?|remind me(?:\s+to)?|n'oublie pas de|n’oublie pas de)\s*/iu, '')
    .replace(/^(?:t[âa]che|todo|task|à faire|a faire)\s*[:-]?\s*/iu, '');

  // Dangling connectors left behind by removed date/time fragments.
  const connector = '(?:le|la|les|l\'|à|a|au|aux|de|du|des|d\'|en|pour|vers|at|on|in|the|for|from|to|by|et|and|ce|cette|this|ou|,|-|–|—|:)';
  const edge = new RegExp(`^(?:${connector}\\s+)+|(?:\\s+${connector})+$`, 'iu');
  let previous;
  do {
    previous = title;
    title = title.replace(edge, '').replace(/^[\s,;:–—-]+|[\s,;:–—-]+$/g, '').trim();
  } while (title !== previous);

  title = title.replace(/\s+([,.;:!?])/g, '$1').replace(/\s{2,}/g, ' ');
  if (!title) return '';
  return title.charAt(0).toLocaleUpperCase('fr-FR') + title.slice(1);
}

/**
 * Parses a quick-capture sentence.
 *
 * @param {string} input
 * @param {{ now?: Date, categories?: string[], defaultDurationMinutes?: number }} options
 */
export function parseNaturalInput(input = '', { now = new Date(), categories = [], defaultDurationMinutes = 60 } = {}) {
  const text = String(input || '');
  const scanner = new Scanner(text);
  const result = {
    kind: 'event',
    title: '',
    start: null,
    hasDate: false,
    hasTime: false,
    allDay: false,
    durationMinutes: null,
    recurrence: 'none',
    location: '',
    category: null,
    profile: null,
    tags: [],
    priority: 0,
    reminder: false,
    travelMinutes: null,
    dueDate: null,
    tokens: scanner.tokens,
  };
  if (!text.trim()) return { ...result, durationMinutes: defaultDurationMinutes };

  let day = null; // Date at midnight
  let timeMinutes = null;
  let endMinutes = null;
  let partOfDay = null;

  // --- Task markers -------------------------------------------------------
  scanner.take(re(`^\\s*(?:t[âa]che|todo|task|à faire|a faire)\\s*[:-]?`), 'kind', () => (result.kind = 'task'));
  scanner.take(re(`${B}(?:avant|before|d'ici|d’ici|due|pour le)\\s+(?=(?:${WEEKDAY_PATTERN}|demain|tomorrow|le\\s+\\d|\\d))`), 'due-marker', () => {
    result.kind = 'task';
    result.__due = true;
    return true;
  });

  // --- Priority ------------------------------------------------------------
  scanner.take(re(`(?:^|\\s)!{1,3}(?=\\s|$)`), 'priority', (match) => (result.priority = Math.min(3, match[0].trim().length)));
  scanner.take(re(`(?:^|\\s)(?:p|!)([1-3])${E}`), 'priority', (match) => (result.priority = 4 - Number(match[1])));
  scanner.take(re(`${B}(?:urgent|urgente|asap)${E}`), 'priority', () => (result.priority = 3));
  scanner.take(re(`${B}(?:important|importante|prioritaire)${E}`), 'priority', () => (result.priority = Math.max(result.priority, 2)));

  // --- Location (@place, lieu: place) ---------------------------------------
  scanner.take(re(`(?:^|\\s)@\\s?([^#!@\\n]+?)(?=\\s+(?:#|!|(?:le|à|a|at|on|demain|tomorrow|aujourd|today)${E})|\\s*$|\\s+\\d{1,2}\\s*(?:h|:))`), 'location', (match) => {
    const raw = text.slice(match.index + match[0].indexOf(match[1]), match.index + match[0].indexOf(match[1]) + match[1].length);
    result.location = raw.trim();
    return result.location || null;
  });
  scanner.take(re(`${B}(?:lieu|location|où|ou)\\s*:\\s*([^#!@\\n]+?)\\s*$`), 'location', (match) => {
    const offset = match.index + match[0].indexOf(match[1]);
    result.location = text.slice(offset, offset + match[1].length).trim();
    return result.location || null;
  });

  // --- Tags: #perso #travail #sport -----------------------------------------
  const knownCategories = new Set(categories.map(c => String(c).toLowerCase()));
  {
    const pattern = re(`(?:^|\\s)#([\\p{L}\\p{N}_-]+)`);
    let match;
    while ((match = pattern.exec(scanner.lower)) !== null) {
      const start = match.index;
      const end = start + match[0].length;
      if (!scanner.isFree(start, end)) continue;
      const tag = match[1];
      const isCategory = knownCategories.has(tag);
      if (isCategory) result.category = tag;
      if (PROFILE_TAGS[tag]) result.profile = PROFILE_TAGS[tag];
      if (isCategory || PROFILE_TAGS[tag]) {
        scanner.claim(start, end, isCategory ? 'category' : 'profile', tag);
      } else {
        result.tags.push(tag);
        scanner.claim(start, end, 'tag', tag);
      }
    }
  }

  // --- Reminder ------------------------------------------------------------
  scanner.take(re(`^\\s*(?:rappelle[- ]moi(?:\\s+(?:de|d'|d’))?|remind me(?:\\s+to)?)`), 'reminder', () => (result.reminder = true));
  scanner.take(re(`${B}(?:avec rappel|with reminder|rappel|reminder)${E}`), 'reminder', () => (result.reminder = true));

  // --- Travel time ("trajet 20 min", "travel 15min") ------------------------
  scanner.take(re(`${B}(?:\\+\\s*)?(?:trajet|travel|transport)\\s*(?:de\\s*)?(\\d+\\s*(?:min(?:ute)?s?|mn|h(?:\\d{1,2})?))`), 'travel', (match) => {
    const minutes = parseDurationText(match[1]);
    if (!minutes) return null;
    result.travelMinutes = minutes;
    return minutes;
  });

  // --- Recurrence ------------------------------------------------------------
  scanner.take(re(`${B}(?:tous les|toutes les|chaque|every|each)\\s+(${WEEKDAY_PATTERN})s?${E}`), 'recurrence', (match) => {
    const weekday = WEEKDAY_LOOKUP.get(match[1]);
    if (weekday === undefined) return null;
    result.recurrence = 'weekly';
    const today = startOfDay(now);
    let diff = weekday - today.getDay();
    if (diff < 0) diff += 7;
    day = addDays(today, diff);
    result.hasDate = true;
    return 'weekly';
  });
  const recurrencePatterns = [
    ['daily', `${B}(?:tous les jours|chaque jour|quotidien(?:ne(?:ment)?)?|every day|daily)${E}`],
    ['weekly', `${B}(?:toutes les semaines|chaque semaine|hebdo(?:madaire)?|every week|weekly)${E}`],
    ['monthly', `${B}(?:tous les mois|chaque mois|mensuel(?:le)?|every month|monthly)${E}`],
    ['yearly', `${B}(?:tous les ans|chaque année|chaque annee|annuel(?:le)?|every year|yearly|annually)${E}`],
  ];
  for (const [value, pattern] of recurrencePatterns) {
    if (result.recurrence !== 'none') break;
    scanner.take(re(pattern), 'recurrence', () => (result.recurrence = value));
  }

  // --- Duration ----------------------------------------------------------------
  const durationUnit = '(?:\\d+(?:[.,]\\d+)?\\s*(?:h|heures?|hours?|hrs?)\\s*(?:\\d{1,2})?|\\d+\\s*(?:min(?:ute)?s?|mn)|une heure|an hour|one hour|une demi[- ]heure|half an hour|un quart d[\'’]heure)';
  scanner.take(re(`${B}(?:pendant|durant|durée|duree|for|during)\\s*:?\\s*(${durationUnit})${E}`), 'duration', (match) => {
    const minutes = parseDurationText(match[1]);
    if (!minutes) return null;
    result.durationMinutes = minutes;
    return minutes;
  });
  scanner.take(re(`(?:^|\\s)\\((${durationUnit})\\)`), 'duration', (match) => {
    const minutes = parseDurationText(match[1]);
    if (!minutes) return null;
    result.durationMinutes = minutes;
    return minutes;
  });
  scanner.take(re(`${B}(?:all day|toute la journée|toute la journee|journée entière|journee entiere)${E}`), 'all-day', () => (result.allDay = true));

  // --- Relative offsets ("dans 3 jours", "in 2 hours") --------------------------
  scanner.take(re(`${B}(?:dans|in)\\s+(\\d+|un|une|a|an|deux|trois)\\s+(minutes?|min|heures?|hours?|h|jours?|days?|semaines?|weeks?|mois|months?)${E}`), 'relative', (match) => {
    const words = { un: 1, une: 1, a: 1, an: 1, deux: 2, trois: 3 };
    const amount = words[match[1]] ?? Number(match[1]);
    const unit = match[2];
    if (!Number.isFinite(amount)) return null;
    if (/^(minutes?|min)$/.test(unit) || /^(heures?|hours?|h)$/.test(unit)) {
      const target = new Date(now.getTime() + amount * (/^(heures?|hours?|h)$/.test(unit) ? 60 : 1) * 60000);
      const rounded = Math.ceil((target.getHours() * 60 + target.getMinutes()) / 5) * 5;
      day = startOfDay(target);
      timeMinutes = rounded;
      result.hasTime = true;
    } else if (/^(jours?|days?)$/.test(unit)) {
      day = addDays(startOfDay(now), amount);
    } else if (/^(semaines?|weeks?)$/.test(unit)) {
      day = addDays(startOfDay(now), amount * 7);
    } else {
      const target = startOfDay(now);
      target.setMonth(target.getMonth() + amount);
      day = target;
    }
    result.hasDate = true;
    return amount;
  });

  // --- Absolute dates --------------------------------------------------------
  const setDay = (date) => {
    day = date;
    result.hasDate = true;
    return date;
  };
  const today = startOfDay(now);
  if (!day) scanner.take(re(`${B}(?:après[- ]demain|apres[- ]demain|day after tomorrow)${E}`), 'date', () => setDay(addDays(today, 2)));
  if (!day) scanner.take(re(`${B}(?:demain|tomorrow|tmr|tmrw)${E}`), 'date', () => setDay(addDays(today, 1)));
  if (!day) scanner.take(re(`${B}(?:aujourd[’']hui|aujourdhui|today|auj)${E}`), 'date', () => setDay(today));
  if (!day) scanner.take(re(`${B}(?:la semaine prochaine|semaine prochaine|next week)${E}`), 'date', () => {
    const diff = ((8 - today.getDay()) % 7) || 7;
    return setDay(addDays(today, diff));
  });
  if (!day) scanner.take(re(`${B}(?:ce|this)\\s+(?:week-?end|weekend)${E}`), 'date', () => {
    const diff = (6 - today.getDay() + 7) % 7;
    return setDay(addDays(today, diff));
  });
  if (!day) {
    // 12/03, 12/03/2027, 12.03.27
    scanner.take(re(`${B}(?:le\\s+|on\\s+)?(\\d{1,2})[/.](\\d{1,2})(?:[/.](\\d{2,4}))?${E}`), 'date', (match) => {
      const d = Number(match[1]);
      const m = Number(match[2]) - 1;
      if (d < 1 || d > 31 || m < 0 || m > 11) return null;
      let y = match[3] ? Number(match[3]) : today.getFullYear();
      if (y < 100) y += 2000;
      let date = new Date(y, m, d);
      if (date.getMonth() !== m) return null;
      if (!match[3] && date < today) date = new Date(y + 1, m, d);
      return setDay(date);
    });
  }
  if (!day) {
    // "le 12 mars", "12 mars 2027", "1er avril"
    scanner.take(re(`${B}(?:le\\s+|on\\s+)?(\\d{1,2})(?:er|st|nd|rd|th)?\\s+(${MONTH_PATTERN})\\.?(?:\\s+(\\d{4}))?${E}`), 'date', (match) => {
      const d = Number(match[1]);
      const m = MONTH_LOOKUP.get(match[2]);
      if (m === undefined || d < 1 || d > 31) return null;
      let y = match[3] ? Number(match[3]) : today.getFullYear();
      let date = new Date(y, m, d);
      if (date.getMonth() !== m) return null;
      if (!match[3] && date < today) date = new Date(y + 1, m, d);
      return setDay(date);
    });
  }
  if (!day) {
    // "march 12", "march 12th 2027"
    scanner.take(re(`${B}(?:on\\s+)?(${MONTH_PATTERN})\\.?\\s+(\\d{1,2})(?:st|nd|rd|th)?(?:,?\\s+(\\d{4}))?${E}`), 'date', (match) => {
      const m = MONTH_LOOKUP.get(match[1]);
      const d = Number(match[2]);
      if (m === undefined || d < 1 || d > 31) return null;
      let y = match[3] ? Number(match[3]) : today.getFullYear();
      let date = new Date(y, m, d);
      if (date.getMonth() !== m) return null;
      if (!match[3] && date < today) date = new Date(y + 1, m, d);
      return setDay(date);
    });
  }
  if (!day) {
    // "lundi", "lundi prochain", "next monday", "ce vendredi"
    scanner.take(re(`${B}(?:(?:ce|cette|this|next)\\s+)?(${WEEKDAY_PATTERN})(?:\\s+(?:prochain|next))?${E}`), 'date', (match) => {
      const weekday = WEEKDAY_LOOKUP.get(match[1]);
      if (weekday === undefined) return null;
      const explicitNext = /next|prochain/.test(match[0]) && !/^this|^ce/.test(match[0]);
      let diff = weekday - today.getDay();
      if (diff < 0 || (diff === 0 && explicitNext)) diff += 7;
      if (/^next\s/.test(match[0]) && diff < 7 && weekday <= today.getDay()) diff = diff || 7;
      return setDay(addDays(today, diff));
    });
  }
  if (!day) {
    // Bare "le 12" → next 12th of a month.
    scanner.take(re(`${B}le\\s+(\\d{1,2})(?:er)?${E}(?!\\s*(?:h|:|min))`), 'date', (match) => {
      const d = Number(match[1]);
      if (d < 1 || d > 31) return null;
      let date = new Date(today.getFullYear(), today.getMonth(), d);
      if (date < today) date = new Date(today.getFullYear(), today.getMonth() + 1, d);
      return setDay(date);
    });
  }

  // --- Time ranges, then single times ----------------------------------------
  const timeCore = '(\\d{1,2})\\s*(?:h|:)\\s*(\\d{2})?|(\\d{1,2})(?::(\\d{2}))?\\s*(am|pm)';
  const readTime = (groups) => {
    if (groups[0] !== undefined) return parseHour(groups[0], groups[1]);
    if (groups[2] !== undefined) return parseHour(groups[2], groups[3], groups[4]);
    return null;
  };
  scanner.take(re(`${B}(?:de|from|entre|between)?\\s*(\\d{1,2})\\s*(?:-|–|to)\\s*(\\d{1,2})\\s*(am|pm)${E}`), 'time-range', (match) => {
    let start = parseHour(match[1], null, match[3]);
    let end = parseHour(match[2], null, match[3]);
    if (start === null || end === null) return null;
    if (start > end && match[3] === 'pm') start -= 12 * 60;
    if (end <= start) end += 24 * 60;
    timeMinutes = start;
    endMinutes = end;
    result.hasTime = true;
    return `${start}-${end}`;
  });
  if (timeMinutes === null) scanner.take(re(`${B}(?:de|from|entre|between)?\\s*(?:${timeCore})\\s*(?:-|–|à|a|to|until|jusqu[’']à|et|and)\\s*(?:${timeCore})${E}`), 'time-range', (match) => {
    const groups = match.slice(1);
    let start = readTime(groups.slice(0, 5));
    let end = readTime(groups.slice(5, 10));
    if (start === null || end === null) return null;
    // "2-4pm" style: the meridiem of the end applies to the start.
    if (groups[4] === undefined && groups[9] && groups[2] !== undefined && start < 12 * 60 && end >= 12 * 60) start += 12 * 60;
    if (end <= start) end += 24 * 60;
    timeMinutes = start;
    endMinutes = end;
    result.hasTime = true;
    return `${start}-${end}`;
  });
  if (timeMinutes === null) {
    // "18h 45 min" is 18h for 45 minutes, not 18:45.
    scanner.take(re(`${B}(?:à|a|at|vers|around|dès|des)?\\s*(?:${timeCore})${E}(?!\\s*(?:min(?:ute)?s?|mn)${E})`), 'time', (match) => {
      const value = readTime(match.slice(1));
      if (value === null) return null;
      timeMinutes = value;
      result.hasTime = true;
      return value;
    });
  }
  if (timeMinutes === null) {
    scanner.take(re(`${B}(?:à|at)\\s+(\\d{1,2})${E}(?!\\s*(?:jours?|days?|min|semaines?|weeks?|mois|personnes?|people|ans?|years?|€|%))`), 'time', (match) => {
      const hour = Number(match[1]);
      if (hour > 23) return null;
      // "à 3" in the afternoon is more likely 15h than 3h of the night.
      timeMinutes = (hour >= 1 && hour <= 7 ? hour + 12 : hour) * 60;
      result.hasTime = true;
      return timeMinutes;
    });
  }
  if (timeMinutes === null) {
    scanner.take(re(`${B}(?:à |at )?(midi|noon|minuit|midnight)${E}`), 'time', (match) => {
      timeMinutes = /midi|noon/.test(match[1]) ? 12 * 60 : 0;
      result.hasTime = true;
      return timeMinutes;
    });
  }
  // --- Bare durations: "15h 30min", "10h 1h30", "Sport 45 min" ----------------
  if (result.durationMinutes === null) {
    scanner.take(re(`${B}(\\d+\\s*(?:min(?:ute)?s?|mn))${E}`), 'duration', (match) => {
      const minutes = parseDurationText(match[1]);
      if (!minutes) return null;
      result.durationMinutes = minutes;
      return minutes;
    });
  }
  // After a start time, a second hour amount can only be a length ("9h 2h").
  if (result.durationMinutes === null && timeMinutes !== null && endMinutes === null) {
    scanner.take(re(`${B}(\\d+(?:[.,]\\d+)?\\s*(?:h|heures?|hours?)\\s*(?:\\d{2})?)${E}`), 'duration', (match) => {
      const minutes = parseDurationText(match[1]);
      if (!minutes || minutes > 24 * 60) return null;
      result.durationMinutes = minutes;
      return minutes;
    });
  }
  scanner.take(re(`${B}(?:le |ce |this |in the )?(matin|morning|après[- ]midi|apres[- ]midi|afternoon|soir|soirée|soiree|evening|night)${E}|${B}(tonight)${E}`), 'part-of-day', (match) => {
    const word = match[1] || match[2];
    if (!day && (/^(?:ce|this) /.test(match[0].trim()) || match[2])) {
      day = today;
      result.hasDate = true;
    }
    partOfDay = /matin|morning/.test(word) ? 'morning'
      : /midi|afternoon/.test(word) ? 'afternoon'
        : 'evening';
    return partOfDay;
  });

  if (timeMinutes === null && partOfDay) {
    timeMinutes = partOfDay === 'morning' ? 9 * 60 : partOfDay === 'afternoon' ? 14 * 60 : 19 * 60;
    result.hasTime = true;
  } else if (timeMinutes !== null && partOfDay && timeMinutes < 12 * 60 && partOfDay !== 'morning' && timeMinutes >= 60) {
    // "8h ce soir" → 20h.
    timeMinutes += 12 * 60;
  }

  // --- Assemble -------------------------------------------------------------
  if (endMinutes !== null && timeMinutes !== null && result.durationMinutes === null) {
    result.durationMinutes = endMinutes - timeMinutes;
  }

  if (!day && timeMinutes !== null) {
    const nowMinutes = now.getHours() * 60 + now.getMinutes();
    day = timeMinutes > nowMinutes ? today : addDays(today, 1);
    result.hasDate = true;
  }

  if (day) {
    const start = new Date(day);
    if (timeMinutes !== null && !result.allDay) {
      start.setHours(Math.floor(timeMinutes / 60) % 24, timeMinutes % 60, 0, 0);
    } else if (result.kind === 'event' && !result.hasTime && result.durationMinutes === null) {
      // A date without a time is a day-long entry (birthday, deadline, holiday).
      result.allDay = true;
    }
    result.start = start;
  }

  if (result.__due) {
    result.dueDate = result.start ? new Date(result.start) : null;
    if (result.dueDate && !result.hasTime) result.dueDate.setHours(23, 59, 0, 0);
    result.start = null;
    delete result.__due;
  }

  if (result.kind === 'task' && result.start && !result.dueDate && !result.hasTime) {
    result.dueDate = new Date(result.start);
    result.dueDate.setHours(23, 59, 0, 0);
  }

  if (result.durationMinutes === null) result.durationMinutes = result.allDay ? 24 * 60 : defaultDurationMinutes;
  result.title = cleanTitle(scanner.remainder());
  result.tokens.sort((a, b) => a.start - b.start);
  return result;
}

/** Converts a parse result to the event shape used by `normalizeEvent`. */
export function naturalInputToEvent(parsed, { fallbackStart } = {}) {
  const start = parsed.start || fallbackStart || new Date();
  const date = new Date(start);
  if (!parsed.hasTime && !parsed.allDay && !parsed.start && fallbackStart) {
    // Keep fallback time.
  } else if (!parsed.hasTime && !parsed.allDay) {
    const fallback = fallbackStart ? new Date(fallbackStart) : null;
    if (fallback) date.setHours(fallback.getHours(), fallback.getMinutes(), 0, 0);
    else date.setHours(9, 0, 0, 0);
  }
  if (parsed.allDay) date.setHours(0, 0, 0, 0);

  return {
    title: parsed.title || 'Sans titre',
    date: date.toISOString(),
    durationMinutes: parsed.allDay ? 24 * 60 : parsed.durationMinutes,
    allDay: parsed.allDay,
    recurrence: parsed.recurrence,
    location: parsed.location || '',
    reminder: parsed.reminder || Boolean(parsed.travelMinutes),
    ...(parsed.category && { category: parsed.category }),
    ...(parsed.profile && { profile: parsed.profile }),
    ...(parsed.tags.length && { tags: parsed.tags }),
    ...(parsed.travelMinutes && { travelMinutes: parsed.travelMinutes }),
  };
}

/** Short French description of what was understood, for previews. */
export function describeNaturalInput(parsed, { locale = 'fr-FR' } = {}) {
  const parts = [];
  if (parsed.kind === 'task') parts.push('Tâche');
  if (parsed.start) {
    const dateLabel = parsed.start.toLocaleDateString(locale, { weekday: 'long', day: 'numeric', month: 'long' });
    parts.push(parsed.hasTime && !parsed.allDay
      ? `${dateLabel} · ${pad(parsed.start.getHours())}:${pad(parsed.start.getMinutes())}`
      : dateLabel);
  }
  if (parsed.dueDate) parts.push(`échéance ${parsed.dueDate.toLocaleDateString(locale, { weekday: 'short', day: 'numeric', month: 'short' })}`);
  if (parsed.kind === 'event' && parsed.durationMinutes && !parsed.allDay) {
    const h = Math.floor(parsed.durationMinutes / 60);
    const m = parsed.durationMinutes % 60;
    parts.push(h ? `${h} h${m ? ` ${pad(m)}` : ''}` : `${m} min`);
  }
  if (parsed.allDay) parts.push('journée entière');
  const recurrenceLabels = { daily: 'chaque jour', weekly: 'chaque semaine', monthly: 'chaque mois', yearly: 'chaque année' };
  if (parsed.recurrence !== 'none') parts.push(recurrenceLabels[parsed.recurrence]);
  if (parsed.location) parts.push(parsed.location);
  if (parsed.travelMinutes) parts.push(`trajet ${parsed.travelMinutes} min`);
  return parts.join(' · ');
}
