/**
 * Shared MCP response formatting helper.
 * All tool files use this instead of manually constructing MCP responses.
 */
import { z } from 'zod';

/**
 * Boolean parameter that tolerates clients sending booleans as text or 0/1.
 * Unlike z.coerce.boolean() it never turns the string "false" into true;
 * any other value is rejected by validation.
 */
export function boolish() {
  return z.preprocess((value) => {
    if (typeof value === 'string') {
      const text = value.trim().toLowerCase();
      if (text === 'true' || text === '1') return true;
      if (text === 'false' || text === '0') return false;
    } else if (value === 1) return true;
    else if (value === 0) return false;
    return value;
  }, z.boolean());
}

export function jsonResult(obj, isError = false) {
  return {
    content: [{ type: 'text', text: JSON.stringify(obj, null, 2) }],
    ...(isError && { isError: true }),
  };
}
