import React, { useEffect, useState } from 'react';
import { TIPOS_VEICULO } from '../../domain/constants.js';
import { formatDoc, formatPhone, formatPlate } from '../../domain/dates.js';
import { findDuplicatePlate } from '../../domain/duplicateCheck.js';
import { parseDecimal } from '../../domain/money.js';
import type { Client, Vehicle, VehicleSetType } from '../../domain/types.js';
import { useErp } from '../../store/erpStore.js';
import { Modal } from '../ui/Overlays.js';
import { CepLookupInput, DocumentLookupInput } from './DocumentLookupBar.js';

interface ClientFormModalProps {
  open: boolean;
  onClose: () => void;
  editing?: Client | null;
}

export const ClientFormModal: React.FC<ClientFormModalProps> = ({ open, onClose, editing }) => {
  const { saveClient, notify } = useErp();
  const [tipo, setTipo] = useState<'PJ' | 'PF'>('PJ');
  const [nome, setNome] = useState('');
  const [doc, setDoc] = useState('');
  const [fone, setFone] = useState('');
  const [email, setEmail] = useState('');
  const [cep, setCep] = useState('');
  const [cidade, setCidade] = useState('');
  const [endereco, setEndereco] = useState('');

  useEffect(() => {
    if (!open) return;
    if (editing) {
      setTipo(editing.tipo);
      setNome(editing.nome);
      setDoc(editing.doc);
      setFone(editing.fone);
      setEmail(editing.email);
      setCep('');
      setCidade(editing.cidade);
      setEndereco(editing.endereco);
    } else {
      setTipo('PJ');
      setNome('');
      setDoc('');
      setFone('');
      setEmail('');
      setCep('');
      setCidade('Vilhena/RO');
      setEndereco('');
    }
  }, [editing, open]);

  return (
    <Modal
      open={open}
      onClose={onClose}
      size="md"
      title={editing ? `Editar cliente · ${editing.codigo}` : 'Novo cliente'}
      subtitle="Digite um CNPJ ou CEP para preencher razão social e endereço online automaticamente"
      footer={
        <>
          <span className="flex-1" />
          <button
            type="button"
            onClick={onClose}
            className="pressable rounded-full border border-[var(--line)] px-4 py-2 text-xs font-medium"
          >
            Cancelar
          </button>
          <button
            type="button"
            onClick={() => {
              if (!nome.trim()) {
                notify('Informe o nome ou razão social do cliente.', 'error');
                return;
              }
              saveClient({
                ...(editing ? { id: editing.id } : {}),
                tipo,
                nome: nome.trim(),
                doc: formatDoc(doc),
                fone: formatPhone(fone),
                email: email.trim(),
                cidade: cidade.trim(),
                endereco: endereco.trim(),
              });
              onClose();
            }}
            className="pressable rounded-full bg-[var(--ink)] px-4 py-2 text-xs font-semibold text-white"
          >
            {editing ? 'Atualizar cliente' : 'Salvar cliente'}
          </button>
        </>
      }
    >
      <div className="space-y-3 text-xs">
        <div className="grid grid-cols-3 gap-2">
          <div className="col-span-2">
            <DocumentLookupInput
              value={doc}
              onChange={setDoc}
              onNotify={notify}
              onResolved={(data) => {
                setTipo('PJ');
                setNome(data.fantasia || data.nome);
                if (data.fone) setFone(data.fone);
                if (data.email) setEmail(data.email);
                if (data.cep) setCep(data.cep);
                if (data.cidade) setCidade(data.cidade);
                if (data.endereco) setEndereco(data.endereco);
              }}
            />
          </div>
          <label className="block">
            <span className="mb-1 block font-medium text-[var(--ink-2)]">Tipo</span>
            <select
              value={tipo}
              onChange={(e) => setTipo(e.target.value as 'PJ' | 'PF')}
              className="h-9 w-full rounded-xl border border-[var(--line-strong)] px-2"
            >
              <option value="PJ">PJ</option>
              <option value="PF">PF</option>
            </select>
          </label>
        </div>

        <label className="block">
          <span className="mb-1 block font-medium text-[var(--ink-2)]">Nome / Razão Social *</span>
          <input
            value={nome}
            onChange={(e) => setNome(e.target.value)}
            className="h-9 w-full rounded-xl border border-[var(--line-strong)] px-3"
          />
        </label>

        <div className="grid gap-2 sm:grid-cols-2">
          <label className="block">
            <span className="mb-1 block font-medium text-[var(--ink-2)]">Telefone / WhatsApp</span>
            <input
              value={fone}
              onChange={(e) => setFone(e.target.value)}
              className="h-9 w-full rounded-xl border border-[var(--line-strong)] px-3"
            />
          </label>
          <label className="block">
            <span className="mb-1 block font-medium text-[var(--ink-2)]">E-mail</span>
            <input
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              className="h-9 w-full rounded-xl border border-[var(--line-strong)] px-3"
            />
          </label>
        </div>

        <div className="grid gap-2 sm:grid-cols-2">
          <CepLookupInput
            value={cep}
            onChange={setCep}
            onNotify={notify}
            onResolved={(res) => {
              setCidade(res.cidade);
              setEndereco([res.logradouro, res.bairro].filter(Boolean).join(' · '));
            }}
          />
          <label className="block">
            <span className="mb-1 block font-medium text-[var(--ink-2)]">Cidade / UF</span>
            <input
              value={cidade}
              onChange={(e) => setCidade(e.target.value)}
              className="h-9 w-full rounded-xl border border-[var(--line-strong)] px-3"
            />
          </label>
        </div>

        <label className="block">
          <span className="mb-1 block font-medium text-[var(--ink-2)]">Endereço completo</span>
          <input
            value={endereco}
            onChange={(e) => setEndereco(e.target.value)}
            className="h-9 w-full rounded-xl border border-[var(--line-strong)] px-3"
          />
        </label>
      </div>
    </Modal>
  );
};

