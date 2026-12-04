import {
  Check,
  Download,
  FileText,
  Globe,
  Home,
  Keyboard,
  LayoutGrid,
  Plug,
  Redo2,
  RotateCcw,
  Save,
  Scissors,
  Settings,
  Sparkles,
  Undo2,
} from 'lucide-react';
import { useState } from 'react';
import { MasterPromptsModal } from './MasterPromptsModal';

export type LayoutPreset = 'standard' | 'portrait' | 'timeline-focus' | 'split';

interface TopBarProps {
  projectName: string;
  onRenameProject: (name: string) => void;
  onGoHome: () => void;
  onSaveProject: () => void;
  lastSavedAt: number | null;
  isSaving: boolean;
  canUndo: boolean;
  canRedo: boolean;
  onUndo: () => void;
  onRedo: () => void;
  onOpenProjectSettings: () => void;
  onOpenShortcuts: () => void;
  onOpenExport: () => void;
  hasClips: boolean;
  aiChatOpen: boolean;
  onToggleAiChat: () => void;
  mcpRunning: boolean;
  onOpenMcp: () => void;
  layoutPreset: LayoutPreset;
  onLayoutPresetChange: (preset: LayoutPreset) => void;
  onResetLayout: () => void;
}

export function TopBar({
  projectName,
  onRenameProject,
  onGoHome,
  onSaveProject,
  lastSavedAt,
  isSaving,
  canUndo,
  canRedo,
  onUndo,
  onRedo,
  onOpenProjectSettings,
  onOpenShortcuts,
  onOpenExport,
  hasClips,
  aiChatOpen,
  onToggleAiChat,
  mcpRunning,
  onOpenMcp,
  layoutPreset,
  onLayoutPresetChange,
  onResetLayout,
}: TopBarProps) {
  const [isEditingName, setIsEditingName] = useState(false);
  const [showMasterPrompts, setShowMasterPrompts] = useState(false);

  return (
    <header className="h-12 shrink-0 bg-[#14161b] border-b border-[#262932] px-3 flex items-center justify-between gap-4">
      {/* Left: Home + Logo + Project Name */}
      <div className="flex items-center gap-2.5 min-w-0">
        <button
          type="button"
          onClick={onGoHome}
          title="Return to Home Screen"
          aria-label="Home Screen"
          className="p-1.5 rounded-md text-[#b0b5c0] hover:text-white hover:bg-[#1e2028] transition-colors cursor-pointer shrink-0"
        >
          <Home className="w-4 h-4" />
        </button>

        <div className="flex items-center gap-2 shrink-0">
          <div className="w-7 h-7 rounded-lg bg-[#00d4c6] text-[#091214] flex items-center justify-center shadow-sm">
            <Scissors className="w-4 h-4 stroke-[2.4]" />
          </div>
          <span className="font-semibold text-sm tracking-tight text-white hidden sm:inline">
            D-EDITS
          </span>
        </div>

        <div className="h-4 w-px bg-[#2a2d36]" />

        {isEditingName ? (
          <input
            type="text"
            value={projectName}
            autoFocus
            onChange={(e) => onRenameProject(e.target.value)}
            onBlur={() => {
              if (!projectName.trim()) onRenameProject('Untitled Project');
              setIsEditingName(false);
            }}
            onKeyDown={(e) => {
              if (e.key === 'Enter' || e.key === 'Escape') {
                if (!projectName.trim()) onRenameProject('Untitled Project');
                setIsEditingName(false);
              }
            }}
            className="bg-[#1e2028] border border-[#00d4c6]/60 rounded px-2 py-0.5 text-xs text-white outline-none w-44"
          />
        ) : (
          <button
            type="button"
            onClick={() => setIsEditingName(true)}
            title="Click to rename project"
            className="text-xs text-[#b0b5c0] hover:text-white hover:bg-[#1e2028] px-2 py-1 rounded transition-colors truncate max-w-[200px]"
          >
            {projectName}
          </button>
        )}
      </div>

      {/* Center: Undo / Redo */}
      <div className="flex items-center gap-1">
        <button
          type="button"
          onClick={onUndo}
          disabled={!canUndo}
          title="Undo (Ctrl+Z)"
          className="p-1.5 rounded-md text-[#b0b5c0] hover:text-white hover:bg-[#1e2028] disabled:opacity-30 disabled:pointer-events-none transition-colors"
        >
          <Undo2 className="w-4 h-4" />
        </button>
        <button
          type="button"
          onClick={onRedo}
          disabled={!canRedo}
          title="Redo (Ctrl+Shift+Z)"
          className="p-1.5 rounded-md text-[#b0b5c0] hover:text-white hover:bg-[#1e2028] disabled:opacity-30 disabled:pointer-events-none transition-colors"
        >
          <Redo2 className="w-4 h-4" />
        </button>
      </div>

      {/* Right: Save + Settings + Shortcuts + Export */}
      <div className="flex items-center gap-1.5">
        <button
          type="button"
          onClick={onSaveProject}
          title={
            lastSavedAt
              ? `Last saved at ${new Date(lastSavedAt).toLocaleTimeString()}`
              : 'Save Project'
          }
          className="flex items-center gap-1.5 px-2.5 py-1 rounded-md text-[11px] text-[#9aa0ad] hover:text-white hover:bg-[#1e2028] transition-colors cursor-pointer"
        >
          {isSaving ? (
            <Save className="w-3.5 h-3.5 text-[#00d4c6] animate-pulse" />
          ) : (
            <Check className="w-3.5 h-3.5 text-[#00d4c6]" />
          )}
          <span className="hidden md:inline">
            {isSaving
              ? 'Saving...'
              : lastSavedAt
                ? `Saved ${new Date(lastSavedAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}`
                : 'Save'}
          </span>
        </button>

        <button
          type="button"
          onClick={onOpenProjectSettings}
          title="Project Settings"
          aria-label="Project Settings"
          className="p-1.5 rounded-md text-[#b0b5c0] hover:text-white hover:bg-[#1e2028] transition-colors cursor-pointer"
        >
          <Settings className="w-4 h-4" />
        </button>

        <button
          type="button"
          onClick={() => setShowMasterPrompts(true)}
          title="Master Prompts"
          aria-label="Master Prompts"
          className="p-1.5 rounded-md text-[#b0b5c0] hover:text-white hover:bg-[#1e2028] transition-colors cursor-pointer"
        >
          <FileText className="w-4 h-4" />
        </button>

        <button
          type="button"
          onClick={onOpenShortcuts}
          title="Keyboard Shortcuts"
          aria-label="Keyboard Shortcuts"
          className="p-1.5 rounded-md text-[#b0b5c0] hover:text-white hover:bg-[#1e2028] transition-colors cursor-pointer"
        >
          <Keyboard className="w-4 h-4" />
        </button>

        <a
          href="https://www.dblanks.site/"
          target="_blank"
          rel="noopener noreferrer"
          title="Visit dblanks.site"
          className="flex items-center gap-1.5 px-2.5 py-1 rounded-md text-[11px] font-medium text-[#b0b5c0] hover:text-[#00d4c6] hover:bg-[#1e2028] border border-transparent hover:border-[#2a2d36] transition-colors"
        >
          <Globe className="w-3.5 h-3.5 text-[#00d4c6]" />
          <span className="hidden sm:inline">dblanks.site</span>
        </a>

        <div className="flex items-center gap-1 bg-[#1b1e26] border border-[#262932] rounded-md px-1.5 py-0.5">
          <LayoutGrid className="w-3.5 h-3.5 text-[#00d4c6] shrink-0" />
          <select
            value={layoutPreset}
            onChange={(e) =>
              onLayoutPresetChange(e.target.value as LayoutPreset)
            }
            aria-label="Workspace layout"
            title="Switch workspace layout"
            className="bg-transparent text-[11px] font-medium text-[#d0d4dc] outline-none cursor-pointer pr-1"
          >
            <option value="standard" className="bg-[#14161b]">
              Standard
            </option>
            <option value="portrait" className="bg-[#14161b]">
              Portrait 9:16
            </option>
            <option value="timeline-focus" className="bg-[#14161b]">
              Timeline Focus
            </option>
            <option value="split" className="bg-[#14161b]">
              Split 2-Col
            </option>
          </select>
          <button
            type="button"
            onClick={onResetLayout}
            title="Reset panel sizes"
            aria-label="Reset Layout"
            className="p-0.5 rounded text-[#8c92a0] hover:text-white transition-colors cursor-pointer"
          >
            <RotateCcw className="w-3 h-3" />
          </button>
        </div>

        <button
          type="button"
          onClick={onOpenMcp}
          title={mcpRunning ? 'D-EDITS MCP Server (Running)' : 'D-EDITS MCP Server & CLI Setup'}
          aria-label="MCP Server"
          className="flex items-center gap-1.5 px-2.5 py-1 rounded-md text-[11px] font-medium text-[#b0b5c0] hover:text-white hover:bg-[#1e2028] border border-[#262932] transition-colors cursor-pointer"
        >
          <Plug className="w-3.5 h-3.5 text-[#00d4c6]" />
          <span className="hidden sm:inline">MCP</span>
          <span
            className={`w-1.5 h-1.5 rounded-full ${
              mcpRunning ? 'bg-emerald-400' : 'bg-[#5c6270]'
            }`}
          />
        </button>

        <button
          type="button"
          onClick={onToggleAiChat}
          title="Toggle AI Video Assistant"
          aria-label="AI Video Assistant"
          className={`flex items-center gap-1.5 px-2.5 py-1 rounded-md text-[11px] font-medium border transition-colors cursor-pointer ${
            aiChatOpen
              ? 'bg-[#00d4c6]/15 text-[#00d4c6] border-[#00d4c6]/40'
              : 'text-[#b0b5c0] hover:text-[#00d4c6] hover:bg-[#1e2028] border-[#262932]'
          }`}
        >
          <Sparkles className="w-3.5 h-3.5 text-[#00d4c6]" />
          <span className="hidden sm:inline">AI Chat</span>
        </button>

        <button
          type="button"
          onClick={onOpenExport}
          disabled={!hasClips}
          title={hasClips ? 'Export video as MP4' : 'Add clips to timeline to export'}
          className="flex items-center gap-1.5 px-3.5 py-1.5 rounded-lg bg-[#00d4c6] hover:bg-[#18e3d5] active:bg-[#00bfb3] text-[#091214] font-semibold text-xs transition-colors disabled:opacity-40 disabled:pointer-events-none cursor-pointer"
        >
          <Download className="w-3.5 h-3.5 stroke-[2.4]" />
          <span>Export</span>
        </button>
      </div>

      {showMasterPrompts && (
        <MasterPromptsModal onClose={() => setShowMasterPrompts(false)} />
      )}
    </header>
  );
}
