// Planner in Dutch (the page is written in English). Only the interface: your lists, tasks and notes stay as you typed them.
// The page strings are keyed in i18n-strings.mjs and drawn with t(); what stays here is the DOM pass for static markup.
import { appI18n, startDomTranslation } from '/shared/js/i18n-app.mjs';
import { STRINGS } from './i18n-strings.mjs';

export const { t, i18n, locale, words } = appI18n(STRINGS);
await startDomTranslation({ t, base: 'en', words, skip: ['.brand__game', 'h1', '.app-links', '.apps-menu', '.pl-task__title', '.pl-task__notes', '.ui-user-text'] });