interface VehicleFormModalProps {
  open: boolean;
  onClose: () => void;
  defaultClientId: string;
  editing?: Vehicle | null;
}

export const VehicleFormModal: React.FC<VehicleFormModalProps> = ({
  open,
  onClose,
  defaultClientId,
  editing,
}) => {
  const { db, saveVehicle, notify } = useErp();
  const [clienteId, setClienteId] = useState(defaultClientId);
  const [tipoConjunto, setTipoConjunto] = useState<VehicleSetType>('simples');
  const [placa, setPlaca] = useState('');
  const [placa2, setPlaca2] = useState('');
  const [placa3, setPlaca3] = useState('');
  const [tipo, setTipo] = useState<string>(TIPOS_VEICULO[0]);
  const [comprimento, setComprimento] = useState('19.8');
  const [modelo, setModelo] = useState('');
  const [ano, setAno] = useState('2024');
  const [inativo, setInativo] = useState(false);

  useEffect(() => {
    if (!open) return;
    if (editing) {
      setClienteId(editing.clienteId);
      const extras = editing.placasAdicionais ?? [];
      setTipoConjunto(editing.tipoConjunto ?? (extras.length >= 2 ? 'reboque_3' : extras.length === 1 ? 'articulado_2' : 'simples'));
      setPlaca(editing.placa);
      setPlaca2(extras[0] ?? '');
      setPlaca3(extras[1] ?? '');
      setTipo(editing.tipo);
      setComprimento(String(editing.comprimento || ''));
      setModelo(editing.modelo);
      setAno(String(editing.ano || 2024));
      setInativo(Boolean(editing.inativo));
    } else {
      setClienteId(defaultClientId || db.clientes[0]?.id || '');
      setTipoConjunto('simples');
      setPlaca('');
      setPlaca2('');
      setPlaca3('');
      setTipo(TIPOS_VEICULO[0]);
      setComprimento('19.8');
      setModelo('');
      setAno(String(new Date().getFullYear()));
      setInativo(false);
    }
  }, [db.clientes, defaultClientId, editing, open]);

  return (
    <Modal
      open={open}
      onClose={onClose}
      size="sm"
      title={editing ? `Editar veículo · ${editing.placa}` : 'Adicionar veículo / unidade do conjunto'}
      footer={
        <>
          <span className="flex-1" />
          <button
            type="button"
            onClick={onClose}
            className="pressable rounded-full border border-[var(--line)] px-4 py-2 text-xs font-medium"
          >
            Cancelar
          </button>
          <button
            type="button"
            onClick={() => {
              const formatted = formatPlate(placa);
              if (formatted.length < 7 || !clienteId) {
                notify('Informe o cliente e uma placa principal válida (7 caracteres).', 'error');
                return;
              }
              const adicionais: string[] = [];
              if (tipoConjunto === 'articulado_2' || tipoConjunto === 'reboque_3') {
                const p2 = formatPlate(placa2);
                if (p2.length < 7) {
                  notify('Informe a 2ª placa (semirreboque / 1º reboque) válida com 7 caracteres.', 'error');
                  return;
                }
                adicionais.push(p2);
              }
              if (tipoConjunto === 'reboque_3') {
                const p3 = formatPlate(placa3);
                if (p3.length < 7) {
                  notify('Informe a 3ª placa (2º reboque) válida com 7 caracteres.', 'error');
                  return;
                }
                adicionais.push(p3);
              }
              const dup = findDuplicatePlate(db, [formatted, ...adicionais], editing?.id);
              if (dup) {
                notify(`Placa ${dup.plate} já está cadastrada no veículo ${dup.vehicleCodigo} (${dup.clienteNome}).`, 'error');
                return;
              }
              saveVehicle({
                ...(editing ? { id: editing.id } : {}),
                clienteId,
                placa: formatted,
                tipoConjunto,
                placasAdicionais: adicionais,
                tipo,
                comprimento: parseDecimal(comprimento),
                modelo: modelo.trim(),
                ano: Math.max(1980, Math.round(parseDecimal(ano) || 2024)),
                inativo,
              });
              onClose();
            }}
            className="pressable rounded-full bg-[var(--ink)] px-4 py-2 text-xs font-semibold text-white"
          >
            {editing ? 'Atualizar veículo' : 'Salvar veículo'}
          </button>
        </>
      }
    >
      <div className="space-y-3 text-xs">
        <label className="block">
          <span className="mb-1 block font-medium text-[var(--ink-2)]">Cliente proprietário *</span>
          <select
            value={clienteId}
            onChange={(e) => setClienteId(e.target.value)}
            className="h-9 w-full rounded-xl border border-[var(--line-strong)] px-2"
          >
            {db.clientes.map((c) => (
              <option key={c.id} value={c.id}>
                {c.nome} · {c.codigo}
              </option>
            ))}
          </select>
        </label>

        <div>
          <span className="mb-1 block font-medium text-[var(--ink-2)]">Configuração de placas do conjunto</span>
          <div className="grid grid-cols-3 gap-1.5">
            {(
              [
                ['simples', '1 Placa (Simples)'],
                ['articulado_2', '2 Placas (Articulado)'],
                ['reboque_3', '3 Placas (Kit Reboque)'],
              ] as const
            ).map(([k, lbl]) => (
              <button
                key={k}
                type="button"
                onClick={() => setTipoConjunto(k)}
                className={`pressable rounded-xl border px-2 py-1.5 text-[11px] font-semibold ${
                  tipoConjunto === k
                    ? 'border-[var(--ink)] bg-[var(--ink)] text-white'
                    : 'border-[var(--line)] bg-[var(--surface-muted)] text-[var(--ink-2)]'
                }`}
              >
                {lbl}
              </button>
            ))}
          </div>
        </div>

        <div className="grid grid-cols-2 gap-2">
          <label className="block">
            <span className="mb-1 block font-medium text-[var(--ink-2)]">1ª Placa (Cavalo / Principal) *</span>
            <input
              aria-label="Placa principal"
              value={placa}
              onChange={(e) => setPlaca(e.target.value.toUpperCase())}
              maxLength={8}
              className="mono h-9 w-full rounded-xl border border-[var(--line-strong)] px-3 uppercase"
            />
          </label>
          <label className="block">
            <span className="mb-1 block font-medium text-[var(--ink-2)]">Comprimento (m)</span>
            <input
              value={comprimento}
              onChange={(e) => setComprimento(e.target.value)}
              className="num h-9 w-full rounded-xl border border-[var(--line-strong)] px-3"
            />
          </label>
        </div>

        {tipoConjunto === 'articulado_2' || tipoConjunto === 'reboque_3' ? (
          <div className="grid grid-cols-2 gap-2">
            <label className="block">
              <span className="mb-1 block font-medium text-[var(--ink-2)]">2ª Placa (Semirreboque / 1º Reboque) *</span>
              <input
                aria-label="Segunda placa"
                value={placa2}
                onChange={(e) => setPlaca2(e.target.value.toUpperCase())}
                maxLength={8}
                placeholder="Ex: EFG4H56"
                className="mono h-9 w-full rounded-xl border border-[var(--line-strong)] px-3 uppercase"
              />
            </label>
            {tipoConjunto === 'reboque_3' ? (
              <label className="block">
                <span className="mb-1 block font-medium text-[var(--ink-2)]">3ª Placa (2º Reboque) *</span>
                <input
                  aria-label="Terceira placa"
                  value={placa3}
                  onChange={(e) => setPlaca3(e.target.value.toUpperCase())}
                  maxLength={8}
                  placeholder="Ex: IJK7L89"
                  className="mono h-9 w-full rounded-xl border border-[var(--line-strong)] px-3 uppercase"
                />
              </label>
            ) : null}
          </div>
        ) : null}

        <label className="block">
          <span className="mb-1 block font-medium text-[var(--ink-2)]">Tipo / parte do conjunto</span>
          <select
            value={tipo}
            onChange={(e) => setTipo(e.target.value)}
            className="h-9 w-full rounded-xl border border-[var(--line-strong)] px-2"
          >
            {TIPOS_VEICULO.map((t) => (
              <option key={t} value={t}>
                {t}
              </option>
            ))}
          </select>
        </label>

        <div className="grid grid-cols-2 gap-2">
          <label className="block">
            <span className="mb-1 block font-medium text-[var(--ink-2)]">Modelo / observação</span>
            <input
              value={modelo}
              onChange={(e) => setModelo(e.target.value)}
              className="h-9 w-full rounded-xl border border-[var(--line-strong)] px-3"
            />
          </label>
          <label className="block">
            <span className="mb-1 block font-medium text-[var(--ink-2)]">Ano</span>
            <input
              value={ano}
              onChange={(e) => setAno(e.target.value)}
              className="num h-9 w-full rounded-xl border border-[var(--line-strong)] px-3"
            />
          </label>
        </div>

        {editing ? (
          <label className="flex items-center gap-2 pt-1">
            <input
              type="checkbox"
              checked={inativo}
              onChange={(e) => setInativo(e.target.checked)}
            />
            <span className="text-[var(--ink-2)]">Marcar veículo como inativo no catálogo</span>
          </label>
        ) : null}
      </div>
    </Modal>
  );
};

