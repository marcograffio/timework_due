import { useEffect, useState } from 'react';
import {
  Download,
  Share,
  X,
  Smartphone,
  Tablet,
  CheckCircle2,
  MoreVertical,
  Laptop,
  Copy,
  Check,
  Compass,
  Globe,
} from 'lucide-react';
import { useBodyScrollLock } from '../hooks/useBodyScrollLock';

interface BeforeInstallPromptEvent extends Event {
  prompt: () => Promise<void>;
  userChoice: Promise<{ outcome: 'accepted' | 'dismissed' }>;
}

type DeviceTab = 'ios' | 'android' | 'desktop';
type DesktopBrowserKey = 'safari' | 'chromium' | 'firefox';

interface DetectedEnv {
  deviceTab: DeviceTab;
  desktopBrowser: DesktopBrowserKey;
  browserLabel: string;
  osLabel: string;
}

function detectInitialEnv(): DetectedEnv {
  if (typeof navigator === 'undefined') {
    return {
      deviceTab: 'desktop',
      desktopBrowser: 'chromium',
      browserLabel: 'Browser Web',
      osLabel: 'Computer',
    };
  }

  const ua = navigator.userAgent || '';
  const platform = navigator.platform || '';

  const isIOS =
    /iPad|iPhone|iPod/.test(ua) ||
    (platform === 'MacIntel' && navigator.maxTouchPoints > 1);
  const isAndroid = /Android/i.test(ua);
  const isMac = /Mac/i.test(platform) && !isIOS;
  const isWindows = /Win/i.test(platform);

  const osLabel = isIOS
    ? /iPad/.test(ua) || (platform === 'MacIntel' && navigator.maxTouchPoints > 1)
      ? 'iPad'
      : 'iPhone'
    : isAndroid
      ? 'Android'
      : isMac
        ? 'Mac'
        : isWindows
          ? 'Windows'
          : 'Computer';

  let browserLabel = 'Browser Web';
  let desktopBrowser: DesktopBrowserKey = 'chromium';

  if (/Comet\//i.test(ua)) {
    browserLabel = 'Comet';
    desktopBrowser = 'chromium';
  } else if (/OPR\/|Opera|OPT\//i.test(ua)) {
    browserLabel = 'Opera';
    desktopBrowser = 'chromium';
  } else if (/Edg\/|EdgA\/|EdgiOS\//i.test(ua)) {
    browserLabel = 'Microsoft Edge';
    desktopBrowser = 'chromium';
  } else if (/SamsungBrowser\//i.test(ua)) {
    browserLabel = 'Samsung Internet';
    desktopBrowser = 'chromium';
  } else if (/Firefox\/|FxiOS\//i.test(ua)) {
    browserLabel = 'Firefox';
    desktopBrowser = 'firefox';
  } else if (/Chrome\/|CriOS\//i.test(ua)) {
    browserLabel = 'Chrome';
    desktopBrowser = 'chromium';
  } else if (/Safari\//i.test(ua)) {
    browserLabel = 'Safari';
    desktopBrowser = 'safari';
  }

  const deviceTab: DeviceTab = isIOS ? 'ios' : isAndroid ? 'android' : 'desktop';

  return {
    deviceTab,
    desktopBrowser,
    browserLabel,
    osLabel,
  };
}

interface PWAInstallButtonProps {
  variant?: 'compact' | 'card' | 'banner';
  className?: string;
  label?: string;
}

