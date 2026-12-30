/** Shared by the browser and the server: what members agree to. See specs/008-compliance.md. */

/** Raise this (to the date of the change) when members must agree again. Shown on /terms and /privacy. */
export const TERMS_VERSION = '2026-12-30';

/**
 * Which wording of “Let AI read what I write” a member said yes to. A yes to another wording does not count, so raise
 * this whenever more is sent, or it is used for more, or by someone else: everyone is then asked again (spec 010).
 */
export const READING_VERSION = '2026-12-31';

export const MINIMUM_AGE = 18;
