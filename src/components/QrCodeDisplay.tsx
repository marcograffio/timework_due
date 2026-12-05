import { useEffect, useState } from 'react';
import jsPDF from 'jspdf';
import QRCode from 'qrcode';
import { Download, FileCode2, Image as ImageIcon, Printer } from 'lucide-react';
import type { QrTheme, Terminal } from '../types';

export function buildTerminalQrPayload(terminal: Terminal): string {
  return `PRESENZA_QR:${terminal.id}:${terminal.qrSecret}`;
}

interface QrThemePalette {
  bg: string;
  surface: string;
  ink: string;
  muted: string;
  primary: string;
  accent: string;
  border: string;
  inkRgb: [number, number, number];
  primaryRgb: [number, number, number];
  accentRgb: [number, number, number];
  bgRgb: [number, number, number];
}

export const QR_THEME_PALETTES: Record<QrTheme, QrThemePalette> = {
  bauhaus: {
    bg: '#F7F7F5',
    surface: '#FFFFFF',
    ink: '#2D251F',
    muted: '#6B635B',
    primary: '#D63F34',
    accent: '#E6A100',
    border: '#E4E2DD',
    inkRgb: [45, 37, 31],
    primaryRgb: [214, 63, 52],
    accentRgb: [230, 161, 0],
    bgRgb: [247, 247, 245],
  },
  classic: {
    bg: '#F8FAFC',
    surface: '#FFFFFF',
    ink: '#0F172A',
    muted: '#475569',
    primary: '#1D4ED8',
    accent: '#0F172A',
    border: '#CBD5E1',
    inkRgb: [15, 23, 42],
    primaryRgb: [29, 78, 216],
    accentRgb: [15, 23, 42],
    bgRgb: [248, 250, 252],
  },
  emerald: {
    bg: '#F4F9F6',
    surface: '#FFFFFF',
    ink: '#064E3B',
    muted: '#3F6256',
    primary: '#047857',
    accent: '#D97706',
    border: '#C6DFD4',
    inkRgb: [6, 78, 59],
    primaryRgb: [4, 120, 87],
    accentRgb: [217, 119, 6],
    bgRgb: [244, 249, 246],
  },
};

const SAFE_LOGO_DATA_URL_RE =
  /^data:image\/(png|jpeg|webp);base64,[A-Za-z0-9+/=]+$/;

function sanitizeLogoDataUrl(url?: string): string {
  if (!url || !SAFE_LOGO_DATA_URL_RE.test(url)) return '';
  return url;
}

function loadImage(src: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error('Errore caricamento logo'));
    img.src = src;
  });
}

function drawRoundedRect(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  r: number
) {
  const radius = Math.min(r, w / 2, h / 2);
  ctx.beginPath();
  ctx.moveTo(x + radius, y);
  ctx.lineTo(x + w - radius, y);
  ctx.quadraticCurveTo(x + w, y, x + w, y + radius);
  ctx.lineTo(x + w, y + h - radius);
  ctx.quadraticCurveTo(x + w, y + h, x + w - radius, y + h);
  ctx.lineTo(x + radius, y + h);
  ctx.quadraticCurveTo(x, y + h, x, y + h - radius);
  ctx.lineTo(x, y + radius);
  ctx.quadraticCurveTo(x, y, x + radius, y);
  ctx.closePath();
}

function drawImageContained(
  ctx: CanvasRenderingContext2D,
  img: HTMLImageElement,
  boxX: number,
  boxY: number,
  boxW: number,
  boxH: number
) {
  const scale = Math.min(boxW / Math.max(1, img.width), boxH / Math.max(1, img.height));
  const w = img.width * scale;
  const h = img.height * scale;
  const x = boxX + (boxW - w) / 2;
  const y = boxY + (boxH - h) / 2;
  ctx.drawImage(img, x, y, w, h);
}

