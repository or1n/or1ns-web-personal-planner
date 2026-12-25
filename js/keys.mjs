// Which action a key press means. No DOM: the page passes what it knows about where the key was pressed.
/**
 * @param {{ key: string, altKey?: boolean, ctrlKey?: boolean, metaKey?: boolean, defaultPrevented?: boolean }} e
 * @param {{ dialog?: boolean, typing?: boolean, onControl?: boolean, menu?: boolean, selected?: boolean, trashed?: boolean }} at
 * @returns {[string, any?] | null}
 */
export function keyAction(e, { dialog = false, typing = false, onControl = false, menu = false, selected = false, trashed = false } = {}) {
  if (e.ctrlKey || e.metaKey || e.defaultPrevented || dialog) return null;
  const k = e.key;
  if (menu) {
    if (k === "Escape") return ["closeMenu"];
    if (k === "ArrowDown" || k === "ArrowUp") return ["menu", k === "ArrowDown" ? 1 : -1];
  }
  if (typing) return null;
  if (k === "Escape") return selected ? ["closeDetail"] : null;
  if ((k === " " || k === "Enter") && onControl) return null;   // a focused button keeps its own keys
  if (e.altKey) return selected && (k === "ArrowUp" || k === "ArrowDown") ? ["shift", k === "ArrowUp" ? -1 : 1] : null;
  if (k === "n" || k === "/") return ["quick"];
  if (k === "?") return ["help"];
  if (k === "f" || k === "F") return ["search"];
  if (k === "w" || k === "W") return ["week"];
  if (/^[0-9]$/.test(k)) return ["view", k];
  if (k === "ArrowDown" || k === "j") return ["select", 1];
  if (k === "ArrowUp" || k === "k") return ["select", -1];
  if (!selected) return null;
  if (k === "Enter" || k === "e") return ["open"];
  if (k === "F2") return ["rename"];
  if (trashed) return k === "u" || k === "U" ? ["restore"] : k === "Delete" ? ["purge"] : null;
  const map = { x: ["done"], X: ["done"], " ": ["done"], t: ["day"], T: ["day"], p: ["later", 1], P: ["later", 7], "[": ["progress", -10], "]": ["progress", 10], r: ["repeat"], R: ["repeat"], "!": ["priority"], Delete: ["trash"], Backspace: ["trash"] };
  return Object.hasOwn(map, k) ? map[k] : null;
}
