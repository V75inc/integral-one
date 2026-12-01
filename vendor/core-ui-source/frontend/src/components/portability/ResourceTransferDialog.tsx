import { useEffect, useRef, useState } from 'react';
import { Download, Upload } from 'lucide-react';
import { Button, LINE_ICON_STROKE } from '../ui';
import { Input, Surface, Text } from '../../ui';
import { FormDialog } from '../../templates';
import { useToast } from '../../context/ToastContext';
import { portableApi, type ExportMode, type ResourceKind, type TransferSummary } from '../../api/portable';

type Item = { id: string; name?: string; title?: string };
interface Props {
  open: boolean;
  kind: ResourceKind;
  workspaceId: string;
  appId?: string;
  onClose(): void;
  onImported?(): void;
}

function countLabel(count: number, single: string, plural = `${single}s`) {
  return `${count} ${count === 1 ? single : plural}`;
}

function message(error: unknown): string {
  const value = error as { response?: { data?: { detail?: string | { message?: string }; message?: string } }; message?: string };
  const data = value.response?.data;
  return (typeof data?.detail === 'string' ? data.detail : data?.detail?.message) || data?.message || value.message || 'Transfer failed. Please try again.';
}

export function ResourceTransferDialog({ open, kind, workspaceId, appId, onClose, onImported }: Props) {
  const { showToast } = useToast();
  const [tab, setTab] = useState<'export' | 'import'>('export');
  const [mode, setMode] = useState<ExportMode | 'available'>('configuration');
  const [items, setItems] = useState<Item[]>([]);
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [cursor, setCursor] = useState<string>();
  const [loading, setLoading] = useState(false);
  const [failed, setFailed] = useState(false);
  const [busy, setBusy] = useState(false);
  const [file, setFile] = useState<File | null>(null);
  const [includeData, setIncludeData] = useState(false);
  const [preview, setPreview] = useState<TransferSummary | null>(null);
  const [filter, setFilter] = useState('');
  const generation = useRef(0);
  const title = kind === 'app' ? 'Apps' : 'Tracks';

  useEffect(() => {
    const current = ++generation.current;
    if (!open) return;
    setTab('export'); setMode('configuration'); setSelected(new Set()); setFile(null);
    setPreview(null); setBusy(false); setFilter(''); setItems([]); setCursor(undefined); setFailed(false); setLoading(true);
    portableApi.list(kind, undefined, appId).then(page => {
      if (generation.current !== current) return;
      setItems(page.items); setCursor(page.cursor);
    }).catch(error => {
      if (generation.current !== current) return;
      setFailed(true); showToast(message(error), 'error');
    }).finally(() => { if (generation.current === current) setLoading(false); });
    return () => { generation.current++; };
  }, [open, workspaceId, kind, appId, showToast]);

  const more = async () => {
    const current = generation.current;
    setLoading(true);
    try {
      const page = await portableApi.list(kind, cursor, appId);
      if (generation.current !== current) return;
      setItems(previous => [...new Map([...previous, ...page.items].map(item => [item.id, item])).values()]);
      setCursor(page.cursor === cursor ? undefined : page.cursor); setFailed(false);
    } catch (error) { if (generation.current === current) { setFailed(true); showToast(message(error), 'error'); } }
    finally { if (generation.current === current) setLoading(false); }
  };

  const confirm = async () => {
    const current = generation.current;
    setBusy(true);
    try {
      if (tab === 'export') {
        const { blob, omittedCount } = mode === 'available'
          ? await portableApi.exportAvailableAppData([...selected])
          : { blob: await portableApi.export(kind, [...selected], mode), omittedCount: 0 };
        if (generation.current !== current) return;
        const url = URL.createObjectURL(blob);
        const anchor = document.createElement('a');
        const downloadMode = mode === 'configuration' ? mode : 'full';
        anchor.href = url;
        anchor.download = `integral-${kind}s-${omittedCount ? 'partial' : downloadMode}.integral.zip`;
        document.body.appendChild(anchor); anchor.click(); anchor.remove();
        window.setTimeout(() => URL.revokeObjectURL(url), 1000);
        showToast(omittedCount
          ? `Partial export downloaded. Omitted ${countLabel(omittedCount, 'record')} with missing required links or files.`
          : 'Export downloaded.', 'success');
        onClose();
      } else if (file && (!preview || preview.package_restore?.ready === false)) {
        const result = await portableApi.preview(file);
        if (generation.current !== current) return;
        if (result.kind !== kind) throw new Error(`This archive contains ${result.kind === 'app' ? 'Apps' : 'Tracks'}. Import it from Manage ${result.kind === 'app' ? 'Apps' : 'Tracks'}.`);
        setIncludeData(false);
        setPreview(result);
      } else if (file) {
        const result = await portableApi.import(file, appId, includeData);
        if (generation.current !== current) return;
        const skipped = result.skipped_entry_count || 0;
        showToast(
          skipped
            ? `Imported ${countLabel(result.apps || result.tracks, kind === 'app' ? 'App' : 'Track')}. Skipped ${countLabel(skipped, 'record')} with missing required links.`
            : `Imported ${countLabel(result.apps || result.tracks, kind === 'app' ? 'App' : 'Track')}.`,
          'success',
        );
        onImported?.(); onClose();
      }
    } catch (error) {
      if (generation.current !== current) return;
      // Blob error responses still contain the API's actionable JSON summary.
      const blob = (error as { response?: { data?: unknown } }).response?.data;
      if (blob instanceof Blob) {
        try { showToast(message({ response: { data: JSON.parse(await blob.text()) } }), 'error'); }
        catch { showToast(message(error), 'error'); }
      } else showToast(message(error), 'error');
    } finally { if (generation.current === current) setBusy(false); }
  };

  const visible = items.filter(item => (item.name || item.title || '').toLocaleLowerCase().includes(filter.toLocaleLowerCase()));
  const toggleSelected = (id: string) => setSelected(previous => {
    const next = new Set(previous);
    if (next.has(id)) next.delete(id);
    else if (next.size >= 100) return previous;
    else next.add(id);
    return next;
  });
  const previewPackages = preview?.packages?.length
    ? preview.packages
    : preview?.package
      ? [preview.package]
      : [];
  const packageBlocked = preview?.package_restore?.ready === false;
  return <FormDialog open={open} onClose={() => { if (!busy) onClose(); }} title={`Import / export ${title}`}
    onConfirm={() => void confirm()} submitLabel={tab === 'export' ? 'Download export' : preview ? (packageBlocked ? 'Check again' : previewPackages.length ? 'Install and import' : 'Import copies') : 'Preview import'}
    submitLoading={busy} submitDisabled={tab === 'export' ? !selected.size || loading : !file}>
    <div className="flex gap-2" role="tablist" aria-label="Transfer direction">
      <Button role="tab" aria-selected={tab === 'export'} variant={tab === 'export' ? 'primary' : 'ghost'} disabled={busy} icon={<Download size={16} strokeWidth={LINE_ICON_STROKE} />} onClick={() => setTab('export')}>Export</Button>
      <Button role="tab" aria-selected={tab === 'import'} variant={tab === 'import' ? 'primary' : 'ghost'} disabled={busy} icon={<Upload size={16} strokeWidth={LINE_ICON_STROKE} />} onClick={() => setTab('import')}>Import</Button>
    </div>
    {tab === 'export' ? <div className="space-y-4">
      <fieldset disabled={busy} className="space-y-2">
        <legend className="mb-2"><Text variant="body-sm" weight="medium">What to include</Text></legend>
        <Surface as="label" padding="md" tone={mode === 'configuration' ? 'panel-2' : 'panel'} hoverTone="panel-2" className="grid cursor-pointer grid-cols-[1rem_minmax(0,1fr)] items-start gap-3">
          <input className="mt-0.5 h-4 w-4 accent-[var(--brand-accent)]" type="radio" name="export-mode" checked={mode === 'configuration'} onChange={() => setMode('configuration')} />
          <span className="min-w-0"><Text variant="body-sm" weight="medium" as="span" className="block">Configuration only</Text><Text variant="body-sm" tone="muted" as="span" className="block">Structure, fields, tags and saved views. No records or files.</Text></span>
        </Surface>
        <Surface as="label" padding="md" tone={mode === 'full' ? 'panel-2' : 'panel'} hoverTone="panel-2" className="grid cursor-pointer grid-cols-[1rem_minmax(0,1fr)] items-start gap-3">
          <input className="mt-0.5 h-4 w-4 accent-[var(--brand-accent)]" type="radio" name="export-mode" checked={mode === 'full'} onChange={() => setMode('full')} />
          <span className="min-w-0"><Text variant="body-sm" weight="medium" as="span" className="block">Configuration and data</Text><Text variant="body-sm" tone="muted" as="span" className="block">Also includes records, their relationships and attached files.</Text></span>
        </Surface>
        {kind === 'app' && (
        <Surface as="label" padding="md" tone={mode === 'available' ? 'panel-2' : 'panel'} hoverTone="panel-2" className="grid cursor-pointer grid-cols-[1rem_minmax(0,1fr)] items-start gap-3">
          <input className="mt-0.5 h-4 w-4 accent-[var(--brand-accent)]" type="radio" name="export-mode" checked={mode === 'available'} onChange={() => setMode('available')} />
          <span className="min-w-0"><Text variant="body-sm" weight="medium" as="span" className="block">Configuration and available data</Text><Text variant="body-sm" tone="muted" as="span" className="block">Omit records with missing required links or files and report how many were skipped.</Text></span>
        </Surface>
        )}
      </fieldset>
      <Text variant="body-sm" weight="medium">Choose {title} to export</Text>
      <Input aria-label={`Filter loaded ${title}`} placeholder={`Find in loaded ${title}…`} value={filter} disabled={busy} onChange={event => setFilter(event.target.value)} />
      <Surface padding="sm" tone="panel-2" className="max-h-48 space-y-1 overflow-y-auto" aria-label={`Choose ${title} to export`}>
        {visible.map(item => <Surface as="label" key={item.id} padding="sm" border="none" hoverTone="panel-2" className="flex cursor-pointer items-center gap-3">
          <input className="h-4 w-4 shrink-0 accent-[var(--brand-accent)]" type="checkbox" disabled={busy || (!selected.has(item.id) && selected.size >= 100)} checked={selected.has(item.id)} onChange={() => toggleSelected(item.id)} />
          <Text as="span">{item.name || item.title}</Text>
        </Surface>)}
        {!loading && !visible.length && <Text variant="body-sm" tone="muted">No {title} found.</Text>}
        {loading && <div role="status"><Text variant="body-sm" tone="muted">Loading…</Text></div>}
      </Surface>
      <div className="flex items-center justify-between gap-3"><Text variant="body-sm" tone="muted">{selected.size} selected</Text>{(cursor || failed) && <Button variant="ghost" size="sm" disabled={busy || loading} onClick={() => void more()}>{failed ? 'Retry' : 'Load more'}</Button>}</div>
      <Text variant="body-sm" tone="muted">{kind === 'app'
        ? 'Select related Apps together to preserve links. Packaged Apps include their runtime in the ZIP. Exports are limited to 50 MiB.'
        : `Select related ${title} together to preserve links between their records. Exports are limited to 50 MiB.`}</Text>
    </div> : <div className="space-y-4">
      <Text variant="body-sm" tone="muted">
        Choose an Integral export (.integral.zip). On another machine or folder, run Core (`integral up`), then import here.
        Packaged Apps require the exact package already admitted by a host operator. Imported {title} are new private copies {appId ? 'inside this App' : 'in this workspace'}.
        Full-data archives need related Apps/Tracks together. Export reports broken required links; import reports any skipped records.
      </Text>
      <input aria-label="Integral archive" type="file" accept=".zip" disabled={busy} onChange={event => { setFile(event.target.files?.[0] || null); setPreview(null); }} />
      {preview && <Surface padding="md" tone="panel-2" className="space-y-3">
        <Text weight="medium">Archive contents</Text>
        <ul className="max-h-40 list-inside list-disc overflow-y-auto">{preview.names.map((name, index) => <li key={index}>{name}</li>)}</ul>
        <Text variant="body-sm">{countLabel(preview.apps, 'App')} · {countLabel(preview.tracks, 'Track')} · {countLabel(preview.entries, 'record')} · {countLabel(preview.attachments, 'attachment')}</Text>
        {!packageBlocked && preview.mode === 'full' && preview.entries > 0 && <label className="flex cursor-pointer items-center gap-3">
          <input type="checkbox" className="h-4 w-4 shrink-0 accent-[var(--brand-accent)]" checked={includeData} disabled={busy}
            onChange={event => setIncludeData(event.target.checked)} />
          <Text variant="body-sm" weight="medium">Include records and attachments</Text>
        </label>}
        {packageBlocked ? <Text as="p" variant="body-sm" role="alert">{preview.package_restore?.message || 'The destination package is unavailable for restore.'}</Text> : <Text as="p" variant="body-sm" tone="muted" role="status">{includeData
          ? `Importing configuration, ${countLabel(preview.entries, 'record')} and ${countLabel(preview.attachments, 'attachment')}.`
          : 'Importing configuration only.'}</Text>}
        {previewPackages.length === 1 && <Text variant="body-sm">{packageBlocked ? 'Requires admitted package' : 'Uses admitted package'} <Text as="span" weight="medium">{previewPackages[0].slug}{previewPackages[0].version ? ` ${previewPackages[0].version}` : ''}</Text> to create new Apps. The destination must already have the matching packages.</Text>}
        {previewPackages.length > 1 && <Text variant="body-sm">{packageBlocked ? 'Requires admitted packages' : 'Uses admitted packages'} <Text as="span" weight="medium">{previewPackages.map(pkg => `${pkg.slug}${pkg.version ? ` ${pkg.version}` : ''}`).join(', ')}</Text> to create new Apps. The destination must already have the matching packages.</Text>}
        <Text variant="body-sm" tone="muted">Existing content stays in place. Sharing permissions, credentials and activity history are not imported.</Text>
      </Surface>}
    </div>}
  </FormDialog>;
}
