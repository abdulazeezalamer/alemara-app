# Security Specification — Al-Imara (الإمارة)

## 1. Data Invariants
1. **Approved Membership Gate**: Only users with an approved `members/{uid}` document (`approvalStatus == 'approved'`) or `isAdmin()` can read or participate in private family features (Events, Jamia collections, 1-to-1 Private Chats).
2. **Self-Registration Cannot Self-Approve**: When a user registers their own `members/{uid}` document, `approvalStatus` MUST be `'pending'` and `seatRole` MUST be `'member'` (unless `isAdmin()`). Users cannot promote themselves to `'approved'`, `'sadr_admin'`, or `'sadr_partner'`.
3. **Guest Isolation (Chat-Only)**: A guest holding a valid `guestSessions/{uid}` linked to an active `guestInvites/{inviteId}` can sit in a guest seat (`1..3`) and read/write `groupMessages` with `isGuest == true`, but is DENIED access to `events`, `collections`, `privateThreads`, `memberPrivate`, and `diwaniyaSettings` writes.
4. **PII Isolation**: Phone numbers and emails live strictly in `memberPrivate/{uid}`, readable only by `uid == request.auth.uid` or `isAdmin()`.
5. **No Exact GPS Coordinates**: Neither `members` nor `memberPrivate` accepts latitude, longitude, or street address fields; only the enum `statusLocation` in `['في البيت', 'في الدوام', 'بالطريق', 'خارج']`.
6. **Jamia Terminal State & Ownership**: Only the collection creator (`createdByUid`) or `isAdmin()` can edit or close a Jamia collection; once `status == 'closed'`, non-admins cannot modify contributions or reopen it.
8. **Radio (الراديو)**: `radio/now` and `radioQueue` are for approved members only. A queued clip is the member's own `radio_audio` media (≤ 24 chunks), `title` 1–60 chars, `durationSec` an int in 1–600. `radio/now` only ever takes the head of the queue (same fields, queue doc deleted in the same write); any member moves it on once `startedAt + durationSec < request.time`, the admin any time (تخطّى / وقّف). `radioClock/{uid}` holds only `request.time`, for the clock offset.
7. **Temporal & Identity Integrity**: All `createdAt` / `updatedAt` timestamps must equal `request.time`; `senderUid` / `createdByUid` / `ownerUid` must equal `request.auth.uid` and remain immutable.

## 2. The "Dirty Dozen" Attack Payloads (All Must Return PERMISSION_DENIED)
1. **Self-Approval Escalation**: Member signs in and creates `/members/{uid}` with `approvalStatus: 'approved'` and `seatRole: 'sadr_admin'`.
2. **Shadow Ghost Field**: Member updates `/members/{uid}` adding `isVerified: true` or `adminOverride: true`.
3. **Email Spoofing Without Verification**: Attacker token has `email: "Stararabss@gmail.com"` with `email_verified: false`.
4. **PII Read Leak**: Approved member A attempts `get` on `/memberPrivate/{memberB_uid}`.
5. **Guest Accessing Events**: Active guest attempts `list` or `create` on `/events`.
6. **Guest Accessing Jamia**: Active guest attempts `get` on `/collections/{id}`.
7. **Guest Accessing Private Chat**: Active guest attempts `create` on `/privateThreads/{threadId}`.
8. **Impersonated Group Message**: Member A sends `/groupMessages/{id}` with `senderUid: memberB_uid`.
9. **Client Timestamp Forgery**: Member creates `/events/{id}` with `createdAt` in the past instead of server timestamp.
10. **Closed Jamia Tampering**: Non-admin member attempts to add/update `/collections/{closedId}/contributions/{uid}` after `status == 'closed'`.
11. **Non-Creator Closing Jamia**: Member B attempts to update `/collections/{id}` setting `status: 'closed'` when `createdByUid == memberA`.
12. **ID Poisoning & Oversized Payload**: Attacker writes `/groupMessages/{200-char-id}` or injects a `text` string > 2000 chars or `dataUrl` > 450KB.
20. **Member Stops the Radio**: Member deletes `/radio/now` while the clip is still playing.
21. **Member Skips the Playing Clip**: Member moves the next queued clip onto `/radio/now` before the current one ended.
22. **Oversized Radio Clip**: `/radioQueue/{id}` with a 61-char title or `durationSec: 601`.
23. **Deleting Another Member's Queued Clip**: Member B deletes `/radioQueue/{id}` added by member A.
