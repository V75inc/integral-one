import type { ConnectorBindingScope } from '../../../api/connectorPackages';
import { useConfirm } from '../../../context/ConfirmContext';
import { connectorRemoval } from './connectorRemoval';
import { useEffect, useState } from 'react';
import { useMutation, useQuery } from '@tanstack/react-query';

import {
  disableWhatsAppChannelBinding,
  getWhatsAppChannelBinding,
  getWhatsAppLineReachability,
  reregisterWhatsAppWebhook,
  saveWhatsAppChannelBinding,
  type LineCheckState,
  type WhatsAppChannelBinding,
} from '../../../api/agentive';
import {
  connectorPackagesApi,
  type ConnectorPackageField,
  type ConnectorPackageInstallation,
  type ConnectorPackageSummary,
} from '../../../api/connectorPackages';
import { connectorsApi } from '../../../api/connectors';
import { managedChannelsApi } from '../../../api/managedChannels';
import { AppSettingsForm } from '../../../components/apps/AppSettingsForm';
import { ConnectorBindingsPanel } from '../sections/ConnectorBindingsPanel';
import type { JsonSchema } from '../../../components/apps/widgets';
import { Button } from '../../../components/ui/Button';
import { Field } from '../../../patterns';
import { Input, Select, StatusBadge, Surface, Tabs, Text, type StatusBadgeTone } from '../../../ui';
import { Modal } from '../../../components/ui/Modal';
import { WhatsAppLineSetup } from './WhatsAppLineSetup';

function whatsAppLine(binding: unknown, workspaceLine: boolean): WhatsAppChannelBinding | null {
  if (!workspaceLine || !binding || typeof binding !== 'object' || !('enabled' in binding)) return null;
  if (typeof binding.enabled !== 'boolean') return null;
  return binding as WhatsAppChannelBinding;
}

function actionMessage(error: unknown, fallback: string): string {
  if (typeof error === 'object' && error !== null && 'response' in error) {
    const text = (error as { response?: { data?: { message?: unknown } } }).response?.data?.message;
    if (typeof text === 'string' && text.trim()) return text;
  }
  return fallback;
}

type InstallationTargets = Partial<Record<ConnectorBindingScope, string>>;

export function ConnectorPackageDetail({
  workspaceId, pkg, installations = [], initialInstallationId, onClose, onChanged, targets, onInstalledInScope,
}: {
  workspaceId: string;
  pkg?: ConnectorPackageSummary;
  installations?: ConnectorPackageInstallation[];
  initialInstallationId?: string;
  onClose: () => void;
  onChanged: () => void;
  targets?: InstallationTargets;
  onInstalledInScope?: (target: string, installation: ConnectorPackageInstallation) => void;
}) {
  const [selectedId, setSelectedId] = useState(initialInstallationId);
  const [adding, setAdding] = useState(false);
  const row = installations.find(installation => installation.id === selectedId) ?? installations[0];
  const name = pkg?.name ?? row?.name;
  if (!name) return null;
  const configured = !adding && Boolean(row || pkg?.grant?.present);
  return (
    <Modal open title={`${configured ? 'Configure' : 'Add'} ${name}`} onClose={onClose}>
      <Modal.Body>
        <div className="flex flex-col gap-3">
          {pkg && <Text as="p" tone="muted">{pkg.description}</Text>}
          {installations.length > 1 && (
            <label>
              Installation
              <Select aria-label="Installation" value={row?.id} onChange={event => setSelectedId(event.target.value)}>
                {installations.map((installation, index) => (
                  <option key={installation.id} value={installation.id}>
                    {installation.name} {index + 1} · {installation.enabled ? 'Enabled' : 'Disabled'}
                  </option>
                ))}
              </Select>
            </label>
          )}
          {row && !adding ? (
            <InstallationCard key={row.id} row={row} workspaceId={workspaceId}
              fields={(pkg?.configuration ?? []).filter(field => !field.scope || field.scope ===
                (row.connection_mode === 'per_user' ? 'personal' : 'workspace'))} oauth={Boolean(pkg?.auth_type)}
              sync={pkg?.capabilities.includes('sync') ?? false}
              onChanged={onChanged} onRemoved={() => { onChanged(); if (installations.length === 1) onClose(); }} />
          ) : pkg?.host_managed ? (
            <HostManagedCard pkg={pkg} workspaceId={workspaceId} onChanged={onChanged}
              canDisconnectFromCard={pkg.channel_mode !== 'managed-text-v1'} />
          ) : pkg ? (
            <PackageCard pkg={pkg} targets={targets ?? { workspace: workspaceId }}
              onInstalled={(target, installation) => {
                setAdding(false);
                setSelectedId(installation.id);
                if (onInstalledInScope) onInstalledInScope(target, installation);
                else onChanged();
              }} />
          ) : null}
        </div>
      </Modal.Body>
      <Modal.Footer>
        {row && !adding && !initialInstallationId && pkg && !pkg.host_managed &&
          pkg.binding_scopes?.some(binding => targets?.[binding] && targets[binding] !== workspaceId) &&
          <Button type="button" variant="secondary" onClick={() => setAdding(true)}>Add in another scope</Button>}
        <Button type="button" variant="ghost" onClick={onClose}>Close</Button>
      </Modal.Footer>
    </Modal>
  );
}

