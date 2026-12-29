import { useEffect, useState } from 'react';
import { format } from 'date-fns';
import type { Locale } from 'date-fns';
import { ChevronLeft, ChevronRight } from 'lucide-react';

const MIN_YEAR = 1900;
const MAX_YEAR = 2100;

interface MonthYearPickerProps {
  date: Date;
  locale: Locale;
  onSelect: (monthStart: Date) => void;
  onClose: () => void;
}

/** Popover for jumping straight to a month: step or type the year, then pick a month. */
export function MonthYearPicker({ date, locale, onSelect, onClose }: MonthYearPickerProps) {
  const [yearText, setYearText] = useState(String(date.getFullYear()));
  const year = Number(yearText);
  const yearValid = /^\d{4}$/.test(yearText) && year >= MIN_YEAR && year <= MAX_YEAR;
  const today = new Date();

  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    document.addEventListener('keydown', handleKeyDown);
    return () => document.removeEventListener('keydown', handleKeyDown);
  }, [onClose]);

  const stepYear = (delta: 1 | -1) => {
    const base = yearValid ? year : date.getFullYear();
    setYearText(String(Math.min(MAX_YEAR, Math.max(MIN_YEAR, base + delta))));
  };

  const stepButtonClass =
    'p-2 rounded hover:bg-gray-100 dark:hover:bg-gray-700 text-gray-600 dark:text-gray-300 disabled:opacity-30';

  return (
    <>
      <div className="fixed inset-0 z-10" onClick={onClose} />
      <div
        role="dialog"
        aria-label="Go to month"
        className="absolute left-1/2 -translate-x-1/2 sm:left-0 sm:translate-x-0 top-full mt-1 z-20 w-64 p-3 bg-white dark:bg-gray-800 border border-gray-200 dark:border-gray-700 rounded-lg shadow-lg"
      >
        <form
          className="flex items-center justify-between mb-2"
          onSubmit={e => {
            e.preventDefault();
            if (yearValid) onSelect(new Date(year, date.getMonth(), 1));
          }}
        >
          <button type="button" onClick={() => stepYear(-1)} disabled={yearValid && year <= MIN_YEAR} aria-label="Previous year" className={stepButtonClass}>
            <ChevronLeft size={16} />
          </button>
          <input
            type="text"
            inputMode="numeric"
            maxLength={4}
            value={yearText}
            onChange={e => setYearText(e.target.value.replace(/\D/g, ''))}
            onFocus={e => e.target.select()}
            aria-label="Year"
            aria-invalid={!yearValid}
            className={`w-20 px-2 py-1 text-center text-base sm:text-sm font-semibold rounded-md border bg-white dark:bg-gray-700 text-gray-900 dark:text-white outline-none ${
              yearValid
                ? 'border-gray-200 dark:border-gray-600 focus:border-blue-500 dark:focus:border-gray-400'
                : 'border-red-400 dark:border-red-500'
            }`}
          />
          <button type="button" onClick={() => stepYear(1)} disabled={yearValid && year >= MAX_YEAR} aria-label="Next year" className={stepButtonClass}>
            <ChevronRight size={16} />
          </button>
        </form>
        <div className="grid grid-cols-3 gap-1">
          {Array.from({ length: 12 }, (_, month) => {
            const isSelected = year === date.getFullYear() && month === date.getMonth();
            const isThisMonth = year === today.getFullYear() && month === today.getMonth();
            return (
              <button
                key={month}
                type="button"
                disabled={!yearValid}
                aria-label={format(new Date(2000, month, 1), 'LLLL', { locale })}
                aria-current={isSelected ? 'date' : undefined}
                onClick={() => onSelect(new Date(year, month, 1))}
                className={`py-2 text-sm rounded-md transition-colors disabled:opacity-40 ${
                  isSelected
                    ? 'bg-blue-600 text-on-accent font-medium'
                    : isThisMonth
                      ? 'text-blue-600 dark:text-blue-400 font-semibold hover:bg-gray-100 dark:hover:bg-gray-700'
                      : 'text-gray-700 dark:text-gray-300 hover:bg-gray-100 dark:hover:bg-gray-700'
                }`}
              >
                {format(new Date(2000, month, 1), 'LLL', { locale })}
              </button>
            );
          })}
        </div>
      </div>
    </>
  );
}
