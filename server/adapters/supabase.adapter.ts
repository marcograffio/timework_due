import { createClient } from '@supabase/supabase-js';
import type { UserProfile, GdprConsentRecord, AuditLogEntry } from '../../shared/types.ts';
import type {
  BootstrapSuperadminCommand,
  LinkEmployeeHistoryOutcome,
  PersistencePort,
  ProvisionEmployeeCommand,
  ProvisionEmployeeOutcome,
} from '../core/ports.ts';

const supabaseUrl = process.env.VITE_SUPABASE_URL || process.env.SUPABASE_URL || '';
const supabaseServiceKey = process.env.SUPABASE_SERVICE_ROLE_KEY || process.env.VITE_SUPABASE_ANON_KEY || '';

if (!supabaseUrl || !supabaseServiceKey) {
  console.warn('⚠️ Attenzione: Credenziali Supabase non trovate nelle variabili d’ambiente.');
}

export const supabaseAdmin = createClient(supabaseUrl, supabaseServiceKey, {
  auth: {
    persistSession: false,
    autoRefreshToken: false,
  },
});

export async function fetchUserProfile(userId: string): Promise<UserProfile | null> {
  const { data, error } = await supabaseAdmin
    .from('profiles')
    .select('*')
    .eq('id', userId)
    .single();

  if (error || !data) return null;

  return {
    id: String(data.id),
    email: String(data.email),
    displayName: String(data.display_name || ''),
    role: data.role as UserProfile['role'],
    companyId: data.company_id ? String(data.company_id) : null,
    isSuspended: Boolean(data.is_suspended),
    createdAt: String(data.created_at),
  };
}

export async function saveGdprConsent(consent: GdprConsentRecord): Promise<boolean> {
  if (!consent.userId) return false;

  const { data: existing } = await supabaseAdmin
    .from('gdpr_consents')
    .select('id')
    .eq('user_id', consent.userId)
    .limit(1)
    .maybeSingle();

  if (existing && typeof existing.id === 'string') {
    const { error } = await supabaseAdmin
      .from('gdpr_consents')
      .update({
        necessary_cookies: consent.necessaryCookies,
        analytics_cookies: consent.analyticsCookies,
        marketing_cookies: consent.marketingCookies,
        policy_version: consent.policyVersion,
        updated_at: consent.updatedAt,
      })
      .eq('id', existing.id);
    return !error;
  }

  const { error } = await supabaseAdmin.from('gdpr_consents').insert({
    user_id: consent.userId,
    necessary_cookies: consent.necessaryCookies,
    analytics_cookies: consent.analyticsCookies,
    marketing_cookies: consent.marketingCookies,
    policy_version: consent.policyVersion,
    updated_at: consent.updatedAt,
  });

  return !error;
}

export async function recordAuditLogServer(entry: Omit<AuditLogEntry, 'id'>): Promise<void> {
  await supabaseAdmin.from('audit_logs').insert({
    timestamp: entry.timestamp,
    actor_id: entry.actorId,
    actor_role: entry.actorRole,
    action: entry.action,
    severity: entry.severity,
    resource: entry.resource,
    details: entry.details,
    company_id: entry.companyId ?? null,
  });
}

export async function verifyBearerUserServer(bearerToken: string): Promise<{
  readonly uid: string;
  readonly email: string;
  readonly role: UserProfile['role'];
  readonly companyId: string | null;
} | null> {
  const { data, error } = await supabaseAdmin.auth.getUser(bearerToken);
  if (error || !data?.user) return null;
  const user = data.user;
  const email = (user.email || '').trim().toLowerCase();
  const profile = await fetchUserProfile(user.id);
  const role: UserProfile['role'] = profile
    ? profile.role
    : BOOTSTRAP_SUPERADMIN_EMAILS.has(email)
      ? 'SUPERADMIN'
      : 'USER';

  return {
    uid: user.id,
    email,
    role,
    companyId: profile?.companyId ?? null,
  };
}

