export function escapeHtml(value) {
  return String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');
}

export function escapeAttr(value) {
  return escapeHtml(value).replace(/"/g, '&quot;');
}

export function renderParts(parts, legal) {
  return (parts || []).map((part) => {
    const text = escapeHtml(part.t);
    const href = part.hrefKey ? legal?.[part.hrefKey] : part.href;
    if (!href) return text;
    return `<a href="${escapeAttr(href)}" target="_blank" rel="noopener">${text}</a>`;
  }).join('');
}
