import { useEffect, useRef, useState } from 'react';
import { Calendar } from 'lucide-react';

interface AutoTimeInputProps {
  value: string; // "HH:MM"
  onChange: (nextValue: string) => void;
  required?: boolean;
  className?: string;
  id?: string;
  ariaLabel?: string;
}

function extractInsertedDigit(prev: string, rawDigits: string): string {
  if (!prev) return rawDigits.slice(0, 1);
  // Find the first position where rawDigits differs from prev
  for (let i = 0; i < rawDigits.length; i++) {
    if (i >= prev.length || rawDigits[i] !== prev[i]) {
      return rawDigits[i] ?? '';
    }
  }
  return rawDigits.slice(-1);
}

/**
 * Segmented 24h time input [HH : MM] that automatically advances focus
 * from hours to minutes as soon as the hour digits are entered.
 */
export function AutoTimeInput({
  value,
  onChange,
  required = false,
  className = '',
  id,
  ariaLabel = 'Orario',
}: AutoTimeInputProps) {
  const [hh, setHh] = useState(() => (value ? value.split(':')[0] || '' : ''));
  const [mm, setMm] = useState(() => (value ? value.split(':')[1] || '' : ''));

  const hhRef = useRef<HTMLInputElement>(null);
  const mmRef = useRef<HTMLInputElement>(null);
  const justFocusedHourRef = useRef(false);
  const freshFocusHourRef = useRef(false);
  const justFocusedMinuteRef = useRef(false);
  const freshFocusMinuteRef = useRef(false);

  useEffect(() => {
    if (!value) {
      if (document.activeElement !== hhRef.current) setHh('');
      if (document.activeElement !== mmRef.current) setMm('');
      return;
    }
    const parts = value.split(':');
    const nextH = (parts[0] ?? '').slice(0, 2);
    const nextM = (parts[1] ?? '').slice(0, 2);
    if (document.activeElement !== hhRef.current) {
      setHh((prev) => (prev === nextH ? prev : nextH));
    }
    if (document.activeElement !== mmRef.current) {
      setMm((prev) => (prev === nextM ? prev : nextM));
    }
  }, [value]);

  const emit = (nextH: string, nextM: string) => {
    const cleanH = nextH.replace(/\D/g, '').slice(0, 2);
    const cleanM = nextM.replace(/\D/g, '').slice(0, 2);
    if (!cleanH && !cleanM) {
      onChange('');
      return;
    }
    const hNum = Math.min(23, Number(cleanH || '0'));
    const mNum = Math.min(59, Number(cleanM || '0'));
    onChange(
      `${String(hNum).padStart(2, '0')}:${String(mNum).padStart(2, '0')}`
    );
  };

  const handleHourChange = (raw: string, inputType = '') => {
    const wasFresh = freshFocusHourRef.current;
    freshFocusHourRef.current = false;

    if (wasFresh && inputType.startsWith('delete') && hh.length === 2) {
      setHh('');
      emit('', mm);
      return;
    }

    let digits = raw.replace(/\D/g, '');
    if (wasFresh && hh.length === 2 && digits.length > 2) {
      digits = extractInsertedDigit(hh, digits);
    }

    if (!digits) {
      setHh('');
      emit('', mm);
      return;
    }

    let nextHh = '';
    if (digits.length === 1) {
      nextHh = digits;
    } else if (digits.length === 2) {
      const num = Number(digits);
      if (num <= 23) {
        nextHh = digits;
      } else {
        // E.g. user had "7" and typed "8" -> "78" (> 23), keep the newly typed "8"
        nextHh = digits.slice(-1);
      }
    } else {
      const lastTwo = digits.slice(-2);
      nextHh = Number(lastTwo) <= 23 ? lastTwo : digits.slice(-1);
    }

    setHh(nextHh);
    emit(nextHh, mm);
  };

  const handleMinuteChange = (raw: string, inputType = '') => {
    const wasFresh = freshFocusMinuteRef.current;
    freshFocusMinuteRef.current = false;

    if (wasFresh && inputType.startsWith('delete') && mm.length === 2) {
      setMm('');
      emit(hh, '');
      return;
    }

    let digits = raw.replace(/\D/g, '');
    if (wasFresh && mm.length === 2 && digits.length > 2) {
      digits = extractInsertedDigit(mm, digits);
    }

    if (!digits) {
      setMm('');
      emit(hh, '');
      return;
    }

    let nextMm = '';
    if (digits.length === 1) {
      nextMm = digits;
    } else if (digits.length === 2) {
      const num = Number(digits);
      nextMm = num <= 59 ? digits : digits.slice(-1);
    } else {
      const lastTwo = digits.slice(-2);
      nextMm = Number(lastTwo) <= 59 ? lastTwo : digits.slice(-1);
    }

    setMm(nextMm);
    emit(hh || '00', nextMm);
  };

  const handleHourBlur = () => {
    justFocusedHourRef.current = false;
    freshFocusHourRef.current = false;
    if (hh) {
      const padded = String(Math.min(23, Number(hh))).padStart(2, '0');
      setHh(padded);
      emit(padded, mm || '00');
    } else if (mm) {
      setHh('00');
      emit('00', mm);
    }
  };

  const handleMinuteBlur = () => {
    justFocusedMinuteRef.current = false;
    freshFocusMinuteRef.current = false;
    if (mm) {
      const padded = String(Math.min(59, Number(mm))).padStart(2, '0');
      setMm(padded);
      emit(hh || '00', padded);
    } else if (hh) {
      setMm('00');
      emit(hh, '00');
    }
  };

  return (
    <div
      role="group"
      aria-label={ariaLabel}
      onClick={(e) => {
        if (e.target !== hhRef.current && e.target !== mmRef.current) {
          hhRef.current?.focus();
          hhRef.current?.select();
        }
      }}
      className={`inline-flex items-center justify-center gap-1 cursor-text min-w-0 max-w-full ${className}`}
    >
      <input
        id={id}
        ref={hhRef}
        type="text"
        inputMode="numeric"
        required={required}
        placeholder="00"
        aria-label={`${ariaLabel} - Ore`}
        value={hh}
        onFocus={(e) => {
          justFocusedHourRef.current = true;
          freshFocusHourRef.current = true;
          e.currentTarget.select();
        }}
        onMouseUp={(e) => {
          if (justFocusedHourRef.current) {
            e.preventDefault();
            justFocusedHourRef.current = false;
          }
        }}
        onChange={(e) => {
          const nativeEvt = e.nativeEvent as InputEvent;
          handleHourChange(e.target.value, nativeEvt.inputType || '');
        }}
        onBlur={handleHourBlur}
        onKeyDown={(e) => {
          if (e.key === 'ArrowRight' || e.key === ':') {
            e.preventDefault();
            mmRef.current?.focus();
            mmRef.current?.select();
          }
        }}
        className="w-10 rounded px-0.5 bg-transparent focus:bg-[#E6A100]/15 text-center font-mono outline-none placeholder:opacity-40 tabular-nums"
      />
      <span className="font-mono font-bold opacity-60 select-none">:</span>
      <input
        ref={mmRef}
        type="text"
        inputMode="numeric"
        required={required}
        placeholder="00"
        aria-label={`${ariaLabel} - Minuti`}
        value={mm}
        onFocus={(e) => {
          justFocusedMinuteRef.current = true;
          freshFocusMinuteRef.current = true;
          e.currentTarget.select();
        }}
        onMouseUp={(e) => {
          if (justFocusedMinuteRef.current) {
            e.preventDefault();
            justFocusedMinuteRef.current = false;
          }
        }}
        onChange={(e) => {
          const nativeEvt = e.nativeEvent as InputEvent;
          handleMinuteChange(e.target.value, nativeEvt.inputType || '');
        }}
        onBlur={handleMinuteBlur}
        onKeyDown={(e) => {
          if (
            (e.key === 'Backspace' && mm.length === 0) ||
            e.key === 'ArrowLeft'
          ) {
            e.preventDefault();
            hhRef.current?.focus();
            hhRef.current?.select();
          }
        }}
        className="w-10 rounded px-0.5 bg-transparent focus:bg-[#E6A100]/15 text-center font-mono outline-none placeholder:opacity-40 tabular-nums"
      />
    </div>
  );
}

