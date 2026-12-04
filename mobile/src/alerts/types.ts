export type Category =
  | "operativo" | "accidente" | "congestion" | "cierre" | "obra" | "vehiculo_detenido" | "peligro" | "otro";

export type IncidentStatus =
  | "pendiente_revision" | "activo" | "confirmado" | "posiblemente_activo" | "vencido" | "rechazado";

export interface Incident {
  id: string;
  category: Category;
  status: IncidentStatus;
  lat: number | null;
  lon: number | null;
  precision: string;
  location_text: string | null;
  reference: string | null;
  road: string | null;
  address: string | null;
  description: string | null;
  confidence: number;
  source_count: number;
  report_count: number;
  confirmations: number;
  negations: number;
  occurred_at: string;
  created_at: string;
  updated_at: string;
  last_confirmed_at: string;
  expires_at: string;
  distance_m?: number | null;
  origins?: string[];
}

export const CATEGORY_LABEL: Record<Category, string> = {
  operativo: "Operativo de tránsito",
  accidente: "Accidente",
  congestion: "Tráfico pesado",
  cierre: "Cierre vial",
  obra: "Obra en la vía",
  vehiculo_detenido: "Vehículo detenido",
  peligro: "Peligro en la vía",
  otro: "Reporte vial",
};

export const STATUS_LABEL: Record<IncidentStatus, string> = {
  pendiente_revision: "Ubicación incierta",
  activo: "Activo",
  confirmado: "Confirmado",
  posiblemente_activo: "Posiblemente activo",
  vencido: "Vencido",
  rechazado: "Rechazado",
};

export const ALL_CATEGORIES = Object.keys(CATEGORY_LABEL) as Category[];
