// المحرك نفسه بالـ Worker (الـ Hub يحكّم فيه أونلاين)، والتطبيق ياخذه من هناك.
export * from '../../../workers/alemara-push/src/trix/engine';
export { botAct, runBots, contractValue } from '../../../workers/alemara-push/src/trix/bot';
