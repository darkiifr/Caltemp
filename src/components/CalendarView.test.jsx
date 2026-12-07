import React from 'react';
import { fireEvent, render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import CalendarView from './CalendarView';

vi.mock('../utils/sound', () => ({ playBubbleSound: vi.fn() }));

const todayAt = (hours, minutes = 0) => {
  const date = new Date();
  date.setHours(hours, minutes, 0, 0);
  return date.toISOString();
};

describe('CalendarView', () => {
  const events = [
    { id: 'a', title: 'Cours long', date: todayAt(9), durationMinutes: 120 },
    { id: 'b', title: 'Appel', date: todayAt(10), durationMinutes: 30 },
  ];

  it('shows events in the month grid', () => {
    render(<CalendarView events={events} onAddEvent={() => {}} onEditEvent={() => {}} onDeleteEvent={() => {}} showHolidays={false} showNamedays={false} />);
    expect(screen.getAllByText('Cours long').length).toBeGreaterThan(0);
    expect(screen.getByRole('radio', { name: 'Mois' })).toHaveAttribute('aria-checked', 'true');
  });

  it('lays overlapping events side by side with their real duration in day view', () => {
    render(<CalendarView events={events} onAddEvent={() => {}} onEditEvent={() => {}} onDeleteEvent={() => {}} showHolidays={false} showNamedays={false} />);
    fireEvent.click(screen.getByRole('radio', { name: 'Jour' }));

    const longEvent = screen.getByText('Cours long').closest('.ct-event');
    const shortEvent = screen.getByText('Appel').closest('.ct-event');
    // 56 px per hour in day view, minus a 2 px gap.
    expect(longEvent.style.height).toBe('110px');
    expect(shortEvent.style.height).toBe('26px');
    expect(longEvent.style.width).toBe('calc(50% - 4px)');
    expect(shortEvent.style.left).toBe('calc(50% + 1px)');
  });

  it('moves an event with Alt+arrow keys in the time grid', () => {
    const onMoveEvent = vi.fn();
    render(<CalendarView events={events} onAddEvent={() => {}} onEditEvent={() => {}} onDeleteEvent={() => {}} onMoveEvent={onMoveEvent} showHolidays={false} showNamedays={false} />);
    fireEvent.click(screen.getByRole('radio', { name: 'Jour' }));
    const card = screen.getByText('Appel').closest('.ct-event');
    fireEvent.keyDown(card, { key: 'ArrowDown', altKey: true });
    expect(onMoveEvent).toHaveBeenCalledTimes(1);
    const [event, start, duration] = onMoveEvent.mock.calls[0];
    expect(event.id).toBe('b');
    expect(new Date(start).getHours() * 60 + new Date(start).getMinutes()).toBe(10 * 60 + 15);
    expect(duration).toBe(30);
  });
});
