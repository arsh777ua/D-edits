import { Check, Copy, FileText, X } from 'lucide-react';
import { useState } from 'react';
import masterPromptsText from '../../master prompts.txt?raw';

interface MasterPromptsModalProps {
  onClose: () => void;
}

export function MasterPromptsModal({ onClose }: MasterPromptsModalProps) {
  const [copied, setCopied] = useState(false);

  const handleCopy = async () => {
    try {
      await navigator.clipboard.writeText(masterPromptsText);
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } catch {
      // Clipboard write failed silently
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 bg-black/70 backdrop-blur-sm flex items-center justify-center p-4"
      onClick={onClose}
    >
      <div
        className="w-full max-w-2xl max-h-[80vh] bg-[#14161b] border border-[#262932] rounded-xl shadow-2xl flex flex-col overflow-hidden"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="px-4 py-3 border-b border-[#262932] flex items-center justify-between gap-3">
          <div className="flex items-center gap-2">
            <FileText className="w-4 h-4 text-[#00d4c6]" />
            <h2 className="text-sm font-semibold text-white">Master Prompts</h2>
          </div>
          <div className="flex items-center gap-1.5">
            <button
              type="button"
              onClick={handleCopy}
              title="Copy all prompts"
              className="flex items-center gap-1.5 px-2.5 py-1 rounded-md text-[11px] font-medium text-[#b0b5c0] hover:text-white hover:bg-[#1e2028] border border-[#262932] transition-colors cursor-pointer"
            >
              {copied ? (
                <>
                  <Check className="w-3.5 h-3.5 text-emerald-400" />
                  <span className="text-emerald-400">Copied</span>
                </>
              ) : (
                <>
                  <Copy className="w-3.5 h-3.5" />
                  <span>Copy</span>
                </>
              )}
            </button>
            <button
              type="button"
              onClick={onClose}
              aria-label="Close"
              className="p-1 rounded-md text-[#b0b5c0] hover:text-white hover:bg-[#1e2028] transition-colors cursor-pointer"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>

        <div className="p-4 overflow-y-auto flex-1">
          <pre className="whitespace-pre-wrap font-sans text-xs leading-relaxed text-[#d0d4dc] select-text">
            {masterPromptsText}
          </pre>
        </div>
      </div>
    </div>
  );
}
