/** Leave room for both states (or quotation + source draft) in 16 KiB details.
 * Keep complete digests/counts; shorten only the display sample when labels
 * contain multi-byte text. The registry's array cap alone cannot bound bytes.
 */
export function boundAuditPreview<T extends object, K extends keyof T>(state: T, key: K): T {
  const preview = state[key];
  if (!Array.isArray(preview)) return state;
  let sample = [...preview];
  let bounded = { ...state, [key]: sample };
  while (sample.length > 0 && Buffer.byteLength(JSON.stringify(bounded), "utf8") > 6_500) {
    sample = sample.slice(0, -1);
    bounded = { ...state, [key]: sample };
  }
  return bounded;
}