function wrapTextLines(
  ctx: CanvasRenderingContext2D,
  text: string,
  maxWidth: number
): string[] {
  const words = text.trim().split(/\s+/).filter(Boolean);
  if (words.length === 0) return [];
  const lines: string[] = [];
  let current = words[0];
  for (let i = 1; i < words.length; i++) {
    const candidate = `${current} ${words[i]}`;
    if (ctx.measureText(candidate).width <= maxWidth) {
      current = candidate;
    } else {
      lines.push(current);
      current = words[i];
    }
  }
  lines.push(current);
  return lines;
}

function escapeXml(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

async function generateHdQrDataUrl(params: {
  payload: string;
  resolution: number;
  darkColor: string;
  logoDataUrl?: string;
  centerLogo?: boolean;
  bottomCodeLabel?: string;
}): Promise<string> {
  const qrCanvas = document.createElement('canvas');
  await QRCode.toCanvas(qrCanvas, params.payload, {
    width: params.resolution,
    margin: 4,
    errorCorrectionLevel: 'H',
    color: {
      dark: params.darkColor,
      light: '#ffffff',
    },
  });

  const safeLogo = sanitizeLogoDataUrl(params.logoDataUrl);
  if (params.centerLogo && safeLogo) {
    try {
      const img = await loadImage(safeLogo);
      const ctx = qrCanvas.getContext('2d');
      if (ctx) {
        const boxSize = Math.round(params.resolution * 0.15);
        const pad = Math.round(boxSize * 0.16);
        const boxX = Math.round((params.resolution - boxSize) / 2);
        const boxY = Math.round((params.resolution - boxSize) / 2);

        ctx.save();
        drawRoundedRect(ctx, boxX, boxY, boxSize, boxSize, Math.round(boxSize * 0.22));
        ctx.fillStyle = '#FFFFFF';
        ctx.fill();
        ctx.lineWidth = Math.max(2, Math.round(params.resolution * 0.0025));
        ctx.strokeStyle = '#E4E2DD';
        ctx.stroke();

        drawRoundedRect(
          ctx,
          boxX + pad,
          boxY + pad,
          boxSize - pad * 2,
          boxSize - pad * 2,
          Math.round(boxSize * 0.14)
        );
        ctx.clip();
        drawImageContained(
          ctx,
          img,
          boxX + pad,
          boxY + pad,
          boxSize - pad * 2,
          boxSize - pad * 2
        );
        ctx.restore();
      }
    } catch {
      // Fallback cleanly to QR without center image
    }
  }

  const label = params.bottomCodeLabel?.trim();
  if (!label) {
    return qrCanvas.toDataURL('image/png');
  }

  const bandHeight = Math.round(params.resolution * 0.13);
  const outCanvas = document.createElement('canvas');
  outCanvas.width = params.resolution;
  outCanvas.height = params.resolution + bandHeight;
  const outCtx = outCanvas.getContext('2d');
  if (!outCtx) {
    return qrCanvas.toDataURL('image/png');
  }

  outCtx.fillStyle = '#FFFFFF';
  outCtx.fillRect(0, 0, outCanvas.width, outCanvas.height);
  outCtx.drawImage(qrCanvas, 0, 0);

  const fontSize = Math.max(18, Math.round(params.resolution * 0.036));
  outCtx.fillStyle = params.darkColor;
  outCtx.font = `700 ${fontSize}px ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace`;
  outCtx.textAlign = 'center';
  outCtx.textBaseline = 'middle';
  outCtx.fillText(label, outCanvas.width / 2, params.resolution + bandHeight * 0.36);

  return outCanvas.toDataURL('image/png');
}

interface QrCodeDisplayProps {
  terminal: Terminal;
  companyName: string;
  logoDataUrl?: string;
  tagline?: string;
  theme?: QrTheme;
  centerLogo?: boolean;
  size?: number;
  showActions?: boolean;
  onTogglePrintCode?: (terminal: Terminal, nextPrintCodeUnderQr: boolean) => void | Promise<void>;
}

export function QrCodeDisplay({
  terminal,
  companyName,
  logoDataUrl,
  tagline,
  theme = 'bauhaus',
  centerLogo = true,
  size = 188,
  showActions = true,
  onTogglePrintCode,
}: QrCodeDisplayProps) {
  const [previewUrl, setPreviewUrl] = useState<string>('');
  const [exporting, setExporting] = useState<string | null>(null);
  const [includeCodeUnderQr, setIncludeCodeUnderQr] = useState<boolean>(
    Boolean(terminal.printCodeUnderQr)
  );

  useEffect(() => {
    setIncludeCodeUnderQr(Boolean(terminal.printCodeUnderQr));
  }, [terminal.id, terminal.printCodeUnderQr]);

  const payload = buildTerminalQrPayload(terminal);
  const palette = QR_THEME_PALETTES[theme] ?? QR_THEME_PALETTES.bauhaus;
  const safeLogo = sanitizeLogoDataUrl(logoDataUrl);
  const cleanCompany = (companyName || 'Azienda').trim();
  const cleanTagline = (
    tagline || 'Unico QR per tutti i dipendenti · Entrata e Uscita automatiche'
  ).trim();
  const slug =
    terminal.name
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '_')
      .replace(/^_|_$/g, '') || 'terminale';
  const terminalCodeText = `Codice terminale: ${terminal.qrSecret}`;

  useEffect(() => {
    let active = true;
    generateHdQrDataUrl({
      payload,
      resolution: 768,
      darkColor: palette.ink,
      logoDataUrl: safeLogo,
      centerLogo,
    })
      .then((url) => {
        if (active) setPreviewUrl(url);
      })
      .catch((err) => {
        console.error('Errore generazione QR:', err);
      });
    return () => {
      active = false;
    };
  }, [payload, palette.ink, safeLogo, centerLogo]);

  const handlePrintCodeCheckboxChange = (checked: boolean) => {
    setIncludeCodeUnderQr(checked);
    if (onTogglePrintCode) {
      void onTogglePrintCode(terminal, checked);
    }
  };

  const triggerDownload = (href: string, filename: string) => {
    const link = document.createElement('a');
    link.href = href;
    link.download = filename;
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
  };

  const handleDownloadHdQrPng = async () => {
    setExporting('qr_png');
    try {
      const hdUrl = await generateHdQrDataUrl({
        payload,
        resolution: 2048,
        darkColor: palette.ink,
        logoDataUrl: safeLogo,
        centerLogo,
        bottomCodeLabel: includeCodeUnderQr ? terminalCodeText : undefined,
      });
      triggerDownload(hdUrl, `qr_hd_2048px_${slug}.png`);
    } finally {
      setExporting(null);
    }
  };

  const handleDownloadSvg = async () => {
    setExporting('svg');
    try {
      let svgStr = await QRCode.toString(payload, {
        type: 'svg',
        width: 1024,
        margin: 4,
        errorCorrectionLevel: 'H',
        color: {
          dark: palette.ink,
          light: '#ffffff',
        },
      });

      const viewBoxMatch = svgStr.match(/viewBox="0 0 (\d+) (\d+)"/);
      const vbW = viewBoxMatch ? Number(viewBoxMatch[1]) : 41;
      const vbH = viewBoxMatch ? Number(viewBoxMatch[2]) : 41;

      if (centerLogo && safeLogo) {
        const box = vbW * 0.15;
        const pos = (vbW - box) / 2;
        const pad = box * 0.16;
        const overlay = `<g><rect x="${pos.toFixed(2)}" y="${pos.toFixed(2)}" width="${box.toFixed(2)}" height="${box.toFixed(2)}" rx="${(box * 0.2).toFixed(2)}" fill="#FFFFFF" stroke="#E4E2DD" stroke-width="${(vbW * 0.004).toFixed(2)}" /><image href="${safeLogo}" x="${(pos + pad).toFixed(2)}" y="${(pos + pad).toFixed(2)}" width="${(box - pad * 2).toFixed(2)}" height="${(box - pad * 2).toFixed(2)}" preserveAspectRatio="xMidYMid meet" /></g>`;
        svgStr = svgStr.replace('</svg>', `${overlay}</svg>`);
      }

      if (includeCodeUnderQr) {
        const extraH = Math.max(6, Math.round(vbH * 0.14));
        const newVbH = vbH + extraH;
        svgStr = svgStr.replace(
          /viewBox="0 0 \d+ \d+"/,
          `viewBox="0 0 ${vbW} ${newVbH}"`
        );
        const fontSize = Math.max(1.4, vbW * 0.044);
        const codeOverlay = `<rect x="0" y="${vbH}" width="${vbW}" height="${extraH}" fill="#FFFFFF" /><text x="${(vbW / 2).toFixed(2)}" y="${(vbH + extraH * 0.45).toFixed(2)}" text-anchor="middle" dominant-baseline="middle" font-family="ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace" font-weight="700" font-size="${fontSize.toFixed(2)}" fill="${palette.ink}">${escapeXml(terminalCodeText)}</text>`;
        svgStr = svgStr.replace('</svg>', `${codeOverlay}</svg>`);
      }

      const blob = new Blob([svgStr], { type: 'image/svg+xml;charset=utf-8' });
      const url = URL.createObjectURL(blob);
      triggerDownload(url, `qr_vettoriale_${slug}.svg`);
      setTimeout(() => URL.revokeObjectURL(url), 1000);
    } finally {
      setExporting(null);
    }
  };

  const handleDownloadPosterPng = async () => {
    setExporting('poster_png');
    try {
      const W = 2400;
      const H = 3200;
      const canvas = document.createElement('canvas');
      canvas.width = W;
      canvas.height = H;
      const ctx = canvas.getContext('2d');
      if (!ctx) return;

      // Gallery paper background
      ctx.fillStyle = palette.bg;
      ctx.fillRect(0, 0, W, H);

      // Outer white card surface
      const cardX = 110;
      const cardY = 110;
      const cardW = W - 220;
      const cardH = H - 220;

      drawRoundedRect(ctx, cardX, cardY, cardW, cardH, 64);
      ctx.fillStyle = palette.surface;
      ctx.fill();
      ctx.lineWidth = 6;
      ctx.strokeStyle = palette.border;
      ctx.stroke();

      // Bauhaus geometric corner art (top-right inside card)
      ctx.save();
      drawRoundedRect(ctx, cardX, cardY, cardW, cardH, 64);
      ctx.clip();

      // Top-right geometric cluster
      ctx.fillStyle = palette.accent;
      ctx.fillRect(W - 410, cardY, 300, 190);
      ctx.fillStyle = palette.primary;
      ctx.beginPath();
      ctx.moveTo(W - 410, cardY);
      ctx.arc(W - 410, cardY, 190, 0, Math.PI / 2);
      ctx.closePath();
      ctx.fill();
      ctx.fillStyle = palette.ink;
      ctx.beginPath();
      ctx.arc(W - 210, cardY + 190, 95, 0, Math.PI * 2);
      ctx.fill();

      // Bottom-left geometric accent strip
      ctx.fillStyle = palette.ink;
      ctx.fillRect(cardX, H - 150, cardW, 40);
      ctx.fillStyle = palette.primary;
      ctx.fillRect(cardX, H - 150, 460, 40);
      ctx.fillStyle = palette.accent;
      ctx.fillRect(cardX + 460, H - 150, 260, 40);
      ctx.restore();

      // Company logo + name header
      let cursorY = 230;
      if (safeLogo) {
        try {
          const logoImg = await loadImage(safeLogo);
          const logoBoxW = 420;
          const logoBoxH = 210;
          drawImageContained(
            ctx,
            logoImg,
            (W - logoBoxW) / 2,
            cursorY,
            logoBoxW,
            logoBoxH
          );
          cursorY += logoBoxH + 46;
        } catch {
          // ignore logo error
        }
      } else {
        // Minimal Bauhaus emblem when no logo uploaded
        const markSize = 112;
        const mx = (W - markSize) / 2;
        ctx.fillStyle = palette.ink;
        drawRoundedRect(ctx, mx, cursorY, markSize, markSize, 26);
        ctx.fill();
        ctx.fillStyle = palette.accent;
        ctx.beginPath();
        ctx.arc(mx + markSize * 0.34, cursorY + markSize * 0.36, 18, 0, Math.PI * 2);
        ctx.fill();
        ctx.fillStyle = palette.primary;
        ctx.beginPath();
        ctx.arc(mx + markSize * 0.68, cursorY + markSize * 0.66, 20, 0, Math.PI * 2);
        ctx.fill();
        cursorY += markSize + 44;
      }

      ctx.textAlign = 'center';
      ctx.fillStyle = palette.ink;
      ctx.font = 'bold 74px Inter, system-ui, -apple-system, sans-serif';
      const companyLines = wrapTextLines(ctx, cleanCompany, cardW - 260);
      for (const line of companyLines.slice(0, 2)) {
        ctx.fillText(line, W / 2, cursorY);
        cursorY += 84;
      }

      // Unified badge pill
      cursorY += 12;
      const badgeText = 'UNICO QR AZIENDALE · ENTRATA & USCITA';
      ctx.font = 'bold 34px Inter, system-ui, -apple-system, sans-serif';
      const badgeW = Math.min(cardW - 220, ctx.measureText(badgeText).width + 110);
      drawRoundedRect(ctx, (W - badgeW) / 2, cursorY, badgeW, 74, 37);
      ctx.fillStyle = palette.ink;
      ctx.fill();
      ctx.fillStyle = '#FFFFFF';
      ctx.fillText(badgeText, W / 2, cursorY + 49);
      cursorY += 134;

      // Terminal name + location
      ctx.fillStyle = palette.ink;
      ctx.font = 'bold 62px Inter, system-ui, -apple-system, sans-serif';
      ctx.fillText(terminal.name, W / 2, cursorY);
      cursorY += 56;

      ctx.fillStyle = palette.muted;
      ctx.font = '500 38px Inter, system-ui, -apple-system, sans-serif';
      ctx.fillText(terminal.location, W / 2, cursorY);
      cursorY += 64;

      // High-definition QR Code centered in crisp white container
      const hdQrUrl = await generateHdQrDataUrl({
        payload,
        resolution: 1600,
        darkColor: palette.ink,
        logoDataUrl: safeLogo,
        centerLogo,
      });
      const qrImg = await loadImage(hdQrUrl);
      const qrBox = 1240;
      const qrX = (W - qrBox) / 2;
      const qrY = cursorY;

      drawRoundedRect(ctx, qrX - 36, qrY - 36, qrBox + 72, qrBox + 72, 48);
      ctx.fillStyle = '#FFFFFF';
      ctx.fill();
      ctx.lineWidth = 6;
      ctx.strokeStyle = palette.ink;
      ctx.stroke();

      ctx.drawImage(qrImg, qrX, qrY, qrBox, qrBox);
      cursorY = qrY + qrBox + 98;

      if (includeCodeUnderQr) {
        ctx.font = 'bold 42px ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace';
        const codePillW = Math.min(cardW - 240, ctx.measureText(terminalCodeText).width + 110);
        drawRoundedRect(ctx, (W - codePillW) / 2, cursorY - 26, codePillW, 78, 22);
        ctx.fillStyle = palette.bg;
        ctx.fill();
        ctx.lineWidth = 3;
        ctx.strokeStyle = palette.border;
        ctx.stroke();

        ctx.fillStyle = palette.ink;
        ctx.fillText(terminalCodeText, W / 2, cursorY + 28);
        cursorY += 116;
      }

      // Tagline & instructions
      ctx.fillStyle = palette.ink;
      ctx.font = 'bold 42px Inter, system-ui, -apple-system, sans-serif';
      const tagLines = wrapTextLines(ctx, cleanTagline, cardW - 240);
      for (const line of tagLines.slice(0, 2)) {
        ctx.fillText(line, W / 2, cursorY);
        cursorY += 54;
      }

      cursorY += 16;
      ctx.fillStyle = palette.muted;
      ctx.font = '500 34px Inter, system-ui, -apple-system, sans-serif';
      ctx.fillText(
        'Apri PresenzeQR sul telefono e inquadra il codice: il verso (Entrata/Uscita) è automatico.',
        W / 2,
        cursorY
      );

      // Footer note (only GPS info when enabled; never exposes terminal code unless flagged)
      if (terminal.geoEnabled) {
        ctx.fillStyle = palette.muted;
        ctx.font = '600 30px Inter, system-ui, -apple-system, sans-serif';
        ctx.fillText(
          `Controllo GPS attivo · Raggio sede ${terminal.radiusMeters ?? 100} m`,
          W / 2,
          H - 205
        );
      }

      triggerDownload(
        canvas.toDataURL('image/png'),
        `cartello_hd_${slug}.png`
      );
    } finally {
      setExporting(null);
    }
  };

  const handleDownloadPosterPDF = async () => {
    setExporting('pdf');
    try {
      const hdQrUrl = await generateHdQrDataUrl({
        payload,
        resolution: 2048,
        darkColor: palette.ink,
        logoDataUrl: safeLogo,
        centerLogo,
      });

      const pdf = new jsPDF({ orientation: 'portrait', unit: 'mm', format: 'a4' });

      // Background sheet
      pdf.setFillColor(...palette.bgRgb);
      pdf.rect(0, 0, 210, 297, 'F');

      // Card container
      pdf.setFillColor(255, 255, 255);
      pdf.setDrawColor(...palette.inkRgb);
      pdf.setLineWidth(0.7);
      pdf.roundedRect(14, 14, 182, 269, 6, 6, 'FD');

      // Top geometric accents
      pdf.setFillColor(...palette.accentRgb);
      pdf.rect(166, 14, 30, 16, 'F');
      pdf.setFillColor(...palette.primaryRgb);
      pdf.rect(146, 14, 20, 16, 'F');

      // Bottom color bar
      pdf.setFillColor(...palette.primaryRgb);
      pdf.rect(14, 278, 56, 5, 'F');
      pdf.setFillColor(...palette.accentRgb);
      pdf.rect(70, 278, 36, 5, 'F');
      pdf.setFillColor(...palette.inkRgb);
      pdf.rect(106, 278, 90, 5, 'F');

      let y = 32;
      if (safeLogo) {
        try {
          const logoImg = await loadImage(safeLogo);
          const maxW = 46;
          const maxH = 24;
          const ratio = Math.min(
            maxW / Math.max(1, logoImg.width),
            maxH / Math.max(1, logoImg.height)
          );
          const lw = logoImg.width * ratio;
          const lh = logoImg.height * ratio;
          const fmt = safeLogo.startsWith('data:image/jpeg')
            ? 'JPEG'
            : safeLogo.startsWith('data:image/webp')
              ? 'WEBP'
              : 'PNG';
          pdf.addImage(safeLogo, fmt, 105 - lw / 2, 22, lw, lh);
          y = 22 + lh + 10;
        } catch {
          y = 36;
        }
      }

      pdf.setFont('helvetica', 'bold');
      pdf.setFontSize(19);
      pdf.setTextColor(...palette.inkRgb);
      pdf.text(cleanCompany, 105, y, { align: 'center' });
      y += 9;

      // Badge pill
      pdf.setFillColor(...palette.inkRgb);
      pdf.roundedRect(52, y - 5, 106, 8, 4, 4, 'F');
      pdf.setFontSize(8.5);
      pdf.setTextColor(255, 255, 255);
      pdf.text('UNICO QR AZIENDALE · ENTRATA & USCITA', 105, y + 0.5, {
        align: 'center',
      });
      y += 14;

      pdf.setFontSize(17);
      pdf.setTextColor(...palette.inkRgb);
      pdf.text(terminal.name, 105, y, { align: 'center' });
      y += 7;

      pdf.setFont('helvetica', 'normal');
      pdf.setFontSize(11);
      pdf.setTextColor(107, 99, 91);
      pdf.text(terminal.location, 105, y, { align: 'center' });
      y += 9;

      // QR frame + 2048px QR image
      const qrSizeMm = 112;
      const qrX = 105 - qrSizeMm / 2;
      pdf.setFillColor(255, 255, 255);
      pdf.setDrawColor(...palette.inkRgb);
      pdf.setLineWidth(0.6);
      pdf.roundedRect(qrX - 4, y - 4, qrSizeMm + 8, qrSizeMm + 8, 4, 4, 'FD');
      pdf.addImage(hdQrUrl, 'PNG', qrX, y, qrSizeMm, qrSizeMm);
      y += qrSizeMm + 11;

      if (includeCodeUnderQr) {
        pdf.setFillColor(...palette.bgRgb);
        pdf.setDrawColor(210, 206, 198);
        pdf.setLineWidth(0.35);
        pdf.roundedRect(46, y - 4.5, 118, 9.5, 2.5, 2.5, 'FD');
        pdf.setFont('courier', 'bold');
        pdf.setFontSize(10.5);
        pdf.setTextColor(...palette.inkRgb);
        pdf.text(terminalCodeText, 105, y + 1.8, { align: 'center' });
        y += 13;
      } else {
        y += 4;
      }

      pdf.setFont('helvetica', 'bold');
      pdf.setFontSize(11);
      pdf.setTextColor(...palette.inkRgb);
      const wrappedTag = pdf.splitTextToSize(cleanTagline, 150) as string[];
      pdf.text(wrappedTag, 105, y, { align: 'center' });
      y += wrappedTag.length * 5.5 + 3;

      pdf.setFont('helvetica', 'normal');
      pdf.setFontSize(9.5);
      pdf.setTextColor(107, 99, 91);
      pdf.text(
        "Apri l'app PresenzeQR e inquadra il codice: Entrata e Uscita vengono alternate in automatico.",
        105,
        y,
        { align: 'center' }
      );

      if (terminal.geoEnabled) {
        pdf.setFont('helvetica', 'normal');
        pdf.setFontSize(8.5);
        pdf.setTextColor(107, 99, 91);
        pdf.text(
          `Controllo GPS attivo · Raggio sede ${terminal.radiusMeters ?? 100} m`,
          105,
          271,
          { align: 'center' }
        );
      }

      pdf.save(`cartello_a4_hd_${slug}.pdf`);
    } finally {
      setExporting(null);
    }
  };

  return (
    <div className="flex flex-col items-center gap-3 w-full">
      {/* Mini poster preview card */}
      <div
        className="w-full rounded-2xl border p-4 flex flex-col items-center gap-2.5 text-center transition-colors"
        style={{
          backgroundColor: palette.bg,
          borderColor: palette.border,
        }}
      >
        <div className="flex items-center justify-center gap-2 max-w-full">
          {safeLogo && (
            <img
              src={safeLogo}
              alt={`Logo ${cleanCompany}`}
              className="h-6 w-auto max-w-[72px] object-contain rounded"
            />
          )}
          <span
            className="text-xs font-bold truncate"
            style={{ color: palette.ink }}
          >
            {cleanCompany}
          </span>
        </div>

        <span
          className="text-[10px] font-bold tracking-wider uppercase px-2.5 py-0.5 rounded-full text-white"
          style={{ backgroundColor: palette.primary }}
        >
          Unico QR · Entrata & Uscita
        </span>

        {previewUrl ? (
          <img
            src={previewUrl}
            alt={`QR Code HD ${terminal.name}`}
            style={{ width: size, height: size, borderColor: palette.ink }}
            className="rounded-xl border-2 bg-white p-1.5 shadow-xs"
          />
        ) : (
          <div
            style={{ width: size, height: size }}
            className="rounded-xl border border-[#E4E2DD] bg-[#ECECE9]"
          />
        )}

        {includeCodeUnderQr && (
          <div
            className="px-2.5 py-1 rounded-lg border font-mono text-[11px] font-bold tracking-wide"
            style={{
              backgroundColor: palette.surface,
              borderColor: palette.border,
              color: palette.ink,
            }}
          >
            {terminalCodeText}
          </div>
        )}

        <p
          className="text-[11px] leading-snug max-w-[230px]"
          style={{ color: palette.muted }}
        >
          {cleanTagline}
        </p>
      </div>

      {showActions && (
        <>
          <label className="w-full flex items-center justify-between gap-2 px-3 py-2 rounded-xl border border-slate-200 dark:border-[#332D27] bg-slate-50 dark:bg-[#26221E] text-xs text-slate-700 dark:text-[#F5F3EE] cursor-pointer select-none">
            <span className="flex items-center gap-2 min-w-0">
              <input
                type="checkbox"
                checked={includeCodeUnderQr}
                onChange={(e) => handlePrintCodeCheckboxChange(e.target.checked)}
                className="rounded border-slate-300 text-slate-900 dark:text-[#D63F34] focus:ring-slate-900 shrink-0"
              />
              <span className="font-medium truncate">
                Stampa codice terminale sotto il QR
              </span>
            </span>
            <span className="font-mono text-[11px] text-slate-500 dark:text-[#B8B0A6] shrink-0">
              {terminal.qrSecret}
            </span>
          </label>

          <div className="grid grid-cols-2 gap-2 w-full">
            <button
              type="button"
              onClick={() => void handleDownloadHdQrPng()}
              disabled={!previewUrl || Boolean(exporting)}
              className="inline-flex items-center justify-center gap-1.5 px-2.5 py-2 text-xs font-semibold text-[#2D251F] bg-white border border-[#E4E2DD] rounded-xl hover:bg-[#F7F7F5] disabled:opacity-50 transition-colors whitespace-nowrap"
            >
              <Download className="w-3.5 h-3.5 shrink-0" />
              {exporting === 'qr_png' ? 'Genero...' : 'QR HD (2048px)'}
            </button>
            <button
              type="button"
              onClick={() => void handleDownloadSvg()}
              disabled={!previewUrl || Boolean(exporting)}
              className="inline-flex items-center justify-center gap-1.5 px-2.5 py-2 text-xs font-semibold text-[#2D251F] bg-white border border-[#E4E2DD] rounded-xl hover:bg-[#F7F7F5] disabled:opacity-50 transition-colors whitespace-nowrap"
            >
              <FileCode2 className="w-3.5 h-3.5 shrink-0" />
              {exporting === 'svg' ? 'Genero...' : 'Vettoriale SVG'}
            </button>
            <button
              type="button"
              onClick={() => void handleDownloadPosterPng()}
              disabled={!previewUrl || Boolean(exporting)}
              className="inline-flex items-center justify-center gap-1.5 px-2.5 py-2 text-xs font-semibold text-[#2D251F] bg-[#E6A100]/25 border border-[#E6A100]/50 rounded-xl hover:bg-[#E6A100]/35 disabled:opacity-50 transition-colors whitespace-nowrap"
            >
              <ImageIcon className="w-3.5 h-3.5 shrink-0" />
              {exporting === 'poster_png' ? 'Genero...' : 'Cartello HD PNG'}
            </button>
            <button
              type="button"
              onClick={() => void handleDownloadPosterPDF()}
              disabled={!previewUrl || Boolean(exporting)}
              className="inline-flex items-center justify-center gap-1.5 px-2.5 py-2 text-xs font-semibold text-white bg-[#2D251F] rounded-xl hover:bg-[#1F1915] disabled:opacity-50 transition-colors whitespace-nowrap"
            >
              <Printer className="w-3.5 h-3.5 shrink-0" />
              {exporting === 'pdf' ? 'Genero...' : 'Cartello PDF A4'}
            </button>
          </div>
        </>
      )}
    </div>
  );
}
