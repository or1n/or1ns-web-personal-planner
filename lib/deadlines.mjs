// Deadline templates of a business: the yearly income tax return, an insurance renewal and a payment reminder per overdue invoice.
// Pure: a template becomes task fields; the server makes the tasks. Only a suite with the "deadlines" feature offers them.
const WORDS = {
  en: { incometax: "File the income tax return", insurance: "Renew the insurance", remind: (i) => `Payment reminder: invoice ${i.number} (${i.customer})` },
  nl: { incometax: "Aangifte inkomstenbelasting doen", insurance: "Verzekering verlengen", remind: (i) => `Betalingsherinnering: factuur ${i.number} (${i.customer})` },
};

export const TEMPLATES = [
  { id: "incometax", needsDate: false },
  { id: "insurance", needsDate: true },
  { id: "reminders", needsDate: false },
];

/** The next 1 May (the Dutch filing date) on or after today. */
export const nextFiling = (today) => `${Number(today.slice(0, 4)) + (today.slice(5) > "05-01" ? 1 : 0)}-05-01`;

/** @returns {{ id: string, title: string, due: string, priority: number, repeat: any }[]} @param {string} template @param {{ date?: string, lang?: string, today: string, overdue?: any[] }} options */
export function deadlineTasks(template, { date = "", lang = "en", today, overdue = [] }) {
  const w = WORDS[lang === "nl" ? "nl" : "en"], yearly = { every: "month", n: 12 };
  if (template === "incometax") return [{ id: "tpl-incometax", title: w.incometax, due: date || nextFiling(today), priority: 3, repeat: yearly }];
  if (template === "insurance") return date ? [{ id: `tpl-insurance-${date}`, title: w.insurance, due: date, priority: 2, repeat: yearly }] : [];
  if (template === "reminders") return overdue.map((i) => ({ id: `remind-${String(i.id).slice(-30)}`, title: w.remind(i), due: today, priority: 2, repeat: null }));
  return [];
}
