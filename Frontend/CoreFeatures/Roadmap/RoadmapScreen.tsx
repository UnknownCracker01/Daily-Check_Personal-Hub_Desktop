import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  Circle,
  Clock,
  Download,
  GitBranch,
  GitFork,
  Link2,
  Maximize,
  Maximize2,
  Minimize,
  PanelRightClose,
  PanelRightOpen,
  Pencil,
  Play,
  Plus,
  Redo2,
  RotateCcw,
  Save,
  Sparkles,
  Trash2,
  Upload,
  ZoomIn,
  ZoomOut,
} from 'lucide-react';
import { getBridge, ipcInvoke } from '../../src/ipc/client';
import type {
  RoadmapEdge,
  RoadmapNode,
  RoadmapView,
  SideQuest,
  SkillRecord,
  TaskRecord,
} from '../../src/types';
import { formatMinutes } from '../../src/types';
import { EmptyState, HeaderFilterBar, ModalDialog, ProgressBar } from '../SharedUI/Primitives';

interface GraphDraft {
  nodes: RoadmapNode[];
  edges: RoadmapEdge[];
}

const NODE_WIDTH = 224;
const NODE_HEIGHT = 96;

function nodeStatusOf(n: RoadmapNode): 'not_started' | 'in_progress' | 'completed' {
  if (n.completed || n.status === 'completed') return 'completed';
  if (n.status === 'in_progress') return 'in_progress';
  return 'not_started';
}

function nextNodeStatus(current: 'not_started' | 'in_progress' | 'completed'): 'not_started' | 'in_progress' | 'completed' {
  if (current === 'not_started') return 'in_progress';
  if (current === 'in_progress') return 'completed';
  return 'not_started';
}

function statusBadgeLabel(st: 'not_started' | 'in_progress' | 'completed'): string {
  if (st === 'completed') return 'Done';
  if (st === 'in_progress') return 'In Progress';
  return 'Todo';
}

function wouldCreateCycle(edges: RoadmapEdge[], fromId: string, toId: string): string[] | null {
  if (fromId === toId) return [fromId, toId];
  const adj = new Map<string, string[]>();
  for (const e of edges) {
    if (!adj.has(e.from)) adj.set(e.from, []);
    adj.get(e.from)!.push(e.to);
  }
  const visited = new Set<string>();
  const path: string[] = [];
  const dfs = (curr: string): boolean => {
    visited.add(curr);
    path.push(curr);
    if (curr === fromId) return true;
    for (const nxt of adj.get(curr) ?? []) {
      if (!visited.has(nxt) && dfs(nxt)) return true;
    }
    path.pop();
    return false;
  };
  if (dfs(toId)) {
    return [fromId, ...path];
  }
  return null;
}

function autoLayoutNodes(nodes: RoadmapNode[], edges: RoadmapEdge[]): RoadmapNode[] {
  const indeg = new Map<string, number>();
  const adj = new Map<string, string[]>();
  for (const n of nodes) {
    indeg.set(n.id, 0);
    adj.set(n.id, []);
  }
  for (const e of edges) {
    if (adj.has(e.from) && indeg.has(e.to)) {
      adj.get(e.from)!.push(e.to);
      indeg.set(e.to, (indeg.get(e.to) ?? 0) + 1);
    }
  }
  const layerMap = new Map<string, number>();
  const queue = nodes.filter((n) => (indeg.get(n.id) ?? 0) === 0).map((n) => n.id);
  for (const id of queue) layerMap.set(id, 0);
  while (queue.length > 0) {
    const u = queue.shift()!;
    const uLayer = layerMap.get(u) ?? 0;
    for (const v of adj.get(u) ?? []) {
      layerMap.set(v, Math.max(layerMap.get(v) ?? 0, uLayer + 1));
      indeg.set(v, (indeg.get(v) ?? 1) - 1);
      if (indeg.get(v) === 0) queue.push(v);
    }
  }
  const groups = new Map<number, RoadmapNode[]>();
  for (const n of nodes) {
    const l = layerMap.get(n.id) ?? 0;
    if (!groups.has(l)) groups.set(l, []);
    groups.get(l)!.push(n);
  }
  const centerX = 560;
  const colGap = 274;
  const rowGap = 166;
  const out: RoadmapNode[] = [];
  for (const [l, list] of groups.entries()) {
    const totalW = (list.length - 1) * colGap;
    list.forEach((n, idx) => {
      out.push({
        ...n,
        layer: l,
        x: Math.round(centerX - totalW / 2 + idx * colGap),
        y: 64 + l * rowGap,
      });
    });
  }
  return out;
}

