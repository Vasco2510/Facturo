/**
 * «Más opciones» (bloque 234, mapa de docs/UX.md): lo poco usado de una pantalla va detrás de este botón, para que a la
 * vista quede la acción principal y 3–4 secundarias. Botón con `aria-expanded`; el panel se cierra con Escape, con
 * «atrás» (`useBackClose`), al tocar fuera o al elegir una opción, y el foco vuelve al botón.
 */
import { useEffect, useId, useRef, useState, type ReactNode } from "react";
import { useBackClose } from "../session/backStack";
import { Ico } from "./Ico";

export function MoreOptions({
  label = "Más opciones",
  children,
  className = "",
}: {
  label?: string;
  children: ReactNode;
  className?: string;
}) {
  const [open, setOpen] = useState(false);
  const id = useId();
  const box = useRef<HTMLDivElement>(null);
  const btn = useRef<HTMLButtonElement>(null);
  const panel = useRef<HTMLDivElement>(null);
  const close = (focus = false) => {
    setOpen(false);
    if (focus) btn.current?.focus();
  };
  useBackClose(open, () => close(true));
  useEffect(() => {
    if (!open) return;
    const onDown = (e: PointerEvent) => {
      if (box.current && !box.current.contains(e.target as Node)) close();
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.stopPropagation();
        close(true);
      }
    };
    document.addEventListener("pointerdown", onDown);
    document.addEventListener("keydown", onKey);
    // El foco entra a la primera opción, como en los menús de las apps.
    panel.current
      ?.querySelector<HTMLElement>(
        "button:not([disabled]), a[href], input, select",
      )
      ?.focus();
    return () => {
      document.removeEventListener("pointerdown", onDown);
      document.removeEventListener("keydown", onKey);
    };
  }, [open]);
  return (
    <div className={`more-options ${className}`.trim()} ref={box}>
      <button
        ref={btn}
        type="button"
        className="more-toggle"
        aria-expanded={open}
        aria-controls={id}
        onClick={() => setOpen((o) => !o)}
      >
        <Ico name="mas" /> {label}
      </button>
      {/* Siempre en el HTML (oculto con `hidden`): así lo encuentra la prueba de humo y no se monta/desmonta. */}
      <div
        id={id}
        hidden={!open}
        ref={panel}
        className="more-panel"
        role="group"
        aria-label={label}
        onClick={(e) => {
          // Elegir una opción (un botón) cierra el panel; los campos dentro no.
          if ((e.target as HTMLElement).closest("button")) close();
        }}
      >
        {children}
      </div>
    </div>
  );
}