interface AutoDateInputProps {
  value: string; // "YYYY-MM-DD" | ""
  onChange: (nextIso: string) => void;
  required?: boolean;
  className?: string;
  id?: string;
  ariaLabel?: string;
}

function parseIsoParts(iso: string): { dd: string; mm: string; yyyy: string } {
  if (!iso || !/^\d{4}-\d{2}-\d{2}$/.test(iso)) {
    return { dd: '', mm: '', yyyy: '' };
  }
  const [yyyy, mm, dd] = iso.split('-');
  return { dd, mm, yyyy };
}

/**
 * Segmented date input [GG / MM / AAAA] with clean keyboard editing
 * and a reliable native calendar icon picker overlay.
 */
export function AutoDateInput({
  value,
  onChange,
  required = false,
  className = '',
  id,
  ariaLabel = 'Data',
}: AutoDateInputProps) {
  const initial = parseIsoParts(value);
  const [dd, setDd] = useState(initial.dd);
  const [mm, setMm] = useState(initial.mm);
  const [yyyy, setYyyy] = useState(initial.yyyy);

  const ddRef = useRef<HTMLInputElement>(null);
  const mmRef = useRef<HTMLInputElement>(null);
  const yyyyRef = useRef<HTMLInputElement>(null);
  const justFocusedDayRef = useRef(false);
  const freshFocusDayRef = useRef(false);
  const justFocusedMonthRef = useRef(false);
  const freshFocusMonthRef = useRef(false);
  const justFocusedYearRef = useRef(false);
  const freshFocusYearRef = useRef(false);

  useEffect(() => {
    const parsed = parseIsoParts(value);
    if (document.activeElement !== ddRef.current) setDd(parsed.dd);
    if (document.activeElement !== mmRef.current) setMm(parsed.mm);
    if (document.activeElement !== yyyyRef.current) setYyyy(parsed.yyyy);
  }, [value]);

  const tryEmit = (nextD: string, nextM: string, nextY: string) => {
    if (!nextD && !nextM && !nextY) {
      onChange('');
      return;
    }
    if (nextD.length >= 1 && nextM.length >= 1 && nextY.length === 4) {
      const dNum = Math.max(1, Math.min(31, Number(nextD)));
      const mNum = Math.max(1, Math.min(12, Number(nextM)));
      const yNum = Number(nextY);
      if (yNum >= 1900 && yNum <= 2100) {
        const test = new Date(yNum, mNum - 1, dNum);
        const clampedDay =
          test.getMonth() === mNum - 1
            ? dNum
            : new Date(yNum, mNum, 0).getDate();
        onChange(
          `${String(yNum).padStart(4, '0')}-${String(mNum).padStart(2, '0')}-${String(clampedDay).padStart(2, '0')}`
        );
      }
    }
  };

  const handleDayChange = (raw: string, inputType = '') => {
    const wasFresh = freshFocusDayRef.current;
    freshFocusDayRef.current = false;

    if (wasFresh && inputType.startsWith('delete') && dd.length === 2) {
      setDd('');
      tryEmit('', mm, yyyy);
      return;
    }

    let digits = raw.replace(/\D/g, '');
    if (wasFresh && dd.length === 2 && digits.length > 2) {
      digits = extractInsertedDigit(dd, digits);
    }

    if (!digits) {
      setDd('');
      tryEmit('', mm, yyyy);
      return;
    }

    let nextD = '';
    if (digits.length === 1) {
      nextD = digits;
    } else {
      const lastTwo = digits.slice(-2);
      const num = Number(lastTwo);
      nextD = num >= 1 && num <= 31 ? lastTwo : digits.slice(-1);
    }

    setDd(nextD);
    tryEmit(nextD, mm, yyyy);
  };

  const handleMonthChange = (raw: string, inputType = '') => {
    const wasFresh = freshFocusMonthRef.current;
    freshFocusMonthRef.current = false;

    if (wasFresh && inputType.startsWith('delete') && mm.length === 2) {
      setMm('');
      tryEmit(dd, '', yyyy);
      return;
    }

    let digits = raw.replace(/\D/g, '');
    if (wasFresh && mm.length === 2 && digits.length > 2) {
      digits = extractInsertedDigit(mm, digits);
    }

    if (!digits) {
      setMm('');
      tryEmit(dd, '', yyyy);
      return;
    }

    let nextM = '';
    if (digits.length === 1) {
      nextM = digits;
    } else {
      const lastTwo = digits.slice(-2);
      const num = Number(lastTwo);
      nextM = num >= 1 && num <= 12 ? lastTwo : digits.slice(-1);
    }

    setMm(nextM);
    tryEmit(dd, nextM, yyyy);
  };

  const handleYearChange = (raw: string, inputType = '') => {
    const wasFresh = freshFocusYearRef.current;
    freshFocusYearRef.current = false;

    if (wasFresh && inputType.startsWith('delete') && yyyy.length === 4) {
      setYyyy('');
      tryEmit(dd, mm, '');
      return;
    }

    let digits = raw.replace(/\D/g, '');
    if (wasFresh && yyyy.length === 4 && digits.length > 4) {
      digits = extractInsertedDigit(yyyy, digits);
    } else if (digits.length > 4) {
      digits = digits.slice(-4);
    }

    setYyyy(digits);
    tryEmit(dd, mm, digits);
  };

  const handleSegmentBlur = () => {
    justFocusedDayRef.current = false;
    freshFocusDayRef.current = false;
    justFocusedMonthRef.current = false;
    freshFocusMonthRef.current = false;
    justFocusedYearRef.current = false;
    freshFocusYearRef.current = false;
    const dPad = dd ? String(Math.max(1, Math.min(31, Number(dd)))).padStart(2, '0') : '';
    const mPad = mm ? String(Math.max(1, Math.min(12, Number(mm)))).padStart(2, '0') : '';
    if (dPad !== dd) setDd(dPad);
    if (mPad !== mm) setMm(mPad);
    tryEmit(dPad, mPad, yyyy);
  };

  return (
    <div
      role="group"
      aria-label={ariaLabel}
      onClick={(e) => {
        if (
          e.target !== ddRef.current &&
          e.target !== mmRef.current &&
          e.target !== yyyyRef.current &&
          !(e.target instanceof HTMLInputElement) &&
          !(e.target instanceof HTMLButtonElement) &&
          !(e.target instanceof SVGElement)
        ) {
          ddRef.current?.focus();
          ddRef.current?.select();
        }
      }}
      className={`auto-date-group relative inline-flex items-center justify-between gap-2 cursor-text min-w-0 max-w-full ${className}`}
    >
      <div className="inline-flex items-center gap-0.5 min-w-0">
        <input
          id={id}
          ref={ddRef}
          type="text"
          inputMode="numeric"
          required={required}
          placeholder="GG"
          aria-label={`${ariaLabel} - Giorno`}
          value={dd}
          onFocus={(e) => {
            justFocusedDayRef.current = true;
            freshFocusDayRef.current = true;
            e.currentTarget.select();
          }}
          onMouseUp={(e) => {
            if (justFocusedDayRef.current) {
              e.preventDefault();
              justFocusedDayRef.current = false;
            }
          }}
          onChange={(e) => {
            const nativeEvt = e.nativeEvent as InputEvent;
            handleDayChange(e.target.value, nativeEvt.inputType || '');
          }}
          onBlur={handleSegmentBlur}
          onKeyDown={(e) => {
            if (e.key === 'ArrowRight' || e.key === '/') {
              e.preventDefault();
              mmRef.current?.focus();
              mmRef.current?.select();
            }
          }}
          className="w-8 rounded px-0.5 bg-transparent focus:bg-[#E6A100]/15 text-center font-mono outline-none placeholder:opacity-40 tabular-nums"
        />
        <span className="font-mono opacity-50 select-none">/</span>
        <input
          ref={mmRef}
          type="text"
          inputMode="numeric"
          required={required}
          placeholder="MM"
          aria-label={`${ariaLabel} - Mese`}
          value={mm}
          onFocus={(e) => {
            justFocusedMonthRef.current = true;
            freshFocusMonthRef.current = true;
            e.currentTarget.select();
          }}
          onMouseUp={(e) => {
            if (justFocusedMonthRef.current) {
              e.preventDefault();
              justFocusedMonthRef.current = false;
            }
          }}
          onChange={(e) => {
            const nativeEvt = e.nativeEvent as InputEvent;
            handleMonthChange(e.target.value, nativeEvt.inputType || '');
          }}
          onBlur={handleSegmentBlur}
          onKeyDown={(e) => {
            if (e.key === 'ArrowRight' || e.key === '/') {
              e.preventDefault();
              yyyyRef.current?.focus();
              yyyyRef.current?.select();
            } else if (
              (e.key === 'Backspace' && mm.length === 0) ||
              e.key === 'ArrowLeft'
            ) {
              e.preventDefault();
              ddRef.current?.focus();
              ddRef.current?.select();
            }
          }}
          className="w-8 rounded px-0.5 bg-transparent focus:bg-[#E6A100]/15 text-center font-mono outline-none placeholder:opacity-40 tabular-nums"
        />
        <span className="font-mono opacity-50 select-none">/</span>
        <input
          ref={yyyyRef}
          type="text"
          inputMode="numeric"
          required={required}
          placeholder="AAAA"
          aria-label={`${ariaLabel} - Anno`}
          value={yyyy}
          onFocus={(e) => {
            justFocusedYearRef.current = true;
            freshFocusYearRef.current = true;
            e.currentTarget.select();
          }}
          onMouseUp={(e) => {
            if (justFocusedYearRef.current) {
              e.preventDefault();
              justFocusedYearRef.current = false;
            }
          }}
          onChange={(e) => {
            const nativeEvt = e.nativeEvent as InputEvent;
            handleYearChange(e.target.value, nativeEvt.inputType || '');
          }}
          onBlur={handleSegmentBlur}
          onKeyDown={(e) => {
            if (
              (e.key === 'Backspace' && yyyy.length === 0) ||
              e.key === 'ArrowLeft'
            ) {
              e.preventDefault();
              mmRef.current?.focus();
              mmRef.current?.select();
            }
          }}
          className="w-14 rounded px-0.5 bg-transparent focus:bg-[#E6A100]/15 text-center font-mono outline-none placeholder:opacity-40 tabular-nums"
        />
      </div>

      <div
        className="relative w-8 h-8 md:w-9 md:h-9 shrink-0 flex items-center justify-center rounded-lg opacity-85 hover:opacity-100 hover:bg-black/5 dark:hover:bg-white/10 transition-all"
        title="Scegli dal calendario"
      >
        <Calendar className="w-5 h-5 md:w-[25px] md:h-[25px] pointer-events-none" />
        <input
          type="date"
          aria-label="Scegli dal calendario"
          value={value}
          onClick={(e) => {
            const el = e.currentTarget as HTMLInputElement & { showPicker?: () => void };
            try {
              el.showPicker?.();
            } catch {
              // ignore iframe restriction; native picker indicator overlay handles direct click
            }
          }}
          onChange={(e) => onChange(e.target.value)}
          className="auto-date-native-overlay"
        />
      </div>
    </div>
  );
}