export const RoadmapScreen: React.FC<{
  roadmaps: RoadmapView[];
  skills: SkillRecord[];
  tasks?: TaskRecord[];
  writeFrozen: boolean;
  onRefresh: () => void;
  onError: (msg: string) => void;
  onNotify: (msg: string) => void;
}> = ({ roadmaps, skills, tasks = [], writeFrozen, onRefresh, onError, onNotify }) => {
  const [selectedId, setSelectedId] = useState(roadmaps[0]?.id ?? '');
  const [viewTab, setViewTab] = useState<'canvas' | 'queue' | 'quests'>('canvas');
  const active = roadmaps.find((r) => r.id === selectedId) ?? roadmaps[0] ?? null;

  // Local editable builder state with Undo & Redo history
  const [draft, setDraft] = useState<GraphDraft>({ nodes: [], edges: [] });
  const [history, setHistory] = useState<GraphDraft[]>([]);
  const [future, setFuture] = useState<GraphDraft[]>([]);
  const [dirty, setDirty] = useState(false);

  // Canvas pan, zoom, fullscreen & outline side panel
  const [zoom, setZoom] = useState(0.92);
  const [pan, setPan] = useState({ x: 20, y: 18 });
  const [isFullscreen, setIsFullscreen] = useState(false);
  const [outlineOpen, setOutlineOpen] = useState(true);
  const [selectedNodeId, setSelectedNodeId] = useState<string | null>(null);
  const [hoveredNodeId, setHoveredNodeId] = useState<string | null>(null);
  const [hoveredEdgeKey, setHoveredEdgeKey] = useState<string | null>(null);

  const viewportRef = useRef<HTMLDivElement>(null);
  const edgeLeaveTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const panRef = useRef(pan);
  const zoomRef = useRef(zoom);
  panRef.current = pan;
  zoomRef.current = zoom;

  const dragRef = useRef<{
    kind: 'pan' | 'node';
    nodeId?: string;
    startX: number;
    startY: number;
    origX: number;
    origY: number;
    moved: boolean;
    preDragDraft?: GraphDraft;
  } | null>(null);

  // Connect prerequisite visual mode
  const [connectSourceId, setConnectSourceId] = useState<string | null>(null);
  const [cycleWarning, setCycleWarning] = useState<string | null>(null);

  // Modals
  const [nodeModal, setNodeModal] = useState<RoadmapNode | null>(null);
  const [linkModalNode, setLinkModalNode] = useState<RoadmapNode | null>(null);
  const [metaModal, setMetaModal] = useState<{ id?: string; title: string; description: string } | null>(null);
  const [forkOpen, setForkOpen] = useState(false);
  const [forkMode, setForkMode] = useState<'keep_skill_mappings' | 'blank_skill_mappings'>('keep_skill_mappings');
  const [newSideQuest, setNewSideQuest] = useState('');
  const [editingQuest, setEditingQuest] = useState<SideQuest | null>(null);

  const anyModalOpen = Boolean(nodeModal || linkModalNode || metaModal || forkOpen || editingQuest);

  useEffect(() => {
    if (!active) {
      setDraft({ nodes: [], edges: [] });
      setHistory([]);
      setFuture([]);
      setDirty(false);
      return;
    }
    const needsLayout = active.nodes.some((n) => n.x === null || n.x === undefined || n.y === null || n.y === undefined);
    const positioned = needsLayout ? autoLayoutNodes(active.nodes, active.edges) : active.nodes;
    setDraft({ nodes: positioned, edges: active.edges });
    setHistory([]);
    setFuture([]);
    setDirty(false);
    setConnectSourceId(null);
    setCycleWarning(null);
    setSelectedNodeId(null);
  }, [active?.id, active?.rev]);

  // Smooth trackpad pinch-to-zoom (wheel + ctrlKey/metaKey) & two-finger panning ({ passive: false })
  useEffect(() => {
    const vp = viewportRef.current;
    if (!vp) return;
    const onWheel = (e: WheelEvent) => {
      if (e.ctrlKey || e.metaKey) {
        e.preventDefault();
        const rect = vp.getBoundingClientRect();
        const cursorX = e.clientX - rect.left;
        const cursorY = e.clientY - rect.top;
        const oldZoom = zoomRef.current;
        const factor = Math.exp(-e.deltaY * 0.008);
        const nextZoom = Math.max(0.3, Math.min(2.0, Number((oldZoom * factor).toFixed(3))));
        const worldX = (cursorX - panRef.current.x) / oldZoom;
        const worldY = (cursorY - panRef.current.y) / oldZoom;
        setZoom(nextZoom);
        setPan({
          x: Math.round(cursorX - worldX * nextZoom),
          y: Math.round(cursorY - worldY * nextZoom),
        });
      } else {
        e.preventDefault();
        const dx = e.shiftKey && e.deltaX === 0 ? e.deltaY : e.deltaX;
        const dy = e.shiftKey && e.deltaX === 0 ? 0 : e.deltaY;
        setPan((prev) => ({
          x: Math.round(prev.x - dx),
          y: Math.round(prev.y - dy),
        }));
      }
    };
    vp.addEventListener('wheel', onWheel, { passive: false });
    return () => {
      vp.removeEventListener('wheel', onWheel);
    };
  }, [active?.id, viewTab, isFullscreen]);

  // Exit True Fullscreen on Escape when no modal is open
  useEffect(() => {
    if (!isFullscreen) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !anyModalOpen) {
        e.preventDefault();
        setIsFullscreen(false);
      }
    };
    document.addEventListener('keydown', onKeyDown);
    return () => document.removeEventListener('keydown', onKeyDown);
  }, [isFullscreen, anyModalOpen]);

  useEffect(() => {
    return () => {
      if (edgeLeaveTimerRef.current) clearTimeout(edgeLeaveTimerRef.current);
    };
  }, []);

  const pushDraft = useCallback((next: GraphDraft) => {
    setHistory((h) => [...h.slice(-24), draft]);
    setFuture([]);
    setDraft(next);
    setDirty(true);
  }, [draft]);

  const handleUndo = () => {
    if (history.length === 0) return;
    const prev = history[history.length - 1];
    setHistory((h) => h.slice(0, -1));
    setFuture((f) => [draft, ...f.slice(0, 24)]);
    setDraft(prev);
    setDirty(true);
  };

  const handleRedo = () => {
    if (future.length === 0) return;
    const next = future[0];
    setFuture((f) => f.slice(1));
    setHistory((h) => [...h.slice(-24), draft]);
    setDraft(next);
    setDirty(true);
  };

  const handleSaveGraph = async () => {
    if (!active) return;
    try {
      await ipcInvoke('roadmaps.update', {
        id: active.id,
        nodes: draft.nodes,
        edges: draft.edges,
      });
      setDirty(false);
      setCycleWarning(null);
      onNotify('Roadmap layout, nodes, and prerequisites saved.');
      onRefresh();
    } catch (err: unknown) {
      onError((err as { message?: string })?.message ?? 'Could not save roadmap.');
    }
  };

  const handleSaveMeta = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!metaModal?.title.trim()) return;
    try {
      if (metaModal.id) {
        await ipcInvoke('roadmaps.update', { id: metaModal.id, title: metaModal.title.trim(), description: metaModal.description });
        onNotify('Roadmap updated.');
      } else {
        const res = await ipcInvoke<{ id: string }>('roadmaps.create', {
          title: metaModal.title.trim(),
          description: metaModal.description,
          nodes: [],
          edges: [],
        });
        setSelectedId(res.id);
        onNotify('New roadmap created! Use + Add Node to build visually.');
      }
      setMetaModal(null);
      onRefresh();
    } catch (err: unknown) {
      onError((err as { message?: string })?.message ?? 'Could not save roadmap.');
    }
  };

  const handleImportFile = async (format: 'json' | 'markdown') => {
    const bridge = getBridge();
    if (!bridge?.pickTextFile) {
      onError('Native file import requires the Electron desktop app.');
      return;
    }
    try {
      const picked = await bridge.pickTextFile({
        filters: format === 'json'
          ? [{ name: 'Roadmap JSON', extensions: ['json'] }]
          : [{ name: 'Roadmap Markdown', extensions: ['md', 'txt'] }],
      });
      if (picked.canceled) return;
      if (!picked.ok || !picked.content) {
        onError(picked.error ?? 'Could not read roadmap file.');
        return;
      }
      const res = await ipcInvoke<{ id: string; title: string }>('roadmaps.import', {
        format,
        content: picked.content,
      });
      setSelectedId(res.id);
      onNotify(`Imported roadmap "${res.title}" from ${picked.filename}.`);
      onRefresh();
    } catch (err: unknown) {
      onError((err as { message?: string })?.message ?? 'Roadmap import failed.');
    }
  };

  const handleExportFile = async (format: 'json' | 'markdown') => {
    if (!active) return;
    const bridge = getBridge();
    if (!bridge?.saveTextFile) {
      onError('Native file export requires the Electron desktop app.');
      return;
    }
    try {
      const res = await ipcInvoke<{ title: string; content: string }>('roadmaps.export', {
        id: active.id,
        format,
      });
      const ext = format === 'json' ? 'json' : 'md';
      const safeSlug = res.title.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'roadmap';
      const saved = await bridge.saveTextFile({
        defaultName: `${safeSlug}.${ext}`,
        content: res.content,
        filters: [{ name: format.toUpperCase(), extensions: [ext] }],
      });
      if (saved.ok && !saved.canceled) {
        onNotify(`Exported roadmap to ${saved.filename}.`);
      }
    } catch (err: unknown) {
      onError((err as { message?: string })?.message ?? 'Roadmap export failed.');
    }
  };

  const handleFork = async () => {
    if (!active) return;
    try {
      const res = await ipcInvoke<{ id: string }>('roadmaps.fork', { id: active.id, mode: forkMode });
      setForkOpen(false);
      setSelectedId(res.id);
      onNotify('Roadmap forked.');
      onRefresh();
    } catch (err: unknown) {
      onError((err as { message?: string })?.message ?? 'Fork failed.');
    }
  };

  const handleDeleteRoadmap = async () => {
    if (!active) return;
    try {
      await ipcInvoke('roadmaps.delete', { id: active.id });
      onNotify('Roadmap deleted.');
      setSelectedId('');
      onRefresh();
    } catch (err: unknown) {
      onError((err as { message?: string })?.message ?? 'Could not delete roadmap.');
    }
  };

  const openAddNode = (parentNode?: RoadmapNode, isBranch = false) => {
    const id = `nd-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`;
    const x = parentNode ? (parentNode.x ?? 400) + (isBranch ? 268 : 0) : 450;
    const y = parentNode ? (parentNode.y ?? 80) + (isBranch ? 105 : 165) : 64 + draft.nodes.length * 40;
    setNodeModal({
      id,
      title: '',
      description: '',
      required: !isBranch,
      completed: false,
      level: isBranch ? 'optional' : 'core',
      status: 'not_started',
      skill_id: parentNode?.skill_id ?? null,
      task_id: null,
      estimated_minutes: 120,
      layer: 0,
      x,
      y,
      ...(parentNode ? { _parentFromId: parentNode.id, _edgeKind: isBranch ? 'branch' : 'prerequisite' } : {}),
    } as RoadmapNode);
  };

  const saveNodeModal = (e: React.FormEvent) => {
    e.preventDefault();
    if (!nodeModal?.title.trim()) return;
    const extra = nodeModal as RoadmapNode & { _parentFromId?: string; _edgeKind?: string };
    const cleanNode: RoadmapNode = {
      id: nodeModal.id,
      title: nodeModal.title.trim(),
      description: nodeModal.description,
      required: nodeModal.required,
      completed: nodeModal.status === 'completed' || nodeModal.completed,
      level: nodeModal.level ?? 'core',
      status: nodeModal.status ?? (nodeModal.completed ? 'completed' : 'not_started'),
      skill_id: nodeModal.skill_id || null,
      task_id: nodeModal.task_id || null,
      estimated_minutes: Math.max(0, Number(nodeModal.estimated_minutes) || 0),
      layer: nodeModal.layer ?? 0,
      x: nodeModal.x ?? 450,
      y: nodeModal.y ?? 80,
    };
    const exists = draft.nodes.some((n) => n.id === cleanNode.id);
    const nextNodes = exists
      ? draft.nodes.map((n) => (n.id === cleanNode.id ? cleanNode : n))
      : [...draft.nodes, cleanNode];
    const nextEdges = [...draft.edges];
    if (!exists && extra._parentFromId) {
      nextEdges.push({ from: extra._parentFromId, to: cleanNode.id, kind: extra._edgeKind ?? 'prerequisite' });
    }
    pushDraft({ nodes: nextNodes, edges: nextEdges });
    setNodeModal(null);
  };

  const deleteNode = (nodeId: string) => {
    pushDraft({
      nodes: draft.nodes.filter((n) => n.id !== nodeId),
      edges: draft.edges.filter((e) => e.from !== nodeId && e.to !== nodeId),
    });
    if (connectSourceId === nodeId) setConnectSourceId(null);
    if (selectedNodeId === nodeId) setSelectedNodeId(null);
    setNodeModal(null);
  };

  const cycleNodeStatus = (nodeId: string) => {
    pushDraft({
      nodes: draft.nodes.map((n) => {
        if (n.id !== nodeId) return n;
        const nextSt = nextNodeStatus(nodeStatusOf(n));
        return { ...n, status: nextSt, completed: nextSt === 'completed' };
      }),
      edges: draft.edges,
    });
  };

  const tryConnectEdge = (fromId: string, toId: string) => {
    if (draft.edges.some((e) => e.from === fromId && e.to === toId)) {
      setCycleWarning('That prerequisite link already exists.');
      setConnectSourceId(null);
      return;
    }
    const cycle = wouldCreateCycle(draft.edges, fromId, toId);
    if (cycle) {
      const names = cycle.map((cid) => draft.nodes.find((n) => n.id === cid)?.title ?? cid).join(' → ');
      const msg = `Circular prerequisite blocked: ${names}`;
      setCycleWarning(msg);
      onError(msg);
      setConnectSourceId(null);
      return;
    }
    setCycleWarning(null);
    pushDraft({
      nodes: draft.nodes,
      edges: [...draft.edges, { from: fromId, to: toId, kind: 'prerequisite' }],
    });
    setConnectSourceId(null);
  };

  const toggleEdgeKind = (fromId: string, toId: string) => {
    pushDraft({
      nodes: draft.nodes,
      edges: draft.edges.map((e) =>
        e.from === fromId && e.to === toId
          ? { ...e, kind: e.kind === 'branch' ? 'prerequisite' : 'branch' }
          : e,
      ),
    });
  };

  const removeEdge = (fromId: string, toId: string) => {
    setHoveredEdgeKey(null);
    pushDraft({
      nodes: draft.nodes,
      edges: draft.edges.filter((e) => !(e.from === fromId && e.to === toId)),
    });
  };

  const handleFitView = () => {
    if (draft.nodes.length === 0) {
      setZoom(1);
      setPan({ x: 20, y: 20 });
      return;
    }
    const vp = viewportRef.current;
    const vw = vp?.clientWidth ?? 900;
    const vh = vp?.clientHeight ?? 520;
    const minX = Math.min(...draft.nodes.map((n) => n.x ?? 0));
    const maxX = Math.max(...draft.nodes.map((n) => (n.x ?? 0) + NODE_WIDTH));
    const minY = Math.min(...draft.nodes.map((n) => n.y ?? 0));
    const maxY = Math.max(...draft.nodes.map((n) => (n.y ?? 0) + 120));
    const contentW = Math.max(300, maxX - minX + 100);
    const contentH = Math.max(250, maxY - minY + 100);
    const nextZoom = Math.max(0.35, Math.min(1.15, Math.min(vw / contentW, vh / contentH)));
    setZoom(nextZoom);
    setPan({
      x: Math.round((vw - contentW * nextZoom) / 2 - (minX - 50) * nextZoom),
      y: Math.round((vh - contentH * nextZoom) / 2 - (minY - 50) * nextZoom),
    });
  };

  const centerOnNode = (node: RoadmapNode) => {
    setSelectedNodeId(node.id);
    if (viewTab !== 'canvas') setViewTab('canvas');
    const vp = viewportRef.current;
    const vw = vp?.clientWidth ?? 760;
    const vh = vp?.clientHeight ?? 520;
    const cx = (node.x ?? 400) + NODE_WIDTH / 2;
    const cy = (node.y ?? 80) + NODE_HEIGHT / 2;
    setPan({
      x: Math.round(vw / 2 - cx * zoom),
      y: Math.round(vh / 2 - cy * zoom),
    });
  };

  const scheduleEdgeLeave = () => {
    if (edgeLeaveTimerRef.current) clearTimeout(edgeLeaveTimerRef.current);
    edgeLeaveTimerRef.current = setTimeout(() => {
      setHoveredEdgeKey(null);
    }, 150);
  };

  const cancelEdgeLeave = () => {
    if (edgeLeaveTimerRef.current) {
      clearTimeout(edgeLeaveTimerRef.current);
      edgeLeaveTimerRef.current = null;
    }
  };

  const onStagePointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    if ((e.target as HTMLElement).closest('.roadmap-node-card, .roadmap-edge-floating-pill, button, select')) return;
    setSelectedNodeId(null);
    dragRef.current = {
      kind: 'pan',
      startX: e.clientX,
      startY: e.clientY,
      origX: pan.x,
      origY: pan.y,
      moved: false,
    };
    e.currentTarget.setPointerCapture?.(e.pointerId);
  };

  const onStagePointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    const d = dragRef.current;
    if (!d) return;
    const dx = e.clientX - d.startX;
    const dy = e.clientY - d.startY;
    if (Math.abs(dx) > 2 || Math.abs(dy) > 2) d.moved = true;
    if (d.kind === 'pan') {
      setPan({ x: d.origX + dx, y: d.origY + dy });
    } else if (d.kind === 'node' && d.nodeId) {
      const nx = Math.max(10, Math.round(d.origX + dx / zoom));
      const ny = Math.max(10, Math.round(d.origY + dy / zoom));
      setDraft((prev) => ({
        ...prev,
        nodes: prev.nodes.map((n) => (n.id === d.nodeId ? { ...n, x: nx, y: ny } : n)),
      }));
      setDirty(true);
    }
  };

  const onStagePointerUp = () => {
    const d = dragRef.current;
    if (d?.kind === 'node' && d.moved && d.preDragDraft) {
      setHistory((h) => [...h.slice(-24), d.preDragDraft!]);
      setFuture([]);
    }
    dragRef.current = null;
  };

  const sideQuests = active?.side_quests ?? [];

  const connectedIds = useMemo(() => {
    const s = new Set<string>();
    for (const e of draft.edges) {
      s.add(e.from);
      s.add(e.to);
    }
    return s;
  }, [draft.edges]);

  const segregatedOutline = useMemo(() => {
    const requiredPath = draft.nodes.filter((n) => connectedIds.has(n.id) && n.required);
    const optionalBranches = draft.nodes.filter((n) => connectedIds.has(n.id) && !n.required);
    const unconnected = draft.nodes.filter((n) => !connectedIds.has(n.id));
    return { requiredPath, optionalBranches, unconnected };
  }, [draft.nodes, connectedIds]);

  const nextUnblocked = useMemo(() => {
    const doneSet = new Set(draft.nodes.filter((n) => n.completed).map((n) => n.id));
    const reqSet = new Set(draft.nodes.filter((n) => n.required).map((n) => n.id));
    return draft.nodes.filter((n) => {
      if (n.completed) return false;
      const preds = draft.edges.filter((e) => e.to === n.id && e.kind !== 'branch' && reqSet.has(e.from));
      return preds.every((e) => doneSet.has(e.from));
    });
  }, [draft]);

  const reqTotal = draft.nodes.filter((n) => n.required).length;
  const reqDone = draft.nodes.filter((n) => n.required && n.completed).length;
  const reqPct = reqTotal === 0 ? 0 : Math.round((reqDone * 100) / reqTotal);

  const hoveredEdgeMeta = useMemo(() => {
    if (!hoveredEdgeKey) return null;
    const edge = draft.edges.find((e) => `${e.from}->${e.to}` === hoveredEdgeKey);
    if (!edge) return null;
    const src = draft.nodes.find((n) => n.id === edge.from);
    const dst = draft.nodes.find((n) => n.id === edge.to);
    if (!src || !dst) return null;
    const x1 = (src.x ?? 0) + NODE_WIDTH / 2;
    const y1 = (src.y ?? 0) + NODE_HEIGHT;
    const x2 = (dst.x ?? 0) + NODE_WIDTH / 2;
    const y2 = dst.y ?? 0;
    return {
      edge,
      mx: (x1 + x2) / 2,
      my: (y1 + y2) / 2,
    };
  }, [hoveredEdgeKey, draft.edges, draft.nodes]);

  const renderOutlineStatusIcon = (node: RoadmapNode) => {
    const st = nodeStatusOf(node);
    if (st === 'completed') return <CheckCircle2 size={13} color="var(--success)" />;
    if (st === 'in_progress') return <Clock size={13} color="var(--accent)" />;
    return <Circle size={13} color="var(--text-muted)" />;
  };

  return (
    <div>
      <div className="page-header">
        <div>
          <h1 className="page-title">Visual Roadmap Builder</h1>
          <p className="page-subtitle">roadmap.sh-style interactive DAG canvas with pinch-zoom/pan, fullscreen mode, segregated outline panel, and hover floating action bars.</p>
        </div>
        <div className="row-actions">
          <button type="button" className="btn btn-primary" disabled={writeFrozen} onClick={() => setMetaModal({ title: '', description: '' })}>
            <Plus size={14} /> New Roadmap
          </button>
          <button type="button" className="btn" disabled={writeFrozen} onClick={() => handleImportFile('json')}>
            <Upload size={14} /> Import JSON
          </button>
          <button type="button" className="btn" disabled={writeFrozen} onClick={() => handleImportFile('markdown')}>
            <Upload size={14} /> Import MD
          </button>
        </div>
      </div>

      {roadmaps.length > 0 && (
        <HeaderFilterBar
          ariaLabel="Roadmap selector and sub-tabs"
          activeId={viewTab}
          onSelect={(id) => setViewTab(id as typeof viewTab)}
          items={[
            { id: 'canvas', label: 'Visual Canvas Builder', icon: <GitBranch size={14} />, count: draft.nodes.length },
            { id: 'queue', label: 'Next Unblocked', icon: <Sparkles size={14} />, count: nextUnblocked.length },
            { id: 'quests', label: 'Side Quests', count: sideQuests.length },
          ]}
          rightSlot={
            <div className="flex-row">
              <select className="select" aria-label="Select roadmap" style={{ width: 'auto', minWidth: 180, padding: '4px 8px' }} value={active?.id ?? ''} onChange={(e) => setSelectedId(e.target.value)}>
                {roadmaps.map((r) => (
                  <option key={r.id} value={r.id}>{r.title} ({r.status})</option>
                ))}
              </select>
              {active && (
                <>
                  <button type="button" className="btn btn-ghost btn-sm" title="Edit roadmap details" onClick={() => setMetaModal({ id: active.id, title: active.title, description: active.description })}><Pencil size={13} /></button>
                  <button type="button" className="btn btn-ghost btn-sm" title="Fork roadmap" onClick={() => setForkOpen(true)}><GitFork size={13} /></button>
                  <button type="button" className="btn btn-ghost btn-sm" title="Export JSON" onClick={() => handleExportFile('json')}><Download size={13} /></button>
                  <button type="button" className="btn btn-danger btn-sm" title="Delete roadmap" disabled={writeFrozen} onClick={handleDeleteRoadmap}><Trash2 size={13} /></button>
                </>
              )}
            </div>
          }
        />
      )}

      {!active ? (
        <EmptyState
          svg="empty-roadmap.svg"
          imageFile="roadmap-hero.jpg"
          title="No roadmaps yet"
          description="Create a blank visual roadmap or import a JSON/Markdown file to build your roadmap.sh-style learning graph."
          action={
            <div className="row-actions">
              <button className="btn btn-primary" disabled={writeFrozen} onClick={() => setMetaModal({ title: '', description: '' })}><Plus size={14} /> Create Roadmap</button>
              <button className="btn" disabled={writeFrozen} onClick={() => handleImportFile('json')}><Upload size={14} /> Import File</button>
            </div>
          }
        />
      ) : (
        <>
          <div className="card mb-4">
            <div className="flex-between mb-2">
              <div>
                <h2 className="card-title"><GitBranch size={18} color="var(--accent)" /> {active.title}</h2>
                <div className="small muted">{active.description || 'Interactive directed acyclic learning roadmap'}</div>
              </div>
              <div className="row-actions">
                <span className={`badge ${active.status === 'active' ? 'badge-success' : 'badge-accent'}`}>{active.status}</span>
                {active.status !== 'active' && (
                  <button className="btn btn-sm" disabled={writeFrozen} onClick={async () => { await ipcInvoke('roadmaps.activate', { id: active.id }); onNotify('Roadmap activated.'); onRefresh(); }}>
                    <Play size={13} /> Activate
                  </button>
                )}
                <button className="btn btn-sm" onClick={() => handleExportFile('markdown')}><Download size={13} /> Export MD</button>
                <button className="btn btn-sm" disabled={history.length === 0} onClick={handleUndo}><RotateCcw size={13} /> Undo</button>
                <button className="btn btn-sm" disabled={future.length === 0} onClick={handleRedo}><Redo2 size={13} /> Redo</button>
                <button className="btn btn-primary btn-sm" disabled={writeFrozen || !dirty} onClick={handleSaveGraph}>
                  <Save size={13} /> {dirty ? 'Save Changes*' : 'Saved'}
                </button>
              </div>
            </div>
            <ProgressBar value={reqPct} label={`Required milestones completed (${reqDone} / ${reqTotal})`} color="var(--success)" />
            {cycleWarning && (
              <div className="banner banner-danger mt-2" role="alert" style={{ marginBottom: 0 }}>
                <span className="flex-row small"><AlertTriangle size={14} /> {cycleWarning}</span>
              </div>
            )}
          </div>

          {viewTab === 'canvas' && (
            <div
              className={`card roadmap-builder-shell ${isFullscreen ? 'is-fullscreen' : ''}`}
              style={isFullscreen ? undefined : { padding: 12 }}
              data-fullscreen={isFullscreen ? 'true' : 'false'}
            >
              <div className="flex-between">
                <div className="row-actions">
                  <button type="button" className="btn btn-primary btn-sm" disabled={writeFrozen} onClick={() => openAddNode()}>
                    <Plus size={13} /> Add Node
                  </button>
                  <button
                    type="button"
                    className={`btn btn-sm ${connectSourceId !== null ? 'btn-primary' : ''}`}
                    onClick={() => setConnectSourceId(connectSourceId !== null ? null : '')}
                  >
                    <Link2 size={13} /> {connectSourceId !== null ? 'Click source → target (Cancel)' : 'Connect Edge'}
                  </button>
                  <button
                    type="button"
                    className="btn btn-sm"
                    onClick={() => pushDraft({ nodes: autoLayoutNodes(draft.nodes, draft.edges), edges: draft.edges })}
                  >
                    Auto-Layout
                  </button>
                  {isFullscreen && (
                    <>
                      <button type="button" className="btn btn-sm" disabled={history.length === 0} onClick={handleUndo}><RotateCcw size={13} /> Undo</button>
                      <button type="button" className="btn btn-sm" disabled={future.length === 0} onClick={handleRedo}><Redo2 size={13} /> Redo</button>
                      <button type="button" className="btn btn-primary btn-sm" disabled={writeFrozen || !dirty} onClick={handleSaveGraph}>
                        <Save size={13} /> {dirty ? 'Save*' : 'Saved'}
                      </button>
                    </>
                  )}
                </div>
                <div className="row-actions">
                  <button type="button" className="btn btn-ghost btn-sm" onClick={() => setZoom((z) => Math.max(0.3, Number((z - 0.1).toFixed(2))))} aria-label="Zoom out"><ZoomOut size={14} /></button>
                  <span className="small tabular muted">{Math.round(zoom * 100)}%</span>
                  <button type="button" className="btn btn-ghost btn-sm" onClick={() => setZoom((z) => Math.min(2.0, Number((z + 0.1).toFixed(2))))} aria-label="Zoom in"><ZoomIn size={14} /></button>
                  <button type="button" className="btn btn-ghost btn-sm" onClick={handleFitView} title="Fit to view" aria-label="Fit to view"><Maximize2 size={14} /></button>
                  <button
                    type="button"
                    className="btn btn-sm"
                    onClick={() => setOutlineOpen((v) => !v)}
                    aria-label={outlineOpen ? 'Hide outline panel' : 'Show outline panel'}
                    title={outlineOpen ? 'Collapse outline panel' : 'Expand outline panel'}
                  >
                    {outlineOpen ? <PanelRightClose size={14} /> : <PanelRightOpen size={14} />}
                    Outline
                  </button>
                  <button
                    type="button"
                    className={`btn btn-sm ${isFullscreen ? 'btn-primary' : ''}`}
                    onClick={() => setIsFullscreen((v) => !v)}
                    aria-label={isFullscreen ? 'Exit Fullscreen' : 'Enter Fullscreen'}
                    title={isFullscreen ? 'Exit Fullscreen (Esc)' : 'Expand Roadmap Fullscreen'}
                  >
                    {isFullscreen ? <Minimize size={14} /> : <Maximize size={14} />}
                    {isFullscreen ? 'Exit Fullscreen' : 'Fullscreen'}
                  </button>
                </div>
              </div>

              <div className={`roadmap-builder-body ${outlineOpen ? '' : 'outline-closed'}`}>
                <div
                  ref={viewportRef}
                  className="roadmap-canvas-viewport"
                  onPointerDown={onStagePointerDown}
                  onPointerMove={onStagePointerMove}
                  onPointerUp={onStagePointerUp}
                  aria-label="Interactive roadmap canvas"
                >
                  <div className="roadmap-canvas-stage" style={{ transform: `translate(${pan.x}px, ${pan.y}px) scale(${zoom})` }}>
                    <svg width="2400" height="2200" style={{ position: 'absolute', inset: 0, pointerEvents: 'none' }}>
                      <defs>
                        <marker id="rm-arrow" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="6" markerHeight="6" orient="auto-start-reverse">
                          <path d="M 0 0 L 10 5 L 0 10 z" fill="var(--accent)" />
                        </marker>
                        <marker id="rm-arrow-branch" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="6" markerHeight="6" orient="auto-start-reverse">
                          <path d="M 0 0 L 10 5 L 0 10 z" fill="var(--chart-2)" />
                        </marker>
                      </defs>
                      {draft.edges.map((edge) => {
                        const src = draft.nodes.find((n) => n.id === edge.from);
                        const dst = draft.nodes.find((n) => n.id === edge.to);
                        if (!src || !dst) return null;
                        const x1 = (src.x ?? 0) + NODE_WIDTH / 2;
                        const y1 = (src.y ?? 0) + NODE_HEIGHT;
                        const x2 = (dst.x ?? 0) + NODE_WIDTH / 2;
                        const y2 = dst.y ?? 0;
                        const midY = (y1 + y2) / 2;
                        const d = `M ${x1} ${y1} C ${x1} ${midY}, ${x2} ${midY}, ${x2} ${y2}`;
                        const edgeKey = `${edge.from}->${edge.to}`;
                        const isBranch = edge.kind === 'branch';
                        const isHovered = hoveredEdgeKey === edgeKey;
                        return (
                          <g
                            key={edgeKey}
                            style={{ pointerEvents: 'stroke' }}
                            onMouseEnter={() => {
                              cancelEdgeLeave();
                              setHoveredEdgeKey(edgeKey);
                            }}
                            onMouseLeave={scheduleEdgeLeave}
                          >
                            {/* Wide transparent hit area for effortless edge hover */}
                            <path
                              d={d}
                              fill="none"
                              stroke="transparent"
                              strokeWidth="18"
                              style={{ cursor: 'pointer' }}
                              aria-label={`Edge from ${src.title} to ${dst.title}`}
                            />
                            <path
                              d={d}
                              fill="none"
                              stroke={isBranch ? 'var(--chart-2)' : 'var(--accent)'}
                              strokeWidth={isHovered ? '3.5' : '2.5'}
                              strokeDasharray={isBranch ? '6 5' : undefined}
                              markerEnd={isBranch ? 'url(#rm-arrow-branch)' : 'url(#rm-arrow)'}
                              style={{ pointerEvents: 'none' }}
                            />
                          </g>
                        );
                      })}
                    </svg>

                    {/* Floating Edge Action Pill on Hover */}
                    {hoveredEdgeMeta && (
                      <div
                        className="roadmap-edge-floating-pill"
                        role="toolbar"
                        aria-label="Edge actions"
                        style={{ left: hoveredEdgeMeta.mx, top: hoveredEdgeMeta.my }}
                        onMouseEnter={cancelEdgeLeave}
                        onMouseLeave={scheduleEdgeLeave}
                      >
                        <button
                          type="button"
                          className="btn btn-ghost btn-sm"
                          style={{ padding: '2px 7px', fontSize: 11 }}
                          onClick={() => toggleEdgeKind(hoveredEdgeMeta.edge.from, hoveredEdgeMeta.edge.to)}
                        >
                          {hoveredEdgeMeta.edge.kind === 'branch' ? 'Optional → Required' : 'Required → Optional'}
                        </button>
                        <button
                          type="button"
                          className="btn btn-ghost btn-sm"
                          style={{ padding: '2px 6px' }}
                          aria-label="Delete Edge"
                          title="Delete Edge"
                          onClick={() => removeEdge(hoveredEdgeMeta.edge.from, hoveredEdgeMeta.edge.to)}
                        >
                          <Trash2 size={12} color="var(--danger)" />
                        </button>
                      </div>
                    )}

                    {draft.nodes.map((node) => {
                      const isSource = connectSourceId === node.id;
                      const isSelected = selectedNodeId === node.id;
                      const showBar = hoveredNodeId === node.id || isSelected || isSource;
                      const st = nodeStatusOf(node);
                      const linkedTask = tasks.find((t) => t.id === node.task_id);
                      const linkedSkill = skills.find((s) => s.id === node.skill_id);
                      return (
                        <div
                          key={node.id}
                          className={`roadmap-node-card ${st === 'completed' ? 'completed' : st === 'in_progress' ? 'in-progress' : ''} ${!node.required ? 'optional' : ''} ${isSource ? 'connect-source' : ''} ${isSelected ? 'selected' : ''}`}
                          style={{ left: node.x ?? 400, top: node.y ?? 60 }}
                          onMouseEnter={() => setHoveredNodeId(node.id)}
                          onMouseLeave={() => setHoveredNodeId((prev) => (prev === node.id ? null : prev))}
                          onFocus={() => setHoveredNodeId(node.id)}
                          onClick={() => setSelectedNodeId(node.id)}
                          onPointerDown={(e) => {
                            if ((e.target as HTMLElement).closest('button, .roadmap-node-floating-bar')) return;
                            if (connectSourceId !== null) {
                              e.stopPropagation();
                              if (!connectSourceId) setConnectSourceId(node.id);
                              else tryConnectEdge(connectSourceId, node.id);
                              return;
                            }
                            e.stopPropagation();
                            setSelectedNodeId(node.id);
                            dragRef.current = {
                              kind: 'node',
                              nodeId: node.id,
                              startX: e.clientX,
                              startY: e.clientY,
                              origX: node.x ?? 400,
                              origY: node.y ?? 60,
                              moved: false,
                              preDragDraft: draft,
                            };
                          }}
                        >
                          {/* Rich Hover Floating Node Toolbar */}
                          {showBar && (
                            <div
                              className="roadmap-node-floating-bar"
                              role="toolbar"
                              aria-label={`Actions for ${node.title}`}
                              onClick={(e) => e.stopPropagation()}
                            >
                              <button type="button" className="btn btn-ghost btn-sm" title="Edit node" aria-label="Edit" onClick={() => setNodeModal(node)}>
                                <Pencil size={12} />
                              </button>
                              <button type="button" className="btn btn-ghost btn-sm" title="Add child step" aria-label="Add Child" onClick={() => openAddNode(node, false)}>
                                <Plus size={12} />
                              </button>
                              <button type="button" className="btn btn-ghost btn-sm" title="Add branch / optional child" aria-label="Add Branch / Child" onClick={() => openAddNode(node, true)}>
                                <GitFork size={12} />
                              </button>
                              <button
                                type="button"
                                className={`btn btn-ghost btn-sm ${isSource ? 'badge-accent' : ''}`}
                                title={connectSourceId && connectSourceId !== node.id ? 'Connect from selected source to this node' : 'Connect Edge from this node'}
                                aria-label="Connect Edge"
                                onClick={() => {
                                  if (connectSourceId && connectSourceId !== node.id) {
                                    tryConnectEdge(connectSourceId, node.id);
                                  } else {
                                    setConnectSourceId(isSource ? null : node.id);
                                  }
                                }}
                              >
                                <Link2 size={12} />
                              </button>
                              <button type="button" className="btn btn-ghost btn-sm" title="Cycle status (Todo → In Progress → Done)" aria-label="Cycle Status" onClick={() => cycleNodeStatus(node.id)}>
                                {st === 'completed' ? <CheckCircle2 size={12} color="var(--success)" /> : st === 'in_progress' ? <Clock size={12} color="var(--accent)" /> : <Circle size={12} />}
                              </button>
                              <button type="button" className="btn btn-ghost btn-sm" title="Link Skill / Task" aria-label="Link Skill/Task" onClick={() => setLinkModalNode(node)}>
                                <Sparkles size={12} />
                              </button>
                              <button type="button" className="btn btn-ghost btn-sm" title="Delete node" aria-label="Delete" onClick={() => deleteNode(node.id)}>
                                <Trash2 size={12} color="var(--danger)" />
                              </button>
                            </div>
                          )}

                          <div className="flex-between mb-1">
                            <button
                              type="button"
                              className="btn btn-ghost btn-sm"
                              style={{ padding: 0, fontWeight: 700, textAlign: 'left', flex: 1, justifyContent: 'flex-start', minWidth: 0 }}
                              onClick={() => cycleNodeStatus(node.id)}
                            >
                              {renderOutlineStatusIcon(node)}
                              <span style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{node.title}</span>
                            </button>
                          </div>
                          <div className="flex-row small muted" style={{ gap: 4, marginBottom: 4 }}>
                            <span className="badge" style={{ fontSize: 10 }}>{node.required ? 'Required' : 'Optional'}</span>
                            <span className={`badge ${st === 'completed' ? 'badge-success' : st === 'in_progress' ? 'badge-accent' : ''}`} style={{ fontSize: 10 }}>
                              {statusBadgeLabel(st)}
                            </span>
                            <span className="badge" style={{ fontSize: 10 }}>{formatMinutes(node.estimated_minutes)}</span>
                          </div>
                          {(linkedSkill || linkedTask) && (
                            <div className="small muted" style={{ fontSize: 11, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                              {linkedSkill ? `Skill: ${linkedSkill.skill_name}` : ''}
                              {linkedSkill && linkedTask ? ' · ' : ''}
                              {linkedTask ? `Task: ${linkedTask.status}` : ''}
                            </div>
                          )}
                        </div>
                      );
                    })}
                  </div>
                </div>

                {/* Collapsible Segregated Nodes Side Panel */}
                {outlineOpen && (
                  <aside className="roadmap-outline-panel" aria-label="Segregated roadmap nodes outline">
                    <div>
                      <div className="roadmap-outline-group-title">
                        <span>Required Path</span>
                        <span className="filter-pill-count">{segregatedOutline.requiredPath.length}</span>
                      </div>
                      {segregatedOutline.requiredPath.length === 0 ? (
                        <div className="small muted">No connected required nodes yet.</div>
                      ) : (
                        segregatedOutline.requiredPath.map((n) => (
                          <button
                            key={n.id}
                            type="button"
                            className={`roadmap-outline-item ${selectedNodeId === n.id ? 'selected' : ''}`}
                            onClick={() => centerOnNode(n)}
                          >
                            <span className="flex-row" style={{ gap: 6, minWidth: 0 }}>
                              {renderOutlineStatusIcon(n)}
                              <span style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{n.title}</span>
                            </span>
                            <span className="badge" style={{ fontSize: 10 }}>{statusBadgeLabel(nodeStatusOf(n))}</span>
                          </button>
                        ))
                      )}
                    </div>

                    <div>
                      <div className="roadmap-outline-group-title">
                        <span>Optional / Branches</span>
                        <span className="filter-pill-count">{segregatedOutline.optionalBranches.length}</span>
                      </div>
                      {segregatedOutline.optionalBranches.length === 0 ? (
                        <div className="small muted">No optional branches yet.</div>
                      ) : (
                        segregatedOutline.optionalBranches.map((n) => (
                          <button
                            key={n.id}
                            type="button"
                            className={`roadmap-outline-item ${selectedNodeId === n.id ? 'selected' : ''}`}
                            onClick={() => centerOnNode(n)}
                          >
                            <span className="flex-row" style={{ gap: 6, minWidth: 0 }}>
                              {renderOutlineStatusIcon(n)}
                              <span style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{n.title}</span>
                            </span>
                            <span className="badge" style={{ fontSize: 10 }}>{statusBadgeLabel(nodeStatusOf(n))}</span>
                          </button>
                        ))
                      )}
                    </div>

                    <div>
                      <div className="roadmap-outline-group-title">
                        <span>Unconnected</span>
                        <span className="filter-pill-count">{segregatedOutline.unconnected.length}</span>
                      </div>
                      {segregatedOutline.unconnected.length === 0 ? (
                        <div className="small muted">Every node is connected to the graph.</div>
                      ) : (
                        segregatedOutline.unconnected.map((n) => (
                          <button
                            key={n.id}
                            type="button"
                            className={`roadmap-outline-item ${selectedNodeId === n.id ? 'selected' : ''}`}
                            onClick={() => centerOnNode(n)}
                          >
                            <span className="flex-row" style={{ gap: 6, minWidth: 0 }}>
                              {renderOutlineStatusIcon(n)}
                              <span style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{n.title}</span>
                            </span>
                            <span className="badge badge-warning" style={{ fontSize: 10 }}>{statusBadgeLabel(nodeStatusOf(n))}</span>
                          </button>
                        ))
                      )}
                    </div>

                    <div>
                      <div className="roadmap-outline-group-title">
                        <span>Off-Roadmap Side Quests</span>
                        <span className="filter-pill-count">{sideQuests.length}</span>
                      </div>
                      {sideQuests.length === 0 ? (
                        <div className="small muted">No side quests added yet.</div>
                      ) : (
                        sideQuests.map((sq) => (
                          <div key={sq.id} className="roadmap-outline-item" style={{ cursor: 'default' }}>
                            <button
                              type="button"
                              className="btn btn-ghost btn-sm"
                              style={{ padding: 0, textDecoration: sq.completed ? 'line-through' : 'none', minWidth: 0, flex: 1, justifyContent: 'flex-start' }}
                              disabled={writeFrozen}
                              onClick={async () => {
                                await ipcInvoke('roadmaps.toggle_side_quest', { roadmap_id: active.id, side_quest_id: sq.id });
                                onRefresh();
                              }}
                            >
                              {sq.completed ? <CheckCircle2 size={13} color="var(--success)" /> : <Circle size={13} />}
                              <span style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{sq.title}</span>
                            </button>
                            <span className={`badge ${sq.completed ? 'badge-success' : ''}`} style={{ fontSize: 10 }}>
                              {sq.completed ? 'Done' : 'Open'}
                            </span>
                          </div>
                        ))
                      )}
                    </div>
                  </aside>
                )}
              </div>
            </div>
          )}

          {viewTab === 'queue' && (
            <div className="card">
              <h3 className="card-title mb-3"><Sparkles size={16} color="var(--accent)" /> Next Unblocked Milestones</h3>
              {nextUnblocked.length === 0 ? (
                <p className="small muted">All roadmap nodes are complete!</p>
              ) : (
                nextUnblocked.map((n) => (
                  <div key={n.id} className="flex-between" style={{ padding: '10px 0', borderBottom: '1px solid var(--border-subtle)' }}>
                    <div>
                      <strong>{n.title}</strong>
                      <div className="small muted">{n.description || (n.required ? 'Required step' : 'Optional branch')}</div>
                    </div>
                    <div className="row-actions">
                      <span className="badge tabular">{formatMinutes(n.estimated_minutes)}</span>
                      <button type="button" className="btn btn-sm" onClick={() => setNodeModal(n)}><Pencil size={12} /> Edit</button>
                    </div>
                  </div>
                ))
              )}
            </div>
          )}

          {viewTab === 'quests' && (
            <div className="card">
              <h3 className="card-title mb-3">Off-Roadmap Side Quests</h3>
              <form
                className="flex-row mb-3"
                onSubmit={async (e) => {
                  e.preventDefault();
                  if (!newSideQuest.trim()) return;
                  await ipcInvoke('roadmaps.add_side_quest', { roadmap_id: active.id, title: newSideQuest.trim() });
                  setNewSideQuest('');
                  onRefresh();
                }}
              >
                <input className="input" style={{ flex: 1 }} value={newSideQuest} onChange={(e) => setNewSideQuest(e.target.value)} placeholder="Add side quest…" />
                <button className="btn btn-primary btn-sm" disabled={writeFrozen} type="submit"><Plus size={13} /> Add</button>
              </form>
              {sideQuests.map((sq) => (
                <div key={sq.id} className="flex-between" style={{ padding: '8px 0', borderBottom: '1px solid var(--border-subtle)' }}>
                  <button
                    type="button"
                    className="btn btn-ghost btn-sm"
                    style={{ textDecoration: sq.completed ? 'line-through' : 'none', padding: 0 }}
                    disabled={writeFrozen}
                    onClick={async () => {
                      await ipcInvoke('roadmaps.toggle_side_quest', { roadmap_id: active.id, side_quest_id: sq.id });
                      onRefresh();
                    }}
                  >
                    {sq.completed ? <CheckCircle2 size={14} color="var(--success)" /> : <Circle size={14} />}
                    {sq.title}
                  </button>
                  <div className="row-actions">
                    <button type="button" className="btn btn-ghost btn-sm" onClick={() => setEditingQuest(sq)}><Pencil size={12} /></button>
                    <button
                      type="button"
                      className="btn btn-ghost btn-sm"
                      disabled={writeFrozen}
                      onClick={async () => {
                        await ipcInvoke('roadmaps.update', {
                          id: active.id,
                          side_quests: sideQuests.filter((q) => q.id !== sq.id),
                        });
                        onRefresh();
                      }}
                    >
                      <Trash2 size={12} color="var(--danger)" />
                    </button>
                  </div>
                </div>
              ))}
            </div>
          )}
        </>
      )}

      {/* Node Add / Edit Centered Modal */}
      {nodeModal && (
        <ModalDialog
          title={draft.nodes.some((n) => n.id === nodeModal.id) ? 'Edit Roadmap Node' : 'Add Roadmap Node'}
          size="md"
          onClose={() => setNodeModal(null)}
          footer={
            <>
              {draft.nodes.some((n) => n.id === nodeModal.id) && (
                <button type="button" className="btn btn-danger" style={{ marginRight: 'auto' }} onClick={() => deleteNode(nodeModal.id)}>
                  <Trash2 size={14} /> Delete Node
                </button>
              )}
              <button type="button" className="btn" onClick={() => setNodeModal(null)}>Cancel</button>
              <button type="submit" form="node-editor-form" className="btn btn-primary">Save Node</button>
            </>
          }
        >
          <form id="node-editor-form" onSubmit={saveNodeModal}>
            <div className="field">
              <label className="field-label">Node Title</label>
              <input className="input" value={nodeModal.title} onChange={(e) => setNodeModal({ ...nodeModal, title: e.target.value })} placeholder="e.g., Memory Safety & Lifetimes" required />
            </div>
            <div className="field">
              <label className="field-label">Description</label>
              <textarea className="textarea" value={nodeModal.description} onChange={(e) => setNodeModal({ ...nodeModal, description: e.target.value })} placeholder="Topics, goals, or milestone summary…" />
            </div>
            <div className="grid-3">
              <div className="field">
                <label className="field-label">Level</label>
                <select className="select" value={nodeModal.level ?? 'core'} onChange={(e) => setNodeModal({ ...nodeModal, level: e.target.value })}>
                  <option value="foundation">Foundation</option>
                  <option value="core">Core</option>
                  <option value="advanced">Advanced</option>
                  <option value="optional">Optional</option>
                </select>
              </div>
              <div className="field">
                <label className="field-label">Status</label>
                <select className="select" value={nodeModal.status ?? (nodeModal.completed ? 'completed' : 'not_started')} onChange={(e) => setNodeModal({ ...nodeModal, status: e.target.value, completed: e.target.value === 'completed' })}>
                  <option value="not_started">Not Started</option>
                  <option value="in_progress">In Progress</option>
                  <option value="completed">Completed</option>
                </select>
              </div>
              <div className="field">
                <label className="field-label">Est. Minutes</label>
                <input type="number" min={0} className="input tabular" value={nodeModal.estimated_minutes} onChange={(e) => setNodeModal({ ...nodeModal, estimated_minutes: Number(e.target.value) })} />
              </div>
            </div>
            <div className="grid-2">
              <div className="field">
                <label className="field-label">Linked Skill</label>
                <select className="select" value={nodeModal.skill_id ?? ''} onChange={(e) => setNodeModal({ ...nodeModal, skill_id: e.target.value || null })}>
                  <option value="">None</option>
                  {skills.filter((s) => !s.archived).map((s) => <option key={s.id} value={s.id}>{s.skill_name}</option>)}
                </select>
              </div>
              <div className="field">
                <label className="field-label">Linked Task</label>
                <select className="select" value={nodeModal.task_id ?? ''} onChange={(e) => setNodeModal({ ...nodeModal, task_id: e.target.value || null })}>
                  <option value="">None</option>
                  {tasks.filter((t) => !t.archived).map((t) => <option key={t.id} value={t.id}>{t.task_name} ({t.status})</option>)}
                </select>
              </div>
            </div>
            <label className="flex-row small" style={{ cursor: 'pointer' }}>
              <input type="checkbox" checked={nodeModal.required} onChange={(e) => setNodeModal({ ...nodeModal, required: e.target.checked })} />
              <span>Required milestone (uncheck for optional branch)</span>
            </label>
          </form>
        </ModalDialog>
      )}

      {/* Quick Link Skill / Task Modal */}
      {linkModalNode && (
        <ModalDialog
          title={`Link Skill / Task — ${linkModalNode.title}`}
          size="sm"
          onClose={() => setLinkModalNode(null)}
          footer={
            <>
              <button type="button" className="btn" onClick={() => setLinkModalNode(null)}>Cancel</button>
              <button
                type="button"
                className="btn btn-primary"
                onClick={() => {
                  pushDraft({
                    nodes: draft.nodes.map((n) =>
                      n.id === linkModalNode.id
                        ? { ...n, skill_id: linkModalNode.skill_id || null, task_id: linkModalNode.task_id || null }
                        : n,
                    ),
                    edges: draft.edges,
                  });
                  setLinkModalNode(null);
                }}
              >
                Save Links
              </button>
            </>
          }
        >
          <div className="field">
            <label className="field-label">Linked Skill</label>
            <select
              className="select"
              value={linkModalNode.skill_id ?? ''}
              onChange={(e) => setLinkModalNode({ ...linkModalNode, skill_id: e.target.value || null })}
            >
              <option value="">None</option>
              {skills.filter((s) => !s.archived).map((s) => (
                <option key={s.id} value={s.id}>{s.skill_name}</option>
              ))}
            </select>
          </div>
          <div className="field" style={{ marginBottom: 0 }}>
            <label className="field-label">Linked Task</label>
            <select
              className="select"
              value={linkModalNode.task_id ?? ''}
              onChange={(e) => setLinkModalNode({ ...linkModalNode, task_id: e.target.value || null })}
            >
              <option value="">None</option>
              {tasks.filter((t) => !t.archived).map((t) => (
                <option key={t.id} value={t.id}>{t.task_name} ({t.status})</option>
              ))}
            </select>
          </div>
        </ModalDialog>
      )}

      {/* Roadmap Metadata Modal */}
      {metaModal && (
        <ModalDialog
          title={metaModal.id ? 'Edit Roadmap Details' : 'Create Visual Roadmap'}
          size="md"
          onClose={() => setMetaModal(null)}
          footer={
            <>
              <button type="button" className="btn" onClick={() => setMetaModal(null)}>Cancel</button>
              <button type="submit" form="roadmap-meta-form" className="btn btn-primary">{metaModal.id ? 'Save Details' : 'Create Roadmap'}</button>
            </>
          }
        >
          <form id="roadmap-meta-form" onSubmit={handleSaveMeta}>
            <div className="field"><label className="field-label">Title</label><input className="input" value={metaModal.title} onChange={(e) => setMetaModal({ ...metaModal, title: e.target.value })} placeholder="e.g., Systems & Security Engineer Roadmap" required /></div>
            <div className="field" style={{ marginBottom: 0 }}><label className="field-label">Description</label><textarea className="textarea" value={metaModal.description} onChange={(e) => setMetaModal({ ...metaModal, description: e.target.value })} /></div>
          </form>
        </ModalDialog>
      )}

      {/* Edit Side Quest Modal */}
      {editingQuest && active && (
        <ModalDialog
          title="Edit Side Quest"
          size="sm"
          onClose={() => setEditingQuest(null)}
          footer={
            <>
              <button type="button" className="btn" onClick={() => setEditingQuest(null)}>Cancel</button>
              <button
                type="button"
                className="btn btn-primary"
                onClick={async () => {
                  await ipcInvoke('roadmaps.update', {
                    id: active.id,
                    side_quests: sideQuests.map((q) => (q.id === editingQuest.id ? editingQuest : q)),
                  });
                  setEditingQuest(null);
                  onRefresh();
                }}
              >
                Save Quest
              </button>
            </>
          }
        >
          <div className="field"><label className="field-label">Title</label><input className="input" value={editingQuest.title} onChange={(e) => setEditingQuest({ ...editingQuest, title: e.target.value })} /></div>
          <div className="field" style={{ marginBottom: 0 }}><label className="field-label">Notes</label><textarea className="textarea" value={editingQuest.notes} onChange={(e) => setEditingQuest({ ...editingQuest, notes: e.target.value })} /></div>
        </ModalDialog>
      )}

      {forkOpen && active && (
        <ModalDialog
          title={`Fork “${active.title}”`}
          size="sm"
          onClose={() => setForkOpen(false)}
          footer={
            <>
              <button className="btn" onClick={() => setForkOpen(false)}>Cancel</button>
              <button className="btn btn-primary" onClick={handleFork}>Create Fork</button>
            </>
          }
        >
          <label className="flex-row mb-2" style={{ cursor: 'pointer' }}>
            <input type="radio" checked={forkMode === 'keep_skill_mappings'} onChange={() => setForkMode('keep_skill_mappings')} />
            <span>Keep existing skill & task mappings</span>
          </label>
          <label className="flex-row" style={{ cursor: 'pointer' }}>
            <input type="radio" checked={forkMode === 'blank_skill_mappings'} onChange={() => setForkMode('blank_skill_mappings')} />
            <span>Start with blank skill & task mappings</span>
          </label>
        </ModalDialog>
      )}
    </div>
  );
};
