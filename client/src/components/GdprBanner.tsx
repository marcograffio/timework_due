import { useState, useEffect } from 'react';
import { supabase } from '../supabaseClient';
import type { GdprConsentRecord } from '../../../shared/types';

export function GdprBanner() {
  const [showBanner, setShowBanner] = useState(false);
  const [analytics, setAnalytics] = useState(false);
  const [marketing, setMarketing] = useState(false);

  useEffect(() => {
    const consent = localStorage.getItem('timeworkdue_gdpr_consent');
    if (!consent) {
      setShowBanner(true);
    }
  }, []);

  const handleSave = async (all: boolean) => {
    const record: GdprConsentRecord = {
      userId: null,
      necessaryCookies: true,
      analyticsCookies: all ? true : analytics,
      marketingCookies: all ? true : marketing,
      updatedAt: new Date().toISOString(),
      policyVersion: 'v1.0',
    };

    localStorage.setItem('timeworkdue_gdpr_consent', JSON.stringify(record));
    setShowBanner(false);

    try {
      const { data: { user } } = await supabase.auth.getUser();
      if (user) {
        await supabase.from('gdpr_consents').upsert({
          user_id: user.id,
          necessary_cookies: true,
          analytics_cookies: record.analyticsCookies,
          marketing_cookies: record.marketingCookies,
          policy_version: record.policyVersion,
          updated_at: record.updatedAt,
        });
      }
    } catch {
      // Silenziato se utente non loggato
    }
  };

  if (!showBanner) return null;

  return (
    <div className="fixed inset-x-0 bottom-0 z-50 bg-[#2D251F]/95 dark:bg-[#1D1A17]/95 backdrop-blur-md border-t border-[#332D27] p-4 sm:p-6 text-[#F5F3EE] shadow-2xl">
      <div className="max-w-4xl mx-auto flex flex-col md:flex-row items-center justify-between gap-4">
        <div className="space-y-1 text-xs sm:text-sm text-[#B8B0A6]">
          <h4 className="font-bold text-[#F5F3EE] text-sm sm:text-base">Informativa sulla Privacy e Cookie</h4>
          <p>
            Utilizziamo cookie tecnici necessari per il funzionamento della piattaforma e, previo tuo consenso, cookie di analisi per migliorare l’esperienza. Puoi gestire le preferenze in qualsiasi momento.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2.5 shrink-0">
          <button
            type="button"
            onClick={() => handleSave(false)}
            className="px-4 py-2 text-xs font-semibold bg-[#26221E] hover:bg-[#332D27] border border-[#332D27] rounded-lg text-[#F5F3EE] transition-colors"
          >
            Solo Necessari
          </button>
          <button
            type="button"
            onClick={() => handleSave(true)}
            className="px-5 py-2 text-xs font-semibold bg-[#D63F34] hover:bg-[#BC3329] rounded-lg text-white transition-colors shadow-xs"
          >
            Accetta Tutti
          </button>
        </div>
      </div>
    </div>
  );
}
