// The labels of the rules in core.mjs and dates.mjs, in the page's language (core stays English: the server and the .ics use it).
import * as core from "./core.mjs";
import { t as tl } from "./i18n.mjs";

export const priName = (i) => tl(["priNone", "priLow", "priMed", "priHigh"][i || 0]);
export const priorityText = (i) => tl("priorityOfT", { pri: priName(i).toLowerCase() });
export const sortName = (k) => tl({ manual: "sortManual", priority: "sortPriority", due: "sortDue" }[k]);
export const whenName = (k) => tl({ any: "whenAny", overdue: "whenOverdue", today: "whenToday", week: "whenWeek", dated: "whenDated", nodate: "whenNodate" }[k]);
export const repeatName = (r) => {
  if (!r) return "";
  if (r.n > 1) return tl({ day: "everyNDays", week: "everyNWeeks", month: "everyNMonths" }[r.every] || "everyNMonths", { n: r.n });
  return tl({ day: "everyDay", weekdays: "everyWeekday", week: "everyWeek", month: "everyMonth" }[r.every] || "everyDay");
};
export function filterText(f) {
  const p = [f.lists?.length ? f.lists.map((id) => core.listById(id)?.name).filter(Boolean).join(", ") : tl("everyListL")];
  if (f.minPriority) p.push(f.minPriority < 3 ? tl("orHigher", { text: priorityText(f.minPriority) }) : priorityText(f.minPriority));
  if (f.when && f.when !== "any") p.push(whenName(f.when).toLowerCase());
  if (f.q) p.push(tl("withWordsT", { q: f.q }));
  return p.join(" · ");
}
