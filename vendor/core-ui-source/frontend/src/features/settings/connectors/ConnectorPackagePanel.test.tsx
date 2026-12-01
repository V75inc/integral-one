import { QueryClient, QueryClientProvider, useQuery } from '@tanstack/react-query';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { connectorPackagesApi } from '../../../api/connectorPackages';
import { managedChannelsApi } from '../../../api/managedChannels';
import { getWhatsAppLineReachability, saveWhatsAppChannelBinding } from '../../../api/agentive';
import { ConfirmProvider } from '../../../context/ConfirmContext';
import { ToastProvider } from '../../../context/ToastContext';
import { ConnectorPackageDetail } from './ConnectorPackagePanel';

vi.mock('../../../api/connectors', () => ({
  connectorsApi: {
    listBindings: vi.fn().mockResolvedValue({ bindings: [], total: 0 }),
    createBinding: vi.fn(),
    deleteBinding: vi.fn(),
  },
}));

vi.mock('../../../api/tracks', () => ({
  tracksApi: { list: vi.fn().mockResolvedValue([]) },
}));

vi.mock('../../../api/agentive', () => ({
  getWhatsAppChannelBinding: vi.fn().mockResolvedValue({ binding: null }),
  saveWhatsAppChannelBinding: vi.fn(),
  disableWhatsAppChannelBinding: vi.fn(),
  saveWhatsAppVoiceService: vi.fn(),
  setWhatsAppCalling: vi.fn(),
  reregisterWhatsAppWebhook: vi.fn(),
  getWhatsAppLineReachability: vi.fn().mockResolvedValue({
    webhook: { state: 'unset' },
    voice: { state: 'unset' },
  }),
  listChannelIdentities: vi.fn().mockResolvedValue({ identities: [] }),
  unlinkChannelIdentity: vi.fn(),
  initiateWhatsAppVerification: vi.fn(),
}));
vi.mock('../../../context/AgentiveContext', () => ({ useAgentive: () => ({ enabled: true }) }));

vi.mock('../../../api/managedChannels', () => ({
  managedChannelsApi: {
    credentialMetadata: vi.fn().mockResolvedValue({ binding: null }),
    configureCredentials: vi.fn().mockResolvedValue(undefined),
    list: vi.fn().mockResolvedValue([]),
    profileConfiguration: vi.fn(),
    assignProfile: vi.fn(),
    change: vi.fn(),
  },
}));

vi.mock('../../../api/connectorPackages', () => ({
  connectorPackagesApi: {
    list: vi.fn(),
    rescan: vi.fn(),
    install: vi.fn(),
    configure: vi.fn(),
    startOAuth: vi.fn(),
    setEnabled: vi.fn(),
    remove: vi.fn(),
  },
}));

const list = vi.mocked(connectorPackagesApi.list);
const configure = vi.mocked(connectorPackagesApi.configure);

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

function PackageDetailFixture({ id, install = false }: { id: string; install?: boolean }) {
  const { data } = useQuery({
    queryKey: ['packages'],
    queryFn: () => connectorPackagesApi.list('ws-1'),
  });
  if (!data) return null;
  return <ToastProvider><ConnectorPackageDetail workspaceId="ws-1" pkg={data.packages.find(pkg => pkg.id === id)}
    installations={install ? [] : data.installations.filter(row => row.package_id === id)}
    onClose={() => undefined} onChanged={() => undefined} /></ToastProvider>;
}

