/**
 * Watches a page and shows each piece of interface text in another language, putting it back on request. Only
 * text and four attributes are touched; elements are never added, moved or removed, so React keeps working on
 * the same nodes. Shared by the Arabic readings (translate-dom) and the Norwegian reading of English pages, so
 * neither pulls the other's dictionary into its bundle (deployment size, 2026-12-06).
 */
const ATTRIBUTES = ["placeholder", "title", "aria-label", "alt"] as const;
const SKIPPED = new Set(["SCRIPT", "STYLE", "NOSCRIPT", "TEXTAREA", "CODE", "PRE"]);

// React marks every element it has attached to with its own property. Server-rendered text whose element does not
// carry it yet is still waiting to hydrate and is left alone until it does.
let reactMark: string | null = null;
function attached(element: Element | null): boolean {
  if (!element) return false;
  if (!reactMark) reactMark = Object.keys(element).find(key => key.startsWith("__reactFiber$") || key.startsWith("__reactProps$")) ?? null;
  return reactMark !== null && reactMark in element;
}

export function watch(root: HTMLElement, read: (value: string) => string | null): () => void {
  const originalText = new WeakMap<Text, string>(), shownText = new WeakMap<Text, string>();
  const originalAttributes = new WeakMap<Element, Map<string, string>>(), shownAttributes = new WeakMap<Element, Map<string, string>>();
  const skipped = (element: Element | null) => !element || SKIPPED.has(element.tagName) || Boolean(element.closest("[data-no-translate],[contenteditable='true']"));

  function text(node: Text) {
    const value = node.nodeValue ?? "";
    if (shownText.get(node) === value || skipped(node.parentElement) || !attached(node.parentElement)) return;
    const english = read(value);
    if (!english) return;
    originalText.set(node, value); shownText.set(node, english);
    node.nodeValue = english;
  }
  function attributes(element: Element) {
    if (skipped(element) || !attached(element)) return;
    for (const name of ATTRIBUTES) {
      const value = element.getAttribute(name);
      if (!value || shownAttributes.get(element)?.get(name) === value) continue;
      const english = read(value);
      if (!english) continue;
      if (!originalAttributes.has(element)) { originalAttributes.set(element, new Map()); shownAttributes.set(element, new Map()); }
      originalAttributes.get(element)!.set(name, value); shownAttributes.get(element)!.set(name, english);
      element.setAttribute(name, english);
    }
  }
  function tree(node: Node) {
    if (node.nodeType === Node.TEXT_NODE) { text(node as Text); return; }
    if (node.nodeType !== Node.ELEMENT_NODE) return;
    const element = node as Element;
    attributes(element);
    element.querySelectorAll("[placeholder],[title],[aria-label],[alt]").forEach(attributes);
    const walker = document.createTreeWalker(element, NodeFilter.SHOW_TEXT);
    for (let current = walker.nextNode(); current; current = walker.nextNode()) text(current as Text);
  }

  tree(root);
  // Parts of the page that hydrate late give no signal: look again a few times, and once everything has loaded
  const later = [250, 800, 2000, 5000].map(delay => window.setTimeout(() => tree(root), delay));
  const loaded = () => tree(root);
  window.addEventListener("load", loaded);
  const observer = new MutationObserver(changes => {
    for (const change of changes) {
      if (change.type === "characterData") text(change.target as Text);
      else if (change.type === "attributes") attributes(change.target as Element);
      else change.addedNodes.forEach(tree);
    }
  });
  observer.observe(root, { subtree: true, childList: true, characterData: true, attributes: true, attributeFilter: [...ATTRIBUTES] });

  return () => {
    observer.disconnect();
    later.forEach(timer => window.clearTimeout(timer)); window.removeEventListener("load", loaded);
    const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
    for (let current = walker.nextNode(); current; current = walker.nextNode()) {
      const node = current as Text, original = originalText.get(node);
      // Only where the English we wrote is still there: React may have written newer Arabic since
      if (original !== undefined && node.nodeValue === shownText.get(node)) node.nodeValue = original;
    }
    root.querySelectorAll("[placeholder],[title],[aria-label],[alt]").forEach(element => {
      originalAttributes.get(element)?.forEach((original, name) => { if (element.getAttribute(name) === shownAttributes.get(element)?.get(name)) element.setAttribute(name, original); });
    });
  };
}
