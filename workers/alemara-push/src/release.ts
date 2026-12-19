/**
 * «تم التحديث»: after a deploy, the bot tells the admin in his private chat what changed — once.
 *
 * Worker: change WORKER_RELEASE (a new id + the line) with every Worker change worth telling him.
 * App: the build puts `release: {id, text}` into /version.json (vite.config.ts, from release.json);
 * the cron reads it every 5 minutes (from Vercel, not Firebase) and tells him once per id.
 * Cost: one Firestore write (his message) and one KV write per update.
 */
export interface Release {
  id: string;
  text: string;
}

export const WORKER_RELEASE: Release = {
  id: 'worker-2026-12-19-memories',
  text: 'تم تحديث السيرفر ✅\nجدار الذكريات: لما أحد يضيف صورة، البوت يعلن بالقروب «أضاف فلان صورة جديدة في ألبوم العائلة» مع زر يفتح الجدار (/memory، مرة وحدة لكل صورة).',
};
