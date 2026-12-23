// The number on a certificate: SKM-7K4Q-M2XD. Random, so nobody can guess one
// or count how many there are. Shared by the server and the offline demo.

// 32 letters and digits, without the ones that look alike (0 and O, 1 and I).
const LETTERS = '23456789ABCDEFGHJKLMNPQRSTUVWXYZ';

export function newCertificateCode() {
  const random = [...crypto.getRandomValues(new Uint8Array(8))].map((byte) => LETTERS[byte % LETTERS.length]).join('');
  return `SKM-${random.slice(0, 4)}-${random.slice(4)}`;
}

/** The number in what someone typed, in its usual form, or null: "skm 7k4q m2xd" is SKM-7K4Q-M2XD. */
export function readCertificateCode(text) {
  const plain = String(text ?? '').toUpperCase().replace(/[^A-Z0-9]/g, '');
  const match = /^(?:SKM)?(\w{4})(\w{4})$/.exec(plain);
  return match ? `SKM-${match[1]}-${match[2]}` : null;
}
