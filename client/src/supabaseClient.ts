import { createClient } from '@supabase/supabase-js';

const DEFAULT_SUPABASE_URL = 'https://ciuchziepwddufvlinqx.supabase.co';
const DEFAULT_SUPABASE_ANON_KEY =
  'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6ImNpdWNoemllcHdkZHVmdmxpbnF4Iiwicm9sZSI6ImFub24iLCJpYXQiOjE3OTY4MzI3MjksImV4cCI6MjExMjQwODcyOX0.-SgeTM0cWsJR-QGT46NcNoxux-0DgQM8TVSUMyhi9p4';

const rawUrl = (import.meta.env.VITE_SUPABASE_URL || DEFAULT_SUPABASE_URL).trim();
const rawKey = (import.meta.env.VITE_SUPABASE_ANON_KEY || DEFAULT_SUPABASE_ANON_KEY).trim();

export const isSupabaseConfigured = Boolean(rawUrl && rawKey);

export const supabase = createClient(rawUrl, rawKey, {
  auth: {
    persistSession: true,
    autoRefreshToken: true,
  },
});