const BOOTSTRAP_SUPERADMIN_EMAILS = new Set([
  'marcomadison@gmail.com',
  'marco.madison@gmail.com',
  'marcocanullo@gmail.com',
]);

export interface ProvisionEmployeeInput {
  readonly bearerToken: string;
  readonly email: string;
  readonly tempPassword: string;
  readonly displayName: string;
  readonly companyId?: string;
}

export type ProvisionEmployeeResult =
  | { readonly status: 'created'; readonly uid: string; readonly verificationEmailSent: boolean }
  | { readonly status: 'already_exists'; readonly uid?: string };

export async function provisionEmployeeAccountServer(
  input: ProvisionEmployeeInput
): Promise<ProvisionEmployeeResult> {
  if (!process.env.SUPABASE_SERVICE_ROLE_KEY) {
    throw new Error(
      'SUPABASE_SERVICE_ROLE_KEY non configurata sul server: impossibile creare automaticamente l’account dipendente.'
    );
  }

  const { data: callerData, error: callerErr } = await supabaseAdmin.auth.getUser(
    input.bearerToken
  );
  if (callerErr || !callerData?.user) {
    throw new Error('Sessione amministratore non valida o scaduta.');
  }

  const callerUser = callerData.user;
  const callerEmail = (callerUser.email || '').trim().toLowerCase();
  const isBootstrap = BOOTSTRAP_SUPERADMIN_EMAILS.has(callerEmail);

  let isAuthorized = isBootstrap;
  if (!isAuthorized) {
    const callerProfile = await fetchUserProfile(callerUser.id);
    if (callerProfile && !callerProfile.isSuspended) {
      if (callerProfile.role === 'SUPERADMIN') {
        isAuthorized = true;
      } else if (
        callerProfile.role === 'ADMIN' &&
        (!input.companyId || !callerProfile.companyId || callerProfile.companyId === input.companyId)
      ) {
        isAuthorized = true;
      }
    }
  }

  if (!isAuthorized && callerEmail) {
    const compQuery = supabaseAdmin
      .from('companies')
      .select('id, admin_email')
      .eq('admin_email', callerEmail);
    const { data: compRows } = input.companyId
      ? await compQuery.eq('id', input.companyId)
      : await compQuery;
    if (Array.isArray(compRows) && compRows.length > 0) {
      isAuthorized = true;
    }
  }

  if (!isAuthorized) {
    throw new Error('Permessi insufficienti per creare nuovi account dipendente.');
  }

  const cleanEmail = input.email.trim().toLowerCase();
  const cleanName = input.displayName.trim().slice(0, 120) || cleanEmail;
  const cleanCompanyId =
    input.companyId && input.companyId !== 'main' ? input.companyId.trim() : null;

  const { data: createdData, error: createErr } = await supabaseAdmin.auth.admin.createUser({
    email: cleanEmail,
    password: input.tempPassword,
    email_confirm: true,
    user_metadata: {
      display_name: cleanName,
      role: 'USER',
      ...(cleanCompanyId ? { company_id: cleanCompanyId } : {}),
    },
  });

  if (createErr) {
    const lowerMsg = createErr.message.toLowerCase();
    if (
      lowerMsg.includes('already been registered') ||
      lowerMsg.includes('already exists') ||
      lowerMsg.includes('already registered')
    ) {
      const { data: existingProfile } = await supabaseAdmin
        .from('profiles')
        .select('id')
        .eq('email', cleanEmail)
        .maybeSingle();
      return {
        status: 'already_exists',
        uid: existingProfile?.id ? String(existingProfile.id) : undefined,
      };
    }
    throw new Error(createErr.message || 'Errore creazione account su Supabase Auth.');
  }

  const createdUser = createdData?.user;
  if (!createdUser) {
    throw new Error('Supabase Auth non ha restituito l’utente creato.');
  }

  await supabaseAdmin
    .from('profiles')
    .upsert({
      id: createdUser.id,
      email: cleanEmail,
      display_name: cleanName,
      role: 'USER',
      company_id: cleanCompanyId,
      is_suspended: false,
    })
    .then(() => undefined, () => undefined);

  await recordAuditLogServer({
    timestamp: new Date().toISOString(),
    actorId: callerUser.id,
    actorRole: isBootstrap ? 'SUPERADMIN' : 'ADMIN',
    action: 'EMPLOYEE_AUTH_PROVISIONED',
    severity: 'INFO',
    resource: `auth/users/${createdUser.id}`,
    details: `Account dipendente creato da amministrazione`,
    companyId: cleanCompanyId,
  }).catch(() => {});

  return {
    status: 'created',
    uid: createdUser.id,
    verificationEmailSent: false,
  };
}

