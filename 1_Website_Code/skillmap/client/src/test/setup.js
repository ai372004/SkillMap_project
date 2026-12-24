import '@testing-library/jest-dom/vitest';

globalThis.scrollTo = () => {}; // the test browser draws nothing, so it has no scrolling of its own
