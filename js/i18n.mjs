// Planner in Dutch (the page is written in English). Only the interface: your lists, tasks and notes stay as you typed them.
// The page strings are keyed in i18n-strings.mjs and drawn with t(); what stays here is only what carries its own numbers or dates (patterns) and the DOM pass for static markup.
import { appI18n, startDomTranslation } from '/shared/js/i18n-app.mjs';
import { STRINGS } from './i18n-strings.mjs';

export const { t, i18n, locale, words } = appI18n(STRINGS);
const DAYS = { Monday: 'maandag', Tuesday: 'dinsdag', Wednesday: 'woensdag', Thursday: 'donderdag', Friday: 'vrijdag', Saturday: 'zaterdag', Sunday: 'zondag' };
const MONTHS = { January: 'januari', February: 'februari', March: 'maart', April: 'april', May: 'mei', June: 'juni', July: 'juli', August: 'augustus', September: 'september', October: 'oktober', November: 'november', December: 'december' };
const patterns = [
  [/^(\d+) days? late$/, (_, n) => `${n} ${n === '1' ? 'dag' : 'dagen'} te laat`],
  [/^(\d+) of (\d+) done(.*)$/, (_, a, b, r) => `${a} van ${b} klaar${r.replace('left, done around', 'over, klaar rond').replace(/(\d+)h/g, '$1u')}`],
  [/^(Monday|Tuesday|Wednesday|Thursday|Friday|Saturday|Sunday) (\d+) (January|February|March|April|May|June|July|August|September|October|November|December)$/, (_, d, n, m) => `${DAYS[d]} ${n} ${MONTHS[m]}`],
  [/^(Monday|Tuesday|Wednesday|Thursday|Friday|Saturday|Sunday)$/, (d) => DAYS[d]],
];
await startDomTranslation({ t, base: 'en', words, patterns, skip: ['.brand__game', 'h1', '.app-links', '.apps-menu', '.pl-task__title', '.pl-task__notes'] });
