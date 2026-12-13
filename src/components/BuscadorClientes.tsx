import Link from "next/link";
import type { FiltroAgencia } from "@/lib/consulta";

export default function BuscadorClientes({
  valor,
  agencia,
  nombreAgencia,
  filtrado,
}: {
  valor: string;
  agencia: FiltroAgencia;
  /** Sucursal del usuario; null si no tiene (dueño): no se muestra el selector. */
  nombreAgencia: string | null;
  filtrado: boolean;
}) {
  return (
    <form action="/clientes" method="get" role="search" className="buscador">
      {/* Texto de la búsqueda anterior: si cambia, es una búsqueda nueva y se busca en todas. */}
      <input type="hidden" name="qprev" value={valor} />
      <input
        type="search"
        name="q"
        defaultValue={valor}
        maxLength={100}
        placeholder="Buscar por DNI/RUC, nombre o razón social"
        aria-label="Buscar clientes"
      />
      {nombreAgencia && (
        <select name="agencia" defaultValue={agencia} aria-label="Sucursal">
          <option value="mia">Mi sucursal ({nombreAgencia})</option>
          <option value="todas">Todas las sucursales</option>
        </select>
      )}
      <button type="submit" className="btn">
        Buscar
      </button>
      {filtrado && (
        <Link href="/clientes" className="btn sec">
          Limpiar
        </Link>
      )}
    </form>
  );
}
