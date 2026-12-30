import type { CloudSyncStatus } from './cloudSync.js';
import type { CancelFinancialEntryOptions, OrderSupplementPayload } from '../domain/workflow.js';
import type { RegisterCoilLotInput } from '../domain/stockService.js';
import type { InactivateOrDeleteInput, InactivateOrDeleteResult } from '../domain/inactivation.js';
import type {
  AlertItem,
  Asset,
  Client,
  CompanyConfig,
  DeliveryType,
  ErpDatabase,
  ErpUser,
  FinancialEntry,
  Material,
  Order,
  OrderAttachment,
  OrderAuthorizer,
  OrderItem,
  InvoiceAttachmentMeta,
  ServiceMaterialSpec,
  PaymentConditionKey,
  PaymentModality,
  Priority,
  Product,
  PurchaseOrder,
  StockLot,
  Supplier,
  TeamMember,
  UserRole,
  Vehicle,
} from '../domain/types.js';

export interface ToastMessage {
  id: string;
  text: string;
  tone: 'ok' | 'error' | 'info';
}

export interface SaveOrderInput {
  id?: string | null;
  clienteId: string;
  veiculoIds: string[];
  itens: OrderItem[];
  desconto: number;
  freteCents: number;
  condicao: PaymentConditionKey;
  modalidade?: PaymentModality;
  parcelasTotal?: number;
  formaPagamento?: string;
  prazoDias: number;
  expectativaEntrega?: string | null;
  validade: string;
  entregaTipo: DeliveryType;
  prioridade: Priority;
  obs: string;
}

