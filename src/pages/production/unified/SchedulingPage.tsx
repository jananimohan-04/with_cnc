import { useEffect, useState } from 'react';
import { PlannedTimeline } from './PlannedTimeline';
import { ComparisonTimeline } from './ComparisonPage';
import { ActualTimeline } from './ActualPage';
import { ActualListView } from './ActualListView';
import { PlannedListView } from './PlannedListView';
import { SchedulingCalendarView } from './SchedulingCalendarView';
import { MachineHoursCalendar } from './MachineHoursCalendar';
import { UnscheduledTasksPage } from './UnscheduledTasksPage';
import { useHeaderKpis } from '@/contexts/HeaderKpiContext';

type SchedulingTab =
  | 'planned'
  | 'actual'
  | 'comparison'
  | 'unscheduled_tasks'
  | 'actual_list'
  | 'planned_list'
  | 'calendar'
  | 'machine_hours';

const SCHEDULING_TABS: { id: SchedulingTab; label: string }[] = [
  { id: 'planned', label: 'Planned Timeline' },
  { id: 'actual', label: 'Actual Timeline' },
  { id: 'comparison', label: 'Comparison' },
  { id: 'unscheduled_tasks', label: 'Unscheduled Tasks' },
  { id: 'actual_list', label: 'Actual (List View)' },
  { id: 'planned_list', label: 'Planned (List View)' },
  { id: 'calendar', label: 'Calendar' },
  { id: 'machine_hours', label: 'Machine Hours' },
];

// Scheduling views: Planned Timeline, Actual Timeline, Comparison, Unscheduled Tasks backlog,
// Actual / Planned list views, Calendar, and Machine Hours.
export function SchedulingPage() {
  const [tab, setTab] = useState<SchedulingTab>('planned');
  // Tabs live in the top bar on desktop (same line as date/profile); the local
  // row below stays only for smaller screens. Cleared on unmount.
  const { setTabs } = useHeaderKpis();

  useEffect(() => {
    setTabs(
      SCHEDULING_TABS.map((t) => ({
        label: t.label,
        active: t.id === tab,
        onClick: () => setTab(t.id),
      })),
    );
    return () => setTabs([]);
  }, [tab, setTabs]);

  return (
    <div className="space-y-4">
      <div className="flex lg:hidden gap-1 border-b border-slate-200 overflow-x-auto pb-1" role="tablist">
        {SCHEDULING_TABS.map((t) => (
          <button
            key={t.id}
            role="tab"
            aria-selected={tab === t.id}
            onClick={() => setTab(t.id)}
            className={`px-4 py-2 text-sm font-semibold border-b-2 -mb-px transition-colors ${
              tab === t.id
                ? 'border-brand-600 text-brand-700'
                : 'border-transparent text-slate-300 hover:text-white'
            }`}
          >
            {t.label}
          </button>
        ))}
      </div>
      {tab === 'planned' && <PlannedTimeline />}
      {tab === 'actual' && <ActualTimeline />}
      {tab === 'comparison' && <ComparisonTimeline />}
      {tab === 'unscheduled_tasks' && (
        <UnscheduledTasksPage
          onScheduled={(mode) => setTab(mode === 'actual' ? 'actual' : 'planned')}
        />
      )}
      {tab === 'actual_list' && <ActualListView />}
      {tab === 'planned_list' && <PlannedListView />}
      {tab === 'calendar' && <SchedulingCalendarView />}
      {tab === 'machine_hours' && <MachineHoursCalendar />}
    </div>
  );
}
