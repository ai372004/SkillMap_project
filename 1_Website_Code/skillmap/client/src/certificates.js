// The public address of a certificate: what its QR code holds. The offline
// demo has #/ addresses, and when it is opened from a file its codes lead to
// the published copy, because a phone can't open a file on a computer.
export function verifyUrl(code) {
  const { origin, pathname, protocol } = window.location;
  if (import.meta.env.MODE !== 'demo') return `${origin}/verify/${code}`;
  const demo = protocol === 'file:' ? import.meta.env.VITE_DEMO_URL : origin + pathname;
  return `${demo}#/verify/${code}`;
}
