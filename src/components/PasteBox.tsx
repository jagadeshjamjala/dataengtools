import { useId, useState } from 'react';

export type PasteValue = { text: string; files: File[] };

export default function PasteBox({ value, onChange }: { value: PasteValue; onChange: (v: PasteValue) => void }) {
  const id = useId();
  const [over, setOver] = useState(false);
  return (
    <div
      className={`paste${over ? ' over' : ''}`}
      onDragOver={(e) => {
        e.preventDefault();
        setOver(true);
      }}
      onDragLeave={() => setOver(false)}
      onDrop={(e) => {
        e.preventDefault();
        setOver(false);
        if (e.dataTransfer.files.length) onChange({ ...value, files: [...e.dataTransfer.files] });
      }}
    >
      <label htmlFor={id}>Paste SQL or a command, or drop files.</label>
      <textarea id={id} rows={8} spellCheck={false} value={value.text} onChange={(e) => onChange({ ...value, text: e.target.value })} />
      <div className="paste-row">
        <label className="btn">
          Choose files
          <input type="file" multiple className="sr-only" onChange={(e) => onChange({ ...value, files: [...(e.target.files ?? [])] })} />
        </label>
        {value.files.length > 0 && (
          <span>
            {value.files.map((f) => f.name).join(', ')}{' '}
            <button type="button" className="btn ghost" onClick={() => onChange({ ...value, files: [] })}>
              Clear files
            </button>
          </span>
        )}
      </div>
      <p className="privacy">Runs in your browser. Nothing is uploaded.</p>
    </div>
  );
}
