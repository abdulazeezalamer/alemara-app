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
  id: 'worker-2026-12-14-monitor',
  text:
    'تم تحديث السيرفر ✅\n' +
    'صار عندنا عدّاد لاستهلاك Firebase من كل جوال (تشوفه رسوم بلوحة المشرف)، ومراقبة للأخطاء: أي خطأ يطيح عند الشباب يوصلني، وأرسل لك ملخصه كل يوم الساعة ١٠ الصبح، وعلى طول لو طاح عند أكثر من واحد.',
};
