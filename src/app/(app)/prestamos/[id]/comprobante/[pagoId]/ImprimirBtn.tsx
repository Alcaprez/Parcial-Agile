"use client";

export default function ImprimirBtn() {
  return (
    <button className="btn" type="button" onClick={() => window.print()}>
      Imprimir / guardar PDF
    </button>
  );
}