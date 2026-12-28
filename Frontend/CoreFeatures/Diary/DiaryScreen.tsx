import React, { useEffect, useState } from 'react';
import { BookHeart, ChevronLeft, ChevronRight, Save, Search } from 'lucide-react';
import { ipcInvoke } from '../../src/ipc/client';
import type { CalendarEvent, DiaryEntry, DropdownOption, LearningRecord, TaskRecord } from '../../src/types';
import { todayIso } from '../../src/types';
import { OfflineImageSlot, SelectWithManage } from '../SharedUI/Primitives';

interface DiaryBundle {
  entry: DiaryEntry | null;
  linked_tasks: TaskRecord[];
  linked_learning: LearningRecord[];
  events: CalendarEvent[];
}

export const DiaryScreen: React.FC<{
  options: DropdownOption[];
  writeFrozen: boolean;
  onManageDropdown: (cat: string) => void;
  onError: (msg: string) => void;
  onNotify: (msg: string) => void;
}> = ({ options, writeFrozen, onManageDropdown, onError, onNotify }) => {
  const [date, setDate] = useState(todayIso());
  const [bundle, setBundle] = useState<DiaryBundle | null>(null);
  const [pastEntries, setPastEntries] = useState<DiaryEntry[]>([]);
  const [search, setSearch] = useState('');

  const [headline, setHeadline] = useState('');
  const [mood, setMood] = useState('Calm');
  const [dailyIntention, setDailyIntention] = useState('');
  const [narrative, setNarrative] = useState('');
  const [eventsText, setEventsText] = useState('');
  const [keyTakeaways, setKeyTakeaways] = useState('');
  const [gratitude, setGratitude] = useState('');
  const [tomorrowLetter, setTomorrowLetter] = useState('');

  const loadDay = async (d: string) => {
    try {
      const b = await ipcInvoke<DiaryBundle>('diary.get_by_date', { date: d });
      setBundle(b);
      setHeadline(b.entry?.headline ?? '');
      setMood(b.entry?.mood ?? 'Calm');
      setDailyIntention(b.entry?.daily_intention ?? '');
      setNarrative(b.entry?.narrative ?? '');
      setEventsText(b.entry?.events_text ?? '');
      setKeyTakeaways(b.entry?.key_takeaways ?? '');
      setGratitude(b.entry?.gratitude ?? '');
      setTomorrowLetter(b.entry?.tomorrow_letter ?? '');
    } catch (err: unknown) {
      onError((err as { message?: string })?.message ?? 'Could not load diary.');
    }
  };

  const loadHistory = async (q = '') => {
    try {
      const list = await ipcInvoke<DiaryEntry[]>('diary.list', { query: q });
      setPastEntries(list);
    } catch { /* ignore */ }
  };

  useEffect(() => {
    loadDay(date);
  }, [date]);

  useEffect(() => {
    loadHistory(search);
  }, [search]);

  const shiftDay = (delta: number) => {
    const dt = new Date(`${date}T00:00:00Z`);
    dt.setUTCDate(dt.getUTCDate() + delta);
    setDate(dt.toISOString().slice(0, 10));
  };

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      await ipcInvoke('diary.upsert', {
        entry_date: date,
        headline,
        mood,
        daily_intention: dailyIntention,
        narrative,
        events_text: eventsText,
        key_takeaways: keyTakeaways,
        gratitude,
        tomorrow_letter: tomorrowLetter,
      });
      onNotify(`Diary entry for ${date} saved.`);
      loadDay(date);
      loadHistory(search);
    } catch (err: unknown) {
      onError((err as { message?: string })?.message ?? 'Could not save diary entry.');
    }
  };

  return (
    <div>
      <div className="page-header">
        <div>
          <h1 className="page-title">Diary</h1>
          <p className="page-subtitle">A warm, reflective journal connected gently to your tasks, sessions, and events.</p>
        </div>
        <div className="row-actions">
          <button className="btn btn-sm" onClick={() => shiftDay(-1)} aria-label="Previous day"><ChevronLeft size={15} /> Prev</button>
          <input type="date" className="input" style={{ width: 'auto' }} value={date} onChange={(e) => setDate(e.target.value)} />
          <button className="btn btn-sm" onClick={() => setDate(todayIso())}>Today</button>
          <button className="btn btn-sm" onClick={() => shiftDay(1)} aria-label="Next day">Next <ChevronRight size={15} /></button>
        </div>
      </div>

      <div className="grid-main-aside">
        <form className="card" onSubmit={handleSave}>
          <div className="flex-between mb-3">
            <h2 className="card-title"><BookHeart size={18} color="var(--accent)" /> Entry for {date}</h2>
            <button type="submit" className="btn btn-primary" disabled={writeFrozen}>
              <Save size={15} /> Save Reflection
            </button>
          </div>

          <div className="grid-2">
            <div className="field">
              <label className="field-label">Today’s Headline</label>
              <input className="input" value={headline} onChange={(e) => setHeadline(e.target.value)} placeholder="Give today a title (e.g., Quiet deep-work breakthrough)…" />
            </div>
            <SelectWithManage label="Mood" category="mood" value={mood} options={options} onChange={setMood} onManage={onManageDropdown} />
          </div>

          <div className="field">
            <label className="field-label">Morning Intention / Focus</label>
            <input className="input" value={dailyIntention} onChange={(e) => setDailyIntention(e.target.value)} placeholder="What would make today feel meaningful?" />
          </div>

          <div className="field">
            <label className="field-label">Diary Narrative & Highlights</label>
            <textarea className="textarea" style={{ minHeight: 150 }} value={narrative} onChange={(e) => setNarrative(e.target.value)} placeholder="Write freely about how your day unfolded, moments that stood out, and what felt energizing…" />
          </div>

          <div className="grid-2">
            <div className="field">
              <label className="field-label">Key Takeaways & Learned</label>
              <textarea className="textarea" value={keyTakeaways} onChange={(e) => setKeyTakeaways(e.target.value)} placeholder="Lessons, insights, or patterns noticed today…" />
            </div>
            <div className="field">
              <label className="field-label">Gratitude & Reflections</label>
              <textarea className="textarea" value={gratitude} onChange={(e) => setGratitude(e.target.value)} placeholder="Three small things you appreciate today…" />
            </div>
          </div>

          <div className="grid-2">
            <div className="field">
              <label className="field-label">Notable Events</label>
              <textarea className="textarea" value={eventsText} onChange={(e) => setEventsText(e.target.value)} placeholder="Conversations, milestones, or memorable moments…" />
            </div>
            <div className="field">
              <label className="field-label">Letter to Tomorrow</label>
              <textarea className="textarea" value={tomorrowLetter} onChange={(e) => setTomorrowLetter(e.target.value)} placeholder="A kind note or first priority waiting for tomorrow’s self…" />
            </div>
          </div>
        </form>

        <div style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
          <div className="card">
            <div className="flex-between mb-2">
              <h3 className="card-title">Linked Day Context</h3>
              <OfflineImageSlot filename="diary-header.jpg" fallbackSvg="empty-diary.svg" alt="Diary" height={42} />
            </div>
            <div className="small muted mb-2"><strong>Tasks due/active ({bundle?.linked_tasks.length ?? 0})</strong></div>
            {bundle?.linked_tasks.map((t) => (
              <div key={t.id} className="small" style={{ padding: '4px 0' }}>• {t.task_name} <span className="muted">({t.status})</span></div>
            ))}
            <div className="small muted mt-3 mb-2"><strong>Learning sessions ({bundle?.linked_learning.length ?? 0})</strong></div>
            {bundle?.linked_learning.map((l) => (
              <div key={l.id} className="small" style={{ padding: '4px 0' }}>• {l.activity_focus} <span className="muted">({l.minutes_spent}m)</span></div>
            ))}
            <div className="small muted mt-3 mb-2"><strong>Events ({bundle?.events.length ?? 0})</strong></div>
            {bundle?.events.map((ev) => (
              <div key={ev.id} className="small" style={{ padding: '4px 0' }}>• {ev.title} <span className="muted">{ev.start_time}</span></div>
            ))}
          </div>

          <div className="card">
            <h3 className="card-title mb-2">Past Diary Timeline</h3>
            <div style={{ position: 'relative', marginBottom: 10 }}>
              <Search size={14} style={{ position: 'absolute', left: 9, top: 10, color: 'var(--text-muted)' }} />
              <input className="input" style={{ paddingLeft: 28 }} value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Search past reflections…" />
            </div>
            <div style={{ display: 'flex', flexDirection: 'column', gap: 8, maxHeight: 280, overflowY: 'auto' }}>
              {pastEntries.map((p) => (
                <button
                  key={p.id}
                  type="button"
                  onClick={() => setDate(p.entry_date)}
                  className="card"
                  style={{ padding: '9px 11px', textAlign: 'left', border: '1px solid var(--border-subtle)', cursor: 'pointer', boxShadow: 'none' }}
                >
                  <div className="flex-between small">
                    <strong className="tabular">{p.entry_date}</strong>
                    <span className="badge badge-accent">{p.mood}</span>
                  </div>
                  <div className="small" style={{ fontWeight: 600 }}>{p.headline || 'Untitled entry'}</div>
                  <div className="small muted" style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                    {p.narrative.slice(0, 90) || 'No narrative written yet.'}
                  </div>
                </button>
              ))}
            </div>
          </div>
        </div>
      </div>
    </div>
  );
};