export interface ErpContextValue {
  db: ErpDatabase;
  user: ErpUser;
  users: readonly ErpUser[];
  authUsers: readonly ErpUser[];
  isAuthenticated: boolean;
  needsFirstSetup: boolean;
  alerts: AlertItem[];
  toasts: ToastMessage[];
  syncStatus: CloudSyncStatus;
  lastSyncedAt: number | null;
  syncNow: () => Promise<void>;
  switchUser: (userId: string) => void;
  registerFirstUser: (input: { nome: string; login: string; senha: string }) => Promise<{ ok: true; recoveryKey: string; user: ErpUser } | { ok: false; error: string }>;
  login: (login: string, senha: string) => Promise<{ ok: true; usedMaster: boolean } | { ok: false; error: string; failedCount?: number }>;
  recoverWithPdfKey: (input: { login: string; recoveryKey: string; novaSenha: string }) => Promise<{ ok: true; user: ErpUser; nextRecoveryKey: string } | { ok: false; error: string }>;
  logout: () => void;
  addUser: (input: { nome: string; login: string; perfil: UserRole; senha: string }) => Promise<{ ok: true; user: ErpUser; recoveryKey: string } | { ok: false; error: string }>;
  regenerateRecoveryKey: (userId: string) => Promise<{ ok: true; user: ErpUser; recoveryKey: string } | { ok: false; error: string }>;
  updateUserPassword: (userId: string, novaSenha: string) => Promise<{ ok: true } | { ok: false; error: string }>;
  toggleUserStatus: (userId: string, ativo: boolean) => void;
  authorizeAction: (
    login: string,
    senha: string,
    actionLabel: string,
    requiredRoles?: UserRole[],
    opts?: { allowMasterKey?: boolean },
  ) => Promise<{ ok: true; actorName: string; usedMaster?: boolean } | { ok: false; error: string }>;
  notify: (text: string, tone?: ToastMessage['tone']) => void;
  dismissToast: (id: string) => void;
  mutate: <T>(fn: (draft: ErpDatabase) => T) => T;
  saveOrder: (input: SaveOrderInput) => Order;
  approve: (
    orderId: string,
    opts?: {
      condicao?: PaymentConditionKey;
      modalidade?: PaymentModality;
      parcelasTotal?: number;
      formaPagamento?: string;
      prazoDias?: number;
      prazo?: string;
      expectativaEntrega?: string | null;
      entregaTipo?: DeliveryType;
      descontarEstoque?: boolean;
      allowDeficit?: boolean;
      autorizador?: OrderAuthorizer;
      avulsoSpecsByItemId?: Record<string, ServiceMaterialSpec[]>;
      semConsumoMaterial?: boolean;
    },
  ) => boolean;
  supplementOrder: (
    orderId: string,
    payload: OrderSupplementPayload,
  ) => { ok: true; deltaCents: number; newTotalCents: number } | { ok: false; error: string };
  changeOrderPayment: (
    orderId: string,
    condicao: PaymentConditionKey,
    formaPagamento: string,
    masterAuthorized?: boolean,
    opts?: { modalidade?: PaymentModality; parcelasTotal?: number },
  ) => boolean;
  autoSettleOrder: (orderId: string, forma: string, proofRef?: string, entryId?: string) => boolean;
  updateOrderDeadline: (orderId: string, prazo: string, expectativaEntrega: string | null, motivo?: string) => boolean;
  cancelWithReversal: (orderId: string, motivo: string) => boolean;
  setStage: (orderId: string, etapa: number) => void;
  toQuality: (orderId: string) => void;
  inspect: (orderId: string, data: { leitura?: number | string; checklist: boolean[]; obs?: string; aprovado: boolean }) => boolean;
  scheduleDelivery: (orderId: string, data: { tipo: DeliveryType; data: string; hora?: string; responsavel?: string; endereco?: string }) => void;
  conclude: (orderId: string, data: { recebedor: string; recebedorDoc?: string; checklist: boolean[]; obs?: string }) => void;
  pause: (orderId: string, motivo: string) => void;
  resume: (orderId: string) => void;
  park: (orderId: string, motivo: string) => void;
  revive: (orderId: string) => void;
  lose: (orderId: string, motivo: string) => void;
  cancel: (orderId: string, motivo: string) => boolean;
  reopen: (orderId: string, motivo: string) => boolean;
  backPhase: (orderId: string, fase: Order['fase'], motivo: string) => void;
  consumeLot: (orderId: string, loteId: string, qtd: number | string, obs?: string) => boolean;
  deductOrderMaterials: (orderId: string) => boolean;
  attachNf: (orderId: string, nf: NonNullable<Order['nf']>, dupAuth?: { authorizedBy: string }) => boolean;
  addOrderAttachments: (orderId: string, files: File[], categoria?: import('../domain/types.js').AttachmentCategory) => Promise<number>;
  removeOrderAttachment: (orderId: string, attachmentId: string) => Promise<void>;
  openOrderAttachment: (attachment: OrderAttachment) => Promise<string | null>;
  moveOrderItemVehicle: (orderId: string, itemId: string, targetVehicleId: string | null, conjuntoParte?: string) => void;
  settleFin: (entryId: string, data: string, forma: string, proofRef?: string) => boolean;
  reverseFin: (entryId: string) => void;
  cancelFin: (entryId: string, motivo: string, opts?: CancelFinancialEntryOptions) => boolean;
  createFinEntry: (entry: Omit<FinancialEntry, 'id' | 'codigo' | 'criado'>) => void;
  receivePurchase: (
    purchaseId: string,
    payload: {
      nf?: string;
      anexoNf?: InvoiceAttachmentMeta;
      itens: Array<{ qtd: number; conforme: boolean; obs?: string; lote?: string; validade?: string }>;
    },
    dupAuth?: { authorizedBy: string },
  ) => boolean;
  createPurchase: (fornecedorId: string, previsao: string, prazoPgto: number, itens: PurchaseOrder['itens']) => void;
  saveClient: (data: Omit<Client, 'id' | 'codigo' | 'criado'> & { id?: string }) => Client;
  saveVehicle: (data: Omit<Vehicle, 'id' | 'codigo' | 'criado'> & { id?: string }) => Vehicle;
  deleteVehicle: (vehicleId: string) => { ok: true; mode: 'deleted' | 'inactivated' } | { ok: false; error: string };
  transferVehicle: (vehicleId: string, newClientId: string) => boolean;
  saveMaterial: (data: Omit<Material, 'id' | 'codigo' | 'inativo'> & { id?: string }) => Material;
  saveProduct: (data: Omit<Product, 'id' | 'codigo' | 'inativo'> & { id?: string }) => Product;
  saveSupplier: (data: Omit<Supplier, 'id' | 'codigo'> & { id?: string }) => Supplier;
  saveLotDirect: (data: Omit<StockLot, 'id' | 'lote' | 'recebido' | 'status'>) => void;
  registerCoilLot: (data: RegisterCoilLotInput) => boolean;
  inactivateOrDelete: (input: Omit<InactivateOrDeleteInput, 'user' | 'ts'>) => InactivateOrDeleteResult;
  toggleAssetUsage: (assetId: string, action: 'retirar' | 'devolver', pessoa?: string) => void;
  saveAsset: (data: Omit<Asset, 'id' | 'codigo' | 'estado' | 'responsavel'> & { id?: string }) => void;
  saveTeamMember: (data: Omit<TeamMember, 'id' | 'codigo'> & { id?: string }) => void;
  updateConfig: (patch: Partial<CompanyConfig>) => void;
  markLegalVerified: (id: string, nota: string) => void;
  acknowledgeAlert: (key: string, nota?: string) => void;
  snoozeAlertItem: (key: string, days?: number) => void;
  exportBackupJson: () => string;
  importBackupJson: (jsonText: string) => boolean;
  resetDemo: (withDemoData: boolean) => Promise<void>;
}