export function configurationSchema(
  fields: ConnectorPackageField[],
  requireSecrets: boolean,
  resolved: Record<string, { value: string; label: string }[]> = {},
): JsonSchema {
  const properties: Record<string, JsonSchema> = {};
  const required: string[] = [];
  for (const field of fields) {
    const property: JsonSchema = { title: field.label, description: field.help };
    if (field.type === 'number') property.type = 'number';
    else if (field.type === 'boolean') property.type = 'boolean';
    else if (field.type === 'text') {
      property.type = 'string';
      property['ui:widget'] = 'textarea';
    } else if (field.type === 'secret') {
      property.type = 'string';
      property['ui:widget'] = 'secret';
    } else if (field.type === 'select') {
      const options = field.options_from ? (resolved[field.key] ?? []) : (field.options ?? []);
      const labels = Object.fromEntries(options.map(option => [option.value, option.label]));
      property['x-option-labels'] = labels;
      if (field.multiple) {
        property.type = 'array';
        property.items = { type: 'string', enum: options.map(option => option.value) };
        property['ui:widget'] = 'multi_select';
      } else {
        property.type = 'string';
        property.enum = options.map(option => option.value);
        property['ui:widget'] = 'select';
      }
    } else property.type = 'string';
    properties[field.key] = property;
    if (field.required && (requireSecrets || field.type !== 'secret')) required.push(field.key);
  }
  return { type: 'object', properties, required };
}

const REACHABILITY_TONE: Record<'ok' | 'warn' | 'error', StatusBadgeTone> = {
  ok: 'success',
  warn: 'warn',
  error: 'danger',
};

function reachabilityBadge(kind: 'webhook' | 'voice', state: LineCheckState | undefined) {
  const copy = kind === 'webhook'
    ? {
        ok: ['JV Connect - Healthy', 'JV Connect forwards to this Integral server.'],
        warn: ['JV Connect - Elsewhere', 'JV Connect forwards to a different address.'],
        error: ['JV Connect - Down', 'JV Connect did not return a webhook address.'],
      }
    : {
        ok: ['JV Voice - Healthy', 'JV Voice health check succeeded.'],
        warn: ['JV Voice - Unexpected', 'JV Voice answered without a healthy status.'],
        error: ['JV Voice - Down', 'JV Voice health check failed.'],
      };
  if (state !== 'ok' && state !== 'warn' && state !== 'error') return null;
  const [label, detail] = copy[state];
  return (
    <span title={detail}>
      <StatusBadge tone={REACHABILITY_TONE[state]}>{label}</StatusBadge>
    </span>
  );
}

