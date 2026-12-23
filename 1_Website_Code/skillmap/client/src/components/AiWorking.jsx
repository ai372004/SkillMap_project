// "The AI is reading…": three moving dots and what is happening, while a
// request to the AI runs. Screen readers hear the text.
export default function AiWorking({ children }) {
  return (
    <p className="ai-working" role="status">
      <span className="typing" aria-hidden="true">
        <span />
        <span />
        <span />
      </span>
      {children}
    </p>
  );
}