interface TransferVehicleModalProps {
  vehicle: Vehicle | null;
  onClose: () => void;
}

export const TransferVehicleModal: React.FC<TransferVehicleModalProps> = ({ vehicle, onClose }) => {
  const { db, transferVehicle } = useErp();
  const [targetClientId, setTargetClientId] = useState('');

  useEffect(() => {
    if (!vehicle) return;
    const other = db.clientes.find((c) => c.id !== vehicle.clienteId);
    setTargetClientId(other?.id ?? vehicle.clienteId);
  }, [db.clientes, vehicle]);

  if (!vehicle) return null;

  return (
    <Modal
      open={Boolean(vehicle)}
      onClose={onClose}
      size="sm"
      title={`Transferir veículo ${vehicle.placa}`}
      subtitle="Move o vínculo do veículo/unidade para outro cliente cadastrado"
      footer={
        <>
          <span className="flex-1" />
          <button
            type="button"
            onClick={onClose}
            className="pressable rounded-full border border-[var(--line)] px-4 py-2 text-xs font-medium"
          >
            Cancelar
          </button>
          <button
            type="button"
            disabled={!targetClientId || targetClientId === vehicle.clienteId}
            onClick={() => {
              if (transferVehicle(vehicle.id, targetClientId)) {
                onClose();
              }
            }}
            className="pressable rounded-full bg-[var(--ink)] px-4 py-2 text-xs font-semibold text-white disabled:opacity-45"
          >
            Confirmar transferência
          </button>
        </>
      }
    >
      <div className="space-y-3 text-xs">
        <div className="rounded-xl bg-[var(--surface-muted)] p-3">
          <div className="mono font-bold text-[var(--ink)]">{vehicle.placa}</div>
          <div className="text-[var(--ink-2)]">{vehicle.tipo} · {vehicle.modelo || 'Sem modelo'}</div>
        </div>
        <label className="block">
          <span className="mb-1 block font-medium text-[var(--ink-2)]">Novo cliente proprietário</span>
          <select
            value={targetClientId}
            onChange={(e) => setTargetClientId(e.target.value)}
            className="h-9 w-full rounded-xl border border-[var(--line-strong)] px-2"
          >
            {db.clientes.map((c) => (
              <option key={c.id} value={c.id}>
                {c.nome} ({c.codigo}) {c.id === vehicle.clienteId ? '· atual' : ''}
              </option>
            ))}
          </select>
        </label>
      </div>
    </Modal>
  );
};
