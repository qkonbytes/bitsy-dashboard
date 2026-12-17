// Reads a setting, trimmed. Returns '' when it is missing.
export const env = (v) => (typeof v === 'string' ? v.trim() : '')
export const isHttpUrl = (u) => /^https?:\/\/[^\s/]+/.test(u)