export interface BootstrapSuperadminInput {
  readonly email: string;
  readonly password: string;
}

export async function bootstrapSuperadminAccountServer(
  input: BootstrapSuperadminInput
): Promise<{ readonly status: 'created'; readonly uid: string }> {
  if (!process.env.SUPABASE_SERVICE_ROLE_KEY) {
    throw new Error(
      'SUPABASE_SERVICE_ROLE_KEY non configurata sul server: impossibile attivare il Superadmin iniziale.'
    );
  }

  const cleanEmail = input.email.trim().toLowerCase();
  if (!BOOTSTRAP_SUPERADMIN_EMAILS.has(cleanEmail)) {
    throw new Error('Indirizzo email non autorizzato per l’attivazione Superadmin Master.');
  }

  const { data: createdData, error: createErr } = await supabaseAdmin.auth.admin.createUser({
    email: cleanEmail,
    password: input.password,
    email_confirm: true,
    user_metadata: {
      display_name: 'Superadmin Master',
      role: 'SUPERADMIN',
    },
  });

  if (createErr) {
    const lowerMsg = createErr.message.toLowerCase();
    if (
      lowerMsg.includes('already been registered') ||
      lowerMsg.includes('already exists') ||
      lowerMsg.includes('already registered')
    ) {
      throw new Error(
        'Questo account Superadmin esiste già su Supabase. Torna su "Accedi" ed entra con Email e Password (oppure usa "Password dimenticata?").'
      );
    }
    throw new Error(createErr.message || 'Errore creazione account Superadmin su Supabase.');
  }

  const createdUser = createdData?.user;
  if (!createdUser) {
    throw new Error('Supabase Auth non ha restituito l’utente Superadmin creato.');
  }

  await supabaseAdmin
    .from('profiles')
    .upsert({
      id: createdUser.id,
      email: cleanEmail,
      display_name: 'Superadmin Master',
      role: 'SUPERADMIN',
      company_id: null,
      is_suspended: false,
    })
    .then(() => undefined, () => undefined);

  await recordAuditLogServer({
    timestamp: new Date().toISOString(),
    actorId: createdUser.id,
    actorRole: 'SUPERADMIN',
    action: 'SUPERADMIN_BOOTSTRAPPED',
    severity: 'INFO',
    resource: `auth/users/${createdUser.id}`,
    details: 'Primo accesso Superadmin Master attivato su Supabase Auth',
    companyId: null,
  }).catch(() => {});

  return {
    status: 'created',
    uid: createdUser.id,
  };
}

export interface LinkEmployeeHistoryResult {
  readonly linkedEmployees: number;
  readonly linkedLogs: number;
  readonly linkedLeaves: number;
}