export function PWAInstallButton({
  variant = 'compact',
  className = '',
  label,
}: PWAInstallButtonProps) {
  const [deferredPrompt, setDeferredPrompt] =
    useState<BeforeInstallPromptEvent | null>(null);
  const [isInstalled, setIsInstalled] = useState(false);
  const [showModal, setShowModal] = useState(false);
  const [env, setEnv] = useState<DetectedEnv>(() => detectInitialEnv());
  const [activeTab, setActiveTab] = useState<DeviceTab>(() => detectInitialEnv().deviceTab);
  const [desktopBrowser, setDesktopBrowser] = useState<DesktopBrowserKey>(
    () => detectInitialEnv().desktopBrowser
  );
  const [copiedLink, setCopiedLink] = useState(false);

  useBodyScrollLock(showModal);

  useEffect(() => {
    if (typeof window !== 'undefined') {
      const isStandaloneMode =
        window.matchMedia('(display-mode: standalone)').matches ||
        (window.navigator as unknown as { standalone?: boolean }).standalone === true ||
        document.referrer.includes('android-app://');

      if (isStandaloneMode) {
        setIsInstalled(true);
        return;
      }

      const detected = detectInitialEnv();
      setEnv(detected);
      setActiveTab(detected.deviceTab);
      setDesktopBrowser(detected.desktopBrowser);

      // Brave exposes navigator.brave.isBrave() async
      const navWithBrave = navigator as Navigator & {
        brave?: { isBrave?: () => Promise<boolean> };
      };
      if (navWithBrave.brave?.isBrave) {
        navWithBrave.brave
          .isBrave()
          .then((isBrave) => {
            if (isBrave) {
              setEnv((prev) => ({
                ...prev,
                browserLabel: 'Brave',
                desktopBrowser: 'chromium',
              }));
            }
          })
          .catch(() => {});
      }
    }

    const onBeforeInstall = (e: Event) => {
      e.preventDefault();
      setDeferredPrompt(e as BeforeInstallPromptEvent);
    };

    const onAppInstalled = () => {
      setIsInstalled(true);
      setDeferredPrompt(null);
      setShowModal(false);
    };

    window.addEventListener('beforeinstallprompt', onBeforeInstall);
    window.addEventListener('appinstalled', onAppInstalled);

    return () => {
      window.removeEventListener('beforeinstallprompt', onBeforeInstall);
      window.removeEventListener('appinstalled', onAppInstalled);
    };
  }, []);

  if (isInstalled) return null;

  const triggerNativeInstall = async () => {
    if (!deferredPrompt) return false;
    try {
      await deferredPrompt.prompt();
      const { outcome } = await deferredPrompt.userChoice;
      if (outcome === 'accepted') {
        setDeferredPrompt(null);
        setIsInstalled(true);
        setShowModal(false);
        return true;
      }
    } catch {
      // Fallback to instructional modal
    }
    return false;
  };

  const handleInstallClick = async () => {
    if (deferredPrompt) {
      const accepted = await triggerNativeInstall();
      if (accepted) return;
    }
    setShowModal(true);
  };

  const handleCopyAppLink = async () => {
    if (typeof window === 'undefined') return;
    try {
      await navigator.clipboard.writeText(window.location.origin);
      setCopiedLink(true);
      window.setTimeout(() => setCopiedLink(false), 2500);
    } catch {
      // ignore clipboard restrictions
    }
  };

  const buttonText = label || (deferredPrompt ? 'Installa App' : 'Scarica / Installa App');

  return (
    <>
      {variant === 'compact' && (
        <button
          type="button"
          onClick={() => void handleInstallClick()}
          className={`min-h-[38px] sm:min-h-[40px] inline-flex items-center gap-1.5 px-2 sm:px-3 py-1.5 text-xs font-semibold text-[#2D251F] dark:text-[#F5F3EE] bg-[#E6A100]/20 dark:bg-[#E6A100]/25 border border-[#E6A100]/50 rounded-xl hover:bg-[#E6A100]/30 transition-colors whitespace-nowrap shrink-0 shadow-2xs ${className}`}
          title="Installa l'app direttamente su smartphone, tablet o computer"
          aria-label="Scarica o installa app"
        >
          <Download className="w-3.5 h-3.5 text-[#B57B00] dark:text-[#E6A100] shrink-0" />
          <span className="hidden min-[390px]:inline sm:hidden">
            {deferredPrompt ? 'Installa' : 'App'}
          </span>
          <span className="hidden sm:inline">{buttonText}</span>
        </button>
      )}

      {variant === 'banner' && (
        <div
          className={`bg-white dark:bg-[#1D1A17] border border-[#E4E2DD] dark:border-[#332D27] rounded-2xl p-3.5 sm:p-4 flex flex-col sm:flex-row items-stretch sm:items-center justify-between gap-3 shadow-xs ${className}`}
        >
          <div className="flex items-center gap-3 min-w-0">
            <img
              src="/apple-touch-icon.png"
              alt="Icona PresenzeQR"
              className="w-12 h-12 rounded-xl border border-[#E4E2DD] dark:border-[#332D27] shadow-2xs shrink-0 object-cover"
            />
            <div>
              <div className="flex items-center gap-2 flex-wrap">
                <h4 className="text-sm font-bold text-[#2D251F] dark:text-[#F5F3EE]">
                  Installa PresenzeQR sul tuo dispositivo
                </h4>
                <span className="text-[10px] font-semibold bg-[#2D251F]/10 dark:bg-white/10 text-[#2D251F] dark:text-[#F5F3EE] px-2 py-0.5 rounded-full">
                  Link Unico Universale
                </span>
              </div>
              <p className="text-xs text-[#6B635B] dark:text-[#B8B0A6]">
                Funziona su Safari, Chrome, Brave, Edge, Opera, Comet e Firefox (iOS, Android, Mac e PC).
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={() => void handleInstallClick()}
            className="w-full sm:w-auto min-h-[40px] inline-flex items-center justify-center gap-2 px-4 py-2 text-xs font-semibold text-white bg-[#2D251F] dark:bg-[#D63F34] hover:bg-[#1D1A17] dark:hover:bg-[#C23329] rounded-xl transition-colors shrink-0 shadow-2xs"
          >
            <Download className="w-4 h-4" />
            <span>Installa Ora</span>
          </button>
        </div>
      )}

      {variant === 'card' && (
        <div
          className={`bg-gradient-to-br from-white to-[#F7F7F5] dark:from-[#1D1A17] dark:to-[#171412] border border-[#E4E2DD] dark:border-[#332D27] rounded-2xl p-4 space-y-3 ${className}`}
        >
          <div className="flex items-center gap-3">
            <img
              src="/apple-touch-icon.png"
              alt="PresenzeQR"
              className="w-10 h-10 rounded-xl border border-[#E4E2DD] dark:border-[#332D27] shadow-2xs shrink-0"
            />
            <div>
              <p className="text-xs font-bold text-[#2D251F] dark:text-[#F5F3EE]">
                Icona e App sulla schermata Home
              </p>
              <p className="text-[11px] text-[#6B635B] dark:text-[#B8B0A6]">
                Accesso istantaneo a schermo intero su qualsiasi browser e dispositivo.
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={() => void handleInstallClick()}
            className="w-full min-h-[38px] inline-flex items-center justify-center gap-1.5 px-3 py-2 text-xs font-semibold text-[#2D251F] dark:text-[#F5F3EE] bg-[#E6A100]/20 hover:bg-[#E6A100]/30 border border-[#E6A100]/40 rounded-xl transition-colors"
          >
            <Download className="w-3.5 h-3.5 text-[#B57B00] dark:text-[#E6A100]" />
            <span>Come installare su smartphone, tablet o PC</span>
          </button>
        </div>
      )}

      {/* Multi-Platform & Multi-Browser Install Modal */}
      {showModal && (
        <div
          className="fixed inset-0 z-[70] bg-[#2D251F]/70 backdrop-blur-xs flex items-end sm:items-center justify-center p-3 sm:p-4 overscroll-contain animate-in fade-in duration-200"
          role="dialog"
          aria-modal="true"
        >
          <div className="bg-white dark:bg-[#1D1A17] border border-[#E4E2DD] dark:border-[#332D27] rounded-2xl max-w-lg w-full p-5 sm:p-6 space-y-4 shadow-2xl overflow-hidden max-h-[92dvh] flex flex-col">
            {/* Header with App Identity & Icon Preview */}
            <div className="flex items-start justify-between gap-3">
              <div className="flex items-center gap-3">
                <img
                  src="/apple-touch-icon.png"
                  alt="Icona PresenzeQR"
                  className="w-12 h-12 rounded-xl border border-[#E4E2DD] dark:border-[#332D27] shadow-xs shrink-0 object-cover"
                />
                <div>
                  <h3 className="text-base font-bold text-[#2D251F] dark:text-[#F5F3EE] flex items-center gap-2 flex-wrap">
                    <span>Installa PresenzeQR</span>
                    <span className="text-[10px] font-semibold bg-[#E6A100]/20 text-[#8F6000] dark:text-[#E6A100] px-2 py-0.5 rounded-md">
                      {env.browserLabel} • {env.osLabel}
                    </span>
                  </h3>
                  <p className="text-xs text-[#6B635B] dark:text-[#B8B0A6]">
                    Basta un solo link: si adatta automaticamente al tuo browser
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setShowModal(false)}
                className="p-1.5 text-[#6B635B] hover:text-[#2D251F] dark:hover:text-[#F5F3EE] rounded-lg transition-colors"
                aria-label="Chiudi finestra"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            {deferredPrompt && (
              <button
                type="button"
                onClick={() => void triggerNativeInstall()}
                className="w-full min-h-[42px] inline-flex items-center justify-center gap-2 px-4 py-2 text-xs font-bold text-white bg-emerald-600 hover:bg-emerald-700 rounded-xl transition-colors shadow-xs"
              >
                <Download className="w-4 h-4" />
                <span>Installa ora con 1 clic ({env.browserLabel})</span>
              </button>
            )}

            {/* Device Selector Tabs */}
            <div className="grid grid-cols-3 gap-1 bg-[#F2F1EE] dark:bg-[#26221E] p-1 rounded-xl text-[11px] sm:text-xs font-semibold">
              <button
                type="button"
                onClick={() => setActiveTab('ios')}
                className={`py-2 px-1 rounded-lg flex items-center justify-center gap-1 transition-all truncate ${
                  activeTab === 'ios'
                    ? 'bg-white dark:bg-[#1D1A17] text-[#2D251F] dark:text-[#F5F3EE] shadow-xs'
                    : 'text-[#6B635B] dark:text-[#B8B0A6]'
                }`}
              >
                <Smartphone className="w-3.5 h-3.5 shrink-0" />
                <span className="truncate">iPhone / iPad</span>
              </button>
              <button
                type="button"
                onClick={() => setActiveTab('android')}
                className={`py-2 px-1 rounded-lg flex items-center justify-center gap-1 transition-all truncate ${
                  activeTab === 'android'
                    ? 'bg-white dark:bg-[#1D1A17] text-[#2D251F] dark:text-[#F5F3EE] shadow-xs'
                    : 'text-[#6B635B] dark:text-[#B8B0A6]'
                }`}
              >
                <Tablet className="w-3.5 h-3.5 shrink-0" />
                <span className="truncate">Android</span>
              </button>
              <button
                type="button"
                onClick={() => setActiveTab('desktop')}
                className={`py-2 px-1 rounded-lg flex items-center justify-center gap-1 transition-all truncate ${
                  activeTab === 'desktop'
                    ? 'bg-white dark:bg-[#1D1A17] text-[#2D251F] dark:text-[#F5F3EE] shadow-xs'
                    : 'text-[#6B635B] dark:text-[#B8B0A6]'
                }`}
              >
                <Laptop className="w-3.5 h-3.5 shrink-0" />
                <span className="truncate">Mac / PC</span>
              </button>
            </div>

            {/* Tab Contents */}
            <div className="overflow-y-auto pr-1 space-y-4 flex-1">
              {activeTab === 'ios' && (
                <div className="space-y-3.5">
                  <div className="p-3 bg-[#E6A100]/10 border border-[#E6A100]/30 rounded-xl text-xs text-[#2D251F] dark:text-[#F5F3EE] flex items-start gap-2.5">
                    <Smartphone className="w-4 h-4 text-[#B57B00] dark:text-[#E6A100] shrink-0 mt-0.5" />
                    <p className="leading-relaxed">
                      Su <strong>iPhone</strong> e <strong>iPad</strong> funziona con <strong>Safari</strong> (consigliato) e con <strong>Chrome, Brave, Edge o Firefox</strong> aggiornati (iOS 16.4+):
                    </p>
                  </div>

                  <ol className="space-y-3 text-xs text-[#6B635B] dark:text-[#B8B0A6] leading-relaxed">
                    <li className="flex items-start gap-2.5">
                      <span className="w-5 h-5 rounded-full bg-[#2D251F]/10 dark:bg-white/10 text-[#2D251F] dark:text-[#F5F3EE] font-bold flex items-center justify-center text-[11px] shrink-0">
                        1
                      </span>
                      <span>
                        Tocca l’icona{' '}
                        <strong className="text-[#2D251F] dark:text-[#F5F3EE] inline-flex items-center gap-1 bg-[#F2F1EE] dark:bg-[#26221E] px-1.5 py-0.5 rounded">
                          <Share className="w-3 h-3" /> Condividi
                        </strong>{' '}
                        nella barra del tuo browser (in basso su iPhone o in alto a destra su iPad).
                      </span>
                    </li>
                    <li className="flex items-start gap-2.5">
                      <span className="w-5 h-5 rounded-full bg-[#2D251F]/10 dark:bg-white/10 text-[#2D251F] dark:text-[#F5F3EE] font-bold flex items-center justify-center text-[11px] shrink-0">
                        2
                      </span>
                      <span>
                        Scorri verso il basso e tocca{' '}
                        <strong className="text-[#2D251F] dark:text-[#F5F3EE]">
                          "Aggiungi alla schermata Home"
                        </strong>. (Se non la vedi, copia il link qui sotto e aprilo in <strong>Safari</strong>).
                      </span>
                    </li>
                    <li className="flex items-start gap-2.5">
                      <span className="w-5 h-5 rounded-full bg-[#2D251F]/10 dark:bg-white/10 text-[#2D251F] dark:text-[#F5F3EE] font-bold flex items-center justify-center text-[11px] shrink-0">
                        3
                      </span>
                      <span>
                        Tocca <strong className="text-[#2D251F] dark:text-[#F5F3EE]">"Aggiungi"</strong> in alto a destra. L'app comparirà con la sua <strong>icona arrotondata</strong> sulla Home.
                      </span>
                    </li>
                  </ol>
                </div>
              )}

              {activeTab === 'android' && (
                <div className="space-y-3.5">
                  <div className="p-3 bg-[#E6A100]/10 border border-[#E6A100]/30 rounded-xl text-xs text-[#2D251F] dark:text-[#F5F3EE] flex items-start gap-2.5">
                    <Tablet className="w-4 h-4 text-[#B57B00] dark:text-[#E6A100] shrink-0 mt-0.5" />
                    <p className="leading-relaxed">
                      Su <strong>smartphone e tablet Android</strong> funziona con <strong>Chrome, Samsung Internet, Brave, Edge, Opera e Firefox</strong>:
                    </p>
                  </div>

                  <ol className="space-y-3 text-xs text-[#6B635B] dark:text-[#B8B0A6] leading-relaxed">
                    <li className="flex items-start gap-2.5">
                      <span className="w-5 h-5 rounded-full bg-[#2D251F]/10 dark:bg-white/10 text-[#2D251F] dark:text-[#F5F3EE] font-bold flex items-center justify-center text-[11px] shrink-0">
                        1
                      </span>
                      <span>
                        Se hai aperto il link direttamente da WhatsApp o Email, tocca i{' '}
                        <strong className="text-[#2D251F] dark:text-[#F5F3EE] inline-flex items-center gap-0.5">
                          3 puntini <MoreVertical className="w-3 h-3 inline" />
                        </strong>{' '}
                        in alto e scegli <strong>"Apri nel browser"</strong> (Chrome, Brave, Samsung, ecc.).
                      </span>
                    </li>
                    <li className="flex items-start gap-2.5">
                      <span className="w-5 h-5 rounded-full bg-[#2D251F]/10 dark:bg-white/10 text-[#2D251F] dark:text-[#F5F3EE] font-bold flex items-center justify-center text-[11px] shrink-0">
                        2
                      </span>
                      <span>
                        Apri il menu del tuo browser (<strong>⋮</strong> o <strong>☰</strong> in alto o in basso a destra).
                      </span>
                    </li>
                    <li className="flex items-start gap-2.5">
                      <span className="w-5 h-5 rounded-full bg-[#2D251F]/10 dark:bg-white/10 text-[#2D251F] dark:text-[#F5F3EE] font-bold flex items-center justify-center text-[11px] shrink-0">
                        3
                      </span>
                      <span>
                        Tocca{' '}
                        <strong className="text-[#2D251F] dark:text-[#F5F3EE]">
                          "Installa applicazione"
                        </strong>{' '}
                        oppure{' '}
                        <strong className="text-[#2D251F] dark:text-[#F5F3EE]">
                          "Aggiungi a schermata Home"
                        </strong>{' '}
                        e conferma. L'app si installerà con la sua <strong>icona adattiva</strong>.
                      </span>
                    </li>
                  </ol>
                </div>
              )}

              {activeTab === 'desktop' && (
                <div className="space-y-3.5">
                  {/* Browser Sub-Tabs */}
                  <div className="flex flex-wrap gap-1.5">
                    <button
                      type="button"
                      onClick={() => setDesktopBrowser('safari')}
                      className={`px-2.5 py-1.5 rounded-lg text-[11px] font-semibold inline-flex items-center gap-1.5 border transition-colors ${
                        desktopBrowser === 'safari'
                          ? 'bg-[#2D251F] dark:bg-[#D63F34] text-white border-transparent'
                          : 'bg-[#F7F7F5] dark:bg-[#26221E] text-[#6B635B] dark:text-[#B8B0A6] border-[#E4E2DD] dark:border-[#332D27]'
                      }`}
                    >
                      <Compass className="w-3.5 h-3.5" />
                      <span>Safari (Mac)</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => setDesktopBrowser('chromium')}
                      className={`px-2.5 py-1.5 rounded-lg text-[11px] font-semibold inline-flex items-center gap-1.5 border transition-colors ${
                        desktopBrowser === 'chromium'
                          ? 'bg-[#2D251F] dark:bg-[#D63F34] text-white border-transparent'
                          : 'bg-[#F7F7F5] dark:bg-[#26221E] text-[#6B635B] dark:text-[#B8B0A6] border-[#E4E2DD] dark:border-[#332D27]'
                      }`}
                    >
                      <Globe className="w-3.5 h-3.5" />
                      <span>Chrome / Brave / Edge / Opera / Comet</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => setDesktopBrowser('firefox')}
                      className={`px-2.5 py-1.5 rounded-lg text-[11px] font-semibold inline-flex items-center gap-1.5 border transition-colors ${
                        desktopBrowser === 'firefox'
                          ? 'bg-[#2D251F] dark:bg-[#D63F34] text-white border-transparent'
                          : 'bg-[#F7F7F5] dark:bg-[#26221E] text-[#6B635B] dark:text-[#B8B0A6] border-[#E4E2DD] dark:border-[#332D27]'
                      }`}
                    >
                      <Globe className="w-3.5 h-3.5" />
                      <span>Firefox</span>
                    </button>
                  </div>

                  {desktopBrowser === 'safari' && (
                    <div className="space-y-3">
                      <div className="p-3 bg-[#E6A100]/10 border border-[#E6A100]/30 rounded-xl text-xs text-[#2D251F] dark:text-[#F5F3EE] flex items-start gap-2.5">
                        <Compass className="w-4 h-4 text-[#B57B00] dark:text-[#E6A100] shrink-0 mt-0.5" />
                        <p className="leading-relaxed">
                          Su <strong>Mac con Apple Safari</strong> (macOS Sonoma o successivo) puoi trasformare PresenzeQR in una vera App nel Dock:
                        </p>
                      </div>
                      <ol className="space-y-2.5 text-xs text-[#6B635B] dark:text-[#B8B0A6] leading-relaxed">
                        <li className="flex items-start gap-2.5">
                          <span className="w-5 h-5 rounded-full bg-[#2D251F]/10 dark:bg-white/10 text-[#2D251F] dark:text-[#F5F3EE] font-bold flex items-center justify-center text-[11px] shrink-0">
                            1
                          </span>
                          <span>
                            Nella barra dei menu in alto su Safari clicca su{' '}
                            <strong className="text-[#2D251F] dark:text-[#F5F3EE]">
                              File → Aggiungi al Dock…
                            </strong>{' '}
                            (oppure clicca sull'icona <Share className="w-3 h-3 inline" /> <strong>Condividi</strong> a destra della barra URL → <strong>Aggiungi al Dock</strong>).
                          </span>
                        </li>
                        <li className="flex items-start gap-2.5">
                          <span className="w-5 h-5 rounded-full bg-[#2D251F]/10 dark:bg-white/10 text-[#2D251F] dark:text-[#F5F3EE] font-bold flex items-center justify-center text-[11px] shrink-0">
                            2
                          </span>
                          <span>
                            Conferma il nome <strong className="text-[#2D251F] dark:text-[#F5F3EE]">PresenzeQR</strong> e clicca su <strong>Aggiungi</strong>.
                          </span>
                        </li>
                        <li className="flex items-start gap-2.5">
                          <span className="w-5 h-5 rounded-full bg-[#2D251F]/10 dark:bg-white/10 text-[#2D251F] dark:text-[#F5F3EE] font-bold flex items-center justify-center text-[11px] shrink-0">
                            3
                          </span>
                          <span>
                            Troverai l'icona di PresenzeQR direttamente nel <strong>Dock del Mac</strong> e in Launchpad/Applicazioni come app autonoma.
                          </span>
                        </li>
                      </ol>
                    </div>
                  )}

                  {desktopBrowser === 'chromium' && (
                    <div className="space-y-3">
                      <div className="p-3 bg-[#E6A100]/10 border border-[#E6A100]/30 rounded-xl text-xs text-[#2D251F] dark:text-[#F5F3EE] flex items-start gap-2.5">
                        <Laptop className="w-4 h-4 text-[#B57B00] dark:text-[#E6A100] shrink-0 mt-0.5" />
                        <p className="leading-relaxed">
                          <strong>Chrome, Brave, Microsoft Edge, Opera e Comet</strong> condividono lo stesso motore:
                        </p>
                      </div>
                      <ol className="space-y-2.5 text-xs text-[#6B635B] dark:text-[#B8B0A6] leading-relaxed">
                        <li className="flex items-start gap-2.5">
                          <span className="w-5 h-5 rounded-full bg-[#2D251F]/10 dark:bg-white/10 text-[#2D251F] dark:text-[#F5F3EE] font-bold flex items-center justify-center text-[11px] shrink-0">
                            1
                          </span>
                          <span>
                            Guarda a destra nella barra dell'indirizzo URL: clicca sull'icona di installazione (piccolo monitor con freccia o simbolo <strong>+</strong>).
                          </span>
                        </li>
                        <li className="flex items-start gap-2.5">
                          <span className="w-5 h-5 rounded-full bg-[#2D251F]/10 dark:bg-white/10 text-[#2D251F] dark:text-[#F5F3EE] font-bold flex items-center justify-center text-[11px] shrink-0">
                            2
                          </span>
                          <span>
                            Oppure apri il menu in alto a destra (<strong>⋮</strong> o <strong>☰</strong>):
                            <br />• <strong>Chrome / Brave / Comet</strong>: <em>Trasmetti, salva e condividi</em> (o <em>Altri strumenti</em>) → <strong>Installa PresenzeQR / Crea scorciatoia come app</strong>.
                            <br />• <strong>Edge</strong>: <em>App</em> → <strong>Installa questo sito come app</strong>.
                            <br />• <strong>Opera</strong>: icona <strong>Installa app</strong> nella barra indirizzi o menu → <em>Installa</em>.
                          </span>
                        </li>
                        <li className="flex items-start gap-2.5">
                          <span className="w-5 h-5 rounded-full bg-[#2D251F]/10 dark:bg-white/10 text-[#2D251F] dark:text-[#F5F3EE] font-bold flex items-center justify-center text-[11px] shrink-0">
                            3
                          </span>
                          <span>
                            L'app si aprirà in una finestra dedicata e creerà la scorciatoia con icona sul Desktop / Dock.
                          </span>
                        </li>
                      </ol>
                    </div>
                  )}

                  {desktopBrowser === 'firefox' && (
                    <div className="space-y-3">
                      <div className="p-3 bg-[#E6A100]/10 border border-[#E6A100]/30 rounded-xl text-xs text-[#2D251F] dark:text-[#F5F3EE] flex items-start gap-2.5">
                        <Globe className="w-4 h-4 text-[#B57B00] dark:text-[#E6A100] shrink-0 mt-0.5" />
                        <p className="leading-relaxed">
                          <strong>Mozilla Firefox</strong> su computer funziona al 100% con l'app nel browser, ma non crea finestre app autonome sul Desktop:
                        </p>
                      </div>
                      <ol className="space-y-2.5 text-xs text-[#6B635B] dark:text-[#B8B0A6] leading-relaxed">
                        <li className="flex items-start gap-2.5">
                          <span className="w-5 h-5 rounded-full bg-[#2D251F]/10 dark:bg-white/10 text-[#2D251F] dark:text-[#F5F3EE] font-bold flex items-center justify-center text-[11px] shrink-0">
                            1
                          </span>
                          <span>
                            Premi <strong>Cmd + D</strong> (Mac) o <strong>Ctrl + D</strong> (Windows) per salvarla subito tra i Preferiti, oppure trascina l'icona del lucchetto della barra URL sul Desktop per creare il collegamento diretto.
                          </span>
                        </li>
                        <li className="flex items-start gap-2.5">
                          <span className="w-5 h-5 rounded-full bg-[#2D251F]/10 dark:bg-white/10 text-[#2D251F] dark:text-[#F5F3EE] font-bold flex items-center justify-center text-[11px] shrink-0">
                            2
                          </span>
                          <span>
                            Se desideri invece l'app installata a schermo intero nel Dock/Desktop, copia lo stesso identico link qui sotto e aprilo con <strong>Safari (Mac), Chrome, Brave, Edge, Opera o Comet</strong>.
                          </span>
                        </li>
                      </ol>
                    </div>
                  )}
                </div>
              )}

              {/* Quick Benefits */}
              <div className="pt-2 border-t border-[#EFEFED] dark:border-[#332D27] grid grid-cols-1 sm:grid-cols-2 gap-2 text-[11px] text-[#6B635B] dark:text-[#B8B0A6]">
                <div className="flex items-center gap-1.5">
                  <CheckCircle2 className="w-3.5 h-3.5 text-emerald-600 dark:text-emerald-400 shrink-0" />
                  <span>Un solo link universale</span>
                </div>
                <div className="flex items-center gap-1.5">
                  <CheckCircle2 className="w-3.5 h-3.5 text-emerald-600 dark:text-emerald-400 shrink-0" />
                  <span>Icona app su Home / Dock</span>
                </div>
                <div className="flex items-center gap-1.5">
                  <CheckCircle2 className="w-3.5 h-3.5 text-emerald-600 dark:text-emerald-400 shrink-0" />
                  <span>Nessun download Store</span>
                </div>
                <div className="flex items-center gap-1.5">
                  <CheckCircle2 className="w-3.5 h-3.5 text-emerald-600 dark:text-emerald-400 shrink-0" />
                  <span>Aggiornamenti automatici</span>
                </div>
              </div>
            </div>

            {/* Bottom Actions: Copy universal link + Close */}
            <div className="pt-2 border-t border-[#EFEFED] dark:border-[#332D27] flex flex-col sm:flex-row items-stretch sm:items-center gap-2">
              <button
                type="button"
                onClick={() => void handleCopyAppLink()}
                className="sm:w-auto min-h-[42px] px-3.5 py-2 text-xs font-semibold text-[#2D251F] dark:text-[#F5F3EE] bg-[#F2F1EE] dark:bg-[#26221E] hover:bg-[#E4E2DD] dark:hover:bg-[#332D27] rounded-xl transition-colors inline-flex items-center justify-center gap-1.5 shrink-0"
                title="Copia l'indirizzo unico per aprirlo in un altro browser o inviarlo ai dipendenti"
              >
                {copiedLink ? (
                  <Check className="w-3.5 h-3.5 text-emerald-600 dark:text-emerald-400" />
                ) : (
                  <Copy className="w-3.5 h-3.5" />
                )}
                <span>{copiedLink ? 'Link copiato!' : 'Copia link unico'}</span>
              </button>
              <button
                type="button"
                onClick={() => setShowModal(false)}
                className="flex-1 min-h-[42px] px-4 py-2 text-xs font-semibold text-white bg-[#2D251F] dark:bg-[#D63F34] hover:bg-[#1D1A17] dark:hover:bg-[#C23329] rounded-xl transition-colors text-center"
              >
                Ho capito
              </button>
            </div>
          </div>
        </div>
      )}
    </>
  );
}