describe('ConnectorPackageDetail', () => {
  it('requests an explicit binding and sends only the selected scope configuration', async () => {
    const install = vi.mocked(connectorPackagesApi.install);
    install.mockResolvedValue({
      id: 'private-1', package_id: 'contacts', name: 'Contacts', version: '1.0.0',
      revision: 0, enabled: false, health_status: 'unknown', config: {}, pending_review: false,
    });
    const onInstalled = vi.fn();
    render(
      <QueryClientProvider client={new QueryClient()}>
        <ConnectorPackageDetail workspaceId="team" targets={{ workspace: 'team', personal: 'private' }}
          pkg={{
            id: 'contacts', name: 'Contacts', description: 'Look up contacts.',
            version: '1.0.0', capabilities: ['actions'], binding_scopes: ['workspace', 'personal'],
            configuration: [
              { key: 'team_key', label: 'Team key', type: 'secret', required: false, scope: 'workspace' },
              { key: 'private_key', label: 'Private key', type: 'secret', required: false, scope: 'personal' },
            ],
          }}
          installations={[]} onClose={() => undefined} onChanged={() => undefined}
          onInstalledInScope={onInstalled} />
      </QueryClientProvider>,
    );

    const destination = screen.getByRole('combobox', { name: 'Installation scope' });
    const add = screen.getByRole('button', { name: 'Add' });
    expect(destination).toHaveValue('');
    expect(add).toBeDisabled();
    fireEvent.change(destination, { target: { value: 'workspace' } });
    fireEvent.change(screen.getByLabelText('Team key'), { target: { value: 'discard-me' } });
    fireEvent.change(destination, { target: { value: 'personal' } });
    expect(screen.queryByLabelText('Team key')).not.toBeInTheDocument();
    fireEvent.change(screen.getByLabelText('Private key'), { target: { value: 'synthetic' } });
    fireEvent.click(add);
    await waitFor(() => expect(install).toHaveBeenCalledWith(
      'private', 'contacts', { private_key: 'synthetic' }, 'personal',
    ));
    await waitFor(() => expect(onInstalled).toHaveBeenCalledWith(
      'private', expect.objectContaining({ id: 'private-1', enabled: false }),
    ));
  });

  it('renders Add and Configure from the manifest and omits a blank secret', async () => {
    list.mockResolvedValue({
      packages: [
        {
          id: 'public_web_chat',
          name: 'Web Chat',
          description: 'A managed Web Chat channel.',
          version: '1.0.0',
          capabilities: ['channel'],
          host_managed: true,
          channel_mode: 'managed-text-v1',
          configuration: [],
        },
        {
          id: 'acme_crm',
          name: 'Acme CRM',
          description: 'Look up contacts.',
          version: '1.0.0',
          capabilities: ['actions'],
          configuration: [
            { key: 'base_url', label: 'URL', type: 'url', required: true },
            { key: 'api_key', label: 'Key', type: 'secret', required: true },
          ],
        },
      ],
      rejected: [{ id: 'broken', reason: 'schema' }],
      installations: [
        {
          id: 'inst-1',
          package_id: 'acme_crm',
          name: 'Acme CRM',
          version: '1.0.0',
          revision: 0,
          enabled: true,
          health_status: 'healthy',
          config: { base_url: 'https://crm.example.test' },
          pending_review: false,
        },
      ],
    });
    configure.mockResolvedValue({
      id: 'inst-1',
      package_id: 'acme_crm',
      name: 'Acme CRM',
      version: '1.0.0',
      revision: 1,
      enabled: false,
      health_status: 'unknown',
      config: { base_url: 'https://crm.example.test/v2' },
      pending_review: false,
    });

    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    render(
      <QueryClientProvider client={client}><ConfirmProvider>
        <PackageDetailFixture id="acme_crm" />
      </ConfirmProvider></QueryClientProvider>,
    );

    expect(await screen.findByRole('dialog', { name: 'Configure Acme CRM' })).toBeVisible();
    expect(screen.queryByText('broken: schema')).not.toBeInTheDocument();
    expect(screen.queryByRole('heading', { name: 'Web Chat' })).not.toBeInTheDocument();
    expect(screen.getByLabelText(/URL/)).toBeInTheDocument();
    const url = document.getElementById('app-settings-field-inst-1-base_url') as HTMLInputElement;
    fireEvent.change(url, { target: { value: 'https://crm.example.test/v2' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));

    await waitFor(() => expect(configure).toHaveBeenCalledOnce());
    const values = configure.mock.calls[0][2];
    expect(values.base_url).toBe('https://crm.example.test/v2');
    expect(values).not.toHaveProperty('api_key');

    fireEvent.click(screen.getByRole('button', { name: 'Remove Key' }));
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(configure).toHaveBeenCalledTimes(2));
    expect(configure.mock.calls[1][2].api_key).toBeNull();
  });

  it('starts OAuth for the existing package installation', async () => {
    list.mockResolvedValue({
      packages: [{
        id: 'acme_mail', name: 'Acme Mail', description: 'A mailbox connector.',
        version: '1.0.0', capabilities: ['actions'], auth_type: 'oauth2', configuration: [],
      }],
      rejected: [],
      installations: [{
        id: 'mail-install', package_id: 'acme_mail', name: 'Acme Mail',
        version: '1.0.0', revision: 0, enabled: false, health_status: 'unknown',
        config: {}, pending_review: false,
      }],
    });
    vi.mocked(connectorPackagesApi.startOAuth).mockResolvedValue({
      consent_url: 'https://consent.example/authorize',
    });
    const replace = vi.fn();
    const open = vi.spyOn(window, 'open').mockReturnValue({
      location: { replace },
      close: vi.fn(),
    } as unknown as Window);
    try {
      render(
        <QueryClientProvider client={new QueryClient()}><ConfirmProvider>
          <PackageDetailFixture id="acme_mail" />
        </ConfirmProvider></QueryClientProvider>,
      );
      fireEvent.click(await screen.findByRole('button', { name: 'Authorize' }));
      await waitFor(() => expect(replace).toHaveBeenCalledWith('https://consent.example/authorize'));
      expect(connectorPackagesApi.startOAuth).toHaveBeenCalledWith('ws-1', 'acme_mail', 'mail-install');
    } finally {
      open.mockRestore();
    }
  });

  it('offers a Track binding when the package syncs', async () => {
    list.mockResolvedValue({
      packages: [
        {
          id: 'acme_sync',
          name: 'Acme Sync',
          description: 'Pull contacts.',
          version: '1.0.0',
          capabilities: ['sync'],
          configuration: [],
        },
      ],
      rejected: [],
      installations: [
        {
          id: 'inst-sync',
          package_id: 'acme_sync',
          name: 'Acme Sync',
          version: '1.0.0',
          revision: 0,
          enabled: false,
          health_status: 'unknown',
          config: {},
          pending_review: false,
        },
      ],
    });
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    render(
      <QueryClientProvider client={client}><ConfirmProvider>
        <ToastProvider>
            <PackageDetailFixture id="acme_sync" />
        </ToastProvider>
      </ConfirmProvider></QueryClientProvider>,
    );
    expect(await screen.findByText(/Track bindings/)).toBeInTheDocument();
  });

  it('disconnects a host-managed WhatsApp line without adding an installation', async () => {
    const { disableWhatsAppChannelBinding } = await import('../../../api/agentive');
    vi.mocked(disableWhatsAppChannelBinding).mockResolvedValue({
      binding: {
        id: 'b1',
        user_id: 'u',
        workspace_id: 'ws-1',
        jvconnect_base_url: 'https://connect.example',
        enabled: false,
      },
    });
    list.mockResolvedValue({
      packages: [
        {
          id: 'whatsapp',
          name: 'WhatsApp',
          description: 'Workspace line.',
          version: '1.0.0',
          capabilities: ['channel'],
          host_managed: true,
          configuration: [],
          grant: {
            edge: 'USES_WHATSAPP_LINE',
            present: true,
            id: 'b1',
            enabled: true,
          },
        },
      ],
      rejected: [],
      installations: [],
    });
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    render(
      <QueryClientProvider client={client}><ConfirmProvider>
        <PackageDetailFixture id="whatsapp" />
      </ConfirmProvider></QueryClientProvider>,
    );
    expect(await screen.findByRole('dialog', { name: 'Configure WhatsApp' })).toBeInTheDocument();
    expect(screen.getByText(/Disconnect stops this workspace from using the number/)).toBeInTheDocument();
    expect(screen.queryByText(/Linking your own phone does not change it/)).not.toBeInTheDocument();
    expect(screen.queryByText(/USES_WHATSAPP_LINE/)).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Disconnect' }));
    await waitFor(() => expect(disableWhatsAppChannelBinding).toHaveBeenCalledWith('b1'));
    expect(connectorPackagesApi.install).not.toHaveBeenCalled();
  });

  it('saves the WhatsApp line through the existing binding', async () => {
    const { getWhatsAppChannelBinding, saveWhatsAppChannelBinding } = await import('../../../api/agentive');
    vi.mocked(getWhatsAppChannelBinding).mockResolvedValue({
      binding: {
        id: 'b1',
        user_id: 'u',
        workspace_id: 'ws-1',
        jvconnect_base_url: 'https://old.example',
        enabled: true,
      },
    });
    vi.mocked(saveWhatsAppChannelBinding).mockResolvedValue({
      binding: {
        id: 'b1',
        user_id: 'u',
        workspace_id: 'ws-1',
        jvconnect_base_url: 'https://new.example',
        enabled: false,
      },
    });
    list.mockResolvedValue({
      packages: [
        {
          id: 'whatsapp',
          name: 'WhatsApp',
          description: 'Workspace line.',
          version: '1.0.0',
          capabilities: ['channel'],
          host_managed: true,
          configuration: [],
          grant: {
            edge: 'USES_WHATSAPP_LINE',
            present: true,
            id: 'b1',
            enabled: true,
          },
        },
      ],
      rejected: [],
      installations: [],
    });
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    render(
      <QueryClientProvider client={client}><ConfirmProvider>
        <PackageDetailFixture id="whatsapp" />
      </ConfirmProvider></QueryClientProvider>,
    );
    await waitFor(() => expect(screen.getByLabelText(/JV Connect address/)).toHaveValue('https://old.example'));
    const url = screen.getByLabelText(/JV Connect address/);
    fireEvent.change(url, { target: { value: 'https://new.example' } });
    fireEvent.change(screen.getByLabelText('JV Connect API key'), { target: { value: 'jvk_new' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save line' }));
    await waitFor(() => expect(saveWhatsAppChannelBinding).toHaveBeenCalledWith({
      jvconnect_base_url: 'https://new.example',
      api_key: 'jvk_new',
      expected_binding_id: 'b1',
    }));
    expect(connectorPackagesApi.install).not.toHaveBeenCalled();
  });

  it('reregisters the webhook without asking for the API key again', async () => {
    const { reregisterWhatsAppWebhook } = await import('../../../api/agentive');
    vi.mocked(reregisterWhatsAppWebhook).mockResolvedValue({
      binding: {
        id: 'b1', jvconnect_base_url: 'https://connect.example', enabled: true, webhook_registered: true,
      },
    });
    list.mockResolvedValue({
      packages: [{
        id: 'whatsapp', name: 'WhatsApp', description: 'Workspace line.',
        version: '1.0.0', capabilities: ['channel'], host_managed: true, configuration: [],
        grant: { edge: 'USES_WHATSAPP_LINE', present: true, id: 'b1', enabled: true },
      }],
      rejected: [],
      installations: [],
    });
    render(
      <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
        <ConfirmProvider><PackageDetailFixture id="whatsapp" /></ConfirmProvider>
      </QueryClientProvider>,
    );
    expect(await screen.findByRole('tab', { name: 'Messaging' })).toHaveAttribute('aria-selected', 'true');
    expect(screen.queryByText(/https?:\/\//)).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Reregister webhook' }));
    await waitFor(() => expect(reregisterWhatsAppWebhook).toHaveBeenCalledTimes(1));
    expect(await screen.findByText('Webhook reregistered.')).toBeInTheDocument();
  });

  it('shows a locked webhook reregister as a failure', async () => {
    const { reregisterWhatsAppWebhook } = await import('../../../api/agentive');
    const locked = 'Callback domain is locked for this phone. Unlock it in JV Connect, then try again.';
    vi.mocked(reregisterWhatsAppWebhook).mockRejectedValue({
      response: { data: { message: locked } },
    });
    list.mockResolvedValue({
      packages: [{
        id: 'whatsapp', name: 'WhatsApp', description: 'Workspace line.',
        version: '1.0.0', capabilities: ['channel'], host_managed: true, configuration: [],
        grant: { edge: 'USES_WHATSAPP_LINE', present: true, id: 'b1', enabled: true },
      }],
      rejected: [],
      installations: [],
    });
    render(
      <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
        <ConfirmProvider><PackageDetailFixture id="whatsapp" /></ConfirmProvider>
      </QueryClientProvider>,
    );
    fireEvent.click(await screen.findByRole('button', { name: 'Reregister webhook' }));
    expect(await screen.findByRole('alert')).toHaveTextContent(locked);
    expect(screen.queryByText('Webhook reregistered.')).not.toBeInTheDocument();
    expect(screen.queryByText(/Reregister sends this server/)).not.toBeInTheDocument();
  });

  it('saves managed line credentials through the package lifecycle', async () => {
    list.mockResolvedValue({
      packages: [{
        id: 'whatsapp', name: 'WhatsApp', description: 'A managed line.',
        version: '1.0.0', capabilities: ['channel'], host_managed: true,
        channel_mode: 'managed-text-v1', configuration: [],
        grant: { edge: 'USES_WHATSAPP_LINE', present: false },
      }],
      rejected: [],
      installations: [],
    });
    render(
      <QueryClientProvider client={new QueryClient()}><ConfirmProvider>
        <PackageDetailFixture id="whatsapp" />
      </ConfirmProvider></QueryClientProvider>,
    );

    fireEvent.change(await screen.findByLabelText(/JV Connect address/i), {
      target: { value: 'https://connect.example' },
    });
    fireEvent.change(screen.getByLabelText('JV Connect API key'), {
      target: { value: 'fixture-key' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Save line' }));
    await waitFor(() => expect(managedChannelsApi.configureCredentials).toHaveBeenCalledWith(
      'ws-1', 'whatsapp', {
        jvconnect_base_url: 'https://connect.example',
        api_key: 'fixture-key',
        expected_binding_id: null,
      },
    ));
    expect(saveWhatsAppChannelBinding).not.toHaveBeenCalled();
  });

  it('shows the line form from the package grant, not the package id', async () => {
    list.mockResolvedValue({
      packages: [
        {
          id: 'acme_line',
          name: 'Acme line',
          description: 'A host line.',
          version: '1.0.0',
          capabilities: ['channel'],
          host_managed: true,
          configuration: [],
          grant: { edge: 'USES_WHATSAPP_LINE', present: false },
        },
        {
          id: 'whatsapp',
          name: 'WhatsApp',
          description: 'No grant on this row.',
          version: '1.0.0',
          capabilities: ['channel'],
          host_managed: true,
          configuration: [],
        },
      ],
      rejected: [],
      installations: [],
    });
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    render(
      <QueryClientProvider client={client}><ConfirmProvider>
        <PackageDetailFixture id="acme_line" />
      </ConfirmProvider></QueryClientProvider>,
    );
    expect(await screen.findByRole('dialog', { name: 'Add Acme line' })).toBeInTheDocument();
    expect(screen.getAllByRole('button', { name: 'Save line' })).toHaveLength(1);
    expect(screen.queryByRole('dialog', { name: 'Add WhatsApp' })).not.toBeInTheDocument();
  });

  it('shows the saved jvvoice service and the locked public profile on the line', async () => {
    const { getWhatsAppChannelBinding, saveWhatsAppVoiceService } = await import('../../../api/agentive');
    vi.mocked(getWhatsAppChannelBinding).mockResolvedValue({
      binding: {
        id: 'b1',
        jvconnect_base_url: 'https://connect.example',
        enabled: true,
        api_key_last4: '7Vxt',
        calling_enabled: true,
        calling_grant_id: 'grant-1',
        calling_revision: 3,
        jvvoice_base_url: 'https://voice.example',
        jvvoice_api_key_last4: 'sFOk',
        jvconnect_calling_status: 'ENABLED',
      },
    });
    vi.mocked(saveWhatsAppVoiceService).mockResolvedValue({
      binding: {
        id: 'b1',
        jvconnect_base_url: 'https://connect.example',
        enabled: true,
        calling_enabled: true,
        calling_grant_id: 'grant-1',
        calling_revision: 3,
        jvvoice_base_url: 'https://voice.example',
        jvvoice_api_key_last4: 'sFOk',
      },
    });
    vi.mocked(managedChannelsApi.list).mockResolvedValue([{
      definition: {
        slug: 'whatsapp', provider: 'jvconnect', display_name: 'WhatsApp',
        description: 'Line', setup_kind: 'managed-text-v1', version: 1,
      },
      connected: true, state: 'active', action: 'configure', can_enable: false,
      enabled: true, provision_id: 'grant-1', route_epoch: '10:epoch',
      configuration_kind: 'published-public-profile-v1',
    }]);
    vi.mocked(managedChannelsApi.profileConfiguration).mockResolvedValue({
      kind: 'published-public-profile-v1',
      provision_id: 'grant-1', route_epoch: '10:epoch', profile_revision: 2,
      profile_key: 'public', published_version: 1, editable: false,
      eligible_profiles: [{ key: 'public', name: 'Public assistant' }],
    });
    list.mockResolvedValue({
      packages: [{
        id: 'whatsapp', name: 'WhatsApp', description: 'Workspace line.',
        version: '1.0.0', capabilities: ['channel'], host_managed: true, configuration: [],
        grant: { edge: 'USES_WHATSAPP_LINE', present: true, id: 'b1', enabled: true },
      }],
      rejected: [],
      installations: [],
    });
    vi.mocked(getWhatsAppLineReachability).mockResolvedValueOnce({
      webhook: { state: 'ok' },
      voice: { state: 'warn' },
    });
    render(
      <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
        <ConfirmProvider><PackageDetailFixture id="whatsapp" /></ConfirmProvider>
      </QueryClientProvider>,
    );

    expect(await screen.findByRole('tab', { name: 'Messaging' })).toHaveAttribute('aria-selected', 'true');
    expect(await screen.findByText('JV Connect - Healthy')).toBeInTheDocument();
    expect(screen.getByText('JV Voice - Unexpected')).toBeInTheDocument();
    expect(screen.queryByText(/Linking your own phone does not change it/)).not.toBeInTheDocument();
    expect(await screen.findByText(/key ending 7Vxt is saved/)).toBeInTheDocument();
    expect(screen.queryByLabelText('jvvoice base URL')).not.toBeInTheDocument();
    expect(screen.queryByRole('combobox', { name: 'Published agent profile' })).not.toBeInTheDocument();
    expect(screen.queryByText(/answers their calls when calling is on/)).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('tab', { name: 'Calling' }));
    expect(await screen.findByLabelText('jvvoice base URL')).toHaveValue('https://voice.example');
    expect(screen.getByText(/jvvoice key ending sFOk/)).toBeInTheDocument();
    expect(screen.queryByRole('combobox', { name: 'Published agent profile' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Disable line to change profile' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Enable line' })).not.toBeInTheDocument();
    expect(screen.queryByRole('region', { name: 'Personal WhatsApp number' })).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Save voice service' }));
    await waitFor(() => expect(saveWhatsAppVoiceService).toHaveBeenCalledWith({
      jvvoice_base_url: 'https://voice.example', api_key: '',
    }));
    expect(managedChannelsApi.change).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('tab', { name: 'People' }));
    expect(await screen.findByRole('region', { name: 'People' })).toBeInTheDocument();
    expect(screen.getByRole('region', { name: 'Personal WhatsApp number' })).toBeInTheDocument();
    expect(screen.getByRole('region', { name: 'Unknown contacts' })).toBeInTheDocument();
    expect(screen.getByText(/answers their calls when calling is on/)).toBeInTheDocument();
    expect(screen.getByRole('combobox', { name: 'Published agent profile' })).toBeDisabled();
    expect(screen.queryByLabelText('jvvoice base URL')).not.toBeInTheDocument();
  });

  it('hides the voice service fields while calling is off', async () => {
    const { getWhatsAppChannelBinding } = await import('../../../api/agentive');
    vi.mocked(getWhatsAppChannelBinding).mockResolvedValue({
      binding: {
        id: 'b1',
        jvconnect_base_url: 'https://connect.example',
        enabled: true,
        calling_enabled: false,
        calling_grant_id: 'grant-1',
        calling_revision: 1,
        jvvoice_base_url: 'https://voice.example',
        jvvoice_api_key_last4: 'sFOk',
      },
    });
    list.mockResolvedValue({
      packages: [{
        id: 'whatsapp', name: 'WhatsApp', description: 'Workspace line.',
        version: '1.0.0', capabilities: ['channel'], host_managed: true, configuration: [],
        grant: { edge: 'USES_WHATSAPP_LINE', present: true, id: 'b1', enabled: true },
      }],
      rejected: [],
      installations: [],
    });
    render(
      <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
        <ConfirmProvider><PackageDetailFixture id="whatsapp" /></ConfirmProvider>
      </QueryClientProvider>,
    );

    fireEvent.click(await screen.findByRole('tab', { name: 'Calling' }));
    expect(await screen.findByRole('button', { name: /Voice calling/ })).toHaveAttribute('aria-pressed', 'false');
    expect(screen.queryByLabelText('jvvoice base URL')).not.toBeInTheDocument();
    expect(screen.queryByLabelText('jvvoice API key')).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Save voice service' })).not.toBeInTheDocument();
    expect(screen.getByText(/jvvoice key ending sFOk/)).toBeInTheDocument();
  });
});
