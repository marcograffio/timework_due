# Security Specification (Phase 0 TDD)

## 1. Data Invariants
1. Unverified or unauthenticated users (`request.auth == null` or `email_verified != true`) have zero read/write access to any collection (except `/userSecurity/{uid}` where authenticated owner may record initial 2FA setup verification or consent once signed in, or strictly verified users for all company data).
2. Employees cannot self-assign `role: 'superadmin'` or `status: 'active'` during registration; self-registered profiles must have `role == 'employee'` and `status == 'pending'`.
3. Only `isAdmin()` (bootstrapped superadmins `marco.madison@gmail.com` / `marcomadison@gmail.com` / `marcocanullo@gmail.com` or verified records in `/admins/{uid}` / company `adminEmail`) can create active employees, modify contract terms, create/update QR terminals, approve/reject leave requests, manually edit/soft-delete/restore/purge attendance logs, or manage `/savedReports`.
4. An employee can only create an `attendanceLogs` entry when:
   - `incoming().uid == request.auth.uid`
   - `incoming().source != 'admin_manual'`
   - `(!('isDeleted' in incoming()) || incoming().isDeleted == false)`
   - The referenced `employeeId` exists in `/employees`, belongs to `request.auth.uid`, and has `status == 'active'`.
   - The referenced `terminalId` exists in `/terminals` and has `active == true`.
   - `createdAt == request.time`.
5. Only `isAdmin()` can soft-delete (`isDeleted: true`), restore (`isDeleted: false`), or permanently delete (`delete`) documents in `/attendanceLogs` and `/savedReports`.
6. An employee can only create a `leaveRequests` entry for themselves with `status == 'pending'` and `reviewedBy == ''`, and cannot alter `status` or `reviewedBy` once submitted.
7. `/userSecurity/{uid}` is strictly owner-isolated (`request.auth.uid == uid`) or readable by `isAdmin()`, ensuring 2FA verification and GDPR/GPS consent timestamps cannot be forged across users.
8. All `list` queries enforce strict ownership (`resource.data.uid == request.auth.uid`) or `isAdmin()` without `get()`/`exists()` calls inside `allow list`.

## 2. The "Dirty Dozen" Payloads (Expected: PERMISSION_DENIED)
1. **Unauthenticated read on `/employees/{id}`**: `auth = null`.
2. **Unverified email write on `/employees/{id}`**: `email_verified = false`.
3. **Self-privilege escalation on create `/employees/{id}`**: employee sets `role: "superadmin"` or `status: "active"`.
4. **Shadow field injection on `/employees/{id}`**: adding `"isVIP": true` to payload.
5. **Fake terminal clock-in on `/attendanceLogs/{id}`**: referencing non-existent or inactive `terminalId`.
6. **Impersonated clock-in on `/attendanceLogs/{id}`**: `uid` != `request.auth.uid`.
7. **Suspended employee clock-in on `/attendanceLogs/{id}`**: employee `status == "suspended"`.
8. **Client timestamp forgery on `/attendanceLogs/{id}`**: `createdAt` != `request.time`.
9. **Self-approving leave request on `/leaveRequests/{id}`**: employee creates leave request with `status: "approved"`.
10. **Cross-user PII read on `/employees/{otherId}`**: employee A reads employee B document.
11. **Employee permanently deleting or restoring `/attendanceLogs/{id}` or `/savedReports/{id}`**: non-admin attempts `update`/`delete`.
12. **Cross-user write on `/userSecurity/{otherUid}`**: user A writes 2FA/GDPR consent for user B.
