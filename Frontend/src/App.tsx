import React, { useCallback, useEffect, useState } from 'react';
import {
  AlertTriangle,
  Award,
  BarChart3,
  BookHeart,
  BookOpen,
  Bot,
  CalendarDays,
  CheckSquare,
  ChevronRight,
  Compass,
  GitBranch,
  Home,
  Lock,
  PanelLeftClose,
  PanelLeftOpen,
  Puzzle,
  Search,
  Settings,
  ShieldAlert,
  Sparkles,
  X,
} from 'lucide-react';
import { ipcInvoke } from './ipc/client';
import type {
  DropdownOption,
  LearningRecord,
  OverviewView,
  RoadmapView,
  RouteId,
  SearchHit,
  SkillRecord,
  TaskRecord,
  ThemeId,
  VaultStatus,
  WriteFreezeStatus,
} from './types';
import { ROUTE_LABELS, THEMES } from './types';
import { VaultGate } from '../CoreFeatures/SharedUI/VaultGate';
import { OverviewScreen } from '../CoreFeatures/Overview/OverviewScreen';
import { TaskManagerScreen } from '../CoreFeatures/TaskManager/TaskManagerScreen';
import { SkillsScreen } from '../CoreFeatures/Skills/SkillsScreen';
import { RubricScreen } from '../CoreFeatures/Rubric/RubricScreen';
import { LearningHistoryScreen } from '../CoreFeatures/LearningHistory/LearningHistoryScreen';
import { DiaryScreen } from '../CoreFeatures/Diary/DiaryScreen';
import { PlannersScreen } from '../CoreFeatures/Planners/PlannersScreen';
import { RoadmapScreen } from '../CoreFeatures/Roadmap/RoadmapScreen';
import { AnalyticsScreen } from '../CoreFeatures/Analytics/AnalyticsScreen';
import { AIAgentScreen } from '../CoreFeatures/AIAgent/AIAgentScreen';
import { SettingsScreen } from '../CoreFeatures/Settings/SettingsScreen';
import { PluginsScreen } from '../CoreFeatures/Plugins/PluginsScreen';
import { DropdownEditorDrawer } from '../CoreFeatures/Dropdowns/DropdownEditorDrawer';
import { DynamicTourOverlay, GuideView, TOUR_STEPS } from '../CoreFeatures/Guide/GuideView';

interface NavGroup {
  group: string;
  items: Array<{ id: RouteId; label: string; icon: React.ReactNode }>;
}

const NAV_GROUPS: NavGroup[] = [
  { group: 'Home', items: [{ id: 'overview', label: 'Overview', icon: <Home size={18} /> }] },
  {
    group: 'Plan',
    items: [
      { id: 'tasks', label: 'Task Manager', icon: <CheckSquare size={18} /> },
      { id: 'planners', label: 'Planners', icon: <CalendarDays size={18} /> },
    ],
  },
  {
    group: 'Grow',
    items: [
      { id: 'skills', label: 'Skills', icon: <Award size={18} /> },
      { id: 'rubric', label: 'Rubric', icon: <Sparkles size={18} /> },
      { id: 'learning', label: 'Learning History', icon: <BookOpen size={18} /> },
      { id: 'roadmap', label: 'Roadmap', icon: <GitBranch size={18} /> },
    ],
  },
  { group: 'Reflect', items: [{ id: 'diary', label: 'Diary', icon: <BookHeart size={18} /> }] },
  {
    group: 'Intelligence',
    items: [
      { id: 'analytics', label: 'Analytics & Reviews', icon: <BarChart3 size={18} /> },
      { id: 'ai', label: 'AI Agent', icon: <Bot size={18} /> },
    ],
  },
  {
    group: 'System',
    items: [
      { id: 'plugins', label: 'Plugins', icon: <Puzzle size={18} /> },
      { id: 'settings', label: 'Settings', icon: <Settings size={18} /> },
      { id: 'guide', label: 'Guide', icon: <Compass size={18} /> },
    ],
  },
];

