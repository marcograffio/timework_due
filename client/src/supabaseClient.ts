import { createClient } from '@supabase/supabase-js';

const rawUrl = (import.meta.env.VITE_SUPABASE_URL || '').trim();
const rawKey = (import.meta.env.VITE_SUPABASE_ANON_KEY || '').trim();

export const isSupabaseConfigured = Boolean(rawUrl && rawKey);

if (!isSupabaseConfigured) {
  console.warn(
    '⚠️ Credenziali client Supabase mancanti in import.meta.env. Configura VITE_SUPABASE_URL e VITE_SUPABASE_ANON_KEY nelle variabili d’ambiente del deployment.'
  );
}

const safeUrl = rawUrl || 'https://placeholder.supabase.co';
const safeKey = rawKey || 'placeholder-anon-key';

export const supabase = createClient(safeUrl, safeKey, {
  auth: {
    persistSession: isSupabaseConfigured,
    autoRefreshToken: isSupabaseConfigured,
  },
});

