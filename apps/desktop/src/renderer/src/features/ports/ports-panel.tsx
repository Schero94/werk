import type {Place} from '@n8n-loop/protocol/host-api/inputs';
import type {ListeningPort} from '@n8n-loop/protocol/host-api/ports';
import {ExternalLinkIcon, InfoIcon, Trash2Icon} from 'lucide-react';
import {useState} from 'react';

import {CopyButton} from '@/components/copy-button';
import {Button} from '@/components/ui/button';
import {
  ContextMenu,
  ContextMenuContent,
  ContextMenuTrigger,
} from '@/components/ui/context-menu';
import {
  DropdownMenuItem,
  DropdownMenuSeparator,
} from '@/components/ui/dropdown-menu';
import {Tooltip, TooltipContent, TooltipTrigger} from '@/components/ui/tooltip';
import {local as localApi} from '@/lib/host';

import {Section} from '../changes/source-control';
import {PortDetailsDialog} from './port-details-dialog';
import {usePorts} from './use-ports';

function urlFor(port: ListeningPort): string {
  return `http://localhost:${port.port}`;
}

/** The port's full info as JSON, for "Copy details". */
function detailsJson(port: ListeningPort): string {
  return JSON.stringify(
    {
      port: port.port,
      protocol: port.protocol,
      address: port.bindAddress,
      pid: port.pid,
      process: port.processName,
      command: port.command,
    },
    null,
    2,
  );
}

function PortRow({
  port,
  onOpenUrl,
  onStop,
  onShowDetails,
}: {
  port: ListeningPort;
  onOpenUrl: (url: string) => void;
  onStop: (port: ListeningPort) => void;
  onShowDetails: (port: ListeningPort) => void;
}) {
  const url = urlFor(port);
  // The host stops only this checkout's servers.
  const canStop = port.ownedByPlace && port.pid !== null;

  return (
    <ContextMenu>
      <ContextMenuTrigger
        render={
          <div className="group flex items-center gap-2 rounded px-2 py-1.5 hover:bg-surface-card" />
        }
      >
        <div className="min-w-0 flex-1">
          <div className="flex min-w-0 items-center gap-1.5">
            <span className="type-small-strong text-ink">:{port.port}</span>
            <span className="truncate type-small text-muted-ink">
              {port.processName ??
                (port.pid ? `PID ${port.pid}` : 'Unknown process')}
            </span>
          </div>
          {port.command && (
            <div className="truncate type-caption text-muted-soft">
              {port.command}
            </div>
          )}
        </div>
        <div className="flex shrink-0 items-center gap-0.5 opacity-0 transition-opacity group-hover:opacity-100 group-focus-within:opacity-100">
          <Tooltip>
            <TooltipTrigger
              render={
                <Button
                  variant="ghost"
                  size="icon-xs"
                  aria-label="Open in browser"
                  onClick={() => onOpenUrl(url)}
                />
              }
            >
              <ExternalLinkIcon />
            </TooltipTrigger>
            <TooltipContent>Open in browser</TooltipContent>
          </Tooltip>
          <CopyButton text={url} label="Copy address" className="opacity-100" />
          <Tooltip>
            <TooltipTrigger
              render={
                <Button
                  variant="ghost"
                  size="icon-xs"
                  aria-label="Show details"
                  onClick={() => onShowDetails(port)}
                />
              }
            >
              <InfoIcon />
            </TooltipTrigger>
            <TooltipContent>Show details</TooltipContent>
          </Tooltip>
          {canStop && (
            <Tooltip>
              <TooltipTrigger
                render={
                  <Button
                    variant="ghost"
                    size="icon-xs"
                    className="text-muted-ink hover:text-destructive"
                    aria-label="Stop process"
                    onClick={() => onStop(port)}
                  />
                }
              >
                <Trash2Icon />
              </TooltipTrigger>
              <TooltipContent>Stop process</TooltipContent>
            </Tooltip>
          )}
        </div>
      </ContextMenuTrigger>
      <ContextMenuContent>
        <DropdownMenuItem onClick={() => onOpenUrl(url)}>
          Open in browser
        </DropdownMenuItem>
        <DropdownMenuItem
          onClick={() => void navigator.clipboard.writeText(url)}
        >
          Copy address
        </DropdownMenuItem>
        <DropdownMenuItem
          onClick={() => void navigator.clipboard.writeText(detailsJson(port))}
        >
          Copy details
        </DropdownMenuItem>
        <DropdownMenuItem onClick={() => onShowDetails(port)}>
          Show details
        </DropdownMenuItem>
        <DropdownMenuSeparator />
        <DropdownMenuItem
          variant="destructive"
          disabled={!canStop}
          onClick={() => onStop(port)}
        >
          Stop process
        </DropdownMenuItem>
      </ContextMenuContent>
    </ContextMenu>
  );
}

/** The right panel's Ports tab: the ports the checkout's servers listen on. */
export function PortsPanel(props: {
  place: Place | null;
  /** Whether the tab is in front, so it polls only while seen. */
  active: boolean;
  /** Opens a link (a server's address) in the app's browser. */
  onOpenUrl: (url: string) => void;
}) {
  const {place, active, onOpenUrl} = props;
  const {ports, error, stop} = usePorts(place, active);
  const [details, setDetails] = useState<ListeningPort | null>(null);
  const [mineOpen, setMineOpen] = useState(true);
  // Every other server on the machine: noise unless asked for.
  const [otherOpen, setOtherOpen] = useState(false);

  if (!place)
    return (
      <p className="px-4 py-2 type-small text-muted-ink">
        Ports aren't shown for a cloud checkout.
      </p>
    );

  if (!localApi())
    return (
      <p className="px-4 py-2 type-small text-muted-ink">
        Ports need a host running on this machine.
      </p>
    );

  const handleStop = (port: ListeningPort) => {
    if (!confirm(`Stop the process listening on :${port.port}?`)) return;
    void stop(port);
  };

  const mine = ports.filter(p => p.ownedByPlace);
  const other = ports.filter(p => !p.ownedByPlace);

  return (
    <div className="flex h-full flex-col overflow-y-auto">
      {error && (
        <p className="px-4 py-2 type-small text-destructive">{error}</p>
      )}
      <Section
        title="This checkout"
        count={mine.length}
        open={mineOpen}
        onToggle={() => setMineOpen(o => !o)}
      />
      {mineOpen && mine.length === 0 && !error && (
        <p className="px-4 py-1 type-small text-muted-ink">
          No servers running in this checkout.
        </p>
      )}
      {mineOpen && mine.length > 0 && (
        <div className="px-2">
          {mine.map(p => (
            <PortRow
              key={`${p.pid}:${p.port}`}
              port={p}
              onOpenUrl={onOpenUrl}
              onStop={handleStop}
              onShowDetails={setDetails}
            />
          ))}
        </div>
      )}
      {other.length > 0 && (
        <Section
          title="Other"
          count={other.length}
          open={otherOpen}
          onToggle={() => setOtherOpen(o => !o)}
        />
      )}
      {otherOpen && other.length > 0 && (
        <div className="px-2">
          {other.map(p => (
            <PortRow
              key={`${p.pid}:${p.port}`}
              port={p}
              onOpenUrl={onOpenUrl}
              onStop={handleStop}
              onShowDetails={setDetails}
            />
          ))}
        </div>
      )}
      <PortDetailsDialog port={details} onClose={() => setDetails(null)} />
    </div>
  );
}
