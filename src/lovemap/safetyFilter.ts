/** Keeps contact details out of rooms. Plain patterns only, nothing leaves the device. */

export type ContactKind = 'link' | 'email' | 'phone' | 'handle';
export type SafetyVerdict = { ok: true } | { ok: false; kind: ContactKind; message: string };

const EMAIL = /[\w.+-]+\s*@\s*[\w-]+\.\w{2,}|\b[\w.+-]+\s+at\s+[\w-]+\s+dot\s+(?:com|net|org|in|io|me|co)\b/i;
const LINK =
  /\bhttps?:\/\/|\bwww\.\w|\b[\w-]+\.(com|net|org|io|app|dev|gg|xyz|co\.\w{2})\b|\b[\w-]+\.(in|me|co|ly|link|page|site|to)\/\w|\b[\w-]+\s+dot\s+(com|net|org|in|io|me)\b/i;
const HANDLE = /(^|[^\w@])@\s?[a-z0-9_][\w.]+/i;
const DIGIT_RUN = /\+?\(?\d[\d\s().-]{5,}\d/g;
const NOT_A_PHONE = /^(\d{4}-\d{2}-\d{2}|(19|20)\d{2}\D+(19|20)\d{2})$/;
const SPOKEN_DIGITS = /\b(?:(?:zero|oh|one|two|three|four|five|six|seven|eight|nine|double|triple)[\s,-]+){6,}(?:zero|oh|one|two|three|four|five|six|seven|eight|nine)\b/i;

const NAMES: Record<ContactKind, string> = {
  link: 'a link',
  email: 'an email address',
  phone: 'a phone number',
  handle: 'an @handle',
};

function detect(text: string): ContactKind | null {
  if (EMAIL.test(text)) return 'email';
  if (LINK.test(text)) return 'link';
  if (HANDLE.test(text)) return 'handle';
  if (SPOKEN_DIGITS.test(text)) return 'phone';
  const phone = (text.match(DIGIT_RUN) ?? []).some(
    (run) => run.replace(/\D/g, '').length >= 7 && !NOT_A_PHONE.test(run.trim()),
  );
  return phone ? 'phone' : null;
}

export function checkSafety(text: string): SafetyVerdict {
  const kind = detect(text);
  if (!kind) return { ok: true };
  return {
    ok: false,
    kind,
    message: `This looks like it has ${NAMES[kind]} in it. Rooms stay on TwoTable, so take that part out and send the rest.`,
  };
}
