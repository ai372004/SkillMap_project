import { useState } from 'react';

// A small tooltip for chart marks: hovering or focusing a mark shows its
// figures above it. Use inside an element with the class "chart".
export function useTip() {
  const [tip, setTip] = useState(null);
  const show = (text) => (e) => {
    const box = e.currentTarget.closest('.chart').getBoundingClientRect();
    const bar = e.currentTarget.getBoundingClientRect();
    setTip({ text, x: bar.left - box.left + bar.width / 2, y: bar.top - box.top });
  };
  const hide = () => setTip(null);
  const el = tip && (
    <span className="chart__tip" role="status" style={{ left: tip.x, top: tip.y }}>
      {tip.text}
    </span>
  );
  // Hover and keyboard focus both show the figures.
  const bind = (text) => ({
    onMouseEnter: show(text),
    onMouseLeave: hide,
    onFocus: show(text),
    onBlur: hide,
    tabIndex: 0,
  });
  return { el, bind };
}
