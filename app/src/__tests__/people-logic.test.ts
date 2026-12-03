import {
  comingUp,
  dateIcon,
  dateLine,
  dueInDays,
  nextOccurrence,
  personKey,
  rhythmLabel,
  rowLine,
  type Contact,
} from '@/lib/people';

// Local dates throughout: birthdays and catch-ups are days on the phone's calendar.
const day = (y: number, m: number, d: number, h = 12) => new Date(y, m - 1, d, h);
const TODAY = day(2026, 11, 28); // a Saturday

function person(over: Partial<Contact> = {}): Contact {
  return { contactId: 'c1', name: 'Sam', person: null, dates: [], keepInTouchDays: null, keepSince: null, lastCaughtUp: null, noteCount: 0, ...over };
}

describe('dates to remember', () => {
  it('come round on the next day they fall, today included', () => {
    expect(nextOccurrence({ month: 11, day: 28 }, TODAY)).toEqual(day(2026, 11, 28, 0));
    expect(nextOccurrence({ month: 12, day: 3 }, TODAY)).toEqual(day(2026, 12, 3, 0));
    expect(nextOccurrence({ month: 3, day: 14 }, TODAY)).toEqual(day(2027, 3, 14, 0));
  });

  it('put 29 February on the 28th in other years', () => {
    expect(nextOccurrence({ month: 2, day: 29 }, TODAY)).toEqual(day(2027, 2, 28, 0));
    expect(nextOccurrence({ month: 2, day: 29 }, day(2028, 1, 10))).toEqual(day(2028, 2, 29, 0));
  });

  it('read naturally, with an age when the year is known', () => {
    expect(dateLine({ label: 'Birthday', month: 3, day: 14, year: 1961 }, TODAY)).toBe('14 March · turns 66 in 106 days');
    expect(dateLine({ label: 'Birthday', month: 11, day: 28, year: 1990 }, TODAY)).toBe('28 November · 36 today');
    expect(dateLine({ label: 'Anniversary', month: 11, day: 29, year: 2010 }, TODAY)).toBe('29 November · 16 years tomorrow');
    expect(dateLine({ label: 'Name day', month: 12, day: 2 }, TODAY)).toBe('2 December · Wednesday');
  });
});

describe('keeping in touch', () => {
  it('is due a rhythm after the last catch-up, or after the rhythm started', () => {
    expect(dueInDays(person(), TODAY)).toBeNull();
    expect(dueInDays(person({ keepInTouchDays: 30, keepSince: day(2026, 11, 20).toISOString() }), TODAY)).toBe(22);
    expect(dueInDays(person({ keepInTouchDays: 7, keepSince: day(2026, 1, 1).toISOString(), lastCaughtUp: day(2026, 11, 14).toISOString() }), TODAY)).toBe(-7);
  });

  it('labels each rhythm', () => {
    expect([7, 14, 30, 90, 180, 365].map(rhythmLabel)).toEqual([
      'Every week',
      'Every 2 weeks',
      'Every month',
      'Every 3 months',
      'Every 6 months',
      'Every year',
    ]);
  });
});

describe('Coming up', () => {
  const mum = person({ contactId: 'mum', name: 'Mum', dates: [{ label: 'Birthday', month: 12, day: 1, year: null }] });
  const ali = person({ contactId: 'ali', name: 'Ali', keepInTouchDays: 7, keepSince: day(2026, 11, 1).toISOString() });
  const far = person({ contactId: 'far', name: 'Far', dates: [{ label: 'Birthday', month: 6, day: 1, year: null }] });
  const bea = person({ contactId: null, name: 'Bea', person: { userId: 'u-b', name: 'Bea', username: 'bea' }, keepInTouchDays: null });

  // Caught up on Tuesday 24th, every week: due Tuesday 1st, in 3 days. Every month from the 18th: in 20 days.
  const bo = person({ contactId: 'bo', name: 'Bo', keepInTouchDays: 7, keepSince: day(2026, 1, 1).toISOString(), lastCaughtUp: day(2026, 11, 24).toISOString() });
  const later = person({ contactId: 'later', name: 'Later', keepInTouchDays: 30, keepSince: day(2026, 11, 18).toISOString() });

  it('lists who is due to catch up first, then catch-ups in the next week and dates in the next two weeks', () => {
    expect(comingUp([far, mum, ali, bea, bo, later], TODAY).map((i) => `${i.entry.name}: ${i.text}`)).toEqual([
      'Ali: Time to catch up (every week)',
      'Bo: Catch up Tuesday',
      'Mum: Birthday Tuesday',
    ]);
  });

  // Owner 2026-12-03: "other date shows cake icon and it should be a generic calendar icon".
  it('marks a birthday with a cake, any other date with a calendar, and a catch-up with a speech bubble', () => {
    const wedding = person({ contactId: 'w', name: 'Wed', dates: [{ label: 'Anniversary', month: 12, day: 2, year: null }] });
    expect(comingUp([mum, ali, wedding], TODAY).map((i) => `${i.entry.name}: ${i.icon}`)).toEqual(['Ali: catchUp', 'Mum: birthday', 'Wed: date']);
    expect(dateIcon({ label: ' birthday ', month: 1, day: 1, year: null })).toBe('cake-outline');
    expect(dateIcon({ label: 'Anniversary', month: 1, day: 1, year: null })).toBe('calendar-outline');
  });

  it('gives each row one quiet line', () => {
    expect(rowLine(mum, TODAY)).toBe('Birthday Tuesday');
    expect(rowLine(ali, TODAY)).toBe('Time to catch up');
    expect(rowLine(bo, TODAY)).toBe('Catch up Tuesday');
    expect(rowLine(later, TODAY)).toBe('');
    expect(rowLine(person({ keepInTouchDays: 30, keepSince: day(2026, 11, 1).toISOString(), lastCaughtUp: day(2026, 11, 14).toISOString() }), TODAY)).toBe(
      'Caught up 2 weeks ago',
    );
    expect(rowLine(far, TODAY)).toBe('');
  });

  it('keys people by entry, or by account for connections without one', () => {
    expect(personKey(mum)).toBe('mum');
    expect(personKey(bea)).toBe('u-u-b');
  });
});