function HostManagedCard({
  pkg,
  workspaceId,
  onChanged,
  canDisconnectFromCard,
}: {
  pkg: ConnectorPackageSummary;
  workspaceId: string;
  onChanged: () => void;
  canDisconnectFromCard: boolean;
}) {
  const grant = pkg.grant;
  const hasLineGrant = grant != null;
  const bindingQuery = useQuery({
    queryKey: ['connectors', 'host-line', workspaceId, pkg.id],
    queryFn: () => canDisconnectFromCard
      ? getWhatsAppChannelBinding()
      : managedChannelsApi.credentialMetadata(workspaceId, pkg.id),
    enabled: hasLineGrant,
  });
  const reachability = useQuery({
    queryKey: ['connectors', 'whatsapp-reachability', workspaceId, pkg.id],
    queryFn: getWhatsAppLineReachability,
    enabled: pkg.id === 'whatsapp' && Boolean(grant?.present),
    retry: false,
  });
  const binding = bindingQuery.data?.binding ?? null;
  const line = whatsAppLine(binding, canDisconnectFromCard);
  const savedConnectKey = line?.api_key_last4;
  const [baseUrl, setBaseUrl] = useState('');
  const [apiKey, setApiKey] = useState('');
  const [notice, setNotice] = useState('');
  const [error, setError] = useState('');
  useEffect(() => {
    if (binding?.jvconnect_base_url) setBaseUrl(binding.jvconnect_base_url);
  }, [binding?.jvconnect_base_url]);
  const saveLine = useMutation({
    mutationFn: async () => {
      const values = {
        jvconnect_base_url: baseUrl.trim(),
        api_key: apiKey,
        expected_binding_id: binding?.id ?? grant?.id ?? null,
      };
      if (canDisconnectFromCard) {
        await saveWhatsAppChannelBinding(values);
      } else {
        await managedChannelsApi.configureCredentials(workspaceId, pkg.id, values);
      }
    },
    onSuccess: () => {
      setApiKey('');
      setError('');
      setNotice('Connection saved.');
      onChanged();
      void reachability.refetch();
    },
    onError: (err: unknown) => {
      setNotice('');
      setError(actionMessage(err, 'Could not save the connection.'));
    },
  });
  const disconnect = useMutation({
    mutationFn: () => disableWhatsAppChannelBinding(grant?.id || ''),
    onSuccess: () => {
      setError('');
      setNotice('Disconnected. Personal numbers stay linked.');
      onChanged();
    },
    onError: (err: unknown) => {
      setNotice('');
      setError(actionMessage(err, 'Could not disconnect this number.'));
    },
  });
  const reregister = useMutation({
    mutationFn: () => reregisterWhatsAppWebhook(),
    onSuccess: (saved) => {
      const failure = saved.binding.last_error?.trim();
      if (failure) {
        setNotice('');
        setError(failure);
      } else {
        setError('');
        setNotice('Webhook reregistered.');
      }
      onChanged();
      void reachability.refetch();
    },
    onError: (err: unknown) => {
      setNotice('');
      setError(actionMessage(err, 'Could not reregister the webhook.'));
    },
  });
  const canDisconnect = canDisconnectFromCard && Boolean(grant?.present && grant?.id);
  const busy = saveLine.isPending || disconnect.isPending || reregister.isPending;
  const tabbed = pkg.id === 'whatsapp' && Boolean(grant?.present);
  const lineError = line?.last_error?.trim() ?? '';
  const showLineFacts = Boolean(line?.display_phone || line?.webhook_registered !== undefined || lineError);
  const showConnectedNote = Boolean(grant?.present) && pkg.id !== 'whatsapp';
  const [panel, setPanel] = useState<'connect' | 'calls' | 'number'>('connect');
  const showConnect = !tabbed || panel === 'connect';
  return (
    <Surface border="subtle" radius="card" padding="md" className="mt-3 flex flex-col gap-4">
      {grant?.present && (showLineFacts || showConnectedNote) ? (
        <div className="flex flex-col gap-2">
          {line?.display_phone || line?.webhook_registered !== undefined ? (
            <div className="flex flex-wrap items-center gap-2">
              {line?.display_phone ? <Text as="p" variant="body-sm">{line.display_phone}</Text> : null}
              {line?.webhook_registered === true ? <StatusBadge tone="success">Receiving messages</StatusBadge> : null}
              {line?.webhook_registered === false ? <StatusBadge tone="warn">Not receiving messages</StatusBadge> : null}
            </div>
          ) : null}
          {showConnectedNote ? (
            <Text as="p" variant="body-sm" tone="muted">This line is connected to the workspace.</Text>
          ) : null}
          {lineError ? <Text as="p" variant="body-sm" tone="danger" role="alert">{lineError}</Text> : null}
        </div>
      ) : grant?.present ? null : (
        <Text as="p" variant="body-sm" tone="muted">
          {pkg.id === 'whatsapp'
            ? 'No WhatsApp number is connected yet. Add the JV Connect address and key to connect one.'
            : 'No line is connected on this workspace yet.'}
        </Text>
      )}
      {tabbed ? (
        <Tabs
          ariaLabel="WhatsApp setup"
          value={panel}
          onChange={value => {
            if (value === 'connect' || value === 'calls' || value === 'number') setPanel(value);
          }}
          options={[
            { value: 'connect', label: 'Messaging' },
            { value: 'calls', label: 'Calling' },
            { value: 'number', label: 'People' },
          ]}
        />
      ) : null}
      {tabbed ? (
        <div className="flex flex-wrap items-center gap-2">
          {reachability.isError ? (
            <span title="The check could not be loaded.">
              <StatusBadge>Status unavailable</StatusBadge>
            </span>
          ) : (
            <>
              {reachabilityBadge('webhook', reachability.data?.webhook.state)}
              {reachabilityBadge('voice', reachability.data?.voice.state)}
            </>
          )}
        </div>
      ) : null}
      {hasLineGrant && showConnect ? (
        <>
          <Field label="JV Connect address" hint="The HTTPS address of the JV Connect service that owns this number.">
            <Input
              value={baseUrl}
              autoComplete="off"
              disabled={busy}
              placeholder="https://jvconnect.example"
              onChange={event => setBaseUrl(event.target.value)}
            />
          </Field>
          <Field
            label="JV Connect API key"
            hint={savedConnectKey
              ? `A key ending ${savedConnectKey} is saved. Paste the key again to save a change.`
              : 'Paste the JV Connect key. Saving checks it and stores it for this number.'}
          >
            <Input
              type="password"
              value={apiKey}
              autoComplete="new-password"
              disabled={busy}
              placeholder={savedConnectKey ? `Saved key ending ${savedConnectKey}` : 'JV Connect API key'}
              onChange={event => setApiKey(event.target.value)}
            />
          </Field>
          <div className="flex flex-wrap items-center gap-2">
            <Button
              type="button"
              size="sm"
              onClick={() => { setNotice(''); saveLine.mutate(); }}
              loading={saveLine.isPending}
              disabled={!baseUrl.trim() || !apiKey.trim() || busy}
            >
              Save line
            </Button>
            {tabbed ? (
              <Button
                type="button"
                size="sm"
                variant="outline"
                onClick={() => { setNotice(''); reregister.mutate(); }}
                loading={reregister.isPending}
                disabled={busy}
              >
                Reregister webhook
              </Button>
            ) : null}
          </div>
          {notice ? <Text as="p" variant="body-sm" role="status">{notice}</Text> : null}
          {error ? <Text as="p" variant="body-sm" tone="danger" role="alert">{error}</Text> : null}
          {canDisconnect ? (
            <div className="flex flex-col items-start gap-2">
              <Text as="p" variant="body-sm" tone="muted">
                Disconnect stops this workspace from using the number. Numbers people linked for themselves stay linked.
              </Text>
              <Button
                type="button"
                size="sm"
                variant="danger"
                onClick={() => { setNotice(''); disconnect.mutate(); }}
                loading={disconnect.isPending}
                disabled={busy}
              >
                Disconnect
              </Button>
            </div>
          ) : null}
        </>
      ) : null}
      {tabbed ? (
        <WhatsAppLineSetup
          workspaceId={workspaceId}
          panel={panel}
          onSaved={() => void reachability.refetch()}
        />
      ) : null}
    </Surface>
  );
}

