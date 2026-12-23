export const label = (value) => (value ? value.replace(/_/g, ' ').replace(/^./, c => c.toUpperCase()) : '');

export const dateTime = (value) => (value ? new Date(value).toLocaleString() : '-');

// Only http(s) links are shown as links. Anything else is stored text that must not be clickable.
export const safeUrl = (value) => {
  try {
    const url = new URL(value);
    return ['http:', 'https:'].includes(url.protocol) ? url : null;
  } catch {
    return null;
  }
};

export const toLines = (list) => (Array.isArray(list) ? list.join('\n') : '');
export const fromLines = (text) => text.split('\n').map(s => s.trim()).filter(Boolean);
