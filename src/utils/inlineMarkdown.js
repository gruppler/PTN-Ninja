// Lightweight inline markdown renderer for user notes.
// Supports: **bold**, *italic*, __underline__, ~~strikethrough~~, `code`, [links](url)
// With { links: false } (the changelog's), a link stays as written.

function escapeHtml(str) {
  return str
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

export default function inlineMarkdown(text, { links = true } = {}) {
  if (!text) return "";

  let html = escapeHtml(text);

  // `code`
  html = html.replace(/`([^`]+)`/g, "<code>$1</code>");

  // **bold**
  html = html.replace(/\*\*(.+?)\*\*/g, "<strong>$1</strong>");

  // *italic*
  html = html.replace(/\*(.+?)\*/g, "<em>$1</em>");

  // __underline__
  html = html.replace(/__(.+?)__/g, "<u>$1</u>");

  // ~~strikethrough~~
  html = html.replace(/~~(.+?)~~/g, "<del>$1</del>");

  // [text](url)
  if (links) {
    html = html.replace(
      /\[([^\]]+)\]\((https?:\/\/[^)]+)\)/g,
      '<a href="$2" target="_blank" rel="noopener">$1</a>'
    );
  }

  // Newlines
  html = html.replace(/\n/g, "<br>");

  return html;
}
