import { describe, expect, it } from 'vitest';
import { naturalInputToEvent, parseNaturalInput } from './naturalLanguage';

// Saturday 5 December 2026, 10:00 local time.
const now = new Date(2026, 11, 5, 10, 0);
const parse = (text) => parseNaturalInput(text, { now, categories: ['perso', 'sport', 'dev'] });
const hm = (date) => [date.getHours(), date.getMinutes()];
const ymd = (date) => [date.getFullYear(), date.getMonth() + 1, date.getDate()];

describe('parseNaturalInput', () => {
  it('reads a bare length written after the start time', () => {
    const cases = [
      ['Appeler Marc lundi 15h 30min @Bureau', 'Appeler Marc', [15, 0], 30],
      ['Réunion demain 10h 1h30', 'Réunion', [10, 0], 90],
      ['Sport 18h 45 min', 'Sport', [18, 0], 45],
      ['Call lundi 9h 2h', 'Call', [9, 0], 120],
      ['Point lundi 14h30 20mn', 'Point', [14, 30], 20],
    ];
    for (const [text, title, time, duration] of cases) {
      const result = parse(text);
      expect(result.title, text).toBe(title);
      expect(hm(result.start), text).toEqual(time);
      expect(result.durationMinutes, text).toBe(duration);
    }
    expect(parse('Appeler Marc lundi 15h 30min @Bureau').location).toBe('Bureau');
  });

  it('reads French date, time, location and profile tags', () => {
    const result = parse('Déj avec Léa demain 12h30 @Café Lou #perso');
    expect(result.title).toBe('Déj avec Léa');
    expect(ymd(result.start)).toEqual([2026, 12, 6]);
    expect(hm(result.start)).toEqual([12, 30]);
    expect(result.location).toBe('Café Lou');
    expect(result.category).toBe('perso');
  });

  it('turns time ranges into durations', () => {
    const result = parse('Réunion d’équipe lundi de 14h à 15h30 #travail');
    expect(ymd(result.start)).toEqual([2026, 12, 7]);
    expect(hm(result.start)).toEqual([14, 0]);
    expect(result.durationMinutes).toBe(90);
    expect(result.profile).toBe('work');
    expect(parse('Revue 2-4pm').durationMinutes).toBe(120);
  });

  it('understands English sentences', () => {
    const result = parse('Call with Bob tomorrow at 3pm for 45 min');
    expect(result.title).toBe('Call with Bob');
    expect(hm(result.start)).toEqual([15, 0]);
    expect(result.durationMinutes).toBe(45);
    expect(hm(parse('Lunch next friday noon').start)).toEqual([12, 0]);
  });

  it('detects recurrence on weekdays', () => {
    const result = parse('Sport tous les mardis 18h');
    expect(result.recurrence).toBe('weekly');
    expect(result.start.getDay()).toBe(2);
    expect(result.title).toBe('Sport');
  });

  it('creates tasks with deadlines and priority', () => {
    const result = parse('tâche: rendre le rapport avant vendredi !!');
    expect(result.kind).toBe('task');
    expect(result.title).toBe('Rendre le rapport');
    expect(result.priority).toBe(2);
    expect(ymd(result.dueDate)).toEqual([2026, 12, 11]);
    expect(result.start).toBeNull();
  });

  it('reads travel time and part of the day', () => {
    const dentist = parse('Dentiste le 12 janvier à 9h15 trajet 20 min');
    expect(ymd(dentist.start)).toEqual([2027, 1, 12]);
    expect(dentist.travelMinutes).toBe(20);
    expect(hm(parse('Concert samedi à 8 ce soir').start)).toEqual([20, 0]);
    expect(hm(parse('Yoga ce soir').start)).toEqual([19, 0]);
  });

  it('treats a date without time as all-day', () => {
    const result = parse('Anniversaire de maman 14/02');
    expect(result.allDay).toBe(true);
    expect(ymd(result.start)).toEqual([2027, 2, 14]);
    expect(naturalInputToEvent(result).durationMinutes).toBe(24 * 60);
  });

  it('moves a time already past today to tomorrow', () => {
    expect(ymd(parse('Café 8h').start)).toEqual([2026, 12, 6]);
    expect(ymd(parse('Café 16h').start)).toEqual([2026, 12, 5]);
  });

  it('keeps relative reminders', () => {
    const result = parse('Rappelle-moi d’appeler le garage dans 2 heures');
    expect(result.reminder).toBe(true);
    expect(result.title).toBe('Appeler le garage');
    expect(hm(result.start)).toEqual([12, 0]);
  });
});
