import { useEffect, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';

import {
  getWhatsAppChannelBinding,
  saveWhatsAppVoiceService,
  setWhatsAppCalling,
  type WhatsAppChannelBinding,
} from '../../../api/agentive';
import { managedChannelsApi, type ManagedChannel } from '../../../api/managedChannels';
import { WhatsAppSettings } from '../../../components/settings/WhatsAppSettings';
import { Button } from '../../../components/ui/Button';
import { Field } from '../../../patterns';
import { Input, Surface, Text } from '../../../ui';
import { ToggleRow } from '../components/Field';
import { ManagedChannelProfileAssignment } from './ManagedChannelProfileAssignment';

function message(error: unknown, fallback: string): string {
  if (typeof error === 'object' && error !== null && 'response' in error) {
    const text = (error as { response?: { data?: { message?: unknown } } }).response?.data?.message;
    if (typeof text === 'string' && text.trim()) return text;
  }
  return fallback;
}

function connectedWhatsApp(rows: ManagedChannel[] | undefined) {
  const channel = rows?.find(row => row.definition.slug === 'whatsapp' && row.connected);
  return channel?.connected ? channel : null;
}

export function WhatsAppLineSetup({
  workspaceId,
  panel = 'all',
  onSaved,
}: {
  workspaceId: string;
  /** Which setup section to show. `all` keeps the stacked layout. */
  panel?: 'all' | 'connect' | 'calls' | 'number';
  /** Fired after the voice service is saved so the parent can refresh its check. */
  onSaved?: () => void;
}) {
  const qc = useQueryClient();
  const line = useQuery({
    queryKey: ['connectors', 'whatsapp-line', workspaceId],
    queryFn: getWhatsAppChannelBinding,
  });
  const channels = useQuery({
    queryKey: ['connectors', 'whatsapp-managed', workspaceId],
    queryFn: ({ signal }) => managedChannelsApi.list(workspaceId, signal),
    retry: false,
  });
  const channel = connectedWhatsApp(channels.data);
  const generation = channel
    ? { provision_id: channel.provision_id, route_epoch: channel.route_epoch }
    : null;
  const profile = useQuery({
    queryKey: ['connectors', 'whatsapp-profile', workspaceId, generation?.provision_id, generation?.route_epoch],
    queryFn: ({ signal }) => managedChannelsApi.profileConfiguration(
      workspaceId, 'whatsapp', generation!, signal, false,
    ),
    enabled: Boolean(generation && channel?.configuration_kind === 'published-public-profile-v1'),
    retry: false,
  });
  const binding = line.data?.binding ?? null;
  const [voiceUrl, setVoiceUrl] = useState('');
  const [voiceKey, setVoiceKey] = useState('');
  const [notice, setNotice] = useState('');
  const [error, setError] = useState('');
  useEffect(() => {
    setVoiceUrl(binding?.jvvoice_base_url ?? '');
    setVoiceKey('');
  }, [binding?.jvvoice_base_url, binding?.id]);

  const refresh = async () => {
    await Promise.all([line.refetch(), channels.refetch(), profile.refetch()]);
  };
  const voice = useMutation({
    mutationFn: () => saveWhatsAppVoiceService({
      jvvoice_base_url: voiceUrl.trim(), api_key: voiceKey,
    }),
    onSuccess: async (saved) => {
      setVoiceKey('');
      setError('');
      setNotice('Voice service saved.');
      qc.setQueryData(['connectors', 'whatsapp-line', workspaceId], saved);
      onSaved?.();
      await refresh();
    },
    onError: (err: unknown) => setError(message(err, 'Could not save the voice service.')),
  });
  const calling = useMutation({
    mutationFn: (enabled: boolean) => {
      if (!binding?.calling_grant_id) throw new Error('Calling is not available on this line.');
      return setWhatsAppCalling({
        calling_enabled: enabled,
        expected_grant_id: binding.calling_grant_id,
        expected_revision: binding.calling_revision ?? 0,
      });
    },
    onSuccess: async () => {
      setError('');
      await refresh();
    },
    onError: async (err: unknown) => {
      setError(message(err, 'Could not update voice calling.'));
      await line.refetch();
    },
  });
  const assign = useMutation({
    mutationFn: (profileKey: string | null) => {
      if (!profile.data || !generation) throw new Error('Profile assignment is not available.');
      return managedChannelsApi.assignProfile(
        workspaceId, 'whatsapp', generation, profile.data.profile_revision, profileKey,
      );
    },
    onSuccess: async () => {
      setError('');
      setNotice('Public profile saved.');
      await refresh();
    },
    onError: () => setError('Could not save the profile. The line must be disabled first.'),
  });

  const busy = voice.isPending || calling.isPending || assign.isPending;
  const showCalls = panel === 'all' || panel === 'calls';
  const showPeople = panel === 'all' || panel === 'number';

  return (
    <div className={panel === 'all'
      ? 'flex flex-col gap-5 border-t border-[var(--border-subtle)] pt-4'
      : 'flex flex-col gap-5'}>
      {notice ? <Text as="p" variant="body-sm" role="status">{notice}</Text> : null}
      {error ? <Text as="p" variant="body-sm" tone="danger" role="alert">{error}</Text> : null}
      {showCalls ? (
        <Calls
          binding={binding}
          callingOn={Boolean(binding?.calling_enabled)}
          busy={busy}
          voiceUrl={voiceUrl}
          voiceKey={voiceKey}
          onVoiceUrl={setVoiceUrl}
          onVoiceKey={setVoiceKey}
          onCalling={enabled => calling.mutate(enabled)}
          onSaveVoice={() => { setNotice(''); voice.mutate(); }}
          loading={line.isPending}
          failed={line.isError}
          onRetry={() => void line.refetch()}
        />
      ) : null}
      {showPeople ? (
        <section className="flex flex-col gap-5" aria-label="People">
          <WhatsAppSettings personalOnly />
          <Surface tone="panel-2" border="subtle" radius="card" padding="md">
            <PublicProfile
              channel={channel}
              loading={channels.isPending || profile.isFetching}
              failed={channels.isError || profile.isError}
              locked={profile.data ? !profile.data.editable : false}
              configuration={profile.data}
              busy={busy}
              onSave={key => { setNotice(''); assign.mutate(key); }}
              onRetry={() => void refresh()}
            />
          </Surface>
        </section>
      ) : null}
    </div>
  );
}

function Calls({
  binding, callingOn, busy, voiceUrl, voiceKey, onVoiceUrl, onVoiceKey, onCalling, onSaveVoice,
  loading, failed, onRetry,
}: {
  binding: WhatsAppChannelBinding | null;
  callingOn: boolean;
  busy: boolean;
  voiceUrl: string;
  voiceKey: string;
  onVoiceUrl: (value: string) => void;
  onVoiceKey: (value: string) => void;
  onCalling: (enabled: boolean) => void;
  onSaveVoice: () => void;
  loading: boolean;
  failed: boolean;
  onRetry: () => void;
}) {
  if (!loading && !failed && !binding) return null;
  const remoteOn = binding?.jvconnect_calling_status === 'ENABLED';
  const remoteOff = binding?.jvconnect_calling_status === 'DISABLED';
  const callingDisagrees = Boolean(binding && ((remoteOn && !callingOn) || (remoteOff && callingOn)));
  return (
    <section className="flex flex-col gap-3" aria-label="Calling">
      <Text as="h3" variant="heading-sm">Calling</Text>
      <Text as="p" variant="body-sm" tone="muted">
        People can call this number. Text messages keep working when calling is off.
      </Text>
      {loading ? <Text as="p" variant="body-sm" role="status">Loading call settings…</Text> : null}
      {failed ? (
        <div className="flex items-center gap-2">
          <Text as="p" variant="body-sm" tone="danger" role="alert">Could not load call settings.</Text>
          <Button type="button" size="sm" variant="ghost" onClick={onRetry}>Retry</Button>
        </div>
      ) : null}
      {binding ? (
        <>
          <ToggleRow
            label="Voice calling"
            hint="This also turns calling on or off for the number in JV Connect."
            checked={callingOn}
            disabled={busy || !binding.calling_grant_id}
            onChange={onCalling}
          />
          {binding.jvconnect_calling_error ? (
            <Text as="p" variant="body-sm" tone="danger">{binding.jvconnect_calling_error}</Text>
          ) : null}
          {callingDisagrees ? (
            <Text as="p" variant="body-sm" tone="muted">
              {remoteOn ? 'JV Connect still has calling on.' : 'JV Connect still has calling off.'}
            </Text>
          ) : null}
          {callingOn ? (
            <Surface tone="panel-2" border="subtle" radius="card" padding="md" className="flex flex-col gap-3">
              <Text as="h4" variant="body" weight="medium">Voice service</Text>
              <Text as="p" variant="body-sm" tone="muted">
                The service that answers calls. A saved key is not shown again.
              </Text>
              <Field label="jvvoice base URL" hint="The HTTPS address of the voice service for this workspace.">
                <Input
                  type="url"
                  value={voiceUrl}
                  autoComplete="off"
                  disabled={busy}
                  placeholder="https://jvvoice.example"
                  onChange={event => onVoiceUrl(event.target.value)}
                />
              </Field>
              <Field
                label="jvvoice API key"
                hint={binding.jvvoice_api_key_last4
                  ? `A jvvoice key ending ${binding.jvvoice_api_key_last4} is saved. Leave blank to keep it.`
                  : 'Leave blank if a key is already saved. A saved key is not shown again.'}
              >
                <Input
                  type="password"
                  value={voiceKey}
                  autoComplete="new-password"
                  disabled={busy}
                  placeholder={binding.jvvoice_api_key_last4 ? 'Leave blank to keep the saved key' : 'Voice service API key'}
                  onChange={event => onVoiceKey(event.target.value)}
                />
              </Field>
              <Button type="button" size="sm" variant="secondary" disabled={busy} onClick={onSaveVoice}>
                Save voice service
              </Button>
            </Surface>
          ) : binding.jvvoice_base_url || binding.jvvoice_api_key_last4 ? (
            <Text as="p" variant="body-sm" tone="muted">
              Voice service saved{binding.jvvoice_api_key_last4 ? `, jvvoice key ending ${binding.jvvoice_api_key_last4}` : ''}. Turn calling on to change it.
            </Text>
          ) : null}
        </>
      ) : null}
    </section>
  );
}

function PublicProfile({
  channel, loading, failed, locked, configuration, busy, onSave, onRetry,
}: {
  channel: ReturnType<typeof connectedWhatsApp>;
  loading: boolean;
  failed: boolean;
  locked: boolean;
  configuration: Awaited<ReturnType<typeof managedChannelsApi.profileConfiguration>> | undefined;
  busy: boolean;
  onSave: (key: string | null) => void;
  onRetry: () => void;
}) {
  return (
    <section className="flex flex-col gap-3" aria-label="Unknown contacts">
      <Text as="h3" variant="heading-sm">Unknown contacts</Text>
      <Text as="p" variant="body-sm" tone="muted">
        People who have not linked a number reach this published profile in chat. The same profile answers their calls when calling is on. It cannot change records.
      </Text>
      {loading ? <Text as="p" variant="body-sm" role="status">Loading public profile…</Text> : null}
      {failed ? (
        <div className="flex items-center gap-2">
          <Text as="p" variant="body-sm" tone="danger" role="alert">Could not load the public profile.</Text>
          <Button type="button" size="sm" variant="ghost" onClick={onRetry}>Retry</Button>
        </div>
      ) : null}
      {!loading && !failed && !channel ? (
        <Text as="p" variant="body-sm" tone="muted">No published profile is assigned yet.</Text>
      ) : null}
      {configuration ? (
        <ManagedChannelProfileAssignment
          configuration={configuration}
          locked={locked || busy}
          onSave={onSave}
        />
      ) : null}
    </section>
  );
}