export const App: React.FC = () => {
  const [vaultStatus, setVaultStatus] = useState<VaultStatus | null>(null);
  const [route, setRoute] = useState<RouteId>('overview');
  const [filterHint, setFilterHint] = useState<string | undefined>(undefined);
  const [rubricSkillId, setRubricSkillId] = useState<string | undefined>(undefined);
  const [collapsed, setCollapsed] = useState(false);

  const [theme, setTheme] = useState<ThemeId>('fluent-warm-light');
  const [density, setDensity] = useState<'normal' | 'compact'>('normal');
  const [weekStartPref, setWeekStartPref] = useState('monday');
  const [writeFreeze, setWriteFreeze] = useState<WriteFreezeStatus>({ active: false });

  const [overview, setOverview] = useState<OverviewView | null>(null);
  const [tasks, setTasks] = useState<TaskRecord[]>([]);
  const [skills, setSkills] = useState<SkillRecord[]>([]);
  const [learning, setLearning] = useState<LearningRecord[]>([]);
  const [roadmaps, setRoadmaps] = useState<RoadmapView[]>([]);
  const [options, setOptions] = useState<DropdownOption[]>([]);

  const [manageDropdownCat, setManageDropdownCat] = useState<string | null>(null);
  const [searchOpen, setSearchOpen] = useState(false);
  const [searchQuery, setSearchQuery] = useState('');
  const [searchHits, setSearchHits] = useState<SearchHit[]>([]);

  const [tourActive, setTourActive] = useState(false);
  const [tourStep, setTourStep] = useState(0);

  const [backupModalOpen, setBackupModalOpen] = useState(false);
  const [backupReason, setBackupReason] = useState('Manual encrypted backup');
  const [backupPass, setBackupPass] = useState('');
  const [allowPlaintext, setAllowPlaintext] = useState(false);
  const [exportedJson, setExportedJson] = useState<string | null>(null);

  const [toast, setToast] = useState<{ kind: 'error' | 'success'; msg: string } | null>(null);

  const showError = useCallback((msg: string) => setToast({ kind: 'error', msg }), []);
  const showNotify = useCallback((msg: string) => setToast({ kind: 'success', msg }), []);

  useEffect(() => {
    document.documentElement.dataset.theme = theme;
  }, [theme]);

  useEffect(() => {
    document.documentElement.dataset.density = density;
  }, [density]);

  const refreshVaultStatus = useCallback(async () => {
    try {
      const st = await ipcInvoke<VaultStatus>('vault.status');
      setVaultStatus(st);
      setWriteFreeze(st.write_freeze ?? { active: false });
    } catch (err: unknown) {
      showError((err as { message?: string })?.message ?? 'Could not reach desktop backend.');
    }
  }, [showError]);

  const refreshWorkspace = useCallback(async () => {
    try {
      const [ov, tk, sk, ln, rm, opts, st] = await Promise.all([
        ipcInvoke<OverviewView>('overview.get'),
        ipcInvoke<TaskRecord[]>('tasks.list', { include_archived: false }),
        ipcInvoke<SkillRecord[]>('skills.list', { include_archived: true }),
        ipcInvoke<LearningRecord[]>('learning.list'),
        ipcInvoke<RoadmapView[]>('roadmaps.list', { include_archived: false }),
        ipcInvoke<DropdownOption[]>('dropdowns.list'),
        ipcInvoke<{ preferences: Record<string, unknown> }>('settings.get'),
      ]);
      setOverview(ov);
      setTasks(tk);
      setSkills(sk);
      setLearning(ln);
      setRoadmaps(rm);
      setOptions(opts);
      const t = st.preferences?.theme as ThemeId | undefined;
      if (t && THEMES.some((x) => x.id === t)) setTheme(t);
      const d = st.preferences?.density;
      if (d === 'compact' || d === 'normal') setDensity(d);
      if (typeof st.preferences?.week_start === 'string') setWeekStartPref(st.preferences.week_start);
    } catch (err: unknown) {
      showError((err as { message?: string })?.message ?? 'Failed to refresh workspace data.');
    }
  }, [showError]);

  useEffect(() => {
    refreshVaultStatus();
  }, [refreshVaultStatus]);

  useEffect(() => {
    if (vaultStatus?.unlocked) {
      refreshWorkspace();
    }
  }, [vaultStatus?.unlocked, refreshWorkspace]);

  // Electron event hooks (lock, write-freeze, ask-first auto-backup)
  useEffect(() => {
    const offLock = window.dailyCheckHub?.onVaultLocked?.(() => {
      refreshVaultStatus();
    });
    const offFreeze = window.dailyCheckHub?.onWriteFreezeChanged?.((st) => {
      setWriteFreeze(st);
    });
    const offBackup = window.dailyCheckHub?.onBackupAskFirst?.((info) => {
      setBackupReason(info.reason);
      setBackupModalOpen(true);
    });
    return () => {
      offLock?.();
      offFreeze?.();
      offBackup?.();
    };
  }, [refreshVaultStatus]);

  // Keyboard shortcuts: Ctrl/Cmd+K Search, Ctrl/Cmd+Shift+L Lock
  useEffect(() => {
    const handler = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        setSearchOpen((v) => !v);
      } else if ((e.ctrlKey || e.metaKey) && e.shiftKey && e.key.toLowerCase() === 'l') {
        e.preventDefault();
        ipcInvoke('vault.lock').finally(refreshVaultStatus);
      }
    };
    window.addEventListener('keydown', handler);
    return () => window.removeEventListener('keydown', handler);
  }, [refreshVaultStatus]);

  useEffect(() => {
    if (!searchOpen || !searchQuery.trim()) {
      setSearchHits([]);
      return;
    }
    const timer = setTimeout(() => {
      ipcInvoke<SearchHit[]>('search.global', { query: searchQuery })
        .then(setSearchHits)
        .catch(() => setSearchHits([]));
    }, 120);
    return () => clearTimeout(timer);
  }, [searchOpen, searchQuery]);

  const navigate = (next: RouteId, hint?: string) => {
    setRoute(next);
    setFilterHint(hint);
  };

  const handleThemeChange = async (t: ThemeId) => {
    setTheme(t);
    try {
      await ipcInvoke('settings.update', { theme: t });
    } catch { /* non-fatal during quick switch */ }
  };

  const handleDensityChange = async (d: 'normal' | 'compact') => {
    setDensity(d);
    try {
      await ipcInvoke('settings.update', { density: d });
    } catch { /* non-fatal */ }
  };

  const runBackupExport = async (e: React.FormEvent) => {
    e.preventDefault();
    setWriteFreeze({ active: true, reason: 'Exporting encrypted backup' });
    try {
      const res = await ipcInvoke<{ payload_json: string; encrypted: boolean }>('backup.export', {
        ask_first_confirmed: true,
        backup_passphrase: backupPass || undefined,
        allow_plaintext: allowPlaintext,
      });
      setBackupPass('');
      setExportedJson(res.payload_json);
      showNotify(res.encrypted ? 'Encrypted backup completed.' : 'Plaintext backup exported (keep offline).');
    } catch (err: unknown) {
      showError((err as { message?: string })?.message ?? 'Backup failed.');
    } finally {
      setWriteFreeze({ active: false });
    }
  };

  if (!vaultStatus) {
    return (
      <div className="vault-screen">
        <div className="card muted">Starting encrypted workspace engine…</div>
      </div>
    );
  }

  if (!vaultStatus.unlocked) {
    return (
      <>
        {toast && (
          <div style={{ position: 'fixed', top: 16, right: 16, zIndex: 1100, maxWidth: 420 }}>
            <div className={`banner ${toast.kind === 'error' ? 'banner-danger' : 'banner-success'}`}>
              <span>{toast.msg}</span>
              <button className="btn btn-ghost btn-sm" onClick={() => setToast(null)}><X size={14} /></button>
            </div>
          </div>
        )}
        <VaultGate status={vaultStatus} onUnlocked={refreshVaultStatus} onError={showError} />
      </>
    );
  }

  const crumb = ROUTE_LABELS[route];

  return (
    <div className={`app-shell ${collapsed ? 'sidebar-collapsed' : ''}`}>
      {/* Collapsible Grouped Sidebar */}
      <nav className="sidebar" aria-label="Workspace navigation">
        <div className="sidebar-brand">
          <img src="./assets/svg/hub-logo.svg" alt="Daily Check" style={{ width: 32, height: 32, flexShrink: 0 }} />
          <div className="brand-text" style={{ minWidth: 0 }}>
            <div style={{ fontWeight: 700, fontSize: 14, whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>
              Daily Check
            </div>
            <div className="small muted" style={{ fontSize: 11 }}>Personal Hub · Desktop</div>
          </div>
        </div>

        <div style={{ flex: 1 }}>
          {NAV_GROUPS.map((g) => (
            <div key={g.group}>
              <div className="sidebar-group-title">{g.group}</div>
              {g.items.map((item) => (
                <button
                  key={item.id}
                  type="button"
                  className={`nav-item ${route === item.id ? 'active' : ''}`}
                  onClick={() => navigate(item.id)}
                  title={item.label}
                >
                  {item.icon}
                  <span className="sidebar-label">{item.label}</span>
                </button>
              ))}
            </div>
          ))}
        </div>

        <div style={{ borderTop: '1px solid var(--border-subtle)', paddingTop: 10 }}>
          <button
            type="button"
            className="nav-item"
            onClick={() => ipcInvoke('vault.lock').finally(refreshVaultStatus)}
            title="Lock Workspace (Ctrl+Shift+L)"
          >
            <Lock size={17} />
            <span className="sidebar-label">Lock Vault</span>
          </button>
        </div>
      </nav>

      {/* Main Column */}
      <div className="main-column">
        <header className="topbar">
          <div className="flex-row">
            <button
              type="button"
              className="btn btn-ghost btn-sm"
              onClick={() => setCollapsed((c) => !c)}
              aria-label="Toggle sidebar"
            >
              {collapsed ? <PanelLeftOpen size={17} /> : <PanelLeftClose size={17} />}
            </button>
            <div className="flex-row small muted" aria-label="Breadcrumb">
              <span>{crumb.group}</span>
              <ChevronRight size={13} />
              <strong style={{ color: 'var(--text-primary)' }}>{crumb.label}</strong>
            </div>
          </div>

          <div className="flex-row">
            <button type="button" className="btn btn-sm" onClick={() => setSearchOpen(true)}>
              <Search size={14} /> Search <kbd className="small muted mono">Ctrl+K</kbd>
            </button>
            <select
              className="select"
              aria-label="Quick theme switcher"
              style={{ width: 'auto', padding: '4px 8px', fontSize: 12.5 }}
              value={theme}
              onChange={(e) => handleThemeChange(e.target.value as ThemeId)}
            >
              {THEMES.map((t) => (
                <option key={t.id} value={t.id}>{t.name}</option>
              ))}
            </select>
          </div>
        </header>

        <main className="content-scroll">
          {writeFreeze.active && (
            <div className="banner banner-warning" role="alert">
              <span className="flex-row">
                <ShieldAlert size={18} />
                <strong>Write-Freeze Active:</strong> {writeFreeze.reason ?? 'Backup or restore in progress.'} All edits are paused safely until finished.
              </span>
            </div>
          )}

          {toast && (
            <div className={`banner ${toast.kind === 'error' ? 'banner-danger' : 'banner-success'}`}>
              <span>{toast.msg}</span>
              <button className="btn btn-ghost btn-sm" onClick={() => setToast(null)}><X size={14} /></button>
            </div>
          )}

          {route === 'overview' && <OverviewScreen data={overview} onNavigate={navigate} />}
          {route === 'tasks' && (
            <TaskManagerScreen
              tasks={tasks}
              skills={skills}
              options={options}
              initialFilter={filterHint}
              writeFrozen={writeFreeze.active}
              onRefresh={refreshWorkspace}
              onManageDropdown={setManageDropdownCat}
              onError={showError}
            />
          )}
          {route === 'skills' && (
            <SkillsScreen
              skills={skills}
              options={options}
              writeFrozen={writeFreeze.active}
              onRefresh={refreshWorkspace}
              onManageDropdown={setManageDropdownCat}
              onOpenRubric={(sid) => {
                setRubricSkillId(sid);
                navigate('rubric');
              }}
              onError={showError}
            />
          )}
          {route === 'rubric' && (
            <RubricScreen skills={skills} initialSkillId={rubricSkillId} onError={showError} />
          )}
          {route === 'learning' && (
            <LearningHistoryScreen
              records={learning}
              skills={skills}
              tasks={tasks}
              options={options}
              writeFrozen={writeFreeze.active}
              onRefresh={refreshWorkspace}
              onManageDropdown={setManageDropdownCat}
              onError={showError}
            />
          )}
          {route === 'diary' && (
            <DiaryScreen
              options={options}
              writeFrozen={writeFreeze.active}
              onManageDropdown={setManageDropdownCat}
              onError={showError}
              onNotify={showNotify}
            />
          )}
          {route === 'planners' && (
            <PlannersScreen
              weekStartPref={weekStartPref}
              writeFrozen={writeFreeze.active}
              onError={showError}
              onNotify={showNotify}
            />
          )}
          {route === 'roadmap' && (
            <RoadmapScreen
              roadmaps={roadmaps}
              skills={skills}
              writeFrozen={writeFreeze.active}
              onRefresh={refreshWorkspace}
              onError={showError}
              onNotify={showNotify}
            />
          )}
          {route === 'analytics' && (
            <AnalyticsScreen
              writeFrozen={writeFreeze.active}
              onNavigate={navigate}
              onError={showError}
              onNotify={showNotify}
            />
          )}
          {route === 'ai' && (
            <AIAgentScreen
              writeFrozen={writeFreeze.active}
              onWorkspaceMutated={refreshWorkspace}
              onError={showError}
              onNotify={showNotify}
            />
          )}
          {route === 'plugins' && (
            <PluginsScreen writeFrozen={writeFreeze.active} onError={showError} onNotify={showNotify} />
          )}
          {route === 'settings' && (
            <SettingsScreen
              theme={theme}
              density={density}
              writeFrozen={writeFreeze.active}
              onThemeChange={handleThemeChange}
              onDensityChange={handleDensityChange}
              onRequestBackupExport={() => {
                setExportedJson(null);
                setBackupReason('Manual encrypted backup');
                setBackupModalOpen(true);
              }}
              onError={showError}
              onNotify={showNotify}
              onWorkspaceRestored={refreshWorkspace}
            />
          )}
          {route === 'guide' && (
            <GuideView
              onStartTour={() => {
                setTourStep(0);
                setRoute(TOUR_STEPS[0].route);
                setTourActive(true);
              }}
            />
          )}
        </main>
      </div>

      {/* Contextual Inline Dropdown Editor (preserves underlying page/drawer form state!) */}
      {manageDropdownCat && (
        <DropdownEditorDrawer
          category={manageDropdownCat}
          options={options}
          onClose={() => setManageDropdownCat(null)}
          onChanged={refreshWorkspace}
          onError={showError}
        />
      )}

      {/* Global Search Modal (Ctrl/Cmd+K) */}
      {searchOpen && (
        <div className="overlay" role="dialog" aria-label="Global Search" onClick={() => setSearchOpen(false)}>
          <div className="modal" onClick={(e) => e.stopPropagation()}>
            <div className="flex-between mb-3">
              <strong className="flex-row"><Search size={16} /> Global Instant Search</strong>
              <button className="btn btn-ghost btn-sm" onClick={() => setSearchOpen(false)}><X size={16} /></button>
            </div>
            <input
              autoFocus
              className="input mb-3"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="Search tasks, skills, diary entries, learning logs, roadmaps…"
            />
            <div style={{ maxHeight: 320, overflowY: 'auto', display: 'flex', flexDirection: 'column', gap: 6 }}>
              {searchHits.map((hit) => (
                <button
                  key={`${hit.entity}-${hit.id}`}
                  type="button"
                  className="card"
                  style={{ padding: '9px 12px', textAlign: 'left', border: '1px solid var(--border-subtle)', cursor: 'pointer', boxShadow: 'none' }}
                  onClick={() => {
                    navigate(hit.route);
                    setSearchOpen(false);
                  }}
                >
                  <div className="flex-between">
                    <strong>{hit.title}</strong>
                    <span className="badge badge-accent">{hit.entity}</span>
                  </div>
                  <div className="small muted">{hit.snippet}</div>
                </button>
              ))}
              {searchQuery && searchHits.length === 0 && (
                <p className="muted small">No matches found for “{searchQuery}”.</p>
              )}
            </div>
          </div>
        </div>
      )}

      {/* Ask-First Auto-Backup / Manual Backup Modal */}
      {backupModalOpen && (
        <div className="overlay" role="dialog" aria-label="Backup Confirmation">
          <div className="modal">
            <h2 style={{ marginTop: 0 }} className="flex-row">
              <AlertTriangle size={20} color="var(--warning)" /> Confirm Backup ({backupReason})
            </h2>
            <p className="small muted">
              While the backup runs, <strong>Write-Freeze</strong> will temporarily pause all editing so your encrypted snapshot is consistent.
            </p>
            {exportedJson ? (
              <div>
                <div className="banner banner-success">Backup generated cleanly! Copy or save it to offline storage.</div>
                <textarea readOnly className="textarea mono small" style={{ minHeight: 160 }} value={exportedJson} />
                <button className="btn btn-primary mt-3" onClick={() => { setBackupModalOpen(false); setExportedJson(null); }}>Done</button>
              </div>
            ) : (
              <form onSubmit={runBackupExport}>
                <div className="field">
                  <label className="field-label">Backup Encryption Passphrase (Argon2id + XChaCha20-Poly1305)</label>
                  <input
                    type="password"
                    className="input"
                    value={backupPass}
                    onChange={(e) => setBackupPass(e.target.value)}
                    placeholder="Enter a strong backup passphrase…"
                    required={!allowPlaintext}
                  />
                </div>
                <label className="flex-row small mb-3" style={{ cursor: 'pointer' }}>
                  <input type="checkbox" checked={allowPlaintext} onChange={(e) => setAllowPlaintext(e.target.checked)} />
                  <span>Export unencrypted plaintext JSON instead (not recommended)</span>
                </label>
                <div className="flex-between">
                  <button type="button" className="btn" onClick={() => setBackupModalOpen(false)}>Skip for Now</button>
                  <button type="submit" className="btn btn-primary">Confirm & Start Backup</button>
                </div>
              </form>
            )}
          </div>
        </div>
      )}

      {/* Dynamic Interactive Guide Tour */}
      {tourActive && (
        <DynamicTourOverlay
          stepIndex={tourStep}
          onPrev={() => {
            const prev = Math.max(0, tourStep - 1);
            setTourStep(prev);
            setRoute(TOUR_STEPS[prev].route);
          }}
          onNext={() => {
            if (tourStep >= TOUR_STEPS.length - 1) {
              setTourActive(false);
              ipcInvoke('guide.update', { completed: true, skipped: false, current_step: tourStep }).catch(() => {});
            } else {
              const next = tourStep + 1;
              setTourStep(next);
              setRoute(TOUR_STEPS[next].route);
            }
          }}
          onSkip={() => {
            setTourActive(false);
            ipcInvoke('guide.update', { completed: false, skipped: true, current_step: tourStep }).catch(() => {});
          }}
        />
      )}
    </div>
  );
};
