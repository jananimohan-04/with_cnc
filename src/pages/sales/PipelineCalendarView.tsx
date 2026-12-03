import React, { useEffect, useMemo, useState } from 'react';
import { ChevronLeft, ChevronRight, Calendar as CalendarIcon, Clock } from 'lucide-react';
import { KanbanCard } from './SalesPipelinePage';

interface PipelineCalendarViewProps {
  cards: KanbanCard[];
  onView: (card: KanbanCard) => void;
  /** Text from the top "Search cards" box: matching entries are highlighted, the rest faded, and listed on the right. */
  search?: string;
}

export function PipelineCalendarView({ cards, onView, search = '' }: PipelineCalendarViewProps) {
  const [currentDate, setCurrentDate] = useState(new Date());
  const [calendarViewMode, setCalendarViewMode] = useState<'month' | 'week' | 'day'>('month');

  const daysInMonth = new Date(currentDate.getFullYear(), currentDate.getMonth() + 1, 0).getDate();
  const firstDayOfMonth = new Date(currentDate.getFullYear(), currentDate.getMonth(), 1).getDay();

  const prevPeriod = () => {
    if (calendarViewMode === 'month') setCurrentDate(new Date(currentDate.getFullYear(), currentDate.getMonth() - 1, 1));
    else if (calendarViewMode === 'week') setCurrentDate(new Date(currentDate.getTime() - 7 * 24 * 60 * 60 * 1000));
    else setCurrentDate(new Date(currentDate.getTime() - 24 * 60 * 60 * 1000));
  };
  const nextPeriod = () => {
    if (calendarViewMode === 'month') setCurrentDate(new Date(currentDate.getFullYear(), currentDate.getMonth() + 1, 1));
    else if (calendarViewMode === 'week') setCurrentDate(new Date(currentDate.getTime() + 7 * 24 * 60 * 60 * 1000));
    else setCurrentDate(new Date(currentDate.getTime() + 24 * 60 * 60 * 1000));
  };
  const goToday = () => setCurrentDate(new Date());

  // Extract upcoming events
  const allEvents = cards.map(c => ({
    card: c,
    date: new Date(c.raw?.next_action_date || c.date),
    title: c.raw?.next_action || c.stage,
  })).sort((a, b) => a.date.getTime() - b.date.getTime());

  // Search: every word must be found in the card (ref no, company, part, numbers, products)
  const words = useMemo(() => search.toLowerCase().split(/s+/).filter(Boolean), [search]);
  const searching = words.length > 0;
  const cardText = (c: KanbanCard) => {
    const r = (c.raw || {}) as any;
    return [c.refNo, c.customer, c.part, c.stage, c.status, r.next_action, r.po_no, r.customer_po_no, r.invoice_no, r.delivery_no,
      r.order_no, r.quote_no, r.enquiry_no, r.part_name, r.product_name, r.customer_name,
      typeof r.items === 'string' ? r.items : r.items ? JSON.stringify(r.items) : '']
      .filter(Boolean).join(' ').toLowerCase();
  };
  const isMatch = (c: KanbanCard) => !searching || words.every(w => cardText(c).includes(w));
  const matches = searching ? allEvents.filter(e => isMatch(e.card) && !Number.isNaN(e.date.getTime())) : [];
  // style of an entry while searching: found = highlighted, others faded
  const hl = (c: KanbanCard) => (!searching ? '' : isMatch(c) ? ' ring-2 ring-amber-400 !bg-amber-100 !text-amber-900 shadow-md' : ' opacity-30');

  // jump to the first match when nothing matching is in the month on screen
  useEffect(() => {
    if (!matches.length) return;
    const inView = matches.some(e => e.date.getMonth() === currentDate.getMonth() && e.date.getFullYear() === currentDate.getFullYear());
    if (!inView) setCurrentDate(new Date(matches[0].date.getFullYear(), matches[0].date.getMonth(), 1));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [search]);

  const upcomingEvents = searching ? matches.slice(0, 50) : allEvents.filter(e => e.date >= new Date(new Date().setHours(0,0,0,0))).slice(0, 5);

  const getEventsForDay = (dateToCheck: Date) => {
    return allEvents.filter(e => 
      e.date.getDate() === dateToCheck.getDate() && 
      e.date.getMonth() === dateToCheck.getMonth() && 
      e.date.getFullYear() === dateToCheck.getFullYear()
    );
  };

  const getStageColor = (stage: string) => {
    switch (stage) {
      case 'Enquiry': return 'bg-blue-100 text-blue-700 border-blue-200';
      case 'Quotation': return 'bg-purple-100 text-purple-700 border-purple-200';
      case 'Sales Order': return 'bg-emerald-100 text-emerald-700 border-emerald-200';
      default: return 'bg-slate-100 text-slate-700 border-slate-200';
    }
  };

  return (
    <div className="bg-white rounded-xl shadow-sm border border-slate-200 overflow-hidden flex h-full min-h-[340px]">
      
      {/* Calendar Grid Area */}
      <div className="flex-1 min-w-0 flex flex-col border-r border-slate-200">
        <div className="px-3 py-1.5 border-b border-slate-200 flex justify-between items-center bg-slate-50 shrink-0">
          <div className="flex items-center gap-3">
            <h2 className="text-sm font-bold text-slate-800">
              {calendarViewMode === 'day' 
                ? currentDate.toLocaleDateString('default', { weekday: 'long', month: 'long', day: 'numeric', year: 'numeric' })
                : currentDate.toLocaleString('default', { month: 'long', year: 'numeric' })}
            </h2>
            <div className="flex items-center gap-0.5 bg-white rounded-lg border border-slate-200 p-0.5">
              <button onClick={prevPeriod} className="p-1 hover:bg-slate-100 rounded-md transition-colors text-slate-600"><ChevronLeft className="w-4 h-4" /></button>
              <button onClick={goToday} className="px-2 py-0.5 text-xs font-medium hover:bg-slate-100 rounded-md transition-colors text-slate-700">Today</button>
              <button onClick={nextPeriod} className="p-1 hover:bg-slate-100 rounded-md transition-colors text-slate-600"><ChevronRight className="w-4 h-4" /></button>
            </div>
          </div>
          <div className="flex bg-white rounded-lg border border-slate-200 p-0.5">
            <button onClick={() => setCalendarViewMode('month')} className={`px-2.5 py-0.5 text-xs font-semibold rounded-md shadow-sm transition-all ${calendarViewMode === 'month' ? 'bg-brand-50 text-brand-700' : 'text-slate-600 hover:text-slate-900 hover:bg-slate-50'}`}>Month</button>
            <button onClick={() => setCalendarViewMode('week')} className={`px-2.5 py-0.5 text-xs font-semibold rounded-md shadow-sm transition-all ${calendarViewMode === 'week' ? 'bg-brand-50 text-brand-700' : 'text-slate-600 hover:text-slate-900 hover:bg-slate-50'}`}>Week</button>
            <button onClick={() => setCalendarViewMode('day')} className={`px-2.5 py-0.5 text-xs font-semibold rounded-md shadow-sm transition-all ${calendarViewMode === 'day' ? 'bg-brand-50 text-brand-700' : 'text-slate-600 hover:text-slate-900 hover:bg-slate-50'}`}>Day</button>
          </div>
        </div>
        
        <div className="flex-1 min-h-0 p-1.5 bg-slate-50/50 overflow-hidden">
          
          {calendarViewMode === 'month' && (
            <div className="grid grid-cols-7 gap-px bg-slate-200 rounded-lg overflow-hidden border border-slate-200 shadow-sm h-full"
              style={{ gridTemplateRows: `auto repeat(${Math.ceil((firstDayOfMonth + daysInMonth) / 7)}, minmax(0, 1fr))` }}>
              {['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'].map(day => (
                <div key={day} className="bg-slate-100 py-1 text-center text-[10px] font-bold text-slate-500 uppercase tracking-wider">{day}</div>
              ))}
              
              {Array.from({ length: firstDayOfMonth }).map((_, i) => (
                <div key={`empty-${i}`} className="bg-slate-50 min-h-0"></div>
              ))}
              
              {Array.from({ length: daysInMonth }).map((_, i) => {
                const day = i + 1;
                const d = new Date(currentDate.getFullYear(), currentDate.getMonth(), day);
                const isToday = day === new Date().getDate() && currentDate.getMonth() === new Date().getMonth() && currentDate.getFullYear() === new Date().getFullYear();
                const dayEvents = getEventsForDay(d);
                
                return (
                  <div key={day} className={`bg-white p-1 min-h-0 flex flex-col transition-colors hover:bg-slate-50 ${isToday ? 'bg-blue-50/30' : ''}`}>
                    <div className="flex justify-between items-start mb-0.5 shrink-0">
                      <span className={`text-[11px] font-semibold w-5 h-5 flex items-center justify-center rounded-full ${isToday ? 'bg-brand-600 text-white shadow-sm' : 'text-slate-700'}`}>
                        {day}
                      </span>
                    </div>
                    <div className="space-y-0.5 min-h-0 overflow-y-auto scrollbar-thin">
                      {dayEvents.map((evt, idx) => (
                        <div 
                          key={idx} 
                          onClick={() => onView(evt.card)}
                          className={`text-[10px] px-1 py-0.5 rounded border cursor-pointer hover:shadow-sm transition-all truncate font-medium ${getStageColor(evt.card.stage)}${hl(evt.card)}`}
                          title={`${evt.card.refNo} - ${evt.title}`}
                        >
                          <span className="font-bold">{evt.card.refNo}</span> {evt.title}
                        </div>
                      ))}
                    </div>
                  </div>
                );
              })}
            </div>
          )}

          {calendarViewMode === 'week' && (
            <div className="grid grid-cols-7 gap-px bg-slate-200 rounded-lg overflow-hidden border border-slate-200 shadow-sm h-full">
              {Array.from({ length: 7 }).map((_, i) => {
                const d = new Date(currentDate);
                d.setDate(currentDate.getDate() - currentDate.getDay() + i);
                const isToday = d.toDateString() === new Date().toDateString();
                const dayEvents = getEventsForDay(d);
                return (
                  <div key={i} className={`bg-white min-h-0 flex flex-col ${isToday ? 'bg-blue-50/30' : ''}`}>
                    <div className={`p-2 text-center text-xs font-bold uppercase tracking-wider border-b border-slate-100 ${isToday ? 'bg-brand-600 text-white' : 'bg-slate-100 text-slate-500'}`}>
                      {d.toLocaleDateString('en-US', { weekday: 'short' })} {d.getDate()}
                    </div>
                    <div className="flex-1 min-h-0 overflow-y-auto p-1 space-y-1">
                      {dayEvents.map((evt, idx) => (
                        <div 
                          key={idx} 
                          onClick={() => onView(evt.card)}
                          className={`text-xs p-2 rounded border cursor-pointer hover:shadow-sm transition-all ${getStageColor(evt.card.stage)}${hl(evt.card)}`}
                        >
                          <div className="font-bold mb-1">{evt.card.refNo}</div>
                          <div>{evt.title}</div>
                        </div>
                      ))}
                    </div>
                  </div>
                );
              })}
            </div>
          )}

          {calendarViewMode === 'day' && (
            <div className="bg-white rounded-lg border border-slate-200 shadow-sm h-full overflow-y-auto p-3">
              <h3 className="text-sm font-bold text-slate-800 border-b border-slate-200 pb-2 mb-2">
                Schedule for {currentDate.toLocaleDateString('default', { weekday: 'long', month: 'long', day: 'numeric' })}
              </h3>
              <div className="space-y-2">
                {getEventsForDay(currentDate).length === 0 ? (
                  <p className="text-slate-500 italic py-8 text-center">No tasks scheduled for this day.</p>
                ) : (
                  getEventsForDay(currentDate).map((evt, idx) => (
                    <div 
                      key={idx} 
                      onClick={() => onView(evt.card)}
                      className={`p-2.5 rounded-lg border cursor-pointer hover:shadow-md transition-all flex justify-between items-center ${getStageColor(evt.card.stage)}${hl(evt.card)}`}
                    >
                      <div>
                        <div className="font-bold text-sm mb-1">{evt.card.refNo}</div>
                        <div className="font-semibold text-lg">{evt.title}</div>
                        <div className="text-sm opacity-80 mt-1">{evt.card.customer} • {evt.card.part}</div>
                      </div>
                      <div className="text-right">
                        <span className="text-xs font-bold uppercase tracking-wider px-3 py-1 rounded-full bg-white/50">{evt.card.stage}</span>
                      </div>
                    </div>
                  ))
                )}
              </div>
            </div>
          )}

        </div>
      </div>

      {/* Sidebar Area */}
      <div className="w-64 bg-slate-50 p-2.5 flex-col hidden lg:flex min-h-0">
        <div className="flex items-center gap-1.5 mb-2 shrink-0">
          <CalendarIcon className="w-4 h-4 text-brand-600" />
          <h3 className="text-xs font-bold text-slate-800 tracking-wide">{searching ? `SEARCH RESULTS (${matches.length})` : 'TODAY / UPCOMING'}</h3>
        </div>
        
        <div className="space-y-1.5 flex-1 min-h-0 overflow-y-auto pr-1">
          {upcomingEvents.length === 0 ? (
            <p className="text-sm text-slate-500 text-center italic mt-10">{searching ? `Nothing matches "${search.trim()}".` : 'No upcoming actions scheduled.'}</p>
          ) : (
            upcomingEvents.map((evt, i) => (
              <div key={i} className={`bg-white px-2.5 py-1.5 rounded-lg border shadow-sm cursor-pointer hover:border-brand-300 hover:shadow-md transition-all group ${searching ? 'border-amber-300 ring-1 ring-amber-200' : 'border-slate-200'}`}
                onClick={() => { setCurrentDate(new Date(evt.date)); onView(evt.card); }}>
                <div className="flex items-start justify-between mb-0.5">
                  <span className="text-xs font-bold text-brand-600 flex items-center gap-1">
                    <Clock className="w-3.5 h-3.5" />
                    {evt.date.toLocaleDateString() === new Date().toLocaleDateString() ? 'Today' : evt.date.toLocaleDateString('en-GB', { day:'2-digit', month:'short' })}
                  </span>
                  <span className={`text-[9px] font-bold uppercase tracking-wider px-2 py-0.5 rounded-full ${getStageColor(evt.card.stage)}`}>
                    {evt.card.stage}
                  </span>
                </div>
                <h4 className="font-semibold text-slate-800 text-xs group-hover:text-brand-600 transition-colors">{evt.title}</h4>
                <p className="text-xs text-slate-500 font-medium">{evt.card.customer}</p>
                <p className="text-[10px] text-slate-400 font-mono mt-0.5 pt-0.5 border-t border-slate-100">Ref: {evt.card.refNo}</p>
              </div>
            ))
          )}
        </div>
      </div>
    </div>
  );
}
