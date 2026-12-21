import { Layers, PanelLeftClose, PanelLeftOpen } from 'lucide-react';
import { Card } from '../../../components/ui';
import { GroupRow } from './GroupRow';

export function GroupSidebar({
  open,
  onToggle,
  groups,
  selected,
  onSelect,
}: {
  open: boolean;
  onToggle: () => void;
  groups: { id: number; name: string; color: string; total: number; online: number; offline: number }[];
  selected: string;
  onSelect: (name: string) => void;
}) {
  const totals = groups.reduce(
    (acc, g) => ({ total: acc.total + g.total, online: acc.online + g.online, offline: acc.offline + g.offline }),
    { total: 0, online: 0, offline: 0 }
  );
  return (
    <Card id="device-groups" className={open ? '!p-4' : '!w-fit !p-1.5'}>
      <div className={`flex items-center gap-2.5 ${open ? '' : 'justify-center'}`}>
        {open ? (
          <>
            <span className="grid h-8 w-8 shrink-0 place-items-center rounded-xl bg-gradient-to-br from-brand-50 to-brand-100/70 text-brand-600 ring-1 ring-inset ring-brand-200/50">
              <Layers size={16} />
            </span>
            <h3 className="truncate text-[14px] font-semibold tracking-tight text-ink-800">گروه‌های تجهیزات</h3>
          </>
        ) : null}
        <button
          type="button"
          className={`btn-ghost btn-xs btn-icon ${open ? 'ms-auto' : ''}`}
          onClick={onToggle}
          aria-expanded={open}
          aria-controls="device-group-list"
          title={open ? 'بستن گروه‌ها' : 'بازکردن گروه‌ها'}
          aria-label={open ? 'بستن گروه‌ها' : 'بازکردن گروه‌ها'}
        >
          {open ? <PanelLeftClose size={15} /> : <PanelLeftOpen size={15} />}
        </button>
      </div>
      <div id="device-group-list" hidden={!open} className="mt-3.5 space-y-1.5">
        <GroupRow
          name="همه گروه‌ها"
          color="#2563eb"
          total={totals.total}
          online={totals.online}
          offline={totals.offline}
          active={!selected}
          onClick={() => onSelect('')}
        />
        {groups.map((g) => (
          <GroupRow
            key={g.id}
            name={g.name}
            color={g.color}
            total={g.total}
            online={g.online}
            offline={g.offline}
            active={selected === g.name}
            onClick={() => onSelect(selected === g.name ? '' : g.name)}
          />
        ))}
        {groups.length === 0 ? <p className="py-4 text-center text-[11px] text-ink-400">گروهی تعریف نشده است</p> : null}
      </div>
    </Card>
  );
}
