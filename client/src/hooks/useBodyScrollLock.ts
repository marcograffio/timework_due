import { useEffect } from 'react';

let activeLockCount = 0;
let savedScrollY = 0;
let prevBodyStyle: {
  overflow: string;
  position: string;
  top: string;
  left: string;
  right: string;
  width: string;
} | null = null;
let prevHtmlOverflow = '';

function acquireScrollLock(): void {
  if (typeof window === 'undefined' || typeof document === 'undefined') return;
  if (activeLockCount === 0) {
    savedScrollY = window.scrollY || window.pageYOffset || 0;
    const { body, documentElement } = document;
    prevHtmlOverflow = documentElement.style.overflow;
    prevBodyStyle = {
      overflow: body.style.overflow,
      position: body.style.position,
      top: body.style.top,
      left: body.style.left,
      right: body.style.right,
      width: body.style.width,
    };
    documentElement.style.overflow = 'hidden';
    body.style.overflow = 'hidden';
    body.style.position = 'fixed';
    body.style.top = `-${savedScrollY}px`;
    body.style.left = '0';
    body.style.right = '0';
    body.style.width = '100%';
  }
  activeLockCount += 1;
}

function releaseScrollLock(): void {
  if (typeof window === 'undefined' || typeof document === 'undefined') return;
  if (activeLockCount <= 0) return;
  activeLockCount -= 1;
  if (activeLockCount === 0 && prevBodyStyle) {
    const { body, documentElement } = document;
    documentElement.style.overflow = prevHtmlOverflow;
    body.style.overflow = prevBodyStyle.overflow;
    body.style.position = prevBodyStyle.position;
    body.style.top = prevBodyStyle.top;
    body.style.left = prevBodyStyle.left;
    body.style.right = prevBodyStyle.right;
    body.style.width = prevBodyStyle.width;
    prevBodyStyle = null;
    window.scrollTo(0, savedScrollY);
  }
}

export function useBodyScrollLock(locked: boolean): void {
  useEffect(() => {
    if (!locked) return;
    acquireScrollLock();
    return () => {
      releaseScrollLock();
    };
  }, [locked]);
}
