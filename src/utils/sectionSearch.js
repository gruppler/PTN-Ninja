/**
 * Search a rendered document by section, in place.
 *
 * The document is a flat run of headings (h1 to h6) and the blocks under
 * them, as q-markdown renders it. A section is a heading and everything
 * after it down to the next heading of the same or a higher level, so it
 * holds its sub-sections.
 *
 * With a query, a section shows when:
 *   - its heading matches: all of it shows, sub-sections included
 *   - one of its own blocks (before its first sub-section) matches: its
 *     heading and its own blocks show
 *   - one of its sub-sections shows: its heading shows, for context
 * Everything else is hidden. Matching is on what the reader sees (text, not
 * link targets or markup), ignoring case, like the Hotkeys filter. Matches
 * are wrapped in <mark>, for queries of two letters or more.
 *
 * Working on the rendered document, rather than filtering the markdown and
 * rendering it again, keeps the markdown's own rendering (keys, links,
 * notes) untouched and costs no re-render per keystroke.
 */

export const HIDDEN_CLASS = "search-hidden";
export const MATCH_CLASS = "search-match";

const HEADING = /^H([1-6])$/;
// The shortest query whose matches are marked
const MIN_HIGHLIGHT_LENGTH = 2;

// The document's sections, as a tree
function parse(root) {
  const sections = [];
  const stack = [];
  // Blocks before the first heading belong to no section
  let current = null;
  for (const element of root.children) {
    const heading = HEADING.exec(element.tagName);
    if (heading) {
      const level = Number(heading[1]);
      while (stack.length && stack[stack.length - 1].level >= level) {
        stack.pop();
      }
      current = {
        heading: element,
        level,
        blocks: [],
        children: [],
        parent: stack[stack.length - 1] || null,
      };
      (current.parent ? current.parent.children : sections).push(current);
      stack.push(current);
    } else if (current) {
      current.blocks.push(element);
    }
  }
  return sections;
}

// Each element's text, lowercased, read once: highlighting doesn't change it
const texts = new WeakMap();
const includes = (element, q) => {
  let text = texts.get(element);
  if (text === undefined) {
    text = element.textContent.toLowerCase();
    texts.set(element, text);
  }
  return text.includes(q);
};

// Wrap each match in an element's text in a <mark>
function highlight(element, q) {
  const walker = document.createTreeWalker(element, NodeFilter.SHOW_TEXT);
  const nodes = [];
  for (let node = walker.nextNode(); node; node = walker.nextNode()) {
    if (node.nodeValue.toLowerCase().includes(q)) {
      nodes.push(node);
    }
  }
  nodes.forEach((node) => {
    const text = node.nodeValue;
    const lower = text.toLowerCase();
    const fragment = document.createDocumentFragment();
    let start = 0;
    for (
      let index = lower.indexOf(q);
      index !== -1;
      index = lower.indexOf(q, start)
    ) {
      if (index > start) {
        fragment.appendChild(document.createTextNode(text.slice(start, index)));
      }
      const mark = document.createElement("mark");
      mark.className = MATCH_CLASS;
      mark.textContent = text.slice(index, index + q.length);
      fragment.appendChild(mark);
      start = index + q.length;
    }
    if (start < text.length) {
      fragment.appendChild(document.createTextNode(text.slice(start)));
    }
    node.parentNode.replaceChild(fragment, node);
  });
}

/** Undo searchSections: show everything, without highlights */
export function clearSearch(root) {
  // Each parent joined back into one text once, not once per mark
  const parents = new Set();
  root.querySelectorAll("mark." + MATCH_CLASS).forEach((mark) => {
    parents.add(mark.parentNode);
    mark.replaceWith(mark.textContent);
  });
  parents.forEach((parent) => parent.normalize());
  root
    .querySelectorAll("." + HIDDEN_CLASS)
    .forEach((element) => element.classList.remove(HIDDEN_CLASS));
}

/**
 * Show only the sections matching `query`, with the matches highlighted.
 * Returns the ids of the headings shown (empty when nothing matches), or
 * null with no query, when everything shows.
 */
export function searchSections(root, query) {
  clearSearch(root);
  const q = (query || "").trim().toLowerCase();
  if (!q) {
    return null;
  }

  // Whether a section shows, and whether with its own blocks (its heading
  // or one of them matches) or just its heading (a sub-section matches)
  const show = (section, all) => {
    const headingMatch = all || includes(section.heading, q);
    section.withBlocks =
      headingMatch || section.blocks.some((block) => includes(block, q));
    const children = section.children.filter((child) =>
      show(child, headingMatch)
    );
    section.isShown = section.withBlocks || children.length > 0;
    return section.isShown;
  };
  const sections = parse(root);
  sections.forEach((section) => show(section, false));

  const shown = new Set();
  const shownElements = new Set();
  const collect = (section) => {
    if (section.isShown) {
      shownElements.add(section.heading);
      if (section.heading.id) {
        shown.add(section.heading.id);
      }
      if (section.withBlocks) {
        section.blocks.forEach((block) => shownElements.add(block));
      }
    }
    section.children.forEach(collect);
  };
  sections.forEach(collect);

  for (const element of root.children) {
    if (shownElements.has(element)) {
      // One letter matches nearly everywhere, and marking it all would take
      // a slow phone most of a second: filtered, but not marked
      if (q.length >= MIN_HIGHLIGHT_LENGTH) {
        highlight(element, q);
      }
    } else {
      element.classList.add(HIDDEN_CLASS);
    }
  }
  return shown;
}
