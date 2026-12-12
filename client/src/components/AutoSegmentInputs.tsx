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
    } else if (digits.length > 2) {
      digits = digits.slice(-2);
    }

    if (!digits) {
      setHh('');
      emit('', mm);
      return;
    }
    // Single digit 3..9 can only represent 03..09 in 24h format -> pad & jump immediately
    if (digits.length === 1 && Number(digits) >= 3) {
      const padded = `0${digits}`;
      setHh(padded);
      emit(padded, mm);
      mmRef.current?.focus();
      mmRef.current?.select();
      return;
    }
    if (digits.length === 2) {
      const clamped = String(Math.min(23, Number(digits))).padStart(2, '0');
      setHh(clamped);
      emit(clamped, mm);
      mmRef.current?.focus();
      mmRef.current?.select();
      return;
    }
    setHh(digits);
    emit(digits, mm);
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
    } else if (digits.length > 2) {
      digits = digits.slice(-2);
    }

    if (!digits) {
      setMm('');
      emit(hh, '');
      return;
    }
    if (digits.length === 1 && Number(digits) >= 6) {
      const padded = `0${digits}`;
      setMm(padded);
      emit(hh || '00', padded);
      return;
    }
    if (digits.length === 2) {
      const clamped = String(Math.min(59, Number(digits))).padStart(2, '0');
      setMm(clamped);
      emit(hh || '00', clamped);
      return;
    }
    setMm(digits);
    emit(hh || '00', digits);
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
      className={`inline-flex items-center justify-center gap-1 cursor-text ${className}`}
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
        className="w-8 bg-transparent text-center font-mono outline-none placeholder:opacity-40 tabular-nums"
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
        className="w-8 bg-transparent text-center font-mono outline-none placeholder:opacity-40 tabular-nums"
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
 * Segmented date input [GG / MM / AAAA] that automatically advances from
 * day -> month -> year when digits are typed, plus an optional calendar icon picker.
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
  const nativePickerRef = useRef<HTMLInputElement>(null);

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
    if (nextD.length === 2 && nextM.length === 2 && nextY.length === 4) {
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

  const handleDayChange = (raw: string) => {
    const digits = raw.replace(/\D/g, '').slice(0, 2);
    if (!digits) {
      setDd('');
      tryEmit('', mm, yyyy);
      return;
    }
    if (digits.length === 1 && Number(digits) >= 4) {
      const padded = `0${digits}`;
      setDd(padded);
      tryEmit(padded, mm, yyyy);
      mmRef.current?.focus();
      mmRef.current?.select();
      return;
    }
    if (digits.length === 2) {
      const clamped = String(Math.max(1, Math.min(31, Number(digits)))).padStart(
        2,
        '0'
      );
      setDd(clamped);
      tryEmit(clamped, mm, yyyy);
      mmRef.current?.focus();
      mmRef.current?.select();
      return;
    }
    setDd(digits);
    tryEmit(digits, mm, yyyy);
  };

  const handleMonthChange = (raw: string) => {
    const digits = raw.replace(/\D/g, '').slice(0, 2);
    if (!digits) {
      setMm('');
      tryEmit(dd, '', yyyy);
      return;
    }
    if (digits.length === 1 && Number(digits) >= 2) {
      const padded = `0${digits}`;
      setMm(padded);
      tryEmit(dd, padded, yyyy);
      yyyyRef.current?.focus();
      yyyyRef.current?.select();
      return;
    }
    if (digits.length === 2) {
      const clamped = String(Math.max(1, Math.min(12, Number(digits)))).padStart(
        2,
        '0'
      );
      setMm(clamped);
      tryEmit(dd, clamped, yyyy);
      yyyyRef.current?.focus();
      yyyyRef.current?.select();
      return;
    }
    setMm(digits);
    tryEmit(dd, digits, yyyy);
  };

  const handleYearChange = (raw: string) => {
    const digits = raw.replace(/\D/g, '').slice(0, 4);
    setYyyy(digits);
    tryEmit(dd, mm, digits);
  };

  const handleSegmentBlur = () => {
    const dPad = dd ? String(Math.max(1, Math.min(31, Number(dd)))).padStart(2, '0') : '';
    const mPad = mm ? String(Math.max(1, Math.min(12, Number(mm)))).padStart(2, '0') : '';
    if (dPad !== dd) setDd(dPad);
    if (mPad !== mm) setMm(mPad);
    tryEmit(dPad, mPad, yyyy);
  };

  const openCalendar = () => {
    const el = nativePickerRef.current as
      | (HTMLInputElement & { showPicker?: () => void })
      | null;
    if (el) {
      try {
        el.showPicker?.();
      } catch {
        el.focus();
      }
    }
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
          !(e.target instanceof HTMLButtonElement) &&
          !(e.target instanceof SVGElement)
        ) {
          ddRef.current?.focus();
          ddRef.current?.select();
        }
      }}
      className={`relative inline-flex items-center justify-between gap-1 cursor-text ${className}`}
    >
      <div className="inline-flex items-center gap-0.5">
        <input
          id={id}
          ref={ddRef}
          type="text"
          inputMode="numeric"
          maxLength={2}
          required={required}
          placeholder="GG"
          aria-label={`${ariaLabel} - Giorno`}
          value={dd}
          onFocus={(e) => e.currentTarget.select()}
          onChange={(e) => handleDayChange(e.target.value)}
          onBlur={handleSegmentBlur}
          onKeyDown={(e) => {
            if (e.key === 'ArrowRight' || e.key === '/') {
              e.preventDefault();
              mmRef.current?.focus();
              mmRef.current?.select();
            }
          }}
          className="w-7 bg-transparent text-center font-mono outline-none placeholder:opacity-40 tabular-nums"
        />
        <span className="font-mono opacity-50 select-none">/</span>
        <input
          ref={mmRef}
          type="text"
          inputMode="numeric"
          maxLength={2}
          required={required}
          placeholder="MM"
          aria-label={`${ariaLabel} - Mese`}
          value={mm}
          onFocus={(e) => e.currentTarget.select()}
          onChange={(e) => handleMonthChange(e.target.value)}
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
          className="w-7 bg-transparent text-center font-mono outline-none placeholder:opacity-40 tabular-nums"
        />
        <span className="font-mono opacity-50 select-none">/</span>
        <input
          ref={yyyyRef}
          type="text"
          inputMode="numeric"
          maxLength={4}
          required={required}
          placeholder="AAAA"
          aria-label={`${ariaLabel} - Anno`}
          value={yyyy}
          onFocus={(e) => e.currentTarget.select()}
          onChange={(e) => handleYearChange(e.target.value)}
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
          className="w-11 bg-transparent text-center font-mono outline-none placeholder:opacity-40 tabular-nums"
        />
      </div>

      <div className="relative shrink-0 flex items-center">
        <button
          type="button"
          onClick={openCalendar}
          aria-label="Scegli dal calendario"
          title="Scegli dal calendario"
          className="p-1 rounded opacity-60 hover:opacity-100 transition-opacity"
        >
          <Calendar className="w-3.5 h-3.5" />
        </button>
        <input
          ref={nativePickerRef}
          type="date"
          tabIndex={-1}
          aria-hidden="true"
          value={value}
          onChange={(e) => onChange(e.target.value)}
          className="sr-only"
        />
      </div>
    </div>
  );
}
