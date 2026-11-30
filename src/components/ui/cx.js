/** Join class names, dropping falsey values. */
export function cx(...parts) {
  return parts.filter(Boolean).join(' ')
}