function PackageCard({ pkg, targets, onInstalled }: {
  pkg: ConnectorPackageSummary;
  targets: InstallationTargets;
  onInstalled: (target: string, installation: ConnectorPackageInstallation) => void;
}) {
  const allowed = (pkg.binding_scopes ?? ['workspace']).filter(binding => targets[binding]);
  const [choice, setChoice] = useState<ConnectorBindingScope>();
  const selected = allowed.length === 1 ? allowed[0] : choice;
  const target = selected ? targets[selected] : undefined;
  const [values, setValues] = useState<Record<string, unknown>>({});
  const install = useMutation({
    mutationFn: async () => {
      if (!target || !selected) throw new Error('Choose an installation scope.');
      return { target, installation: await connectorPackagesApi.install(target, pkg.id, values, selected) };
    },
    onSuccess: result => onInstalled(result.target, result.installation),
  });
  return (
    <Surface border="subtle" radius="card" padding="md" className="mt-3 flex flex-col gap-3">
      {allowed.length > 1 && <label>
        Installation scope
        <Select aria-label="Installation scope" value={choice ?? ''} disabled={install.isPending}
          onChange={event => {
            const binding = allowed.find(option => option === event.target.value);
            setChoice(binding);
            setValues({});
          }}>
          <option value="">Choose a scope</option>
          {allowed.map(binding => <option key={binding} value={binding}>
            {binding === 'personal' ? 'Personal Workspace' : 'This workspace'}
          </option>)}
        </Select>
      </label>}
      {selected && target && <AppSettingsForm
        schema={configurationSchema(pkg.configuration.filter(field => !field.scope || field.scope === selected), true)}
        value={values} onChange={setValues} idPrefix={pkg.id}
      />}
      {allowed.length === 0 && <Text as="p" tone="muted">This connector is unavailable in the scopes you can manage.</Text>}
      {install.isError && <Text as="p" role="alert" tone="danger">{install.error.message}</Text>}
      <Button type="button" size="sm" disabled={!target || install.isPending} onClick={() => install.mutate()}>Add</Button>
    </Surface>
  );
}

