/**
 * Reads the layout tree of the page it runs in. It is passed to page.evaluate, so it must hold every
 * helper it uses inside its own body.
 *
 * Records body and every visible descendant, and attaches the visible descendants of a skipped
 * element to the nearest recorded ancestor. Every record says whether its element is out of flow
 * (computed position absolute or fixed). Besides elements it records every text node that is not
 * blank, as a child "#text" in its place among the children, and the generated content of ::before
 * and ::after, as children "::before" (first) and "::after" (last) with a box approximated from
 * computed style. An input, a textarea and a select also get a child "#control" with the box of
 * their content, which is their own box without its borders and padding, because the text a control
 * draws is not a node of the page. It follows "::before" and comes before the other children.
 */
export const readTreeInPage = () => {
  const VISIBILITY_OPTIONS = { opacityProperty: true, visibilityProperty: true };
  const round = (value) => Math.round(value * 100) / 100;
  const lengthOf = (cssValue) => {
    const length = Number.parseFloat(cssValue);
    return Number.isFinite(length) ? length : 0;
  };
  const collapse = (text) => text.replace(/\s+/g, " ").trim();
  const boxOfRect = (rect) => ({
    x: round(rect.x + window.scrollX),
    y: round(rect.y + window.scrollY),
    width: round(rect.width),
    height: round(rect.height),
  });
  const ownTextOf = (element) =>
    collapse(
      [...element.childNodes]
        .filter((node) => node.nodeType === Node.TEXT_NODE)
        .map((node) => node.textContent)
        .join(""),
    );
  const isOutOfFlow = (style) => style.position === "absolute" || style.position === "fixed";
  const recordOf = (element) => ({
    tag: element.localName,
    id: element.id,
    classes: [...element.classList],
    name: element.getAttribute("aria-label") ?? "",
    text: ownTextOf(element),
    outOfFlow: isOutOfFlow(getComputedStyle(element)),
    box: boxOfRect(element.getBoundingClientRect()),
    children: [],
  });
  const hasBox = (rect) => rect.width > 0 || rect.height > 0;
  const isVisible = (element) =>
    element.checkVisibility(VISIBILITY_OPTIONS) && hasBox(element.getBoundingClientRect());

  // An element with display: contents has no box of its own, so the text inside it is judged by the
  // nearest ancestor that has one.
  const boxedAncestorOf = (node) => {
    let ancestor = node.parentElement;
    while (ancestor && getComputedStyle(ancestor).display === "contents") {
      ancestor = ancestor.parentElement;
    }
    return ancestor;
  };
  const textRecordOf = (textNode) => {
    const holder = boxedAncestorOf(textNode);
    if (!holder || !holder.checkVisibility(VISIBILITY_OPTIONS)) return null;
    const range = document.createRange();
    range.selectNodeContents(textNode);
    const rect = range.getBoundingClientRect();
    if (!hasBox(rect)) return null;
    return {
      tag: "#text",
      id: "",
      classes: [],
      name: "",
      text: collapse(textNode.textContent),
      outOfFlow: false,
      box: boxOfRect(rect),
      children: [],
    };
  };

  const translationOf = (transform) => {
    const matrix = new DOMMatrixReadOnly(transform);
    return { x: matrix.e, y: matrix.f };
  };
  const translateOf = (translate) => {
    const [x = "0", y = "0"] = translate === "none" ? [] : translate.split(" ");
    return { x: lengthOf(x), y: lengthOf(y) };
  };
  const pseudoRecordOf = (element, pseudo) => {
    const style = getComputedStyle(element, pseudo);
    if (style.content === "none" || style.content === "normal" || style.display === "none") {
      return null;
    }
    const transformed = translationOf(style.transform);
    const translated = translateOf(style.translate);
    const own = element.getBoundingClientRect();
    return {
      tag: pseudo,
      id: "",
      classes: [],
      name: "",
      text: style.content,
      outOfFlow: isOutOfFlow(style),
      box: boxOfRect({
        x: own.x + lengthOf(style.left) + lengthOf(style.marginLeft) + transformed.x + translated.x,
        y: own.y + lengthOf(style.top) + lengthOf(style.marginTop) + transformed.y + translated.y,
        width: lengthOf(style.width),
        height: lengthOf(style.height),
      }),
      children: [],
    };
  };

  const FORM_CONTROL_TAGS = ["input", "textarea", "select"];
  const insetOf = (style, side) =>
    lengthOf(style[`border${side}Width`]) + lengthOf(style[`padding${side}`]);
  const contentRectOf = (element) => {
    const style = getComputedStyle(element);
    const rect = element.getBoundingClientRect();
    const horizontalInset = insetOf(style, "Left") + insetOf(style, "Right");
    const verticalInset = insetOf(style, "Top") + insetOf(style, "Bottom");
    return {
      x: rect.x + insetOf(style, "Left"),
      y: rect.y + insetOf(style, "Top"),
      width: Math.max(0, rect.width - horizontalInset),
      height: Math.max(0, rect.height - verticalInset),
    };
  };
  const controlRecordOf = (element) => {
    if (!FORM_CONTROL_TAGS.includes(element.localName)) return null;
    const contentRect = contentRectOf(element);
    if (!hasBox(contentRect)) return null;
    return {
      tag: "#control",
      id: "",
      classes: [],
      name: "",
      text: "",
      outOfFlow: false,
      box: boxOfRect(contentRect),
      children: [],
    };
  };

  const recordTextNode = (textNode, recordedAncestor) => {
    if (textNode.textContent.trim() === "") return;
    const textRecord = textRecordOf(textNode);
    if (textRecord) recordedAncestor.children.push(textRecord);
  };
  const recordChildNodes = (element, recordedAncestor) => {
    if (element.localName === "svg") return;
    for (const node of element.childNodes) recordNode(node, recordedAncestor);
  };
  const recordPseudoElement = (element, pseudo, record) => {
    const pseudoRecord = pseudoRecordOf(element, pseudo);
    if (pseudoRecord) record.children.push(pseudoRecord);
  };
  const recordControl = (element, record) => {
    const controlRecord = controlRecordOf(element);
    if (controlRecord) record.children.push(controlRecord);
  };
  const recordContentOf = (element, record) => {
    recordPseudoElement(element, "::before", record);
    recordControl(element, record);
    recordChildNodes(element, record);
    recordPseudoElement(element, "::after", record);
  };
  const recordNode = (node, recordedAncestor) => {
    if (node.nodeType === Node.TEXT_NODE) return recordTextNode(node, recordedAncestor);
    if (node.nodeType !== Node.ELEMENT_NODE) return;
    if (node.localName === "script" || node.localName === "style") return;
    if (!isVisible(node)) return recordChildNodes(node, recordedAncestor);
    const record = recordOf(node);
    recordedAncestor.children.push(record);
    recordContentOf(node, record);
  };

  const root = recordOf(document.body);
  recordContentOf(document.body, root);
  return root;
};