export async function linkEmployeeHistoryServer(
  bearerToken: string
): Promise<LinkEmployeeHistoryResult> {
  if (!process.env.SUPABASE_SERVICE_ROLE_KEY) {
    return { linkedEmployees: 0, linkedLogs: 0, linkedLeaves: 0 };
  }

  const { data: callerData, error: callerErr } = await supabaseAdmin.auth.getUser(bearerToken);
  if (callerErr || !callerData?.user) {
    throw new Error('Sessione utente non valida o scaduta.');
  }

  const callerUser = callerData.user;
  const cleanEmail = (callerUser.email || '').trim().toLowerCase();
  const isVerified = Boolean(callerUser.email_confirmed_at || callerUser.confirmed_at);
  if (!cleanEmail || !isVerified) {
    throw new Error('Email utente non confermata.');
  }

  const [{ data: byUidRows }, { data: byEmailRows }] = await Promise.all([
    supabaseAdmin.from('employees').select('id, uid, status, company_id').eq('uid', callerUser.id),
    supabaseAdmin.from('employees').select('id, uid, status, company_id').ilike('email', cleanEmail),
  ]);

  const matchedMap = new Map<
    string,
    { id: string; uid: string | null; status: string | null; company_id: string | null }
  >();
  for (const row of [...(byUidRows ?? []), ...(byEmailRows ?? [])] as Array<{
    id: string;
    uid: string | null;
    status: string | null;
    company_id: string | null;
  }>) {
    matchedMap.set(String(row.id), {
      id: String(row.id),
      uid: row.uid ? String(row.uid) : null,
      status: row.status ? String(row.status) : null,
      company_id: row.company_id ? String(row.company_id) : null,
    });
  }

  const matchedEmployees = Array.from(matchedMap.values());
  if (matchedEmployees.length === 0) {
    return { linkedEmployees: 0, linkedLogs: 0, linkedLeaves: 0 };
  }

  const employeeIds = matchedEmployees.map((e) => e.id);
  let linkedEmployees = 0;

  for (const emp of matchedEmployees) {
    const needsUid = emp.uid !== callerUser.id;
    const needsActive = emp.status === 'pending';
    if (needsUid || needsActive) {
      const patch: Record<string, unknown> = {
        updated_at: new Date().toISOString(),
      };
      if (needsUid) patch.uid = callerUser.id;
      if (needsActive) patch.status = 'active';
      const { error: updErr } = await supabaseAdmin
        .from('employees')
        .update(patch)
        .eq('id', emp.id);
      if (!updErr && needsUid) {
        linkedEmployees += 1;
      }
    }
  }

  const filterExpr = `uid.is.null,uid.neq.${callerUser.id}`;

  const [{ data: updatedLogs }, { data: updatedLeaves }] = await Promise.all([
    supabaseAdmin
      .from('attendance_logs')
      .update({ uid: callerUser.id })
      .in('employee_id', employeeIds)
      .or(filterExpr)
      .select('id'),
    supabaseAdmin
      .from('leave_requests')
      .update({ uid: callerUser.id })
      .in('employee_id', employeeIds)
      .or(filterExpr)
      .select('id'),
  ]);

  const linkedLogs = Array.isArray(updatedLogs) ? updatedLogs.length : 0;
  const linkedLeaves = Array.isArray(updatedLeaves) ? updatedLeaves.length : 0;

  if (linkedEmployees > 0 || linkedLogs > 0 || linkedLeaves > 0) {
    await recordAuditLogServer({
      timestamp: new Date().toISOString(),
      actorId: callerUser.id,
      actorRole: 'USER',
      action: 'EMPLOYEE_HISTORY_LINKED',
      severity: 'INFO',
      resource: `employees/${employeeIds[0] ?? 'unknown'}`,
      details: `Storico migrato collegato al nuovo account: ${linkedEmployees} profili, ${linkedLogs} timbrature, ${linkedLeaves} richieste`,
      companyId: matchedEmployees[0]?.company_id ?? null,
    }).catch(() => {});
  }

  return { linkedEmployees, linkedLogs, linkedLeaves };
}

export const supabasePersistenceAdapter: PersistencePort = {
  fetchUserProfile,
  saveGdprConsent,
  verifyBearerUser: verifyBearerUserServer,
  provisionEmployeeAccount: (input: ProvisionEmployeeCommand): Promise<ProvisionEmployeeOutcome> =>
    provisionEmployeeAccountServer(input),
  bootstrapSuperadminAccount: (
    input: BootstrapSuperadminCommand
  ): Promise<{ readonly status: 'created'; readonly uid: string }> =>
    bootstrapSuperadminAccountServer(input),
  linkEmployeeHistory: (bearerToken: string): Promise<LinkEmployeeHistoryOutcome> =>
    linkEmployeeHistoryServer(bearerToken),
};

