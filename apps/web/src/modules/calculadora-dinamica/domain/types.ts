export type MaterialCategory = 'lona' | 'vinil' | 'acm' | 'rigido' | 'outro';
export type SupplyMode = 'bobina' | 'chapa' | 'unidade';
export type FinishBillingUnit = 'unidade' | 'metro_linear' | 'm2' | 'fixo';
export type LightingScene = 'studio' | 'daylight' | 'night_led';

export type CalculadoraAction =
  | 'send_to_quote'
  | 'create_os'
  | 'reserve_stock'
  | 'send_whatsapp'
  | 'export_client_pdf'
  | 'export_json';

export interface MaterialTemplate {
  id: string;
  name: string;
  category: MaterialCategory;
  supplyMode: SupplyMode;
  defaultWidthMm: number;
  defaultHeightMm: number;
  defaultThicknessMm: number;
  defaultWastePercent: number;
  machineProfileId: string;
  /** Custo real configurado pelo usuário (zero por padrão — sem seed/preço fictício). */
  unitCostCents: number;
  active: boolean;
}

export interface FinishDefinition {
  id: string;
  label: string;
  compatibleCategories: readonly MaterialCategory[];
  billingUnit: FinishBillingUnit;
  /** Custo real configurado pelo usuário (zero por padrão — sem seed/preço fictício). */
  unitCostCents: number;
  defaultSpacingCm?: number;
}

export interface MachineProfile {
  id: string;
  name: string;
  processLabel: string;
  /** Custo hora-máquina configurado pelo usuário (zero por padrão). */
  hourCostCents: number;
}

export interface SelectedFinishInput {
  id: string;
  label: string;
  billingUnit: FinishBillingUnit;
  unitCostCents: number;
  spacingCm?: number;
  fixedUnits?: number;
}

export interface CalculatedFinishItem {
  id: string;
  label: string;
  billingUnit: FinishBillingUnit;
  units: number;
  unitCostCents: number;
  totalCostCents: number;
}

export interface MetragemInput {
  materialCategory: MaterialCategory;
  materialId: string;
  materialName: string;
  supplyMode: SupplyMode;
  widthMm: number;
  heightMm: number;
  thicknessMm: number;
  quantity: number;
  stockWidthMm: number;
  stockHeightMm: number;
  wastePercent: number;
  materialCostPerM2Cents: number;
  inkCostPerM2Cents: number;
  machineHourCostCents: number;
  estimatedMinutes: number;
  laborCostCents: number;
  thirdPartyCostCents: number;
  taxesPercent: number;
  feePercent: number;
  commissionPercent: number;
  targetMarginPercent: number;
  minMarginPercent: number;
  appliedPriceCents?: number;
  finishes: SelectedFinishInput[];
  machineProfileId: string;
}

export interface LeftoverPiece {
  widthMm: number;
  heightMm: number;
  areaM2: number;
}

export interface SheetOrRollPlan {
  stockWidthMm: number;
  stockHeightMm: number;
  rotated: boolean;
  unitsUsed: number;
  colsPerUnit: number;
  rowsPerUnit: number;
  leftover: LeftoverPiece[];
}

export interface PricingInternalBreakdown {
  costsCents: {
    material: number;
    ink: number;
    finishes: number;
    machine: number;
    labor: number;
    thirdParty: number;
  };
  taxesAndFeesCents: number;
  commissionCents: number;
  totalCostCents: number;
  suggestedPriceCents: number;
  appliedPriceCents: number;
  netProfitCents: number;
  marginPercent: number;
  markupFactor: number;
}

export interface MetragemResult {
  materialCategory: MaterialCategory;
  materialId: string;
  materialName: string;
  supplyMode: SupplyMode;
  dimensions: {
    widthMm: number;
    heightMm: number;
    thicknessMm: number;
    quantity: number;
  };
  areaNetM2: number;
  wastePercent: number;
  areaGrossM2: number;
  sheetOrRollPlan: SheetOrRollPlan;
  finishes: CalculatedFinishItem[];
  machineProfileId: string;
  pricingInternal: PricingInternalBreakdown;
  belowMinMargin: boolean;
  deviationFromSuggestedCents: number;
}

export interface PreviewAsset {
  type: 'png_data_url' | 'svg_fallback' | null;
  data: string | null;
}

export interface MetragemQuotePayload {
  schemaVersion: '1.0';
  action: CalculadoraAction;
  createdAt: string;
  item: {
    source: 'calculadora_dinamica';
    materialCategory: MaterialCategory;
    materialId: string;
    materialName: string;
    supplyMode: SupplyMode;
    dimensions: {
      widthMm: number;
      heightMm: number;
      thicknessMm: number;
      quantity: number;
    };
    areaNetM2: number;
    wastePercent: number;
    areaGrossM2: number;
    sheetOrRollPlan: SheetOrRollPlan;
    finishes: CalculatedFinishItem[];
    machineProfileId: string;
  };
  pricingInternal: PricingInternalBreakdown;
  previewAsset: PreviewAsset;
}

/**
 * Contrato seguro para exibição ao cliente, PDF ou WhatsApp:
 * nenhum custo interno, perda técnica, markup, comissão ou margem líquida.
 */
export interface ClientSafeMetragemPayload {
  schemaVersion: '1.0';
  action: CalculadoraAction;
  createdAt: string;
  item: {
    source: 'calculadora_dinamica';
    materialCategory: MaterialCategory;
    materialId: string;
    materialName: string;
    supplyMode: SupplyMode;
    dimensions: {
      widthMm: number;
      heightMm: number;
      thicknessMm: number;
      quantity: number;
    };
    areaNetM2: number;
    finishes: Array<{ id: string; label: string; units: number }>;
    machineProfileId: string;
  };
  appliedPriceCents: number;
  previewAsset: PreviewAsset;
}

export interface MeasurementDraft {
  id: string;
  timestamp: string;
  category: MaterialCategory;
  status: 'rascunho' | 'enviado';
  quoteId: string | null;
  input: MetragemInput;
}