function readOptionPath(value: unknown, path: string): unknown {
  if (path === '$') return value;
  return path.replace(/^\$\./, '').split('.').reduce<unknown>((current, key) =>
    current !== null && typeof current === 'object'
      ? (current as Record<string, unknown>)[key]
      : undefined,
  value);
}

function InstallationCard({
  workspaceId,
  row,
  fields,
  sync,
  oauth,
  onChanged,
  onRemoved,
}: {
  workspaceId: string;
  row: ConnectorPackageInstallation;
  fields: ConnectorPackageField[];
  sync: boolean;
  oauth: boolean;
  onChanged: () => void;
  onRemoved: () => void;
}) {
  const confirm = useConfirm();
  const available = row.package_available !== false;
  const [values, setValues] = useState<Record<string, unknown>>({ ...row.config });
  const options = useQuery({
    queryKey: ['connectors', 'package-options', workspaceId, row.id, row.revision],
    enabled: available && fields.some(field => field.options_from),
    queryFn: async () => {
      const entries = await Promise.all(fields.filter(field => field.options_from).map(async field => {
        const source = field.options_from!;
        const { body } = await connectorsApi.readAction(row.id, source.action);
        const items = readOptionPath(body, source.items);
        const choices = Array.isArray(items) ? items.flatMap(item => {
          const value = readOptionPath(item, source.value);
          const label = readOptionPath(item, source.label);
          return typeof value === 'string' && typeof label === 'string' ? [{ value, label }] : [];
        }) : [];
        return [field.key, choices] as const;
      }));
      return Object.fromEntries(entries);
    },
  });
  const authorize = useMutation({
    mutationFn: async () => {
      const popup = window.open('about:blank', '_blank', 'width=600,height=720');
      if (!popup) throw new Error('Allow popups to authorize this connector.');
      try {
        const result = await connectorPackagesApi.startOAuth(workspaceId, row.package_id, row.id);
        popup.location.replace(result.consent_url);
      } catch (error) {
        popup.close();
        throw error;
      }
    },
  });
  const configure = useMutation({
    mutationFn: () => {
      const payload = { ...values };
      for (const field of fields) {
        if (field.type === 'secret' && payload[field.key] === '') {
          delete payload[field.key];
        }
      }
      return connectorPackagesApi.configure(workspaceId, row.id, payload);
    },
    onSuccess: onChanged,
  });
  const lifecycle = useMutation({
    mutationFn: async (action: 'enable' | 'disable' | 'upgrade' | 'rollback' | 'remove') => {
      if (action === 'upgrade') await connectorPackagesApi.upgrade(workspaceId, row.id);
      else if (action === 'rollback') await connectorPackagesApi.rollback(workspaceId, row.id);
      else if (action === 'remove') await connectorPackagesApi.remove(workspaceId, row.id);
      else await connectorPackagesApi.setEnabled(workspaceId, row.id, action === 'enable');
    },
    onSuccess: (_, action) => action === 'remove' ? onRemoved() : onChanged(),
  });
  const error = configure.error ?? authorize.error ?? lifecycle.error;
  return (
    <Surface border="subtle" radius="card" padding="md" className="mt-3 flex flex-col gap-2">
      <Text as="p" variant="body-sm">
        {row.name} · {row.enabled ? 'Enabled' : 'Disabled'} · {row.health_status}
        {available ? '' : ' · Package unavailable'}
      </Text>
      {available && fields.length > 0 ? (
        <>
          <AppSettingsForm
            schema={configurationSchema(fields, false, options.data)}
            value={values}
            onChange={setValues}
            idPrefix={row.id}
          />
          {fields.filter(field => field.type === 'secret').map(field => (
            <Button
              key={field.key}
              type="button"
              size="sm"
              variant="ghost"
              onClick={() => setValues(current => ({ ...current, [field.key]: null }))}
            >
              {`Remove ${field.label}`}
            </Button>
          ))}
          <Button type="button" size="sm" onClick={() => configure.mutate()}>Save</Button>
        </>
      ) : null}
      {error && <Text as="p" role="alert" variant="body-sm" tone="danger">{error.message}</Text>}
      <div className="flex gap-2">
        {available && oauth && (
          <Button type="button" size="sm" variant="secondary" onClick={() => authorize.mutate()}>
            Authorize
          </Button>
        )}
        {available && row.upgrade_available ? (
          <Button
            type="button"
            size="sm"
            variant="secondary"
            disabled={lifecycle.isPending} onClick={() => lifecycle.mutate("upgrade")}
          >
            Upgrade
          </Button>
        ) : null}
        {row.rollback_available ? (
          <Button
            type="button"
            size="sm"
            variant="secondary"
            disabled={lifecycle.isPending} onClick={() => lifecycle.mutate("rollback")}
          >
            Roll back
          </Button>
        ) : null}
        {available || row.enabled ? (
          <Button
            type="button"
            size="sm"
            variant="secondary"
            disabled={lifecycle.isPending} onClick={() => lifecycle.mutate(row.enabled ? "disable" : "enable")}
          >
            {row.enabled ? 'Disable' : 'Enable'}
          </Button>
        ) : null}
        <Button
          type="button"
          size="sm"
          variant="ghost"
          disabled={lifecycle.isPending}
          onClick={async () => {
            if (await confirm(connectorRemoval(`${row.name} · ${row.id}`))) lifecycle.mutate("remove");
          }}
        >
          Remove
        </Button>
      </div>
      {sync ? <ConnectorBindingsPanel connectorId={row.id} /> : null}
    </Surface>
  );
}
