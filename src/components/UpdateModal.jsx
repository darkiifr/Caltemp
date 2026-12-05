import React from 'react';
import { X, Download, ArrowRight } from 'lucide-react';

export default function UpdateModal({ isOpen, onClose, onInstall, updateInfo, currentVersion }) {
    if (!isOpen || !updateInfo) return null;

    return (
        <div className="fixed inset-0 z-[60] flex items-center justify-center ct-scrim  animate-in fade-in duration-200">
            <div className="bg-surface w-[500px] rounded-2xl shadow-2xl border border-line flex flex-col overflow-hidden animate-in zoom-in-95 duration-200">
                {/* Header */}
                <div className="p-6 border-b border-line flex items-start justify-between">
                    <div className="flex gap-4">
                        <div className="w-12 h-12 rounded-full bg-ember-soft flex items-center justify-center text-ember">
                            <Download size={24} />
                        </div>
                        <div>
                            <h3 className="text-lg font-bold text-fg">Mise à jour disponible</h3>
                            <div className="flex items-center gap-2 text-sm text-fg-muted mt-1">
                                <span>v{currentVersion}</span>
                                <ArrowRight size={14} />
                                <span className="text-success font-medium">v{updateInfo.version}</span>
                            </div>
                        </div>
                    </div>
                    <button onClick={onClose} className="text-fg-subtle hover:text-fg transition-colors">
                        <X size={20} />
                    </button>
                </div>

                {/* Content */}
                <div className="p-6 max-h-[300px] overflow-y-auto custom-scrollbar">
                    <h4 className="text-sm font-medium text-fg-muted mb-3">Nouveautés</h4>
                    <div className="text-sm text-fg-muted whitespace-pre-wrap break-words leading-relaxed font-mono bg-canvas p-3 rounded-lg border border-line">
                        {updateInfo.body || "Aucune note de version disponible."}
                    </div>
                </div>

                {/* Footer */}
                <div className="p-6 bg-surface-2 border-t border-line flex justify-end gap-3">
                    <button 
                        onClick={onClose}
                        className="px-4 py-2 rounded-xl text-sm font-medium text-fg-muted hover:text-fg hover:bg-hover transition-colors"
                    >
                        Ignorer
                    </button>
                    <button 
                        onClick={onInstall}
                        className="px-4 py-2 rounded-xl text-sm font-medium bg-ember hover:bg-ember text-ember-fg shadow-lg transition-all flex items-center gap-2"
                    >
                        <Download size={16} />
                        Installer maintenant
                    </button>
                </div>
            </div>
        </div>
    );
}
