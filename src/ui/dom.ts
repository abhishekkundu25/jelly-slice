/** Makes an element with a class, inside of another. */
export function add<K extends keyof HTMLElementTagNameMap = "div">(parent: Element, name: string, tag: K = "div" as K, inside = ""): HTMLElementTagNameMap[K] {
  const element = document.createElement(tag);
  element.className = name;
  if (inside) element.innerHTML = inside;
  parent.append(element);
  return element;
}
