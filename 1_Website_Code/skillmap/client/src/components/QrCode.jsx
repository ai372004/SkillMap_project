import { useMemo } from 'react';
import { encode } from 'uqr';

// A QR code drawn as one SVG path, so it stays sharp in print. `label` says
// where it leads, for people who can't see or scan it.
export default function QrCode({ text, label }) {
  const { size, path } = useMemo(() => {
    // M: it still scans with up to 15% of it damaged or covered.
    const code = encode(text, { ecc: 'M', border: 2 });
    let d = '';
    code.data.forEach((row, y) => {
      for (let x = 0; x < row.length; x += 1) {
        const from = x;
        while (row[x]) x += 1;
        if (x > from) d += `M${from} ${y}h${x - from}v1H${from}z`;
      }
    });
    return { size: code.size, path: d };
  }, [text]);
  return (
    <svg className="qr" viewBox={`0 0 ${size} ${size}`} role="img" aria-label={label} shapeRendering="crispEdges">
      <path fill="#fff" d={`M0 0h${size}v${size}H0z`} />
      <path d={path} />
    </svg>
  );
}
