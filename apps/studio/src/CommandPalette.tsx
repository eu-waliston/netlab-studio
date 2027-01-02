import { useEffect, useMemo, useRef, useState } from "react";
type Action = {
  id: string;
  label: string;
  detail: string;
  run: () => void;
  keywords?: string;
};
export function CommandPalette({
  open,
  onClose,
  actions,
}: {
  open: boolean;
  onClose: () => void;
  actions: Action[];
}) {
  const [query, setQuery] = useState("");
  const [active, setActive] = useState(0);
  const input = useRef<HTMLInputElement>(null);
  const filtered = useMemo(
    () =>
      actions.filter((a) =>
        (a.label + " " + a.detail + " " + (a.keywords || ""))
          .toLowerCase()
          .includes(query.toLowerCase()),
      ),
    [actions, query],
  );
  useEffect(() => {
    if (open) {
      setQuery("");
      setActive(0);
      requestAnimationFrame(() => input.current?.focus());
    }
  }, [open]);
  useEffect(() => {
    if (!open) return;
    const key = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
      if (e.key === "ArrowDown") {
        e.preventDefault();
        setActive((v) => Math.min(v + 1, filtered.length - 1));
      }
      if (e.key === "ArrowUp") {
        e.preventDefault();
        setActive((v) => Math.max(0, v - 1));
      }
      if (e.key === "Enter" && filtered[active]) {
        filtered[active].run();
        onClose();
      }
    };
    window.addEventListener("keydown", key);
    return () => window.removeEventListener("keydown", key);
  }, [open, filtered, active, onClose]);
  if (!open) return null;
  return (
    <div className="palette-backdrop" onMouseDown={onClose}>
      <section
        className="command-palette"
        role="dialog"
        aria-modal="true"
        aria-label="Command Palette"
        onMouseDown={(e) => e.stopPropagation()}
      >
        <div className="palette-search">
          <span>⌘</span>
          <input
            ref={input}
            value={query}
            onChange={(e) => {
              setQuery(e.target.value);
              setActive(0);
            }}
            placeholder="Buscar dispositivos, modos e ações..."
          />
          <kbd>ESC</kbd>
        </div>
        <div className="palette-results">
          {filtered.length ? (
            filtered.map((a, i) => (
              <button
                key={a.id}
                className={i === active ? "palette-active" : ""}
                onMouseEnter={() => setActive(i)}
                onClick={() => {
                  a.run();
                  onClose();
                }}
              >
                <span>
                  <b>{a.label}</b>
                  <small>{a.detail}</small>
                </span>
                <kbd>↵</kbd>
              </button>
            ))
          ) : (
            <p>Nenhum comando encontrado.</p>
          )}
        </div>
        <footer>↑↓ navegar　 ↵ executar　 ESC fechar</footer>
      </section>
    </div>
  );
}
